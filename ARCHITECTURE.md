# HackPulse — Architecture

This document describes the shape of the system, why it's shaped that way, and the order in which it gets built. It assumes `REQUIREMENTS.md` (what) and `DATA-MODEL.md` (schema) as inputs.

## 1. System Context

```mermaid
flowchart TB
    Visitor((Visitor)) --> Web
    Participant((Participant)) --> Web
    Judge((Judge)) --> Web
    Organizer((Organizer)) --> Web
    Admin((Admin)) --> Web
    ThirdParty((Third-party\nintegration)) -->|REST + Webhooks| Api

    subgraph HackPulse Instance - single docker compose stack
        Web[Web\nNext.js]
        Api[API\nNestJS]
        Db[(PostgreSQL)]
        Cache[(Redis)]
        Worker[Worker\nBullMQ processors]
        Web -->|HTTPS, same-origin cookies| Api
        Api --> Db
        Api --> Cache
        Worker --> Db
        Worker --> Cache
        Api -->|enqueue jobs| Cache
    end
```

Everything the diagram touches runs in one `docker compose up`. There is nothing outside the box: no managed database, no auth-as-a-service, no external queue or email provider required for the system to function.

## 2. Containers

| Service | Technology | Responsibility |
|---|---|---|
| `web` | Next.js (App Router) | Renders every UI surface. Calls `api` exclusively over HTTP — never touches the database directly. No authorization logic lives here beyond hiding controls a user isn't allowed to use; the enforcement is in `api`. |
| `api` | NestJS on Fastify | Owns all business logic, authorization, and the REST contract. Every UI action and every third-party integration goes through this one surface (FR-API-01). |
| `worker` | NestJS (same codebase, different entrypoint) + BullMQ | Consumes queued jobs: certificate rendering, webhook delivery with retry, normalization/ranking recomputation. Runs the same authorization-free "trusted internal" code paths as `api`'s services, invoked by job data rather than HTTP requests. |
| `postgres` | PostgreSQL 16 | System of record. |
| `redis` | Redis 7 | BullMQ job queue backing store; also available for rate-limit counters. |

`api` and `worker` are two entrypoints into one NestJS application (`apps/api`), sharing all feature modules — a job handler and an HTTP controller both call the same service methods, so business rules never diverge between the two paths.

## 3. Why this split (and not one Next.js app)

A unified Next.js app (UI + API routes in one process) was considered and rejected as the primary architecture, for one concrete reason: **FR-API-01 requires every UI action to exist as a documented, independently callable API action**, and **FR-ROLE-05 requires that role isolation be verifiable by direct HTTP calls, not just through the shipped UI**. Keeping the API in its own service with its own framework (NestJS, chosen specifically for guard/DI-based authorization — see ADR-001) makes that structurally true rather than a discipline the team has to maintain by convention inside a framework whose idiomatic pattern (Server Actions, colocated data fetching) actively encourages blurring the two. `web` is a client of `api` in the same sense a third-party integration is; it just happens to be the one we also built.

## 4. Module Boundaries (`apps/api`)

NestJS feature modules, each owning its own controllers/services/DTOs, matching the requirement groups in `REQUIREMENTS.md` §3:

```
apps/api/src/
├── auth/            # FR-AUTH — sessions, password hashing, CSRF
├── users/           # user profiles, admin user management
├── events/          # FR-EVT — event lifecycle, tracks, prizes, custom questions
├── teams/           # FR-TEAM — team formation, invites
├── submissions/     # FR-SUB — draft/submit lifecycle, revisions
├── gallery/         # FR-GAL — public read model over submissions
├── judging/
│   ├── assignments/ # FR-JASSIGN
│   ├── rubrics/     # FR-SCORE-01
│   ├── scoring/     # FR-SCORE-02..05
│   ├── normalization/ # FR-NORM — z-score engine
│   └── pairwise/    # FR-PAIR — Bradley-Terry engine
├── voting/          # FR-VOTE
├── comments/        # FR-COMMENT
├── results/         # FR-RESULT — publish gating, dashboards (FR-DASH)
├── export/          # FR-EXP, FR-BULK
├── certificates/    # FR-CERT
├── audit/           # FR-ABUSE-05 — the only writer of audit_log_entries
├── webhooks/         # FR-API-03
├── common/
│   ├── guards/       # RolesGuard, EventScopeGuard, TrackScopeGuard
│   ├── decorators/   # @Roles(), @CurrentUser()
│   ├── interceptors/ # audit-logging interceptor, response envelope
│   └── filters/      # exception → HTTP error envelope
└── main.ts / worker.ts  # two bootstrap entrypoints, one app graph
```

**Authorization is centralized in `common/guards`, not scattered per-module.** Every controller method declares its required role(s) and scope via decorators; the guard resolves event/track scope from the route params and the caller's `event_roles` / `judge_track_scopes` rows before the handler ever runs. This is what makes FR-ROLE-01..05 a backend property instead of a per-endpoint habit.

## 5. Request Flows

### 5.1 Authentication
```mermaid
sequenceDiagram
    participant U as User
    participant W as web
    participant A as api
    participant D as postgres
    U->>W: submit login form
    W->>A: POST /api/v1/auth/login
    A->>D: lookup user by email
    A->>A: argon2id verify
    A->>D: insert sessions row (hashed token)
    A-->>W: Set-Cookie (httpOnly, secure, sameSite)
    W-->>U: redirect to dashboard
```

### 5.2 Submission → Judging → Normalization
```mermaid
sequenceDiagram
    participant T as Team
    participant J as Judge
    participant A as api
    participant Wk as worker
    participant D as postgres
    T->>A: PATCH submission (draft edits, pre-deadline)
    T->>A: POST submission/submit
    A->>A: reject if now() > submission_close_at
    A->>D: status=submitted, submitted_at=now()
    Note over A,D: judging window opens
    J->>A: GET /judging/queue (scoped to assigned + track)
    J->>A: POST /scores (draft), POST /scores/:id/submit
    A->>D: insert score_revisions, upsert scores
    A->>Wk: enqueue normalization.recompute(rubric_id)
    Wk->>D: read all submitted scores for rubric
    Wk->>Wk: per-judge z-score, aggregate, rank
    Wk->>D: insert normalized_results
```

Normalization recomputes incrementally on every new submitted score, not just once at judging close — the organizer dashboard (FR-DASH-03) always reflects current standings from submitted scores.

### 5.3 Pairwise Comparison
```mermaid
sequenceDiagram
    participant J as Judge
    participant A as api
    participant Wk as worker
    J->>A: GET /pairwise/next (track-scoped)
    A->>A: select pair minimizing comparison-count variance
    J->>A: POST /pairwise/compare {a, b, winner}
    A->>Wk: enqueue pairwise.recompute(track_id)
    Wk->>Wk: Bradley-Terry MM solver + bootstrap CI
    Wk->>D: insert pairwise_rankings
```

## 6. Authorization Model

Enforcement sits in three composable guards, applied in order:

1. **`AuthGuard`** — valid, unexpired, unrevoked session → attaches `CurrentUser`.
2. **`RolesGuard`** — reads `@Roles('organizer','admin')` metadata; resolves the caller's role for the `:eventId` in the route against `event_roles`; `admin` (global) always passes.
3. **`TrackScopeGuard`** — for judge-role routes only: resolves `:submissionId` → `track_id`, checks `judge_track_scopes`; absence of a scope row is a deny, not an empty result (FR-ROLE-02/03/05).

A denied request returns `403` with no information about whether the resource exists at all beyond what the caller is already authorized to know — this is what makes "if I can curl another judge's scores it is not isolation" fail closed rather than fail informative.

Every guard decision on a sensitive resource emits an audit event via an interceptor, not by each service remembering to call it (FR-ROLE-06) — this keeps the audit trail complete by construction rather than by discipline.

## 7. Deployment Topology

```
docker-compose.yml
├── postgres      (volume: pgdata, healthcheck: pg_isready)
├── redis         (volume: redisdata)
├── api           (depends_on: postgres healthy, redis healthy; runs migrations + seed on boot)
├── worker        (depends_on: postgres healthy, redis healthy)
└── web           (depends_on: api healthy)
```

Boot sequence inside the `api` container entrypoint: run pending Drizzle migrations → run the idempotent seed script (fixture dataset) → start the HTTP server. This is what makes `docker compose up` alone satisfy NFR-OPS-01 — no separate "now run the seed script" step for the operator.

## 8. Build Roadmap

Phases map to the tiers in `HACKATHON-BRIEF.md`, plus a foundation phase before them and a hardening phase after.

**Phase 0 — Foundation**
Monorepo scaffold (pnpm workspaces), NestJS + Next.js bootstrapped, Postgres/Redis in Compose, Drizzle schema + first migration, CI-equivalent local scripts (lint, typecheck, test), auth skeleton (register/login/session), the three authorization guards with unit tests proving deny-by-default.

**Phase 1 — Core (T1)**
Event CRUD + lifecycle, tracks/prizes/custom questions, team formation + invites, submission draft/edit/submit with deadline enforcement, public gallery with search/filter. Exit criterion: a team can be created, invited to, submit a project, and see it in the gallery, entirely through the API.

**Phase 2 — Judging (T2)**
Judge invitation + assignment (manual + algorithmic), rubric authoring, scoring flow, the z-score normalization engine, organizer live-progress dashboard, CSV export at every stage. Exit criterion: the role-isolation matrix passes for every actor/resource pair, verified by an integration test suite that calls the API directly (not through the UI).

**Phase 3 — Public (T3)**
Community voting (single + quadratic), randomized ballot ordering, comments + moderation, results-visibility gating, rate limiting, duplicate-submission detection, the hash-chained audit log.

**Phase 4 — Stretch (T4) + Bonus**
Full webhook system, certificate + signed judge-record generation with public verification, embeddable gallery widget, bulk import/export (round-trip tested), pairwise Bradley-Terry mode with bootstrap confidence intervals, the documented normalization proof, the written threat model.

**Phase 5 — Hardening & Documentation**
Load testing concurrent scoring (NFR-PERF-02), accessibility pass, `JUDGING.md` finalized against real fixture output, `acceptance-report.txt` generated, demo video.

Each phase is additive — nothing in a later phase requires reopening an earlier phase's schema or API contract, because the data model and API surface were designed against the full requirement set up front rather than grown tier-by-tier.

## 9. Architecture Decision Records

**ADR-001 — NestJS for the API, not bare Fastify or Express**
Decision: NestJS on the Fastify adapter.
Why: the authorization model (§6) needs to be a structural property, not a convention. Nest's guards + DI let every route declare its required role/scope and let that logic be unit-tested in isolation from HTTP. Fastify underneath keeps throughput competitive with a bare Fastify app.

**ADR-002 — Next.js consumes the API, never bypasses it**
Decision: `web` calls `api` over HTTP for every read and write; no Server Action or Server Component reaches the database directly.
Why: guarantees FR-API-01 (every UI action is an API action) without relying on the team remembering to keep them in sync.

**ADR-003 — PostgreSQL, single instance, no read replicas**
Decision: one Postgres instance for the whole system.
Why: the dataset size for a hackathon (thousands of submissions, tens of thousands of scores/votes) does not warrant horizontal read scaling, and a single instance keeps `docker compose up` honest. Window functions (`stddev() over`, `percent_rank()`) are used directly for normalization rather than pulling data into application code.

**ADR-004 — Drizzle over Prisma**
Decision: Drizzle ORM.
Why: SQL-first schema definitions read as directly as the table specs in `DATA-MODEL.md`, and normalization/ranking queries need real SQL (window functions, CTEs) rather than an abstraction layer fighting them.

**ADR-005 — Better Auth for session management, not a hand-rolled auth module**
Decision: Better Auth, self-hosted against the same Postgres instance, with its own schema.
Why: session lifecycle, password hashing, and CSRF are a well-solved, security-sensitive surface; using a widely-adopted, actively maintained, self-hosted library reduces the chance of a subtle auth bug more than reimplementing it would demonstrate. It remains fully compliant with "no auth-as-a-service" because it never leaves the instance.
Implementation note: `/api/v1/auth/*` is mounted directly on the underlying Fastify instance (`main.ts`), not as Nest controllers, because Fastify always drains the request body stream before a route handler runs — Better Auth's Node adapter (`toNodeHandler`, which reads the raw stream itself) never sees any bytes if mounted normally. The route instead builds a standard Web `Request` from an already-buffered body and calls `auth.handler()` directly, the same fetch-based entrypoint Better Auth exposes for edge/non-Node runtimes. `GET /users/me` is the one real Nest controller in this area — it returns our own `CurrentUser` shape (session user + this account's `event_roles`), which is what `RolesGuard` actually authorizes against.

**ADR-006 — Server-Sent Events for the live dashboard, not WebSockets**
Decision: SSE for `FR-DASH-01` progress updates.
Why: the requirement is one-directional (server → organizer), HTTP-native, and simpler to operate through a reverse proxy than persistent WebSocket connections. Revisit only if a genuinely bidirectional realtime feature is added later.

**ADR-007 — BullMQ + Redis for background work**
Decision: normalization recomputation, certificate rendering, and webhook delivery are all queued jobs, not inline request work.
Why: keeps API response times independent of PDF rendering or webhook target latency, and gives webhook delivery retry-with-backoff for free.

**ADR-008 — Bradley-Terry solver is hand-written, not a dependency**
Decision: implement the MM (minorization-maximization) algorithm directly in `judging/pairwise`.
Why: no mature, trustworthy npm package exists for this. `JUDGING.md` has to defend the math in writing regardless, so owning a ~100-line, property-tested implementation is strictly better than depending on an unmaintained one.

**ADR-009 — Audit log is hash-chained and append-only at the database level**
Decision: `audit_log_entries` has no `UPDATE`/`DELETE` grant for the application's database role; each row embeds the hash of the previous row.
Why: FR-ABUSE-05 requires the log be meaningfully tamper-evident, not just "a table nobody happens to write DELETE against." Enforcing it at the grant level means a compromised or buggy service layer still can't violate it.

**ADR-010 — pnpm workspace monorepo (`apps/api`, `apps/web`, `packages/shared`)**
Decision: one repository, one dependency graph, a shared package for Zod schemas used by both API validation and frontend forms.
Why: the API contract (types + validation rules) has exactly one source of truth, referenced by both sides, instead of hand-kept-in-sync duplicates.
