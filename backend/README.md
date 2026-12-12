# backend/

## Run this folder on its own

From backend/: npm ci, then npm run dev. The command builds once, watches TypeScript, and restarts the compiled API when emitted code changes. No frontend process is started or served here.

- Development API: http://127.0.0.1:3000.
- Environment: backend/.env, with Atlas MONGO_URI required. No Atlas data is accessed by the build commands.
- Public dev origin: APP_ORIGIN=http://127.0.0.1:5173 and FRONTEND_ORIGIN=http://127.0.0.1:5173. Vite proxies /api from that origin to this API, so cookies, verification links and Google callbacks agree.
- Production: npm run build, then npm start. Output is backend/dist/src/main.js and backend/dist/core/src/.
- Quality checks: npm run verify. Formatting commands are npm run format and npm run format:check.
- API reference: npm run openapi writes openapi.json and docs/postman/ within this folder.
- Runtime job files: backend/.runtime/uploads. Do not delete this folder while queued jobs need their encrypted payloads.

The frontend is a separate project and is not needed to install or build this folder. Public API definitions here are authoritative; frontend-local contracts must stay compatible when changing them.


## Where policy and request definitions live

The former shared/ files have been removed. Each definition now lives with the code that owns its behavior. These definitions are owned by the backend. The independent frontend keeps its own API-facing types and browser checks instead of importing these files.

| Definition | Owning file | Used for |
| --- | --- | --- |
| CSV limits, type inference and messages | [core/src/csv.policy.ts](core/src/csv.policy.ts) | File selection, parsing, validation and user guidance |
| Model-comparison limits | [core/src/evaluation.policy.ts](core/src/evaluation.policy.ts) | Sample requirements and bounded model work |
| Public API paths | [src/routes.ts](src/routes.ts) | Browser requests, Express paths and OAuth callbacks |
| Account timings and password lengths | [src/modules/auth/policy.ts](src/modules/auth/policy.ts) | Account links, sessions and lockouts |
| Account request schemas | [src/modules/auth/schemas.ts](src/modules/auth/schemas.ts) | Server input validation and browser form validation |
| History paging and query schema | [src/modules/checks/policy.ts](src/modules/checks/policy.ts), [schemas.ts](src/modules/checks/schemas.ts) | Summary history requests |
| Job timings and attempts | [src/modules/jobs/policy.ts](src/modules/jobs/policy.ts) | Worker scheduling, retries and retention |
| Gmail draft limits and request schema | [src/modules/gmail/policy.ts](src/modules/gmail/policy.ts), [schemas.ts](src/modules/gmail/schemas.ts) | Draft validation and provider timeouts |
| Sheets multipart request schema | [src/modules/sheets/schemas.ts](src/modules/sheets/schemas.ts) | Original/cleaned import choices and working-copy fields |
| Request-rate limits | [src/middleware/rateLimit.policy.ts](src/middleware/rateLimit.policy.ts) | Shared process-local limiter defaults |
| Record-id and retry-key schemas | [src/middleware/schemas.ts](src/middleware/schemas.ts) | HTTP identifiers reused across features |
| Deployment values and secrets | [src/config.ts](src/config.ts) | Validated server-only environment settings |

The form-only firstIssue helper lives in frontend/src/api/validation.ts. It is presentation code, so the backend does not import it.

## Reading and changing code

Start with a file's Takes, Returns and Expected notes. Then read its main exported function and follow the imported helpers only as needed. Conditions and loops use explicit braces. Short HTTP aliases have descriptive names such as controller, routes and limitUploads. Mathematical notation remains local to the model calculations.

Routes decide which checks run. Controllers translate HTTP into arguments and responses. Services make decisions. Repositories perform database/file operations. The core computes results without server state. Keep these responsibilities separate when adding behavior.

A readability change must preserve exported data, response shapes, error codes, request paths, cell values and security checks. New features and bug fixes need their own explanation and appropriate tests. Do not treat comments as proof: check the implementation and run the matching suite.


The server half of AnyCSV: an Express API on MongoDB that checks CSV files, keeps per-account history counts, runs background jobs, and talks to Google (sign-in, Sheets import, Gmail send). This process serves the API only.

Each folder has its own README covering every file: what it is, what it maintains, how it fits in, what you would likely change, and what happens when you do.

| Folder | What lives there | README |
| --- | --- | --- |
| `core/` | Pure CSV rules: reading, typing, checking, fixes, export, model comparison. No I/O. | [core/README.md](core/README.md) |
| `src/` | The HTTP server: entry point, settings, app wiring, email | [src/README.md](src/README.md) |
| `src/db/` | Mongo connection, schemas, migrations | [src/db/README.md](src/db/README.md) |
| `src/lib/` | Shared helpers: crypto, errors, logging, OAuth, Google grants, Sentry | [src/lib/README.md](src/lib/README.md) |
| `src/middleware/` | Request plumbing: security headers, auth, rate limits, uploads, validation, idempotency, errors | [src/middleware/README.md](src/middleware/README.md) |
| `src/modules/` | Features: auth, checks, jobs, sheets, gmail, health, docs | [src/modules/README.md](src/modules/README.md) |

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
- **What it is:** this application's manifest. It owns backend dependencies, development/build/start commands, formatting and verification. There is no root workspace manifest.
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
- **When changed:** never edit it by hand; the next `npm run openapi` overwrites it. Regenerate after changing routes, the owning feature's `schemas.ts` or `openapi.components.yaml`.
- **Likely change:** none directly.


## Keep this style consistent

Run npm run format or npm run format:check from backend/. The local Prettier configuration and ESLint brace rule keep source formatting consistent. npm run verify checks lint, types, formatting and the backend build.
