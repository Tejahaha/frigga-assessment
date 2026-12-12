# AnyCSV API contract audit

Date: 2026-12-12. Commit audited: `132d4dc`. This report describes the source in the working tree inspected during this conversation. It does not claim a live API test.

## Summary

The React frontend calls relative `/api/v1` paths through one `apiRequest` helper. That helper sends same-origin cookies, attaches an access token held in module memory, parses the server’s JSON envelope, and refreshes the session before retrying most requests that return 401. Express applies shared middleware, route-specific guards and validation, then controllers and services. Services use CSV core, Mongo repositories, jobs, or Google integrations. Evidence: `frontend/src/shared/api/client.ts:68`, `backend/src/app.ts:114`, `backend/src/middleware/errors.ts:104`.

## Call path

UI action → feature API function or `apiRequest` → relative HTTP request → Express origin, identity and rate-limit middleware → route guards and validation → controller/service → CSV core, Mongo repository or provider → JSON response → `apiRequest` parsing → UI.

Examples:

- Check upload: `frontend/src/features/checks/api.ts:16` → `backend/src/modules/checks/routes.ts:36` → `backend/src/modules/checks/controller.ts:14`.
- Sheets import: `frontend/src/features/import/api.ts:12` → `backend/src/modules/sheets/routes.ts:104`.
- Job polling: `frontend/src/shared/api/client.ts:81` → `backend/src/modules/jobs/routes.ts:37`.

## Client setup

The frontend uses a local route map at `frontend/src/shared/api/routes.ts:8`; the backend has its own at `backend/src/routes.ts:8`. Requests use relative paths, so the browser uses its current origin. `apiRequest` attaches `Authorization: Bearer <token>` when an access token exists, adds `Idempotency-Key` when supplied, and sets `credentials: "same-origin"`. The access token is held in memory. Refresh uses the browser’s cookie and, when available, a Web Lock to coordinate rotation. Most non-auth 401 responses cause one refresh and one retry. There is no general request timeout in this helper. Evidence: `frontend/src/shared/api/client.ts:18`, `:47`, `:68`.

The helper parses `{success, data}`. An unsuccessful HTTP response or `success: false` becomes an `ApiError` containing HTTP status and any server code, message, details and request ID. Evidence: `frontend/src/shared/api/client.ts:32`.

## Endpoint inventory

“Auth” means the route requires the current bearer identity. “Verified” adds the verified-email guard. The general API origin, identity and rate-limit middleware applies to `/api/v1` routes. Evidence: `backend/src/app.ts:148`.

| Method | Path | Auth | Frontend use | Backend handler |
| --- | --- | --- | --- | --- |
| GET | `/health` | No | No in-app caller found | `backend/src/modules/health/routes.ts:15` |
| GET | `/ready` | No | No in-app caller found | `backend/src/modules/health/routes.ts:16` |
| GET | `/api/v1/client-config` | No | Auth page and Sentry setup | `backend/src/app.ts:148` |
| POST | `/api/v1/auth/signup` | No | Signup form | `backend/src/modules/auth/routes.ts:67` |
| POST | `/api/v1/auth/login` | No | Auth context | `backend/src/modules/auth/routes.ts:75` |
| POST | `/api/v1/auth/refresh` | Cookie | Shared client helper | `backend/src/modules/auth/routes.ts:81` |
| POST | `/api/v1/auth/logout` | Session cookie | Auth context | `backend/src/modules/auth/routes.ts:82` |
| POST | `/api/v1/auth/logout-all` | Auth | Account page | `backend/src/modules/auth/routes.ts:83` |
| GET | `/api/v1/auth/me` | Auth | Auth context | `backend/src/modules/auth/routes.ts:84` |
| POST | `/api/v1/auth/verify-email` | No | Verification page | `backend/src/modules/auth/routes.ts:85` |
| POST | `/api/v1/auth/resend-verification` | Auth | Account page | `backend/src/modules/auth/routes.ts:93` |
| POST | `/api/v1/auth/forgot-password` | No | Recovery page | `backend/src/modules/auth/routes.ts:101` |
| POST | `/api/v1/auth/reset-password` | No | Reset page | `backend/src/modules/auth/routes.ts:109` |
| POST | `/api/v1/auth/change-password` | Auth | Account page | `backend/src/modules/auth/routes.ts:117` |
| POST | `/api/v1/auth/delete-account` | Auth | Account page | `backend/src/modules/auth/routes.ts:126` |
| POST | `/api/v1/auth/google` | No | Google sign-in action | `backend/src/modules/auth/routes.ts:138` |
| GET | `/api/v1/auth/google/callback` | OAuth state | Google redirect | `backend/src/modules/auth/routes.ts:145` |
| GET | `/api/v1/checks` | Auth | Checks history | `backend/src/modules/checks/routes.ts:35` |
| POST | `/api/v1/checks` | Auth | CSV check action | `backend/src/modules/checks/routes.ts:36` |
| POST | `/api/v1/checks/preview` | Auth | Fix preview | `backend/src/modules/checks/routes.ts:44` |
| POST | `/api/v1/checks/evaluate` | Auth | Evaluation action | `backend/src/modules/checks/routes.ts:45` |
| GET | `/api/v1/jobs/:id` | Auth | Shared job poller | `backend/src/modules/jobs/routes.ts:37` |
| POST | `/api/v1/jobs/:id/retry` | Auth | Import retry | `backend/src/modules/jobs/routes.ts:44` |
| GET | `/api/v1/google/status` | Auth | Sheets UI | `backend/src/modules/sheets/routes.ts:34` |
| POST | `/api/v1/google/authorize` | Verified | Sheets consent action | `backend/src/modules/sheets/routes.ts:38` |
| GET | `/api/v1/google/callback` | OAuth state | Google redirect | `backend/src/modules/sheets/routes.ts:58` |
| POST | `/api/v1/google/disconnect` | Auth | Account page | `backend/src/modules/sheets/routes.ts:99` |
| POST | `/api/v1/imports` | Verified | Sheets import action | `backend/src/modules/sheets/routes.ts:104` |
| GET | `/api/v1/gmail/status` | Auth | Contacts UI | `backend/src/modules/gmail/routes.ts:50` |
| POST | `/api/v1/gmail/authorize` | Verified | Gmail consent action | `backend/src/modules/gmail/routes.ts:54` |
| GET | `/api/v1/gmail/callback` | OAuth state | Google redirect | `backend/src/modules/gmail/routes.ts:83` |
| POST | `/api/v1/gmail/send` | Verified | Contacts send action | `backend/src/modules/gmail/routes.ts:113` |
| POST | `/api/v1/gmail/disconnect` | Auth | Contacts UI | `backend/src/modules/gmail/routes.ts:109` |

Frontend call evidence: `frontend/src/features/auth/AuthPages.tsx:26`, `:83`, `:91`, `:246`, `:275`, `:312`, `:344`; `frontend/src/features/auth/AuthContext.tsx:33`, `:38`, `:43`; `frontend/src/features/account/AccountPage.tsx:118`, `:134`, `:149`; `frontend/src/features/checks/api.ts:8`, `:16`, `:23`; `frontend/src/features/evaluation/api.ts:8`; `frontend/src/features/import/api.ts:7`, `:12`, `:23`; `frontend/src/features/contacts/api.ts:7`, `:11`, `:20`; `frontend/src/shared/api/client.ts:47`, `:81`.

## Endpoint details

Ordinary successful responses have the shape `{"success":true,"data":...}`. Ordinary failures have `{"success":false,"error":{"code":"...","message":"...","requestId":"..."}}`; `details` may be present. The examples below show the `data` value for brevity. Exact failures depend on the guard or service reached. The listed success statuses are supported by the handlers or OpenAPI source; where only the OpenAPI source states a shape, that shape needs a live contract check.

### Health and client configuration

- `GET /health`: no request fields; 200 `{"status":"ok"}`. No database operation. `backend/src/modules/health/routes.ts:15`.
- `GET /ready`: no request fields; 200 `{"status":"ready"}` if `db.ready()` succeeds, otherwise a 503 `NOT_READY` error. `backend/src/modules/health/routes.ts:16`.
- `GET /api/v1/client-config`: no request fields; 200 with `environment`, nullable `sentryDsn`, and `googleLogin`. The auth UI reads `googleLogin`. `backend/src/app.ts:148`; `frontend/src/features/auth/AuthPages.tsx:83`.

### Account and sessions

Auth forms send JSON with `Content-Type: application/json`. Relevant routes use a 4 KB JSON parser and strict Zod schemas. The browser’s shared post helper is at `frontend/src/features/auth/AuthPages.tsx:26`; schemas are at `backend/src/modules/auth/schemas.ts:65`.

| Endpoint | Required JSON fields | Optional fields | Success |
| --- | --- | --- | --- |
| Signup | `email`, `password` | None | 202 `{message}` |
| Login | `email`, `password` | None | 200 `{accessToken,user}` |
| Refresh | None; refresh cookie is used | None | 200 `{accessToken,user}` |
| Logout | None | None | 200 `{loggedOut}` |
| Logout-all | None; bearer auth required | None | 200 `{loggedOut}` |
| Me | None; bearer auth required | None | 200 user object |
| Verify email | `token` | None | 200 `{verified}` |
| Resend verification | Empty JSON object; bearer auth required | None | 202 `{message}` |
| Forgot password | `email` | None | 202 `{message}` |
| Reset password | `token`, `password` | None | 200 `{reset}` |
| Change password | `currentPassword`, `newPassword`; bearer auth required | None | 200 `{accessToken,user}` |
| Delete account | Bearer auth required | `password` in schema | 200 `{deleted}` |
| Google sign-in start | No required JSON fields | None | 200 `{url}` |

Email is trimmed, lowercased, validated as an email, and capped at 254 characters. New passwords use the backend policy’s minimum and maximum lengths and reject listed common passwords. Login/current passwords need at least one character and respect the maximum. Link tokens must be 32–128 URL-safe characters. These fields are required because the strict Zod schemas reject their absence. `password` on delete is optional **in the schema**; account-specific service logic may require it. Evidence: `backend/src/modules/auth/schemas.ts:65`.

Credential routes apply a failed-attempt window limit; refresh has its own failed-cookie-attempt limit. Mail-triggering actions also use an email bucket. Account operations can create or change user, session and token records and send account email. Google sign-in returns a provider URL; its callback is a browser flow rather than the ordinary JSON envelope. Evidence: `backend/src/modules/auth/routes.ts:40`, `:67`, `:138`.

Example signup request:

```json
{"email":"person@example.test","password":"<password>"}
```

### Checks and history

- `GET /api/v1/checks` takes optional query parameters `cursor` and `limit`. `cursor` must be 24 lowercase hex characters. `limit` defaults from history policy and must be an integer from 1 through its policy maximum. It returns 200 `{items:[...],nextCursor:string|null}`. The repository filters by `userId` and stores count summaries rather than row cells. Evidence: `frontend/src/features/checks/api.ts:8`; `backend/src/modules/checks/schemas.ts:11`; `backend/src/modules/checks/repository.ts:37`, `:72`.
- `POST /api/v1/checks` requires multipart `file`. The browser supplies an idempotency key. The controller returns a `CheckResponse` with 201 if a summary was saved, or 200 otherwise. The upload bucket applies. Evidence: `frontend/src/features/checks/api.ts:16`; `backend/src/modules/checks/routes.ts:36`; `backend/src/modules/checks/controller.ts:14`.
- `POST /api/v1/checks/preview` requires multipart `file` and accepts `overrides` and `operations` form strings containing JSON. It returns 200 `PreviewResult` and saves no summary. It has the general API limit but no upload bucket in this route. Evidence: `frontend/src/features/checks/api.ts:23`; `backend/src/modules/checks/routes.ts:44`; `backend/src/modules/checks/controller.ts:26`.
- `POST /api/v1/checks/evaluate` requires multipart `file` and accepts `overrides`, `operations`, and `choices` form strings containing JSON. It returns 202 `{jobId,status}` and uses the upload bucket. The browser polls the job. Evidence: `frontend/src/features/evaluation/api.ts:8`; `backend/src/modules/checks/routes.ts:45`; `backend/src/modules/checks/controller.ts:29`.

For all four upload actions, the backend requires one `file` part, stores it in Multer memory, caps it at `LIMITS.bytes`, and limits file count, field count and field size. Missing or malformed multipart files receive structured validation errors. CSV content is subsequently checked by the CSV core. Evidence: `backend/src/middleware/upload.ts:16`.

### Jobs

- `GET /api/v1/jobs/:id` requires a validated 24-character hex ID and bearer identity. It returns 200 `{id,type,status,attempts,result,error}`. A missing or other-account job returns 404. Evidence: `backend/src/modules/jobs/routes.ts:37`.
- `POST /api/v1/jobs/:id/retry` uses the same path ID and returns 202 for a retryable job; a job that is not failed returns 409 `JOB_NOT_RETRYABLE`. Evidence: `backend/src/modules/jobs/routes.ts:44`.

The browser’s `waitForJob` polls with a delay starting at 300 ms and rising to 2 seconds, returns a succeeded job’s result, and throws the stored error from a failed job. Evidence: `frontend/src/shared/api/client.ts:81`.

### Google Sheets

- `GET /api/v1/google/status` returns `{configured,connected}`.
- `POST /api/v1/google/authorize` requires a verified account and returns `{url}` for Google consent.
- `GET /api/v1/google/callback` consumes OAuth state and provider parameters and returns popup content; on success the service saves the grant.
- `POST /api/v1/google/disconnect` returns `{disconnected:true}`.

Evidence: `frontend/src/features/import/api.ts:7`; `backend/src/modules/sheets/routes.ts:34`, `:38`, `:58`, `:99`.

`POST /api/v1/imports` requires multipart `file`, `source`, and `expectedRows`. `source` must be `cleaned` or `original`; `expectedRows` must be a decimal string. Optional `datasetHash` must be 64 lowercase hex characters; optional `overrides` and `operations` are strings. Those required fields are enforced by `importFieldsSchema`; `file` is enforced by upload middleware. The browser adds the hash and operations for a cleaned working copy. The route requires a verified account, upload rate capacity and idempotency, then returns 202 `{jobId,status}`. The browser expects the completed job result `{spreadsheetUrl,rows,source}`. Evidence: `backend/src/modules/sheets/schemas.ts:10`; `frontend/src/features/import/api.ts:12`; `backend/src/modules/sheets/routes.ts:104`.

### Gmail

- `GET /api/v1/gmail/status` returns a sending state that the browser reads as `{enabled,sender}`.
- `POST /api/v1/gmail/authorize` requires verification and returns `{url}`.
- `GET /api/v1/gmail/callback` completes provider consent and saves the grant.
- `POST /api/v1/gmail/disconnect` returns a result the browser reads as `{disconnected,revoked}`.

Evidence: `frontend/src/features/contacts/api.ts:7`, `:20`; `backend/src/modules/gmail/routes.ts:50`, `:54`, `:83`, `:109`.

`POST /api/v1/gmail/send` requires strict JSON `{sender,to,subject,body}`. Both addresses must be valid emails; `subject` has a policy length cap and disallows CR, LF and NUL; `body` has a policy length cap and must contain nonspace text. The route requires a verified account, configured and connected Gmail, an idempotency key, and email rate capacity. The browser expects 200 `{messageId}`. Evidence: `frontend/src/features/contacts/api.ts:11`; `backend/src/modules/gmail/schemas.ts:11`; `backend/src/modules/gmail/routes.ts:113`.

Example request:

```json
{"sender":"sender@example.test","to":"recipient@example.test","subject":"Hello","body":"Message text"}
```

## Shared conventions

- Success envelope: `{"success":true,"data":...}`. Error envelope: `{"success":false,"error":{"code":"...","message":"...","requestId":"..."}}`, optionally with `details`. `backend/src/middleware/errors.ts:104`.
- Unexpected errors are sanitized as 500 `INTERNAL`; database errors can become `DB_UNAVAILABLE`. Rate-limit responses include `Retry-After`. `backend/src/middleware/errors.ts:44`, `:86`.
- History uses an opaque ID cursor and returns `nextCursor` or null. `backend/src/modules/checks/schemas.ts:11`; `backend/src/modules/checks/repository.ts:72`.
- Check and import creation can use idempotency keys; the browser also supplies one for Gmail send. `frontend/src/features/checks/api.ts:16`; `frontend/src/features/import/api.ts:12`; `frontend/src/features/contacts/api.ts:11`.
- OAuth callback routes serve browser flows rather than normal JSON responses. `backend/src/modules/sheets/routes.ts:58`; `backend/src/modules/gmail/routes.ts:83`.

## Consistency and leftovers

Every frontend call located in this review maps to a backend route. The frontend and backend route maps are separate copies, so a path change can drift unless both are checked: `frontend/src/shared/api/routes.ts:8`; `backend/src/routes.ts:8`.

`/health` and `/ready` have no in-app caller found in the inspected frontend; they are process and readiness endpoints. OAuth callbacks are invoked by Google rather than `apiRequest`. Neither observation means the endpoints are dead. The package manifests currently contain verification scripts but no automated API test script: `backend/package.json:9`; `frontend/package.json:9`.

## Source-level risk

A refresh that began before sign-out can call `setSession(session)` after sign-out cleared the local session. The current helper has no session revision check before applying that result. This is a source-level race risk; no live browser or HTTP reproduction was run in this audit. Evidence: `frontend/src/shared/api/client.ts:47`; `frontend/src/features/auth/AuthContext.tsx:36`.

The reviewed backend applies bounded uploads, strict JSON validation on the specified routes, origin checks, bearer authentication, and owner-filtered job reads. These are code observations, not proof that every live flow is secure. Evidence: `backend/src/middleware/upload.ts:16`; `backend/src/app.ts:154`; `backend/src/modules/jobs/routes.ts:37`.

## Verification

I ran `npm.cmd run verify` independently in `backend/` and `frontend/`.

- Backend lint, typecheck and format check passed. The build failed with TypeScript TS5033 `EPERM` while writing `backend/dist`.
- Frontend lint and TypeScript passed. Vite failed with `EPERM` while clearing `frontend/dist`.
- Escalated reruns could not start because the command helper reported setup refresh had errors.
- No HTTP requests, database operations, OAuth callbacks, Sheets imports or Gmail sends were exercised.
- No automated API test script is present in either current package manifest.
