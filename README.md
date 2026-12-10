# OpsHub — Multi-Tenant Incident & Operations Platform

OpsHub lets a company create a workspace, invite engineers with roles, register the services
they run, and manage production incidents end-to-end: declare a P1, collaborate in real time
through comments and an auditable timeline, attach logs and screenshots, notify the right people
asynchronously, push signed webhooks to external systems, and track MTTR/MTTA on a dashboard.
It is built as a **modular monolith** with production concerns — tenant isolation, RBAC,
refresh-token rotation, a transactional outbox, idempotent background jobs, rate limiting,
audit logging, tests, Docker and CI/CD — treated as first-class features.

**Stack:** React 19 · TypeScript · TanStack Query · Tailwind CSS · Node.js 22 · Express 5 · Zod ·
PostgreSQL 16 · Prisma · Redis · BullMQ · Socket.IO · S3-compatible storage · Vitest · Docker · GitHub Actions

> Live demo: _add your deployment URL here_ · Screenshots / demo video: _add here_

---

## Features

| Area                 | What's implemented                                                                                                                                                                                    |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Auth**             | Register/login, 15-min JWT access tokens (memory only), rotating refresh tokens in httpOnly SameSite=Strict cookies with reuse detection, logout, email verification, forgot/reset password, Argon2id |
| **Multi-tenancy**    | Workspaces; every query scoped by `workspace_id`; membership verified server-side per request; cross-tenant ids → 404                                                                                 |
| **RBAC**             | OWNER / ADMIN / MANAGER / ENGINEER / VIEWER with central permission map; scoped edit rights for engineers; role-hierarchy rules; last-owner protection                                                |
| **Incidents**        | P1–P4, lifecycle state machine (OPEN → INVESTIGATING → MITIGATED → RESOLVED → CLOSED, reopen), assignees, teams, responders, tags, soft delete, per-workspace numbers (INC-42)                        |
| **Timeline**         | Append-only event log (DB-trigger enforced) of every change                                                                                                                                           |
| **Collaboration**    | Comments, live updates & "also viewing" presence via Socket.IO (Redis adapter for multi-instance)                                                                                                     |
| **Search & filters** | Postgres full-text search over titles, descriptions & comments; filters by status, severity, service, team, assignee, date; pagination & sorting; URL-driven filters                                  |
| **Analytics**        | Incidents this month, P1s, open counts, MTTR, MTTA, trend, by severity/service, team workload (Redis-cached)                                                                                          |
| **Async jobs**       | Transactional outbox → BullMQ: emails, notifications, webhook fan-out/delivery, file processing, nightly cleanup, weekly reports; exponential backoff                                                 |
| **Webhooks**         | Subscriptions per event, HMAC-SHA256 signed payloads, encrypted secrets, delivery log, retries, test sends, SSRF protection                                                                           |
| **Attachments**      | Upload to S3-compatible storage, magic-byte type validation, size limits, short-lived signed download URLs, checksums                                                                                 |
| **API keys**         | Hashed, prefix-identifiable, role-capped machine credentials (`X-API-Key`)                                                                                                                            |
| **Audit log**        | Login/logout, invites, role changes, incident/service/webhook/API-key events with IP & user agent                                                                                                     |
| **Security**         | Helmet, CSP, CORS allow-list, Redis-backed rate limits (login brute-force, API, webhook tests), Zod validation, CSRF header check, secrets redacted from logs                                         |
| **Ops**              | Structured logs with request ids, `/health`, `/ready`, Prometheus `/metrics`, graceful shutdown, non-root containers                                                                                  |

## Architecture

```
React SPA ──HTTPS──▶ Nginx ──/api, /socket.io──▶ Express API ──▶ PostgreSQL
                                                     │  └──────▶ Redis (cache · rate limits · socket pub/sub)
                                                     └─────────▶ S3 (attachments)
                     Worker ◀── outbox (Postgres) ── BullMQ (Redis) ──▶ SMTP · webhook receivers
```

Details, diagrams and design trade-offs: **[docs/architecture.md](docs/architecture.md)** ·
ER diagram & schema: **[docs/database.md](docs/database.md)** ·
API reference: **[docs/api.md](docs/api.md)**

### Repository layout

```
opshub/
├── frontend/          React SPA  — src/{components,pages,hooks,services,stores,utils}, tests/
├── backend/           Express API + worker — src/{routes,controllers,services,repositories,
│                      middleware,validators,jobs,workers,websocket,utils,lib,config}, tests/
├── prisma/            schema.prisma, migrations/, seed.ts
├── docker/            Dockerfiles, nginx config, local service config
├── docs/              architecture.md, database.md, api.md
├── .github/workflows/ ci.yml
└── docker-compose.yml
```

## Getting started

### Prerequisites

Node.js ≥ 22, Docker (with Compose).

### Option A — everything in Docker (closest to production)

```bash
docker compose --profile app up --build -d
cd backend && cp .env.example .env   # only needed for the seed script below
npm install && npm run db:seed        # optional demo data
```

Open **http://localhost:8080**. Emails land in Mailpit at **http://localhost:8025**.

### Option B — local development (hot reload)

```bash
npm install
npm run infra:up                       # Postgres :5434, Redis :6379, S3 :8333, Mailpit :8025
cp backend/.env.example backend/.env   # then set JWT_ACCESS_SECRET and ENCRYPTION_KEY (commands inside)
npm run db:deploy --workspace backend   # apply migrations
npm run db:seed
npm run dev:api        # terminal 1 → http://localhost:4000
npm run dev:worker     # terminal 2
npm run dev:web        # terminal 3 → http://localhost:5173
```

### Demo accounts (after seeding)

Password for all: `Password123!`

| Email                                 | Role     |
| ------------------------------------- | -------- |
| owner@opshub.dev                      | OWNER    |
| admin@opshub.dev                      | ADMIN    |
| manager@opshub.dev                    | MANAGER  |
| engineer@opshub.dev, priya@opshub.dev | ENGINEER |
| viewer@opshub.dev                     | VIEWER   |

Try logging in as different roles in two browsers: watch the incident page update live and the
"also viewing" indicator, and notice which actions each role can see and perform.

## Authentication & authorization in one minute

1. `POST /auth/login` → access token (body, kept in memory) + refresh token (httpOnly cookie).
2. Every API call sends `Authorization: Bearer …` and `X-Workspace-Id`.
3. `authenticate()` verifies the JWT → `resolveWorkspace()` loads membership **from the DB** →
   `authorize('incident:create')` checks the role's permissions → Zod validates input → service.
4. On 401 the SPA calls `/auth/refresh` once (single-flight), which rotates the cookie.
   Replaying an old refresh token revokes the whole session family.
5. Logout revokes the family; a password reset revokes every session.

## Environment variables

Validated at boot (the process refuses to start on invalid config) — see
[`backend/src/config/env.ts`](backend/src/config/env.ts) and [`backend/.env.example`](backend/.env.example).

| Variable                                                                                                         | Purpose                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `DATABASE_URL`, `REDIS_URL`                                                                                      | Data stores                                                   |
| `JWT_ACCESS_SECRET` (≥32 chars), `JWT_ACCESS_TTL`, `REFRESH_TOKEN_TTL_DAYS`                                      | Token signing & lifetimes                                     |
| `ENCRYPTION_KEY` (64 hex)                                                                                        | AES-256-GCM key for webhook secrets                           |
| `APP_URL`, `CORS_ORIGINS`                                                                                        | Frontend origin (links in emails, CORS)                       |
| `COOKIE_SECURE`, `TRUST_PROXY`                                                                                   | Set `true` / `1` behind HTTPS + a proxy in production         |
| `REQUIRE_EMAIL_VERIFICATION`, `RATE_LIMIT_ENABLED`                                                               | Feature switches                                              |
| `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `MAX_UPLOAD_BYTES` | Object storage (omit endpoint + keys on AWS to use IAM roles) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`                                                  | Email                                                         |
| `WEBHOOK_ALLOW_PRIVATE_URLS`                                                                                     | Dev only — disables SSRF blocking of private addresses        |
| `METRICS_TOKEN`                                                                                                  | Optional bearer token for `/metrics`                          |

## Testing

```bash
npm run infra:up   # tests use a dedicated opshub_test database + Redis db 1
npm test           # backend (unit + integration + API) and frontend (RTL)
npm run lint && npm run typecheck && npm run format:check
```

- **Backend (60 tests)** — business rules (RBAC, state machine, file validation, crypto), API
  tests for auth flows (rotation, reuse detection, reset, verification), **tenant isolation**,
  permissions (VIEWER can't create, engineer scope, role hierarchy, API-key capping), invalid
  input, search/filter/pagination, and **webhook delivery/retry/idempotency** + outbox relay.
- **Frontend (10 tests)** — login validation/redirects (incl. open-redirect protection),
  incident list filtering via URL, debounced search, permission-gated UI, incident creation,
  dashboard rendering.

## Deployment

- **CI/CD** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): format → lint → typecheck →
  backend tests against real Postgres & Redis → frontend tests & build → Docker images pushed to
  GHCR on `main` → deploy hook (enable with repo variable `DEPLOY_ENABLED=true` and secret
  `DEPLOY_HOOK_URL`). Nothing deploys unless every check passes.
- **Production shape:** `frontend` image (Nginx + SPA) behind a TLS-terminating load balancer/CDN;
  `backend` image run twice — API (`node backend/dist/server.js`, runs `prisma migrate deploy`
  first) and worker (`node backend/dist/worker.js`); managed PostgreSQL, managed Redis, S3.
- Secrets come from the platform's secret manager; set `COOKIE_SECURE=true`, `TRUST_PROXY=1`,
  `WEBHOOK_ALLOW_PRIVATE_URLS=false`, and real SMTP credentials.

## Known limitations & future improvements

- No OpenAPI/Swagger spec yet — [docs/api.md](docs/api.md) is hand-maintained; generating it from the Zod schemas is the next step.
- Access tokens remain valid until expiry (≤15 min) after logout; a Redis deny-list would close that window.
- Sockets authenticate at connect time; a removed member's open socket stays in rooms until it reconnects.
- Offset pagination; switch to keyset pagination for very large incident lists.
- No optimistic-concurrency (ETag/If-Match) on incident edits — concurrent writes serialize via row locks, last write wins per field.
- Attachments go through the API (enables magic-byte validation); presigned direct uploads would scale better for large files.
- No SSO/SAML, 2FA, on-call schedules or status page yet.
- Optional AI extension (plan §24): incident summarization and similar-incident retrieval with embeddings, added only after the core is solid.
