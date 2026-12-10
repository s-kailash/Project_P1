# Database

PostgreSQL 16, accessed through Prisma. Source of truth: [`prisma/schema.prisma`](../prisma/schema.prisma);
hand-written SQL (full-text search, integrity triggers) lives in
[`prisma/migrations/*_search_and_integrity`](../prisma/migrations).

## Entity-relationship diagram

```mermaid
erDiagram
  users ||--o{ workspace_members : "belongs to"
  workspaces ||--o{ workspace_members : has
  users ||--o{ sessions : has
  users ||--o{ user_tokens : has
  workspaces ||--o{ invitations : has
  workspaces ||--o{ teams : has
  teams ||--o{ team_members : has
  users ||--o{ team_members : "member of"
  workspaces ||--o{ services : has
  teams |o--o{ services : owns
  workspaces ||--o{ incidents : has
  services |o--o{ incidents : affects
  teams |o--o{ incidents : "assigned to"
  incidents ||--o{ incident_events : "timeline"
  incidents ||--o{ comments : has
  incidents ||--o{ attachments : has
  incidents ||--o{ incident_responders : has
  workspaces ||--o{ audit_logs : records
  workspaces ||--o{ webhooks : has
  webhooks ||--o{ webhook_deliveries : logs
  workspaces ||--o{ api_keys : has

  incidents {
    uuid id PK
    uuid workspace_id FK
    int number "unique per workspace (INC-42)"
    text title
    enum severity "P1..P4"
    enum status "OPEN..CLOSED"
    uuid service_id FK
    uuid team_id FK
    uuid assignee_id
    text[] tags
    timestamptz acknowledged_at
    timestamptz resolved_at
    timestamptz deleted_at "soft delete"
    tsvector search_vector "generated"
  }
```

## Tables

| Table                   | Purpose                                                | Notable constraints / indexes                                                                                                     |
| ----------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `users`                 | Accounts                                               | `email` unique (stored lower-case)                                                                                                |
| `sessions`              | One row per refresh token                              | `token_hash` unique; `family_id` for reuse detection                                                                              |
| `user_tokens`           | Email-verification & reset tokens (hashed, single-use) | `token_hash` unique                                                                                                               |
| `workspaces`            | Tenants                                                | `slug` unique; `incident_counter` for numbering                                                                                   |
| `workspace_members`     | User ↔ workspace with role                             | PK `(workspace_id, user_id)`                                                                                                      |
| `invitations`           | Pending invites (hashed token, 7-day expiry)           | `token_hash` unique                                                                                                               |
| `teams`, `team_members` | Responder groups                                       | `(workspace_id, name)` unique                                                                                                     |
| `services`              | Service catalog                                        | `(workspace_id, name)` unique                                                                                                     |
| `incidents`             | Incidents                                              | `(workspace_id, number)` unique; `(workspace_id, status, severity)`, `(workspace_id, created_at)`; GIN on `search_vector`, `tags` |
| `incident_events`       | Append-only timeline                                   | `(incident_id, created_at)`; UPDATE blocked by trigger                                                                            |
| `incident_responders`   | Responders per incident                                | PK `(incident_id, user_id)`                                                                                                       |
| `comments`              | Incident comments                                      | GIN on generated `search_vector`                                                                                                  |
| `attachments`           | File metadata + S3 object key (binary lives in S3)     | `s3_key` unique                                                                                                                   |
| `audit_logs`            | Security & operational audit trail                     | `(workspace_id, created_at)`; UPDATE blocked by trigger                                                                           |
| `webhooks`              | Subscriptions (secret AES-GCM encrypted)               | `(workspace_id)`                                                                                                                  |
| `webhook_deliveries`    | Delivery attempts & results                            | `(webhook_id, outbox_event_id)` unique → idempotent fan-out                                                                       |
| `api_keys`              | Hashed machine credentials                             | `key_hash` unique                                                                                                                 |
| `outbox_events`         | Transactional outbox                                   | partial index on unprocessed rows                                                                                                 |

## Conventions

- UUID primary keys (no enumerable ids), `snake_case` names, `timestamptz` everywhere.
- Every tenant-owned table carries `workspace_id`; indexes lead with it so tenant-scoped
  queries stay index-backed as data grows.
- Secrets are never stored in plaintext: passwords (Argon2id), tokens/API keys (SHA-256),
  webhook secrets (AES-256-GCM).
- Pagination is offset-based (`page`, `limit ≤ 100`) with a stable secondary sort on `id`.

## Migrations

- Development: `npx prisma migrate dev --create-only --name <change>` then review the SQL,
  then `npx prisma migrate deploy`.
- Production/CI: `prisma migrate deploy` only (run automatically by the API container on start).
- Tests use a separate `opshub_test` database; the test runner refuses to run otherwise.
