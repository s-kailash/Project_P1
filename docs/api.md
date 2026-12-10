# REST API (v1)

Base URL: `/api/v1`. JSON in, JSON out.

## Conventions

**Authentication** — one of:

- `Authorization: Bearer <access token>` (from `/auth/login`, `/auth/register`, `/auth/refresh`)
- `X-API-Key: ohk_…` (workspace-bound machine key)

**Tenant** — workspace-scoped endpoints require `X-Workspace-Id: <uuid>` (implied for API keys).

**Cookie endpoints** (`/auth/refresh`, `/auth/logout`) require `X-Requested-With: XMLHttpRequest`.

**Errors** — always:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed", "details": { … }, "requestId": "…" } }
```

| Status    | Typical codes                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| 400       | `VALIDATION_ERROR`, `BAD_REQUEST`                                                                                   |
| 401       | `UNAUTHORIZED`, `TOKEN_EXPIRED`, `INVALID_TOKEN`, `INVALID_CREDENTIALS`, `INVALID_REFRESH_TOKEN`, `INVALID_API_KEY` |
| 403       | `FORBIDDEN`, `EMAIL_NOT_VERIFIED`                                                                                   |
| 404       | `NOT_FOUND` (also for other tenants' resources)                                                                     |
| 409       | `CONFLICT`, `EMAIL_TAKEN`, `INVALID_STATUS_TRANSITION`, `LAST_OWNER`                                                |
| 413 / 415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`                                                                       |
| 429       | `RATE_LIMITED` (with `RateLimit` / `Retry-After` headers)                                                           |

**Pagination** — `?page=1&limit=20` (max 100) → `{ data: [...], meta: { page, limit, total, totalPages } }`.

**Sorting** — `?sort=-createdAt` (leading `-` = descending; fields are whitelisted).

## Endpoints

### Auth

| Method | Path                        | Notes                                                                            |
| ------ | --------------------------- | -------------------------------------------------------------------------------- |
| POST   | `/auth/register`            | `{ email, password (≥10), name }` → `201 { user, accessToken }` + refresh cookie |
| POST   | `/auth/login`               | `{ email, password }` → `{ user, accessToken }` + refresh cookie. Rate-limited   |
| POST   | `/auth/refresh`             | Rotates the refresh cookie → `{ accessToken }`                                   |
| POST   | `/auth/logout`              | Revokes the session family → `204`                                               |
| GET    | `/auth/me`                  | `{ user, workspaces: [{ id, name, slug, role }] }`                               |
| POST   | `/auth/verify-email`        | `{ token }` → `204`                                                              |
| POST   | `/auth/resend-verification` | `202`                                                                            |
| POST   | `/auth/forgot-password`     | `{ email }` → always `202`                                                       |
| POST   | `/auth/reset-password`      | `{ token, password }` → `204`, signs out all sessions                            |

### Workspaces, members, invitations

| Method      | Path                               | Permission                            |
| ----------- | ---------------------------------- | ------------------------------------- |
| POST        | `/workspaces`                      | any user (creator becomes OWNER)      |
| GET / PATCH | `/workspaces/current`              | `workspace:read` / `workspace:manage` |
| GET         | `/members`                         | `member:read`                         |
| PATCH       | `/members/:userId` `{ role }`      | `member:manage` (must outrank)        |
| DELETE      | `/members/:userId`                 | `member:manage` (or yourself)         |
| GET / POST  | `/invitations` `{ email, role }`   | `member:invite`                       |
| DELETE      | `/invitations/:id`                 | `member:invite`                       |
| POST        | `/invitations/preview` `{ token }` | public                                |
| POST        | `/invitations/accept` `{ token }`  | authenticated; email must match       |

### Teams & services

| Method               | Path                           | Permission                                                              |
| -------------------- | ------------------------------ | ----------------------------------------------------------------------- |
| GET / POST           | `/teams`                       | `team:read` / `team:manage`                                             |
| PATCH / DELETE       | `/teams/:id`                   | `team:manage`                                                           |
| POST / DELETE        | `/teams/:id/members[/:userId]` | `team:manage`                                                           |
| GET / POST           | `/services?status=down&q=`     | `service:read` / `service:manage`                                       |
| GET / PATCH / DELETE | `/services/:id`                | `service:read` / `service:manage` (setting `DOWN` emits `service.down`) |

### Incidents

| Method        | Path                                                                               | Permission                              |
| ------------- | ---------------------------------------------------------------------------------- | --------------------------------------- |
| GET           | `/incidents`                                                                       | `incident:read`                         |
| POST          | `/incidents`                                                                       | `incident:create`                       |
| GET           | `/incidents/:id`                                                                   | `incident:read`                         |
| PATCH         | `/incidents/:id`                                                                   | `incident:update` (scoped for ENGINEER) |
| DELETE        | `/incidents/:id`                                                                   | `incident:delete` (soft delete)         |
| GET           | `/incidents/:id/timeline`                                                          | `incident:read`                         |
| GET / POST    | `/incidents/:id/comments`                                                          | `incident:read` / `comment:create`      |
| POST / DELETE | `/incidents/:id/responders[/:userId]`                                              | `incident:update`                       |
| GET / POST    | `/incidents/:id/attachments` (multipart field `file`, ≤10 MB)                      | `incident:read` / `attachment:upload`   |
| GET           | `/incidents/:id/attachments/:attachmentId/download` → `{ url }` (5-min signed URL) | `incident:read`                         |
| DELETE        | `/incidents/:id/attachments/:attachmentId`                                         | uploader or `incident:update:any`       |

**List filters**: `status` & `severity` (comma-separated, case-insensitive), `serviceId`, `teamId`,
`assigneeId`, `from`, `to` (ISO dates), `q` (full-text over titles, descriptions, comments),
`page`, `limit`, `sort` ∈ `createdAt, updatedAt, severity, status, number`.

```
GET /api/v1/incidents?status=open,investigating&severity=P1&page=2&limit=20&sort=-createdAt
```

**Status transitions** (others → `409 INVALID_STATUS_TRANSITION`):
`OPEN → INVESTIGATING | MITIGATED | RESOLVED`, `INVESTIGATING → MITIGATED | RESOLVED`,
`MITIGATED → INVESTIGATING | RESOLVED`, `RESOLVED → CLOSED | OPEN`, `CLOSED → OPEN`.

Assigning someone other than yourself, or changing team, requires `incident:assign`.

### Analytics, audit, integrations

| Method         | Path                                                   | Permission                              |
| -------------- | ------------------------------------------------------ | --------------------------------------- |
| GET            | `/analytics/dashboard`                                 | `analytics:read`                        |
| GET            | `/audit-logs?action=&resourceType=&actorId=&from=&to=` | `audit:read`                            |
| GET / POST     | `/webhooks` `{ url, events[], description? }`          | `webhook:manage` (secret returned once) |
| PATCH / DELETE | `/webhooks/:id`                                        | `webhook:manage`                        |
| POST           | `/webhooks/:id/test`                                   | `webhook:manage` (rate-limited)         |
| GET            | `/webhooks/:id/deliveries`                             | `webhook:manage`                        |
| GET / POST     | `/api-keys` `{ name, role, expiresInDays? }`           | `apikey:manage` (key returned once)     |
| DELETE         | `/api-keys/:id`                                        | `apikey:manage`                         |

### Operational

`GET /health` (liveness) · `GET /ready` (DB + Redis) · `GET /metrics` (Prometheus; optional `METRICS_TOKEN`).

## Webhooks for receivers

Events: `incident.created`, `incident.updated`, `incident.resolved`, `incident.comment.created`,
`service.down` (plus `webhook.test`).

```http
POST /your-endpoint
Content-Type: application/json
X-OpsHub-Event: incident.created
X-OpsHub-Delivery: 6f1c…           ← dedupe on this (at-least-once delivery)
X-OpsHub-Signature: t=1762770000,v1=5d41402abc4b2a76b9719d911017c592…

{ "id": "6f1c…", "event": "incident.created", "createdAt": "…", "data": { "incident": { … } } }
```

Verify (Node.js):

```js
const [, t, v1] = header.match(/^t=(\d+),v1=([a-f0-9]+)$/);
const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
const valid =
  crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected)) &&
  Math.abs(Date.now() / 1000 - Number(t)) < 300; // reject replays
```

Respond `2xx` quickly. `408/429/5xx` are retried with exponential backoff (up to 8 attempts);
other `4xx` are treated as permanent rejections.

## Real-time (Socket.IO, path `/socket.io`)

Connect with `auth: { token: <access token> }`.

| Client → server                                 | Ack                           |
| ----------------------------------------------- | ----------------------------- |
| `workspace:join` (workspaceId)                  | `{ ok }` — membership checked |
| `incident:join` / `incident:leave` (incidentId) | `{ ok }` — tenant checked     |

| Server → client                                                                                     | Payload                                                |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `incident:changed` (workspace room)                                                                 | `{ id, deleted? }`                                     |
| `service:changed` (workspace room)                                                                  | service                                                |
| `incident:updated` / `incident:event` / `incident:comment` / `incident:attachments` (incident room) | incident / timeline event / comment / `{ incidentId }` |
| `incident:presence` (incident room)                                                                 | `{ incidentId, users: [{ id, name }] }`                |
