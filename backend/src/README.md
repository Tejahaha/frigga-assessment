# backend/src/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [app.ts](app.ts) | Settings, database, logger and optional test hooks. | The Express app, worker and feature service instances. | Mount security checks before feature routes and error handling last. |
| [config.ts](config.ts) | An environment object and an optional warning callback. | A frozen Settings object, or an error naming the invalid keys. | Generate temporary secrets only outside production; never print secret values. |
| [main.ts](main.ts) | Validated process environment and process shutdown/error signals. | A listening HTTP server, database connection and background worker. | Start the worker after migrations; close resources on shutdown. |
| [routes.ts](routes.ts) | No runtime input. | A frozen apiRoutes map. | Use these paths for requests, route registration and OAuth callbacks. |


The HTTP server. These files start the process, read settings, and wire every feature together. The subfolders hold the parts:

| Folder | Role |
| --- | --- |
| `db/` | Mongo connection, schemas, migrations: [db/README.md](db/README.md) |
| `lib/` | Helpers with no HTTP routes: crypto, errors, logger, OAuth, Google grants, Sentry: [lib/README.md](lib/README.md) |
| `middleware/` | Express middleware: security, auth, limits, uploads, validation, idempotency, errors: [middleware/README.md](middleware/README.md) |
| `modules/` | One folder per feature (routes → controller → service → repository): [modules/README.md](modules/README.md) |
| `services/` | Outgoing side effects not tied to one feature (email) |

Compiled output goes to `dist/src/` (`npm run build`), and `npm start` runs `dist/src/main.js`.

---

### `main.ts`
- **What it is:** the process entry point, in this order:
  1. read settings (on bad input, print which keys and exit 1);
  2. create the logger and Sentry;
  3. open Mongo in the background;
  4. build the app;
  5. start the job worker once Mongo is ready;
  6. listen.
  On `SIGTERM`/`SIGINT` it stops accepting requests, waits for running jobs and closes Mongo. After 15 s it force-exits.
- **Maintains:**
  - The server starts even when Mongo is down: requests get 503 until Mongo arrives.
  - Shutdown is clean.
  - Server timeouts are fixed: `requestTimeout` 30 s, `headersTimeout` 10 s.
- **When changed:** startup and shutdown behaviour of every deployment.
- **Likely changes:**
  - **Raising `requestTimeout`:** needed only if a synchronous request truly takes longer than 30 s. Slow work belongs in a job instead.
  - **The 15 s force-exit:** keep it below your platform's kill timeout (the time between its SIGTERM and SIGKILL).

### `app.ts`
- **What it is:** the composition root. `createApp(deps)` builds every service from `Settings`, then mounts:
  1. the middleware chain, in order: requestId → pino-http → helmet → CORS → `/health` and `/ready` → (development only) `/docs`;
  2. the `/api/v1` router: Origin check → identify user → API rate limit → feature routes → 404;
  3. a JSON 404 for unmatched paths;
  4. the error handler.
- **Maintains:**
  - Middleware order. Security checks run before any feature code.
  - One shared upload bucket and email bucket per process.
  - Integrations that only exist when configured: the Sheets job handler is registered only with Google credentials.
  - Test hooks in `AppDeps`: `emailSink`, `jobs`, `now`, `rateLimits`, so tests can capture mail and shorten timings without touching production code paths.
- **When changed:** every request. Reordering middleware can open security holes. For example, moving `originCheck` after a route lets cross-site POSTs through.
- **Likely changes:**
  - **A new feature module:** build its service here and `api.use(...)` its router before `api.use(notFound)`.
  - **Serving the frontend:** use a separate static host; keep the public API proxy and frontend origin configured together.
  - **Exposing `/docs` in production:** remove the `development` check. That publishes the API reference, which loads from a CDN.

### `config.ts`
- **What it is:** **the only file that reads `process.env`.** A Zod schema validates every variable. The result is a frozen `Settings` object that is passed everywhere else. Errors name the bad keys, never their values.
- **Maintains:**
  - **Required connection:** `MONGO_URI` must be set to the Atlas connection string. **Production also requires:** `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `APP_ORIGIN` and `SMTP_URL`.
  - **Development fallback:** missing secrets are generated for that run, with a warning. Sessions and Google links then end at restart.
  - **Feature switches:**
    - Google sign-in needs `GOOGLE_LOGIN_ENABLED=true` plus the Sheets client id and secret.
    - Gmail needs `GMAIL_SEND_ENABLED=true` plus its own client.
  - **Test stub:** `GOOGLE_TEST_STUB_ORIGIN` (test only) swaps every Google URL for a local stub.
  - **Fixed values:** `scryptCost` is 2^17, and `uploadDir` is `.runtime/uploads`.
- **Likely changes and their effects:**

  | Change | Effect |
  | --- | --- |
  | Add a new env var | Add it to `schema`, map it into `Settings`, document it in `.env.example`. Unvalidated `process.env` reads elsewhere are not allowed. |
  | Rotate `JWT_SECRET` | Every access token becomes invalid. Users stay signed in, because refresh tokens are random values stored hashed, not signed. The next page load gets a new access token. |
  | Rotate `TOKEN_ENCRYPTION_KEY` | Every stored Google grant becomes unreadable and counts as "not connected", so users reconnect Sheets/Gmail. Queued job files and OAuth round trips in flight fail. |
  | Change `MONGO_DB` | Must match `csv_preflight` or `csv_preflight_<suffix>`. A new name means an empty database; migrations recreate the indexes. |
  | Change `APP_ORIGIN` | OAuth redirect URIs and email links change. Update the redirect URIs in Google Cloud Console to `<APP_ORIGIN>/api/v1/auth/google/callback`, `/api/v1/google/callback` and `/api/v1/gmail/callback`. |
  | Raise `scryptCost` | Logins get slower and need more memory. Old hashes still verify, because their cost is stored inside the hash. |
  | `TRUST_PROXY` | Set it to the number of proxies in front of the server. Wrong values make every user share one IP for rate limiting, or let clients spoof their IP. |

### `services/email.ts`
- **What it is:** the single way the app sends mail. With `SMTP_URL` it uses nodemailer. Without it (development), the email, including verification and reset links, is printed to the console. Tests pass an `emailSink` to collect messages.
- **Maintains:** auth code never knows how mail travels.
- **When changed:** verification, reset, and "someone tried to sign up" mail.
- **Likely changes:**
  - **Switching to an email API** (Resend, SES): replace the transport inside `createEmailSender` and keep the `SendEmail` signature. Nothing else changes.
  - **HTML email:** add an `html` field to `Email` and pass it through.
  - **Changing the sender:** set `EMAIL_FROM` in `.env`; no code change.
