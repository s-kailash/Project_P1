# Architecture

OpsHub is a **modular monolith**: one deployable API, one worker process and one SPA, with
clear internal module boundaries. This keeps operations simple while leaving clean seams
for extracting services later if traffic demands it.

```mermaid
flowchart LR
  Browser["React SPA<br/>(TanStack Query, Socket.IO client)"]
  Nginx["Nginx<br/>static files + reverse proxy"]
  API["Express API<br/>REST /api/v1 + Socket.IO"]
  Worker["Worker process<br/>outbox relay + BullMQ workers"]
  PG[(PostgreSQL)]
  Redis[(Redis)]
  S3[(S3-compatible storage)]
  SMTP[[SMTP]]
  Ext[[External webhook receivers]]

  Browser -->|HTTPS| Nginx
  Nginx -->|/api, /socket.io| API
  API --> PG
  API -->|cache, rate limits, socket pub/sub| Redis
  API -->|attachments| S3
  Worker -->|claim outbox rows| PG
  Worker -->|queues| Redis
  Worker --> SMTP
  Worker -->|signed POST| Ext
  Worker --> S3
```

## Request pipeline

```
Request → helmet/cors/json → pino-http (request id) → rate limit
        → authenticate()            who is calling (JWT or API key)
        → resolveWorkspace()        which tenant; membership verified in DB
        → authorize(permission)     what they may do (RBAC)
        → validate(zod schemas)     input shape, before business logic
        → controller → service → repository → PostgreSQL
        → errorHandler              { error: { code, message, details?, requestId } }
```

| Layer          | Responsibility                                           | Location                                  |
| -------------- | -------------------------------------------------------- | ----------------------------------------- |
| Routes         | HTTP endpoints, middleware composition                   | `backend/src/routes`                      |
| Controllers    | Translate HTTP ⇄ service calls; no business logic        | `backend/src/controllers`                 |
| Services       | Business rules, transactions, orchestration              | `backend/src/services`                    |
| Repositories   | All database queries; always scoped by `workspaceId`     | `backend/src/repositories`                |
| Middleware     | AuthN, tenancy, AuthZ, validation, rate limiting, errors | `backend/src/middleware`                  |
| Validators     | Zod request schemas                                      | `backend/src/validators`                  |
| Jobs / workers | Queues, outbox relay, async processors                   | `backend/src/jobs`, `backend/src/workers` |
| WebSocket      | Authorized rooms, presence, event fan-out                | `backend/src/websocket`                   |

## Key design decisions

### Multi-tenancy (shared schema, row-level scoping)

Every tenant-owned row has `workspace_id`. The client _names_ a workspace via `X-Workspace-Id`,
but that value is never trusted: `resolveWorkspace()` loads the caller's membership from the
database on every request and derives the role from it. Repositories expose only
workspace-scoped lookups (`find(workspaceId, id)`), so a cross-tenant read is impossible by
construction, and foreign keys supplied by clients (service, team, assignee) are verified to
belong to the same workspace. Cross-tenant ids return **404**, so existence is not leaked.

### Authentication

- **Access token**: short-lived JWT (15 min, HS256 pinned, issuer/audience checked), held in
  memory by the SPA — never in `localStorage`.
- **Refresh token**: random 384-bit value in an `httpOnly`, `SameSite=Strict` cookie scoped to
  `/api/v1/auth`; stored as a SHA-256 hash.
- **Rotation + reuse detection**: each refresh issues a new token in the same _family_.
  Presenting an already-rotated token (outside a 30 s grace window for concurrent tabs) revokes
  the whole family and is audit-logged as `REFRESH_TOKEN_REUSE`.
- Passwords: Argon2id (OWASP parameters), constant-time-ish login for unknown emails.
- Password reset revokes all sessions. Email-verification and reset tokens are single-use.

### Authorization (RBAC)

Roles map to permission sets in one file (`utils/permissions.ts`). Routes declare the
permission they need. Two rules live in services because they depend on data:

- ENGINEERs may modify only incidents _in their scope_ (creator, assignee, responder, or member
  of the incident's team).
- Role changes/invites require outranking both the current and the target role; the last OWNER
  cannot be removed or demoted. API keys act with `min(key role, creator's current role)`.

### Transactional outbox (no lost or phantom jobs)

Writing to Postgres and then enqueueing to Redis is not atomic: a crash between the two
loses the job, and enqueueing before commit can process a change that was rolled back.
OpsHub writes an `outbox_events` row **in the same transaction** as the business change. The
worker's relay claims rows with `FOR UPDATE SKIP LOCKED` (safe with many relays), enqueues
BullMQ jobs with ids derived from the outbox id (idempotent re-enqueue), and marks rows processed.

```
API: BEGIN → update incident → insert incident_event → insert outbox_event → COMMIT → 200
Worker: claim outbox rows → enqueue (jobId = outboxId-queue) → mark processed
        → webhook fan-out / notifications / email / file processing (retries w/ backoff)
```

### Webhooks

At-least-once delivery. Each delivery is a row (`webhook_deliveries`) with attempts, status
and response code. Payloads are signed `t=<ts>,v1=HMAC-SHA256(secret, "<ts>.<body>")`; secrets
are AES-256-GCM encrypted at rest. 2xx = success; 408/429/5xx/network errors retry with
exponential backoff (8 attempts); other 4xx fail permanently. Fan-out is idempotent via a
unique `(webhook_id, outbox_event_id)`. URLs are SSRF-checked (no private/link-local/metadata
addresses, no redirects followed) at creation and before every delivery.

### Real-time

Socket.IO with JWT handshake auth. Joining a workspace or incident room is authorized against
the database. Services emit after commit. The Redis adapter fans events out across multiple
API instances; presence ("also viewing") uses `fetchSockets()` which also works cross-node.

### Caching

Dashboard analytics are cached per workspace in Redis for 60 s and invalidated on incident
writes. The cache fails open — a Redis outage costs latency, not correctness. Redis is _not_
used for anything that must be durable (that's Postgres' job).

### Search

PostgreSQL full-text search with generated, GIN-indexed `tsvector` columns on incidents
(title weighted above description) and comments, plus an `ILIKE` fallback on titles for partial
words. No Elasticsearch until there's a real need.

### Audit & timeline integrity

`incident_events` and `audit_logs` are append-only, enforced by database triggers that reject
`UPDATE`. Incidents are soft-deleted so their history survives.

### Observability

Structured JSON logs (pino) with request ids propagated from Nginx (`X-Request-Id`) and returned
in every error body; secrets are redacted. `/health` (liveness), `/ready` (DB + Redis), and
`/metrics` (Prometheus: default process metrics + per-route latency histogram).

## Scaling path

1. Run N API replicas behind a load balancer (stateless; sockets fan out via the Redis adapter).
2. Scale workers independently per queue (concurrency is per-queue).
3. Read replicas for analytics; materialized views if aggregates get heavy.
4. Partition `audit_logs` / `incident_events` by time when they grow large.
5. Extract webhooks into its own service if delivery volume dominates.
