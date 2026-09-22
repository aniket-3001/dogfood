# HackPulse

A self-hosted, API-first hackathon submission-and-judging portal: registration through certificates, one product, `docker compose up` away from running.

## Status

Tiers 1–4 (Core, Judging, Public, Stretch) and all four bonus challenges (Normalization Proof, Pairwise Mode, Threat Model, API First) are done. Three are live-verified against a real Dockerized stack, not just unit-tested; Threat Model is a written document, not something an HTTP acceptance check can verify. See `.dogfood.toml` for the honest, per-item claim; nothing there is marked done until it was actually exercised end-to-end (or, for Threat Model, actually written).

## Running it

```bash
docker compose up
```

Brings up Postgres, Redis, the API, and the web frontend. The API container runs pending migrations and an idempotent seed script on every boot before serving traffic: the first `docker compose up` seeds fixture data, and re-running it is a safe no-op.

- Web: **http://localhost:3000**
- API directly: **http://localhost:3001/api/v1** (health check: `/api/v1/health`)

Seeded accounts (all password `helloworld`), from `apps/api/src/db/seed.ts`, 10 of each role, no more:

| Role                            | Emails                                                            |
| ------------------------------- | ----------------------------------------------------------------- |
| Admin (`isAdmin`)               | `admin1@hackpulse.local` .. `admin10@hackpulse.local`             |
| Organizer (`canOrganizeEvents`) | `organizer1@hackpulse.local` .. `organizer10@hackpulse.local`     |
| Judge                           | `judge1@hackpulse.local` .. `judge10@hackpulse.local`             |
| Participant                     | `participant1@hackpulse.local` .. `participant10@hackpulse.local` |

The seed also creates 4 events reusing those same accounts (one active and mid-judging, one just opened for registration, and two archived with published results), all dated relative to whenever the seed actually runs, so there's something to explore immediately rather than an empty instance. See **SEED-DATA.md** for exactly which account plays which role on which event (organizer, judge, team member) and what they judged or submitted.

No external services, no cloud account, no API keys: the whole stack runs offline once the images are built.

## What it does

- **Auth & roles**: session-based (Better Auth), backend-enforced role model (visitor/participant/judge/organizer/admin), scoped per event.
- **Events, teams, submissions**: full draft → submit lifecycle with server-side deadline enforcement, organizer-defined custom questions (event-wide or per-track, with required-question enforcement at submit time), and a public gallery (search/filter, visibility modes).
- **Judging**: judge invitation with track scoping, weighted rubrics, manual/algorithmic assignment, and a live organizer progress dashboard.
- **Two scoring modes**: rubric scoring with per-judge z-score normalization, or pairwise comparisons with a Bradley-Terry ranking (bootstrap confidence intervals included); see `JUDGING.md` for the maths, defended with a real worked example.
- **Public**: community voting (single-vote or quadratic), comments, and a results-publish gate that hides scores/tallies from everyone but organizers until explicitly published.
- **Integrity**: a hash-chained, append-only audit log (database-grant-restricted, not just convention) with a public verify-the-chain endpoint; rate limiting on auth/voting/comments. See `THREAT-MODEL.md` for what's covered and what honestly isn't.
- **Stretch**: signed webhooks (HMAC, queued with retry/backoff) for four lifecycle events, PDF certificates with Ed25519-signed, publicly verifiable judge-participation records (QR code included), an embeddable gallery widget, and full CSV/JSON export, including a full-event archive that round-trips (export → import produces a working, independent copy).
- **Web UI**: a real, functional (Tailwind-styled, not mockups) frontend covering the golden path: register/sign in, browse the public gallery, create an event, form or join a team, draft and submit a project, a judge's scoring queue, and an organizer dashboard (progress, track/rubric setup, judge invites, algorithmic assignment, publish results). Every page is a genuine client of the API; nothing is hardcoded.

## What it does not do yet

- No email delivery of any kind (judge "invites" grant a role to an existing account; there's no password-reset email flow), a deliberate consequence of the no-external-service constraint, not an oversight.
- The BullMQ workers (webhook delivery, certificate rendering) run in-process with the API rather than as a separate `worker` container: functionally correct and verified live, but doesn't isolate slow external HTTP calls from the request-serving event loop under heavy load. `ARCHITECTURE.md` ADR-007 has the detail.
- No automated judge-collusion detection beyond the zero-variance case normalization already handles automatically (`THREAT-MODEL.md` §4).
- The web UI is deliberately plain: functional Tailwind styling, not a design pass. It covers the golden path (see above) and pairwise-mode judging, not every edge case the API supports (e.g. certificate download, webhook management, and bulk import/export all exist and are tested via the API but don't yet have a UI page).
- `docs/openapi.yaml` is generated (`pnpm --filter api run openapi:export`), not hand-written; see `API-DESIGN.md` §4 for how, and note that `/auth/*` is owned entirely by Better Auth's own routes (not a Nest controller), so it doesn't appear here even though it's real and documented separately in `API-DESIGN.md`.

## Documentation

| Doc                                        | What's in it                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------------- |
| [`HACKATHON-BRIEF.md`](HACKATHON-BRIEF.md) | The source brief this project is built against                                         |
| [`REQUIREMENTS.md`](REQUIREMENTS.md)       | Functional and non-functional requirements, with stable IDs                            |
| [`DATA-MODEL.md`](DATA-MODEL.md)           | Schema, ERD, import/export paths                                                       |
| [`ARCHITECTURE.md`](ARCHITECTURE.md)       | System design, module boundaries, request flows, build roadmap, ADRs                   |
| [`API-DESIGN.md`](API-DESIGN.md)           | API conventions and route map                                                          |
| [`docs/openapi.yaml`](docs/openapi.yaml)   | The real, generated OpenAPI 3.0 spec, same document served live at `/api/v1/docs-json` |
| [`JUDGING.md`](JUDGING.md)                 | Assignment strategy, scoring maths, normalization, defended with a real worked example |
| [`THREAT-MODEL.md`](THREAT-MODEL.md)       | Named attacks, what stops each one (with code references), and what honestly doesn't   |

`docs/openapi.yaml` regenerates with `pnpm --filter api run openapi:export` (builds first, then runs the compiled export; see the comment at the top of `apps/api/src/openapi/export.ts` for why it can't run directly via `tsx`); it's committed for browsability, but the live server's own `/api/v1/docs-json` (and a Swagger UI at `/api/v1/docs`) is never out of date regardless of whether anyone remembered to re-run it.

## Stack

- **Frontend**: Next.js (App Router), a pure client of the API; server-to-server proxying via a route handler (`apps/web/app/api/v1/[...path]/route.ts`), not `next.config.js` rewrites (whose destinations resolve at build time and can't see a Docker Compose service hostname).
- **Backend**: NestJS on Fastify, owns all business logic and authorization; every UI action is a documented API call.
- **Database**: PostgreSQL via Drizzle ORM, with two roles: a schema-owning role for migrations and a restricted runtime role that cannot alter the audit log (ADR-009).
- **Auth**: Better Auth, self-hosted against the same Postgres instance.
- **Queue**: BullMQ + Redis, for certificate rendering and webhook delivery with retry/backoff.
- **Monorepo**: pnpm workspaces (`apps/api`, `apps/web`, `packages/shared`).

Full rationale for each choice is in `ARCHITECTURE.md` (§9, Architecture Decision Records).

## Local development (without Docker)

```bash
pnpm install
docker compose up -d postgres redis   # just the two services
pnpm --filter @hackpulse/api run db:migrate
pnpm --filter @hackpulse/api exec tsx src/db/seed.ts
pnpm dev:api   # apps/api on :3001
pnpm dev:web   # apps/web on :3000
```

Copy `.env.example` to `apps/api/.env` first (already the working defaults for the compose services on their host-mapped ports).

## Tests

```bash
pnpm --filter @hackpulse/api run test        # unit tests: guards, audit hash-chaining, Bradley-Terry, seeded-shuffle
pnpm --filter @hackpulse/api run typecheck
node scripts/acceptance-check.mjs            # tier-by-tier check against a live `docker compose up` stack
```

Every feature in this repo was additionally verified live against a real running Postgres/Redis (and, for Docker-specific behavior, the full containerized stack) during development: role isolation with real curl calls from real accounts, the audit chain against real tampering, the Bradley-Terry regularization fix against the exact data that broke it in production, a full archive export/import round-trip. That process is what caught every bug fixed along the way; it isn't captured in the unit test count alone.

`scripts/acceptance-check.mjs` automates the same tier-by-tier checklist TEST-RUNBOOK.md lays out manually, run against a real running stack rather than mocked. Its last saved output is `acceptance-report.txt`, this repository's own acceptance suite since no separate one was provided to check against; re-run it yourself rather than taking the saved copy's word for it.

## Code quality

```bash
pnpm run format        # Prettier: writes
pnpm run format:check  # Prettier: fails if anything isn't formatted (what CI runs)
pnpm run lint          # ESLint: unused imports, lexicographic import order, and more, per package
pnpm run lint:fix      # same, with --fix
pnpm run dup-check      # jscpd: flags copy-pasted code above a small threshold
```

Prettier (`.prettierrc.json`, 100-column width) owns formatting; ESLint owns everything `eslint-config-prettier` leaves alone: unused imports are deleted automatically (`eslint-plugin-unused-imports`), imports are sorted lexicographically within import/export groups (`eslint-plugin-simple-import-sort`), plus `eqeqeq`, `no-var`, `prefer-const`, `curly`, `no-duplicate-imports`. A pre-commit hook (Husky + lint-staged) runs Prettier on staged files for fast local feedback; it doesn't also run ESLint there, since `eslint` isn't a hoisted root dependency in this workspace (each package installs and configures its own, matching how `pnpm run lint` already works: a bare root-level `eslint --fix` has no binary to find). `.github/workflows/ci.yml` runs format/typecheck/lint/test/build on every push and PR as the actual gate, since a hook alone can be bypassed with `--no-verify` anyway.

`pnpm run dup-check` is how the handful of real cross-service duplication in this codebase got found and fixed (see `apps/api/src/common/judge-track-scope.service.ts`, `apps/api/src/db/submission-lookups.ts`, `apps/api/src/judging/latest-by-key.util.ts`). A couple of structural clones it still flags (repeated `id`/`eventId`/timestamp column shapes across Drizzle table definitions) are a deliberate keep: extracting a shared-columns mixin there would trade Drizzle's explicit, type-inferred table definitions (ADR-004) for indirection that saves a handful of lines and buys nothing, since those columns don't need to change in lockstep the way a duplicated security check does.

## License

MIT; see [`LICENSE`](LICENSE).
