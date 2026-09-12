# HackPulse

A self-hosted, API-first hackathon submission-and-judging portal — registration through certificates, one product, `docker compose up` away from running.

## Status

Design phase complete; implementation scaffolding in progress. See `.dogfood.toml` for current tier/bonus status — it is only updated once the acceptance suite actually verifies a claim, never ahead of it.

## Documentation

| Doc | What's in it |
|---|---|
| [`HACKATHON-BRIEF.md`](HACKATHON-BRIEF.md) | The source brief this project is built against |
| [`REQUIREMENTS.md`](REQUIREMENTS.md) | Functional and non-functional requirements, with stable IDs |
| [`DATA-MODEL.md`](DATA-MODEL.md) | Schema, ERD, import/export paths |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | System design, module boundaries, request flows, build roadmap, ADRs |
| [`API-DESIGN.md`](API-DESIGN.md) | API conventions and route map |
| [`docs/openapi.yaml`](docs/openapi.yaml) | The executable OpenAPI 3.1 contract |
| `JUDGING.md` | Scoring maths and normalization method, written once the judging engine lands |

## Stack

- **Frontend**: Next.js (App Router) — consumes the API exclusively, never touches the database.
- **Backend**: NestJS on Fastify — owns all business logic and authorization; every UI action is a documented API call.
- **Database**: PostgreSQL, via Drizzle ORM.
- **Auth**: Better Auth, self-hosted against the same Postgres instance.
- **Queue**: BullMQ + Redis, for certificate rendering, webhook delivery, and normalization recomputation.
- **Monorepo**: pnpm workspaces (`apps/api`, `apps/web`, `packages/shared`).

Full rationale for each choice is in `ARCHITECTURE.md` (§9, Architecture Decision Records).

## Running it

Not yet available — tracked as part of Phase 0 in `ARCHITECTURE.md` §8. Once scaffolding lands:

```bash
docker compose up
```

will bring up a seeded, working instance on `localhost` with no external dependency.

## License

MIT — see [`LICENSE`](LICENSE).
