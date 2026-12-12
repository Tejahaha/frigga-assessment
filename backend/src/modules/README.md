# backend/src/modules/

One folder per feature. Larger modules follow the same layers:

| Layer | Job | Rule |
| --- | --- | --- |
| `routes.ts` | URL + middleware stack per endpoint | No business logic |
| `controller.ts` | HTTP in/out: reads `res.locals.input`, sets cookies, calls `ok()` | No Mongo |
| `service.ts` | Decisions and rules | No `req`/`res` |
| `repository.ts` | Mongo reads/writes | Account-owned reads include the owner; system/token queries use their explicit keys |

Route paths come from `backend/src/routes.ts` → `apiRoutes`, so the browser, the server and OAuth redirects always agree. Request shapes come from the feature’s `schemas.ts`.

**Adding an endpoint:**
1. Add its path to `apiRoutes`.
2. Add a schema in the feature’s `schemas.ts`.
3. Register it in the module's `routes.ts` with the right guards.
4. Add an entry in `docs/openapi.ts` and run `npm run openapi`.
5. Add an integration test.

---

## auth/: accounts and sessions

**Session model:**
- A 15-minute JWT access token, held only in browser memory.
- A 7-day opaque refresh token in an HttpOnly, SameSite=Strict cookie (`preflight_refresh`) scoped to `/api/v1/auth`. It rotates on every refresh. Reusing an old one ends every session of that user.

### `auth/routes.ts`
- **What it is:** the `/api/v1/auth/*` table: signup, login, refresh, logout, logout-all, me, verify-email, resend-verification, forgot-password, reset-password, change-password, delete-account, and Google start and callback. Each route is wired to the limiter, JSON parser (4 kB), validator and guard it needs.
- **Maintains:**
  - **Failed credential attempts are rate-limited per IP.** Successful ones are free.
  - **Refresh only counts failed attempts that carry a cookie**, so normal page loads never hit the limit.
  - **Mail-sending routes spend the email bucket.**
  - **Google routes answer 404** unless Google sign-in is configured.
- **Likely change:** **a new account endpoint.** Follow the existing lines. Put `credentials` on anything that checks a password or token.

### `auth/controller.ts`
- **What it is:** turns HTTP into service calls.
  - It sets and clears the refresh cookie and returns `{ accessToken, user }`.
  - It finishes Google sign-in by checking the `id_token` claims: issuer, audience, expiry, nonce and `email_verified`.
  - On Google success it redirects to `/check`, on failure to `/login?error=google`.
- **Maintains:** cookie flags. `secure` is on when `APP_ORIGIN` is https.
- **Likely changes:**
  - **Changing where users land after Google sign-in:** edit the `/check` redirect.
  - **Changing cookie lifetime:** edit `authPolicy.refreshTokenMs` in `backend/src/modules/auth/policy.ts`. It also sets how long the token is stored.

### `auth/service.ts`
- **What it is:** the account rules.
  - **signup** always answers the same way, so nobody can find out which emails have accounts. An existing verified owner gets a "someone tried to sign up" email instead.
  - **login** has a lockout: 10 wrong passwords in 15 min lock the account for 5 min. Unknown emails take the same time as wrong passwords.
  - **refresh** rotates the token; reuse means theft, and every session ends.
  - **Verify and reset links** are single use. Verify lasts 24 h, reset 30 min. A reset also verifies the email and ends every session.
  - **change password** keeps the current session and ends all others.
  - **delete account** needs the password (when the account has one). It removes job files, revokes Gmail, then deletes everything in one transaction.
  - **Google sign-in** links by verified email. An unverified password account claimed through Google loses its password (pre-hijack defence).
- **Maintains:** every security property `tests/integration/auth.test.ts` checks.
- **Likely changes and their effects:**
  - **Email wording:** edit the `subject`/`text` strings here.
  - **Lockout numbers and token lifetimes:** edit `auth` in `backend/src/modules/auth/policy.ts`.
  - **Password rules** (minimum length, common-password list): edit `backend/src/modules/auth/schemas.ts` and `authPolicy.passwordMinLength`. Existing passwords keep working.
  - **Letting unverified users import or send:** remove `requireVerified` from those routes. Anyone could then connect Google to an address they don't own.

### `auth/repository.ts`
- **What it is:** Mongo access for users, refresh tokens and account tokens. `retireRefreshToken` is atomic, so only one caller can rotate a token. `deleteAccount` deletes the user and every per-user collection inside the given transaction.
- **Likely change:** **a new per-user collection.** Add its model to the `deleteAccount` list, or deleted accounts leave data behind. `tests/integration/auth.test.ts` checks that deletion is complete.

## checks/: CSV checks and history

### `checks/routes.ts`
- **What it is:** the routes. All require sign-in.

  | Route | Middleware |
  | --- | --- |
  | `GET /checks` | history, paged |
  | `POST /checks` | upload bucket, file, idempotency |
  | `POST /checks/preview` | file plus `overrides`/`operations`; the general API limit only, since it runs on every edit |
  | `POST /checks/evaluate` | upload bucket, queues a job |

- **Likely change:** **rate-limiting previews too.** Add `limited` to the preview route. Fast editing may then show "Too many uploads".

### `checks/controller.ts`
- **What it is:** calls the service and picks the status: 201 when a summary was saved, else 200. It remembers only `{ saved }` for idempotent replays; rows are recomputed from the resent file.
- **Likely change:** none usually.

### `checks/service.ts`
- **What it is:**
  - `check`: runs `core.inspect`. It saves a counts-only summary when at least one record passed, using the idempotency `resourceId` as the summary id.
  - `preview`: runs `core.replay` and saves nothing.
  - `queueEvaluation`: validates now, so bad input gets a fast 400, then queues an `evaluate` job.
  - `evaluateHandler`: the job that runs `core.evaluate`. Its output is written to the encrypted job file, not Mongo, because it echoes headers.
- **Maintains:** history never stores values; a failed save answers `503 DB_UNAVAILABLE` with an "outcome may be unknown" message.
- **Likely change:** **saving history even when nothing passed.** Remove the `passed > 0` condition. Fully rejected files will then show in history.

### `checks/repository.ts`
- **What it is:** insert, find and page summaries, always filtered by `userId`.
  - `insert` refuses summaries whose counts don't add up, and copies only known fields, so row values can't slip in.
  - `page` sorts newest first and returns an opaque `_id` cursor.
- **Likely change:** **page size.** Edit `historyPolicy.pageSize` and `maximumPageSize` in `backend/src/modules/checks/policy.ts`.

## jobs/: background work

### `jobs/repository.ts`
- **What it is:** jobs in Mongo, plus encrypted payload and output files in `.runtime/uploads`, named `<jobId>.in` and `<jobId>.out` and sealed with the job id as context.
  - `create` returns the existing job for an idempotent retry.
  - `claim` atomically locks the oldest runnable job.
  - The repository also handles succeed, fail, requeue and user retry, which keeps the same id and progress.
  - `recoverExpiredLocks` puts jobs from a crashed worker back in the queue.
  - `sweepFiles` deletes files whose job is gone.
- **Maintains:** cell values never reach Mongo; files live only until the job finishes or expires.
- **Likely change:** **moving payload files to object storage** (S3) for multi-instance deployments. Replace the `seal`/`open`/`rm` helpers, and keep the encryption.

### `jobs/worker.ts`
- **What it is:** an in-process polling worker. Every `pollMs` (500 ms) it claims up to `concurrency` (2) jobs and runs each one's handler.
  - Failures with status 5xx retry with exponential backoff, up to `maxAttempts` (3).
  - 4xx failures fail immediately.
  - Once a minute it recovers expired locks and sweeps files.
  - Each instance only claims job types it has a handler for.
- **Maintains:** jobs survive restarts; a crashed run is retried after its lock (60 s) expires.
- **Likely changes:**
  - **Concurrency and attempts:** edit `jobs` in `backend/src/modules/jobs/policy.ts`.
  - **A new job type:**
    - add it to the `Job.type` enum in `db/models.ts`;
    - write a `JobHandler`;
    - register it in `createWorker(...)` in `app.ts`.
  - **Outgrowing one instance:** see the `Design note:` comment (BullMQ and similar).

### `jobs/routes.ts`
- **What it is:**
  - `GET /jobs/:id` polls a job you own, reading sealed output when present.
  - `POST /jobs/:id/retry` requeues a failed job.
  - Another user's job answers 404.
- **Likely change:** none usually.

## sheets/: Google Sheets import

### `sheets/routes.ts`
- **What it is:**
  - `GET /google/status`.
  - `POST /google/authorize`: verified accounts only. Returns the consent URL.
  - `GET /google/callback`: saves the token and renders the popup page.
  - `POST /google/disconnect`.
  - `POST /imports`: verified accounts. Applies the upload bucket, file and fields, validation, then idempotency, and queues the job.
- **Likely change:** **changing the popup's "Creating your Google Sheet" text.** Edit the `popupResult` call here.

### `sheets/service.ts`
- **What it is:**
  - `dataset` builds the rows to send: the cleaned export, or every record of the original.
  - `queue` checks everything before contacting Google:
    - Google is connected;
    - the dataset hash still matches the preview (`409 DATASET_CHANGED`);
    - the row count equals what the user confirmed (`409 ROWS_CHANGED`).
    Then it queues the job.
  - `handler`:
    1. creates the spreadsheet, sized to fit, and saves its id as job progress, so a retry reuses it;
    2. writes every value with `valueInputOption=RAW`, so `00123` stays text and `=1+1` stays text;
    3. verifies the updated-row count.
    A 401 from Google disconnects and asks the user to reconnect.
- **Maintains:**
  - Cleaned download and Sheets import send identical rows.
  - A retry never creates a second spreadsheet.
  - Values are never interpreted by Google.
  - Scope is `drive.file`: the app sees only files it creates.
- **Likely changes:**
  - **Spreadsheet title or sheet name:** edit `properties.title` and `"Data"`. If you rename the sheet, rename it in the `Data!A1` range too.
  - **Switching to `USER_ENTERED`:** Google would parse numbers, dates and **formulas**. This breaks value preservation and the formula guard. Don't.
  - **Appending to an existing sheet:** needs a broader scope than `drive.file`, and a new consent screen.

## gmail/: direct Gmail sending

### `gmail/routes.ts`
- **What it is:** `/gmail/status`, `/gmail/authorize` (verified accounts, offline access), `/gmail/callback`, `/gmail/disconnect` and `/gmail/send`.
  - Send runs: JSON → validate → idempotency → connected check → email bucket.
  - Replays therefore never spend a token.
  - A `FinalError` marks the idempotency record done, so a retry with the same key never resends.
- **Likely change:** none usually.

### `gmail/service.ts`
- **What it is:**
  - `saveGrant` requires the `gmail.send` scope and a refresh token. It then reads the verified sender email.
  - `send`:
    1. refreshes the access token (on a 400 or 401 from Google, it forgets the grant);
    2. builds an RFC 2047-safe MIME message;
    3. posts it.
    Results: 4xx means `NOT_SENT`; a network error or a missing message id means `DELIVERY_UNKNOWN` ("check Gmail Sent").
  - `disconnect` revokes the token at Google, then deletes it.
  - A per-process guard allows one send at a time per user.
- **Maintains:** no duplicate sends, and the sender always matches the connected account. Disabled unless `GMAIL_SEND_ENABLED=true`.
- **Likely changes:**
  - **HTML email:** change `Content-Type` in `message()` and encode the HTML body. Subject and body caps live in `gmail` in `backend/src/modules/gmail/policy.ts`.
  - **Multiple instances:** the one-at-a-time guard is per process (see the `Design note:` comment).

## health/

### `health/routes.ts`
- **What it is:**
  - `/health`: 200 whenever the process runs (liveness).
  - `/ready`: 200 only when Mongo is connected, migrated and a replica set; otherwise `503 NOT_READY`.
- **Likely change:** **adding a dependency check** (SMTP, for example) to `/ready`. A failing check takes the instance out of the load balancer, so add only dependencies the app can't serve without.

## docs/: API documentation

### `docs/openapi.ts`
- **What it is:** builds the OpenAPI 3.1 spec. The `ops` list holds one entry per endpoint. Request bodies come from the Zod schemas (`z.toJSONSchema`); response shapes come from `backend/openapi.components.yaml`.
- **Likely change:** **a new or changed endpoint.** Add or edit its `ops` entry, then run `npm run openapi`. Forgetting this only makes the docs stale; it doesn't break the API.

### `docs/routes.ts`
- **What it is:** development only: `/openapi.json` and a Scalar API reference at `/docs`, loaded from jsDelivr with its own CSP.
- **Likely change:** none.

### `docs/write.ts`
- **What it is:** the `npm run openapi` script. It writes `backend/openapi.json`, plus a Postman collection and environment in `docs/postman/`. Login stores `accessToken`; evaluate and imports store `jobId`.
- **Likely change:** **example values in Postman bodies.** Edit `examples`.
