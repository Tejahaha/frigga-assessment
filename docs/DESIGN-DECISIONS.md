# Design decisions

## Independent frontend and backend applications (12 December 2026)

The project owner requested isolated folders with their own npm run dev. Each folder now has its own manifest, lockfile, dependencies, TypeScript/lint configuration, environment and output. The root workspace and combined server are removed. The backend serves API routes only. The frontend keeps local API contracts and browser helpers; cross-folder source imports are removed. This supersedes the earlier decision to import backend policy directly from the browser. Backend validation remains authoritative.

Vite proxies relative /api requests in development and preview. Production static hosting must provide the same reverse proxy and app-route fallback. The public API origin matches the frontend origin, preserving cookie and OAuth popup behavior without exposing server credentials. Backend watch mode uses the existing TypeScript compiler and Node watcher; no new development dependency was added.

## Atlas setup and removal of test tooling (12 December 2026)

The project owner chose Atlas and removed the bundled scripts, tests and fixtures, including frontend test helpers. MONGO_URI is now required instead of defaulting to localhost. npm run verify and CI perform static checks and the build only. Runtime application modules, CSV rules and the downloadable product demo remain. No Atlas data migration or deletion is involved.

## Backend ownership and readability (12 December 2026)

Policy and request schemas now live in the backend folders that own their behavior. The root shared/ files and appConfig wrapper are removed. The ownership map is in backend/README.md; each owning folder has an input/output/expected-behavior table. The frontend imports the same browser-safe policy and Zod definitions. These modules must not import process settings, server services, Node APIs or secrets. Deployment settings remain server-only in backend/src/config.ts.

This follows the request to make the backend readable in file order: explicit branches, descriptive HTTP names, consistent formatting, file contracts and local documentation. It preserves request/response behavior and keeps one definition per rule. Rejected: copying schemas into the frontend or adding another central wrapper, because either makes ownership harder to follow.


Each entry gives the choice, why it fits an app of this size (one Node process, one MongoDB replica set, a few users, files of 1 MiB or less), what was rejected, and when to change it.

## Architecture

### Layers: routes → controller → service → repository
- **Choice.** Each module in `backend/src/modules/<name>/` has a `routes.ts` file for middleware order and paths. The controller translates HTTP to calls, the service holds the rules, and the repository holds Mongoose queries. CSV rules stay pure in `backend/core/src`.
- **Why.** Tests can drive services without HTTP, and ownership filters live in exactly one place (the repository).
- **Rejected.** A DI container, or NestJS: too much ceremony for six modules. Plain closures (`authService(settings, models, …)`) do the same job.
- **Change when.** Several teams own modules, or modules need independent deployment.

### Middleware order
- **Choice.** `requestId → pino-http → helmet → CORS → body limits → Origin check → auth (identify) → API rate limit → validate → controller → 404 → errorHandler`. Per-route middleware adds `requireAuth`, `requireVerified`, token buckets and `idempotent` where needed.
- **Why.** The request id exists before anything can log or fail. Security headers apply even to errors. Rate limits key on the user id once auth has identified the user.
- **Rejected.** A global upload limiter before auth: it would key on IP only.

### API contract
- **Choice.** Every route is under `/api/v1`, except `/health` and `/ready`.
  - Success responses are `{ success: true, data }`.
  - Failures are `{ success: false, error: { code, message, details?, requestId } }`.
  - Typed `AppError`s carry the status and code. Anything else becomes a generic 500 with the stack kept in logs. Database driver errors become 503 `DB_UNAVAILABLE`.
  - History uses cursor pagination (`_id` cursor, `limit + 1`).
- **Why.** One shape means the client has one parser (`frontend/src/shared/api/client.ts`). The requestId lets a user quote a failure that support can find in logs.
- **Rejected.** Offset pagination, which drifts on insert. GraphQL.
- **Change when.** A breaking change to the shape is needed. Add `/api/v2`; never mutate v1.

### Shared Zod schemas
- **Choice.** Request schemas live in the owning feature's `schemas.ts` and are all `.strict()`. They are used by the server's `validate` middleware and by the pages' inline validation. OpenAPI is generated from them with `z.toJSONSchema`. The CSV result components stay hand-written in `backend/openapi.components.yaml`.
- **Why.** One definition, three uses, no drift. Strict objects reject unknown keys, so `{ role: "admin" }` is refused.
- **Rejected.** `zod-to-openapi` or `express-zod-api`: new dependencies for what `z.toJSONSchema` (built into Zod 4) already does.
- **Change when.** The generated spec needs features Zod's JSON Schema output lacks, such as discriminator mappings.

### Configuration
- **Choice.** `backend/src/config.ts` validates `process.env` with Zod into a frozen `Settings` object. Errors name the variables, never the values.
  - Production requires `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `APP_ORIGIN` and `SMTP_URL`.
  - Development generates temporary secrets and warns.
  - `.env.example` lists every key.
- **Why.** The server fails fast at startup instead of at the first login.
- **Rejected.** `dotenv` (Node's `--env-file-if-exists` covers it) and `convict`/`envalid` (Zod is already here).
- **Change when.** Several services share config. Use a secrets manager such as **Doppler** or **Infisical**, injecting environment variables, so the app code does not change.

## Auth

### Password hashing: scrypt from `node:crypto`
- **Choice.** `scrypt$N$r$p$salt$hash` with N = 2^17, r = 8 and p = 1, compared with `timingSafeEqual`. The cost is stored per hash, so it can be raised later. A dummy hash is verified for unknown emails to equalise timing.
- **Why.** It ships with Node, with no native build, and is memory-hard.
- **Rejected.** `bcrypt` (native addon, 72-byte limit) and `argon2` (native addon). Argon2id is marginally preferable on paper; not worth a native dependency here.
- **Change when.** A platform without a working scrypt appears, or policy mandates Argon2id.

### Sessions: 15-minute access JWT in memory and a 7-day rotating refresh cookie
- **Choice.**
  - **Access token.** An HS256 JWT `{ sub, ver, iss, iat, exp }` held only in a JavaScript variable, never in storage.
  - **Refresh token.** A random 256-bit token in the cookie `preflight_refresh`: HttpOnly, SameSite=Strict, path `/api/v1/auth`, and Secure when `APP_ORIGIN` is https. Only its SHA-256 hash is stored.
  - **Rotation.** Every refresh rotates the token. Reusing an already-rotated token revokes the whole family and ends every session (theft signal).
  - **Expiry.** A TTL index removes expired tokens.
  - **Logout everywhere.** It bumps `tokenVersion`, which every access token carries, and deletes refresh tokens.
  - **Sign-out during a refresh.** The browser counts session changes and drops a refresh result that started before the latest one. Sign-out waits for a running refresh and shares its Web Lock, so the server always ends the newest refresh token. Without Web Locks, this ordering holds within one tab only.
- **Why.** XSS cannot read the refresh token. The short access token limits replay. A database lookup per request (the user, for `tokenVersion`) is cheap at this size and makes revocation immediate.
- **Rejected.**
  - Server sessions in a cookie store: equally valid. JWT was in the spec, and the refresh-family design gives theft detection.
  - Access tokens in localStorage: readable by XSS.
- **Change when.** Many API servers or third-party clients need stateless verification. Move to asymmetric keys (EdDSA) and publish a JWKS.

### Hand-written HS256 JWT
- **Choice.** About 30 lines on `node:crypto`. The header must be exactly `{"alg":"HS256","typ":"JWT"}`, which closes `alg: none` and algorithm confusion. The issuer and expiry are checked, and the signature is compared in constant time. Unit tests cover all of these.
- **Why.** One algorithm and one issuer. `jsonwebtoken`/`jose` would be a new dependency for a fixed, tiny subset.
- **Change when.** Asymmetric keys, JWKS or key rotation are needed. Use `jose` then.

### Account flows
- **Signup.** Signup always answers 202 "Check your email", whether or not the address exists, so it cannot be used to enumerate accounts. It never signs the user in.
- **Passwords.** At least 10 characters plus a list of common passwords (`backend/src/modules/auth/schemas.ts`). There are no composition rules (NIST SP 800-63B).
- **Email verification.** A 24-hour, single-use token, stored as a hash. Unverified accounts can check CSVs but cannot connect Google Sheets or send email (403 `EMAIL_NOT_VERIFIED`).
- **Forgot password.** A generic 202 response and a 30-minute single-use token. A reset ends every session.
- **Change password.** Needs the current password. It ends other sessions and returns a fresh session for this device.
- **Delete account.** Needs the password, except for Google-only accounts, which have none; their proof is the signed-in session. It runs in one transaction that deletes the user, tokens, checks, jobs, idempotency records and Google connections. Job files are removed afterwards.
- **Lockout.** 10 wrong passwords in 15 minutes locks that account for 5 minutes (shortened from 15). The message names the exact wait and suggests a reset. While locked, login answers 429 with `Retry-After`, so the user knows to wait.
  - **Tradeoff 1.** The 429 reveals that a locked address has an account. Reaching it takes 10 failures, which the per-IP auth limit (5 per 15 minutes) slows down.
  - **Tradeoff 2.** An attacker can lock a known account, again slowly.
- **Change when.** Accounts become valuable. Add TOTP/WebAuthn and notify the user by email of lockouts and password changes.

### Google sign-in (OIDC) and Google permissions
- **Choice.** Sign-in uses the authorization code flow with `state`, PKCE S256 and a nonce. State is single-use in Mongo with a TTL and bound to an HttpOnly cookie, so a forged callback fails.
  - The `id_token` claims are checked without verifying its signature. It came directly from Google's token endpoint over TLS (OIDC Core 3.1.3.7).
  - Accounts link only on `email_verified: true`.
  - If an unverified password account already holds that email, linking clears its password and sessions (pre-hijack defence).
- Sheets (`drive.file`) and Gmail (`gmail.send`) remain separate permissions. Each grant is stored per user, encrypted with AES-256-GCM, with the user and purpose as additional authenticated data.
- **Rejected.** Passport: several plugins for three small flows.
- **Change when.** More providers are added. A library such as `openid-client` then pays off.

## Security

### Headers, CORS, CSRF
- **Choice.**
  - **helmet.** Its CSP includes a per-request script nonce, `frame-ancestors 'none'`, `object-src 'none'`, and `connect-src` widened only for Sentry. It sets COOP `same-origin-allow-popups`, which the Google pop-ups need, and HSTS in production.
  - **CORS.** Hand-written, one origin, with credentials.
  - **CSRF.** SameSite=Strict on the refresh cookie, plus an Origin check on every state-changing request. The check falls back to Referer and rejects a missing Origin.
- **Why.** The SPA is same-origin, so a token-based CSRF scheme adds nothing over SameSite plus Origin.
- **Rejected.** The `cors` package: 15 lines here. `csurf`: deprecated, and unnecessary with the above.

### NoSQL injection
- **Choice.** Mongoose `sanitizeFilter` is on globally: user-supplied `$` operators throw. Internal operators are wrapped in `mongoose.trusted()`. `strictQuery: "throw"` and strict Zod schemas reject objects where strings are expected.

### Uploads
- **Choice.** Uploads use multer memory storage with a 1 MiB limit, at most one file, and 413 on overflow. Bytes never reach disk except as encrypted job payloads.
- **Formula injection.** The cleaned export blocks cells starting with `= + - @` or tab/CR. Signed numbers and +country phone numbers are exempt. Unit tests cover the guard.

### Logging and redaction
- **Choice.** pino and pino-http, with JSON lines in production. Redaction is by path: authorization, cookies, set-cookie, passwords, tokens, emails, phone numbers, subjects, bodies, cells, rows and values. Request logs carry the path only; the query string can hold tokens. Security events are logged: `login_failed`, `account_locked`, `login_locked`, `refresh_token_reuse`, `origin_rejected`, `rate_limited`, `password_changed`, `password_reset`, `google_link_cleared_password` and `account_deleted`.
- Database driver errors are logged as name and message only, because they embed the cluster topology.

## Rate limits

- **Choice.** express-rate-limit fixed windows. Keys are the user id when signed in, else the IP via `ipKeyGenerator`, which handles IPv6 /64.
  - **auth**: 20 *failed* attempts per 5 minutes per IP on signup, login, verify, forgot and reset. Successes don't count. Changed from the spec's 5 per 15 minutes counting every request after real use: one failed login, a signup and a correct login locked a user out of every browser on the machine for 15 minutes (all share one IP).
  - **refresh**: 30 per 15 minutes.
  - **api**: 100 per minute.
  - **Uploads**: a token bucket with a burst of 10, then one per 6 s, for new-file checks and model comparisons. Recheck and fix previews run on every edit, so they only use the API limit (changed after previews were refused during normal editing).
  - **Email**: a token bucket with a burst of 5, then one per 30 s: verification and reset emails and Gmail sends.
  - Every 429 carries `Retry-After`.
- **Deviation: refresh.** Only *failed* refreshes that *present a refresh cookie* count. Every page load refreshes silently, so counting successes would sign out anyone who reloads 30 times in 15 minutes. Failed attempts with a cookie are what token guessing looks like. Cookie-less probes can guess nothing.
- **Operator knob.** `UPLOAD_BURST` raises the upload burst. The browser tests use it, because they run dozens of checks in a minute.
- **Counters live in process memory.** They reset on restart and are per instance. **Upgrade:** `rate-limit-redis` and a Redis token bucket once there is more than one instance.

## Idempotency

- **Choice.** An `Idempotency-Key` header (UUID) is required on check upload, Sheets import and Gmail send.
  - **Record.** `{ userId, key, requestHash, status, resourceId, response }`, unique on (userId, key), with a 24-hour TTL. It is claimed with `findOneAndUpdate` (upsert).
  - **Same key, same request.** The stored outcome is replayed.
  - **Same key, different request.** 409 `IDEMPOTENCY_MISMATCH`.
  - **Same key, request still running.** 409 `IDEMPOTENCY_IN_PROGRESS`.
  - **Pre-generated ids.** The record holds a `resourceId` that becomes the `_id` of the check summary or job. A retry after a crash therefore re-creates the same document instead of a second one.
  - **Check uploads.** The record stores a marker, not the response body, which contains rows. The replay re-reads the summary.
- **Why.** Network loss on upload or send previously left an "outcome unknown" message. Now a retry is safe.
- **Change when.** Responses must be replayed byte-for-byte. Store sealed bodies like job outputs.

## Persistence

### Mongoose, Atlas and migrations
- **Choice.** Mongoose models declare every index and TTL.
  - A replica set is required: transactions (account deletion) need one, and `/ready` reports 503 without one.
  - `MONGO_URI` is required and points to Atlas (`mongodb+srv://`). Connection timeouts stay at 1.5 s because a slow first connection is retried every 2 s, and longer ones would delay the 503 during an outage. Raise them if `/ready` proves unreliable.
  - Migrations are an ordered list with applied ids recorded in a `migrations` collection, run once at startup.
- **Rejected.** The raw driver plus hand-written validation: Mongoose was chosen by the project owner. migrate-mongo: a dependency for one migration.
- **Change when.** Migrations need rollbacks or run across services. Adopt migrate-mongo then.
- **Note.** The pre-account `check_runs` collection is left untouched. Its summaries have no owner, so they are not shown to any user.

### What is stored
Accounts, hashed tokens, check summaries (counts only), job metadata, idempotency records, and encrypted Google grants. CSV bytes, cells, filenames and per-row errors are never stored in Mongo. Job payloads are AES-GCM sealed files in `.runtime/uploads`, deleted on success, and expired with the job.

### No caching
Every response is `Cache-Control: no-store`. The data is per-user, small and changes on every check. **Add** a cache only for a measured hot read, keyed per user.

## Background jobs

- **Choice.** An in-process worker polls a Mongo `jobs` collection (`type, status, attempts, runAfter, lockedUntil, payloadRef, result, error, progress`).
  - **Concurrency.** At most 2 jobs at a time.
  - **Retries.** 3 attempts with exponential backoff, only for errors with status ≥ 500. Client errors and lost Google sign-in fail immediately.
  - **Lock recovery.** Expired locks are requeued, which covers a crashed worker.
  - **Claiming.** Each worker claims only job types it has a handler for. Instances with different integrations can share one queue.
  - **Uses.** Model evaluation, whose output is sealed to a file because it contains column labels, and Sheets writes. A Sheets job records the spreadsheet id in `progress`, so retries write into the same spreadsheet.
  - **Polling.** Clients poll `GET /api/v1/jobs/:id`. `POST /api/v1/jobs/:id/retry` requeues a failed job.
- **Behaviour change.** The Sheets write no longer retries inline: the job's backoff retry replaces it.
- **Kept synchronous.** Check upload and preview (≤ 1 MiB, tens of milliseconds; see `evidence/performance.json`) and Gmail send. One message is short, and the user waits for a definite answer anyway.
- **Rejected.** BullMQ (needs Redis), and Inngest or Trigger.dev (an external service). Polling rather than WebSockets or SSE: jobs take seconds, and polling needs no connection state behind a proxy.
- **Change when.** Jobs need fan-out, schedules or more than one worker host. Move to BullMQ with Redis, or Inngest or Trigger.dev for hosted durability.

## Storage

- **Choice.** Temporary files on the app's disk.
- **Change when.** There is more than one instance, or an ephemeral filesystem. Move them to S3 (or UploadThing) with server-side encryption, keeping the same seal/open interface.

## Operations

- **Health.** `/health` is liveness: the process is up. `/ready` is readiness: Mongo is connected, migrations are applied, and the deployment is a replica set.
- **Sentry.** The backend and frontend are enabled only by `SENTRY_DSN` and `SENTRY_FRONTEND_DSN`. The scrubbers drop request bodies, cookies, headers, query strings and user details beyond the id. Only 500s are reported, tagged with the requestId.
- **Logs.** stdout JSON. **Upgrade:** ship to BetterStack or Grafana Loki when hosted.
- **API docs.** `npm run openapi` writes `backend/openapi.json` and the Postman collection and environment in `docs/postman/`. Development serves `/openapi.json` and Scalar at `/docs`, loaded from its CDN with its own CSP on that page only, so it is not an npm dependency.

## Frontend

### Product name and logo
- **Choice.** The product, interface, emails, downloads, API document and new Google Sheets are named AnyCSV (formerly CSV Preflight). `frontend/src/shared/branding/Logo.tsx` renders the symbol from `frontend/public/branding/logos/anycsv.svg`; the favicon and app icons are in `frontend/public/branding/icons`, and the video poster is in `frontend/public/landing/posters`.
- **Why.** One component keeps the mark identical in the header, footer and sign-in card, and it takes its colour from the text around it.
- **Rejected.** The PNG lockups: they blur when scaled and have fixed padding. Renaming the `csv_preflight` database, the `preflight_*` cookies and the `@preflight/*` workspaces: users never see them, and changing them would strand existing data and sign everyone out.
- **Change when.** The brand changes again, or a fresh database makes renaming the internal identifiers free.

- **Choice.**
  - **Routing.** A tiny History-API router (`frontend/src/app/router.ts`).
  - **Sessions.** `AuthProvider` performs one silent refresh on load and shows a loading state instead of flashing the login page. Protected pages redirect to `/login?next=<path>`, and only same-site paths are accepted as `next`.
  - **API client.** It refreshes once on a 401 and retries the request once. Concurrent 401s share one refresh, and a Web Lock (`navigator.locks`) serialises refresh across tabs, because rotation would otherwise look like reuse.
  - **Validation.** Inline, using the shared schemas.
- **Rejected.** react-router or TanStack Router: seven flat routes.
- **Change when.** Nested layouts or loaders are needed.

### Reading messy files instead of refusing them

- **Choice.** `backend/core/src/read.ts` reads what it safely can and says what it did:
  - **Other delimiters.** Separators are counted outside quoted fields in the first logical header record. Semicolons, tabs or pipes are detected when there is no actual comma separator. A notice names it; the cleaned CSV uses commas. The original download is still byte-exact.
  - **Stray quotes.** A quote in the middle of a value (`Al"ice`) is kept as a character, with a notice naming the line.
  - **Everything else is refused with its cause.** An unclosed quote names the line where it opens; 0-byte, blank-lines-only and header-only files each get their own message. A row with the wrong number of values names the missing columns or the extra values, measured against the header.
- **Why.** People come here to clean files; refusing a file for something we can read safely sends them away with a vague error.
- **Rejected.** Guessing the delimiter from the whole file, and repairing unclosed quotes. An unclosed quote has no single right repair: everything after it is one value.
- **Change when.** A file mixes delimiters, or users ask to choose the delimiter themselves.

### Google Sheets opens by itself

- **Choice.** Clicking Create opens one tab during the click. It shows "Creating your Google Sheet", runs Google sign-in if needed, and goes to the new sheet when the import job finishes. After sign-in, the callback page stays open and listens on a BroadcastChannel, and only follows `https://docs.google.com/` URLs. The app keeps a fallback link in case the tab was closed.
- **Why.** The user already said where they want to go. A second "Open Google Sheet" click added nothing.
- **Rejected.** Opening the sheet when the job ends: browsers block tabs opened outside a click.

### Results page layout

- **Choice.** A completed check uses a horizontal file strip, then the outcome, rejected records, column rules, fixes, export, and history. Outcome links move focus directly to the rejected records and export headings. A whole-file error stays by the file picker. CSV download has the primary slot; Sheets and destination guides share the same explicit source choice. The Excel guide still sets "Do not detect data types", so 00123 stays 00123.
- **Column rules.** At most six rows are rendered at a time. Users can search column labels, filter by type or current problems, and jump from a rejection or date-order warning directly to the corresponding control. This keeps the 200-column limit usable with native controls, stable focus, and no virtualization library.
- **Working-copy revision.** While a recheck is pending, show committed rules and the last completed counts. A successful request replaces them together and an error appears beside the initiating tools. Fix previews are revision-bound. Download and import are guarded against revisions that are still being checked.

### Story mode

- **Choice.** Five sample files live as text in `frontend/src/features/stories/stories.ts`, each with a few one-line steps. `/check?story=<id>` loads the sample into the real checker and runs a real check; `StoryGuide.tsx` outlines the part each step describes. Sign-in stays required. In the email story the only reachable address is the visitor's own, so a test message cannot go to anyone else.
- **Why.** Visitors learn the product itself, not a simulation of it. `stories.test.tsx` runs every sample through the CSV rules, so a rule change that breaks a story's promise fails a test.
- **Rejected.** A tour library (a dependency for one card), a separate demo page (a second checker to maintain) and an endpoint without sign-in.
- **Cost.** A story uses one upload from the rate limit and appears in the visitor's own history, like any check.
- **Change when.** Stories need translation or editing by people who do not touch code.

### Rejected-rows download

- **Choice.** `rejectedCSV` builds the file in the browser from the result already on screen: the rejected rows plus a last "Problem" column. Rows that are too long get "Extra value" columns. A possible spreadsheet formula blocks the file, as it does the cleaned CSV.
- **Rejected.** A server endpoint: the browser already holds the rows, and the server keeps none.

### Column-rule templates

- **Choice.** Saved in `localStorage`, per account, and matched to a file by column name, ignoring case and outer spaces. Only rules the user changed are saved. Columns the file lacks are named, not guessed. Applying a template replaces the current rules.
- **Why.** Column names come from uploads, and uploads are not stored in Mongo. No new route, schema or migration is needed.
- **Rejected.** A Mongo collection, for that reason. Renaming or dropping columns: the cleaned CSV keeps the original header.
- **Limit.** Templates stay in one browser and stay there after sign-out or account deletion until deleted or the site data is cleared.
- **Change when.** People need templates on several devices or shared in a team. That needs a decision on storing column names.

### Working-page design system (checker, sign-in, account)

- **Theme.** `theme.css` owns palette, action ink, text roles, control boundaries, focus, dimensions, and corner geometry. Working panels use hairline borders and a 20px radius. Controls use 12px corners and 44px targets by default. Overlay elevation is reserved for native dialogs. The brand and sample record retain their editorial composition.
- **Motion and feedback.** Arc motion tokens feed both the React components and CSS timing variables. The form, checker, contact and export controls own their pending/error/success feedback. Working surfaces appear immediately, with bounded motion for press, selection, preview, and copy acknowledgment. Reduced motion keeps each state available.
- **Responsive issues.** Desktop table and narrow issue list share the same filtering, sorting and paging state. CSS chooses the presentation using report width; focus is transferred to the equivalent action when a breakpoint hides the current control.
- **Route and decoration loading.** Checker, account, auth, evaluation and Excel guide code load at their entry points. The landing headline appears immediately in Instrument Sans. GhostFibers plays its opening reveal when WebGL2 is ready. The home page limits the fibers to the first screen, so the animation is never stretched to the content height. Sign-in and signup use the same animation without the reveal. The renderer limits pixel count, pauses offscreen and respects reduced motion. The plain page background remains visible while the component loads or if WebGL2 is unavailable. The landing footer flows with the page so keyboard focus can reveal it.
- **Landing video and continuation.** The hero keeps one bundled video player with no preload and an optional deployment URL override. Below it, a separate continuation component explains the actual checking workflow, working-copy fixes, contact options, exports and data handling. Static CSV illustrations are labelled as fictional; they do not simulate a second checker. The original image-only workflow section is retired. An expandable engineering section documents implemented storage boundaries, request protection, rate limits, recoverable jobs and diagnostics, with deployment caveats. Limits are read from shared policy. The home footer links to actual product routes and section anchors. All continuation styles are scoped separately from working pages, and native disclosures preserve keyboard operation without additional state or dependencies.
- **Native affordances.** One `AuthCard` supports the auth flow. The app enhances native select appearance where available and keeps the browser control elsewhere. Confirmations retain native focus boundaries or use a labelled in-page confirmation with explicit focus restoration. Account integration state appears once per connection.

## Delivery

- **CI (GitHub Actions on push/PR).** Install, lint, typecheck, backend formatting check, build and dependency audit.
- **Hosting: Render and MongoDB Atlas.**
  - **Atlas.** Create an M0+ cluster; Atlas clusters are replica sets. Add a database user and allow Render's egress IPs. Set `MONGO_URI` to the `mongodb+srv://` string.
  - **Render.** Create a Node web service with root directory backend/ and build command `npm ci --include=dev && npm run build`, start command `npm start` and health check path `/ready`.
  - **Render environment.** `NODE_ENV=production`, `APP_ORIGIN=https://<service>.onrender.com`, `TRUST_PROXY=1`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `SMTP_URL`, `EMAIL_FROM`, and the optional Google and Sentry keys.
  - **Google.** Register the three redirect URIs from `.env.example` on the OAuth clients.
  - One instance only, until rate limits and job files move to Redis and S3.
- **Change when.** There is more than one instance: see the Redis and S3 notes above.

### Local browser origin (2026-12-12)

Vite development and preview redirect HTML GET navigation from `localhost` to `127.0.0.1`, preserving port, path and query. The frontend serves the page, so this redirect belongs in Vite rather than relying on the API's development redirect. This matches the documented local `APP_ORIGIN` and `FRONTEND_ORIGIN`, keeping cookies and OAuth on one origin while retaining strict API origin checks.
