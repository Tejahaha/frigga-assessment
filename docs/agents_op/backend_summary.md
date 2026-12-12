# AnyCSV backend summary

The Express API serves authentication, CSV checks and previews, check history, background evaluations, Google Sheets import, and Gmail sending. Pure CSV rules live in `backend/core/src`. MongoDB stores account and job metadata and account-owned check counts; evaluation and Sheets import run in a Mongo-backed in-process worker. [App composition](../../backend/src/app.ts#L71), [check service](../../backend/src/modules/checks/service.ts#L28), [worker](../../backend/src/modules/jobs/worker.ts#L50).

## Request flow

Browser → request ID, logging, security headers and CORS → origin check, bearer identification and API rate limit → route guards, upload/JSON parsing and validation → controller/service → Mongoose repository/MongoDB. [Middleware order](../../backend/src/app.ts#L114), [auth guard](../../backend/src/middleware/auth.ts#L22).

## Routes

| Method | Path | Protected? | Purpose | Evidence |
| --- | --- | --- | --- | --- |
| GET | `/health`, `/ready` | No | Process and database readiness | [health routes](../../backend/src/modules/health/routes.ts#L15) |
| GET | `/docs`, `/openapi.json` | No; development only | API reference | [mount](../../backend/src/app.ts#L144), [routes](../../backend/src/modules/docs/routes.ts#L12) |
| GET | `/api/v1/client-config` | No | Browser configuration | [app](../../backend/src/app.ts#L148) |
| POST/GET | `/api/v1/auth/*` | Mixed | Signup, sessions, account/password/email actions, Google login | [auth routes](../../backend/src/modules/auth/routes.ts#L67) |
| GET/POST | `/api/v1/checks` | Yes | Summary history or CSV check | [check routes](../../backend/src/modules/checks/routes.ts#L35) |
| POST | `/api/v1/checks/preview`, `/evaluate` | Yes | Preview fixes or queue evaluation | [check routes](../../backend/src/modules/checks/routes.ts#L44) |
| GET/POST | `/api/v1/jobs/:id`, `/api/v1/jobs/:id/retry` | Yes | Poll or retry an owned job | [job routes](../../backend/src/modules/jobs/routes.ts#L33) |
| GET/POST | `/api/v1/google/*`, `/api/v1/imports` | Mixed; import requires verified account | Sheets OAuth, status, disconnect, import | [Sheets routes](../../backend/src/modules/sheets/routes.ts#L35) |
| GET/POST | `/api/v1/gmail/*` | Mixed; send requires verified account | Gmail OAuth, status, send, disconnect | [Gmail routes](../../backend/src/modules/gmail/routes.ts#L50) |

## Architecture notes

| Concept | Found? | Implementation | Evidence |
| --- | --- | --- | --- |
| Structure/API | Yes | Versioned feature routers assembled in one Express app | [app](../../backend/src/app.ts#L148) |
| Data | Yes | Mongoose schemas for users, tokens, summaries, idempotency, jobs, Google grants and OAuth state | [models](../../backend/src/db/models.ts#L13) |
| Authentication/authorization | Yes | Bearer JWT checked against Mongo token version; protected routes require a user and some require verified email | [auth middleware](../../backend/src/middleware/auth.ts#L22) |
| Security/traffic control | Yes | Security headers, CORS/origin checks, rate limits and bounded in-memory uploads | [app](../../backend/src/app.ts#L114), [upload](../../backend/src/middleware/upload.ts#L16) |
| Reliability/performance | Yes | Idempotency and an in-process worker with bounded concurrency and retry; check history is paginated | [worker](../../backend/src/modules/jobs/worker.ts#L50), [history](../../backend/src/modules/checks/repository.ts#L72) |
| Integrations | Yes | Google Sheets OAuth/import and Gmail OAuth/send | [Sheets](../../backend/src/modules/sheets/routes.ts#L35), [Gmail](../../backend/src/modules/gmail/routes.ts#L50) |
| Observability | Yes | HTTP logging and Sentry initialization | [app](../../backend/src/app.ts#L117), [main](../../backend/src/main.ts#L23) |
| Quality/delivery | Partial | Lint, typecheck, formatting and build scripts; no test script | [package](../../backend/package.json#L9) |

No confirmed removed-feature leftovers or concrete bug/data leak emerged from this source review. This was not a live API or database test.

## Verification

`npm run verify` via `npm.cmd`: lint, typecheck and format check passed. The build failed with TS5033 `EPERM` when writing `backend/dist`, due to this session's filesystem restriction. [Verify script](../../backend/package.json#L18).
