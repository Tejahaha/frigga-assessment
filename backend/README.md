# backend/

The server half of CSV Preflight: an Express API on MongoDB that checks CSV files, keeps per-account history counts, runs background jobs, and talks to Google (sign-in, Sheets import, Gmail send). In production the same process also serves the built frontend.

Each folder has its own README covering every file: what it is, what it maintains, how it fits in, what you would likely change, and what happens when you do.

| Folder | What lives there | README |
| --- | --- | --- |
| `core/` | Pure CSV rules: reading, typing, checking, fixes, export, model comparison. No I/O. | [core/README.md](core/README.md) |
| `src/` | The HTTP server: entry point, settings, app wiring, email | [src/README.md](src/README.md) |
| `src/db/` | Mongo connection, schemas, migrations | [src/db/README.md](src/db/README.md) |
| `src/lib/` | Shared helpers: crypto, errors, logging, OAuth, Google grants, Sentry | [src/lib/README.md](src/lib/README.md) |
| `src/middleware/` | Request plumbing: security headers, auth, rate limits, uploads, validation, idempotency, errors | [src/middleware/README.md](src/middleware/README.md) |
| `src/modules/` | Features: auth, checks, jobs, sheets, gmail, health, docs | [src/modules/README.md](src/modules/README.md) |
| `scripts/` | Test runners, browser suites, local Mongo, fixtures generator, the `verify` gate | [scripts/README.md](scripts/README.md) |
| `tests/` | Unit and integration tests (real Mongo replica set) | [tests/README.md](tests/README.md) |
| `fixtures/` | Committed CSV inputs and expected results | [fixtures/README.md](fixtures/README.md) |

## How a request flows

```
browser ─► src/main.ts (listen) ─► src/app.ts (middleware chain)
             requestId → logger → helmet → CORS → Origin check → identify user → rate limit
           ─► src/modules/<feature>/routes.ts  (per-route limits, upload, validate, idempotency)
           ─► controller → service → repository ─► MongoDB (src/db)
                              ├─► backend/core  (CSV rules, pure)
                              └─► Google APIs   (src/lib/oauth.ts, sheets/gmail services)
           ─► src/middleware/errors.ts  (one error shape for every failure)
```

Slow work (model comparison, Sheets import) is stored as a job and run by `src/modules/jobs/worker.ts` inside the same process.

## Files in this folder

### `package.json`
- **What it is:** a stub that names the workspace package (`@preflight/api`) and sets `"type": "module"`. Dependencies and scripts live in the root `package.json`.
- **When changed:** removing `"type": "module"` breaks every `import` in the compiled output. Nothing else reads it.
- **Likely change:** none.

### `openapi.components.yaml`
- **What it is:** hand-written JSON Schemas for the response shapes the Zod schemas don't describe: `CheckResponse`, `CheckResult`, `PreviewResult`, `Evaluation`, `Summary`, `Error`, and the `Gmail*` shapes.
- **How it fits in:** `src/modules/docs/openapi.ts` merges these with the generated request schemas into the API spec. `tests/contract.ts` also validates real API responses against these schemas in the integration tests.
- **Maintains:** the response contract between server and frontend.
- **Likely change:** a new field on a check result, or a new response type.
  - **Effect:** add the field here, or the contract tests fail when the server starts returning it (if the schema forbids extra properties) or when a required field is missing. Then run `npm run openapi` to regenerate `openapi.json`.

### `openapi.json`
- **What it is:** the generated OpenAPI 3.1 spec. Written by `npm run openapi`, together with `docs/postman/`.
- **When changed:** never edit it by hand; the next `npm run openapi` overwrites it. Regenerate after changing routes, `shared/schemas.ts` or `openapi.components.yaml`.
- **Likely change:** none directly.

## Settings that live outside backend/

- **`shared/app.config.ts`:** non-secret policy shared with the browser: file limits, type rules, rate limits, token lifetimes, job timings, every API route path. Most "how much / how long" changes go here, not into backend code.
- **`shared/schemas.ts`:** request body schemas, used by both the server's `validate` middleware and the frontend forms.
- **`.env` (from `.env.example`):** secrets and deployment values, read only by `src/config.ts`.
