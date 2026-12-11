# CSV Preflight

A React, Express and MongoDB application that checks a CSV before import. Sign in, choose a file, run the check, inspect rejected records, fix them, and download or import passing records when the spreadsheet formula guard permits it.

It works with any headered, comma-separated UTF-8 CSV: columns come from the file's header. Passing these checks does not guarantee acceptance by another importer. All included data is fictional.

## Quick start (Docker)

```sh
docker compose up --build
```

Open **http://localhost:3000**, create an account, and open the verification link from **Mailpit** at **http://localhost:8025**. The stack runs the production build, MongoDB 7.0.24 as a single-node replica set (data in a Docker volume) and Mailpit to catch email. Put overrides in an optional `.env` (see `.env.example`). The compose file's two key defaults are public placeholders for this local stack only: set real `JWT_SECRET` and `TOKEN_ENCRYPTION_KEY` values for anything else.

## Local setup (Node)

Use Node **22.20.0** and npm **10+**. Run all commands from the repository root. On Windows PowerShell, use `npm.cmd` and `npx.cmd` if script execution policy blocks `npm` or `npx`.

```sh
npm ci
npm run build
```

Start the project-owned MongoDB in one terminal:

```sh
npm run mongo:local
```

This runs a single-node replica set `rs0` (transactions need one) on `127.0.0.1:27017`, using pinned MongoDB **7.0.24** from `.cache/mongodb`, with data in `.runtime/dev-mongo`. Keep this terminal open and stop it with Ctrl+C.

If your system MongoDB is already running as an `rs0` replica set, use its URI directly. If it is standalone on port 27017, you can keep it running and start a separate project replica set in PowerShell:

```powershell
$env:LOCAL_MONGO_PORT = '27018'
$env:LOCAL_MONGO_DIR = '.runtime/dev-mongo-27018'
npm.cmd run mongo:local
```

Set `MONGO_URI=mongodb://127.0.0.1:27018/?replicaSet=rs0` in `.env`. Reuse the same port and data directory on later starts because MongoDB persists the replica-set address in that directory.

In another terminal:

```sh
npm start
```

Open **http://127.0.0.1:3000** and choose **Sign in → Create an account**. Without `SMTP_URL`, development prints the verification email (with its link) in the server terminal. Unverified accounts can check files, but Google Sheets import and email sending need a verified address. Then open **/check**, download the fictional demo or select `backend/fixtures/demo.csv`, and run the check. It should show **100 total, 97 passed, 3 rejected**. Rejected records are 99 (one cell short), 100 (not an email) and 101 (an exact copy of record 2). The cleaned download contains 97 unchanged data records.

Reloading clears the file, result rows and download; your summary history stays with your account.

## Configuration

Defaults work for local development without an environment file. Copy `.env.example` to `.env` to override them; `npm start` reads `.env`. Every key is listed and explained in `.env.example`, and is validated at startup. Production requires `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `APP_ORIGIN` and `SMTP_URL`. In development, missing secrets are generated per run, so sessions end when the server restarts. Keep credentials server-side and never commit `.env`; for hosted environments, inject them from a secrets manager such as Doppler or Infisical.

## Quick change guide

| I want to change X | Edit Y |
| --- | --- |
| Brand colors, typography, radii, shadows or Tailwind theme aliases | `frontend/src/styles/theme.css` |
| Shared Tailwind utilities and page gutters | `frontend/src/styles/app.css` |
| Landing headline, calls to action and workflow copy | `frontend/src/Landing.tsx` |
| Workflow illustration | `frontend/public/workflow-illustration.png` |
| Shared header, navigation and reveal footer | `frontend/src/main.tsx` |
| CSV picker, validation results and history composition | `frontend/src/Checker.tsx` |
| CSV row, column-type and export rules | `backend/core/src/index.ts`, `columns.ts` and `export.ts` |
| CSV limits, type inference, routes and shared messages | `shared/app.config.ts` |
| Server environment variables and startup validation | `backend/src/config.ts` (documented in `.env.example`) |
| Account pages, session handling and the API client | `frontend/src/pages/`, `frontend/src/auth/AuthContext.tsx`, `frontend/src/api/client.ts` |
| Request validation shared by server and pages | `shared/schemas.ts` |
| An API module (routes, controller, service, repository) | `backend/src/modules/<name>/` |
| Fine-grained table, record-card and animation styles | `frontend/src/ui.css` and the relevant component stylesheet |

### Import or download (final step)

Use **Fixes** after a check to preview and apply duplicate removal, date alignment, filling blanks, or a new column calculated by multiplying two columns. Preview shows examples and affected rows, and **Undo last** rebuilds the previous working copy. Cleaned download and Sheets use that working copy. Original download retains the uploaded bytes and original Sheets import uses the uploaded rows.

After a check, the results page shows one source selector and one set of actions:

- **Cleaned CSV (recommended)** is selected after every new upload, e.g. "97 passing rows · 3 excluded." It is the same header and passing rows, in the same order, as the clean download. If no rows passed, or the formula guard blocks the export, Cleaned is unavailable, nothing is preselected, and the page asks you to choose Original yourself. It never switches source on its own.
- **Original CSV** is only used when you select it: "Includes all 100 rows, including 3 flagged rows." Its download is the exact uploaded bytes. If any cell could run as a spreadsheet formula, or the file could not be checked, the download first warns that it is not sanitized and should be imported as text.
- **Create Google Sheet** confirms the source, exact row count and that it creates a NEW spreadsheet in your Drive; for Original it also shows the flagged-row warning. It never appends to or overwrites an existing spreadsheet. Values are written with `valueInputOption=RAW`, so `00123` and `=1+1` stay text. A Sheet keeps parsed cell values, not CSV quoting or line endings. "Open Google Sheet" appears only after every row was acknowledged as written.
- **Download CSV** works without Google. **Download for Excel**, **Import into Airtable**, and **Import into Notion** download the selected CSV and show steps for finishing in that app. See the official guides for [Excel](https://support.microsoft.com/en-us/excel/keeping-leading-zeros-and-large-numbers), [Airtable](https://support.airtable.com/articles/9412806945-importing-third-party-data-into-airtable), and [Notion](https://www.notion.com/help/import-data-into-notion#csv).

If the file could not be read or exceeds a limit, direct import is unavailable and only the unchanged original can be downloaded, with a warning.

### Google setup (optional)

Without Google credentials, import and Gmail sending are disabled with an explanation, and downloads keep working.

1. In [Google Cloud Console](https://console.cloud.google.com/), create or pick a project and enable the **Google Sheets API**. For direct sending, also enable the [Gmail API](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send).
2. Configure the OAuth consent screen with the scopes you use: `https://www.googleapis.com/auth/drive.file` for Sheets (the app sees only files it creates), `openid email` for Google sign-in, and `https://www.googleapis.com/auth/gmail.send` for Gmail. While the app is in Testing, add your account as a test user.
3. Create a **Web application** OAuth client and register redirect URIs built from `APP_ORIGIN`:
   - `<APP_ORIGIN>/api/v1/google/callback` for Sheets;
   - `<APP_ORIGIN>/api/v1/auth/google/callback` for sign-in.

   Gmail uses its own client with `<APP_ORIGIN>/api/v1/gmail/callback`. Use a separate Cloud project if revoking Gmail must be independent of Sheets.
4. In `.env`, set:
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`;
   - `GOOGLE_LOGIN_ENABLED=true` to show **Continue with Google**;
   - for Gmail: `GMAIL_SEND_ENABLED=true`, `GMAIL_CLIENT_ID` and `GMAIL_CLIENT_SECRET`.

   Restart, verify your email, run a check, and choose **Create Google Sheet**. Allow pop-ups: consent opens in a pop-up so the checked file stays in your tab.

How tokens and uploads are handled:

- **Google tokens.** The code exchange and every Google API call happen on the server. Google grants are encrypted with `TOKEN_ENCRYPTION_KEY` (AES-256-GCM) and stored per account. They are never sent to the browser or logged.
- **Sign-in state.** OAuth state is single-use, bound to an HttpOnly cookie, and uses PKCE.
- **The import.** The uploaded bytes stay in the browser tab and are re-sent with the import request. The server rebuilds the dataset with the same parser and refuses if the row count differs from what you confirmed.
- **The write.** It runs as a background job: a failed write is retried automatically. If it still fails, **Retry import** writes into the same spreadsheet.
- **Repeated clicks.** Each confirmed import carries an `Idempotency-Key`, so they cannot create a second spreadsheet.
- **Gmail.** **Disconnect** removes the grant and attempts revocation at Google.

`npm run test:import` verifies these paths in a real browser against the built app, real MongoDB and a local stub that plays Google. It does not call Google; verify a live import yourself after setting up credentials.

For optional Vite development, keep the API running and use:

```sh
npx vite --config frontend/vite.config.js --configLoader native
```

Vite proxies `/api` to port 3000. `npm run dev` builds and starts the combined application.

To publish a landing demo video, set `VITE_DEMO_VIDEO_URL` in the shell before building. For a local asset, place the finished video in `frontend/public` and use its root-relative URL. The player appears below the interactive example when a source is configured.

## Project structure

```text
frontend/
  src/              React pages (landing, checker, account), API client, auth context, features
  public/demo.csv   Fictional downloadable demo
backend/
  src/
    config.ts       Validated environment
    modules/        auth, checks, jobs, sheets, gmail, docs, health (routes, controller, service, repository)
    middleware/     request id, logging, security headers, CORS, Origin check, auth, rate limits, validation, idempotency
    db/             Mongoose models, indexes, migrations, connection
    lib/ services/  crypto, OAuth, logger, errors, Sentry, email
  core/src/         Pure CSV parsing, rules, types and export serialization
  fixtures/         Synthetic CSVs and independent expected results
  tests/            Vitest: unit/, integration/ (real Mongo replica set), setup/
  scripts/          Test runners, local Mongo, browser checks and measurements
  openapi.components.yaml  CSV result schemas; `npm run openapi` generates openapi.json
shared/
  app.config.ts     Non-secret limits, type rules, routes, rate limits and auth timings
  schemas.ts        Zod request schemas used by server and pages
docs/
  DESIGN-DECISIONS.md  Every architectural choice, what was rejected, and when to change it
  postman/          Generated Postman collection and environment
Dockerfile, docker-compose.yml, .github/workflows/  Delivery and CI
```

## Verify

Install Chromium for browser tests. On macOS/Linux:

```sh
PLAYWRIGHT_BROWSERS_PATH=.cache/playwright npx playwright install chromium
```

On Windows PowerShell:

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD/.cache/playwright"
npx.cmd playwright install chromium
```

Then run `npm run verify`, or individual commands:

```sh
npm run lint
npm run typecheck
npm run test:unit         # Vitest: CSV core, config, crypto/JWT, token bucket, schemas, redaction, formula guard
npm run test:frontend     # Vitest + Testing Library: checker, API client refresh, account pages
npm run test:integration  # Vitest + Supertest on a real Mongo replica set: auth, checks, jobs, ownership, security, import, startup
npm run build
npm run test:e2e          # Browser: sign-in, demo 100/97/3, downloads, outage and recovery
npm run test:import       # Browser: Sheets and Gmail flows against a local Google stub
npm run test:ui
npm run test:hero
npm run test:ghost
npm run measure
npm audit --audit-level=high
```

Tests start their own MongoDB replica sets with disposable `csv_preflight_test_*` databases (the helper refuses any other name). They never touch a development database. Generated logs, screenshots, traces and measurements go under ignored `evidence/`. The POSIX signal-shutdown test is skipped on Windows and runs in Linux CI.

## API and data flow

Interactive docs are at **/docs** in development (Scalar), the spec is at `/openapi.json`, and `npm run openapi` writes `backend/openapi.json` plus a Postman collection and environment to `docs/postman/`. All routes are under `/api/v1` except health:

- **Response shape.** Successful responses are `{ "success": true, "data": … }`. Failures are `{ "success": false, "error": { "code", "message", "details?", "requestId" } }`.
- **Request headers.** Signed-in requests send `Authorization: Bearer <access token>`. State-changing requests must come from the app's origin.

| Route | Behavior |
| --- | --- |
| `POST /auth/signup`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all` | Accounts and sessions: 15-minute access token, 7-day rotating HttpOnly refresh cookie |
| `POST /auth/verify-email`, `/auth/resend-verification`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password`, `/auth/delete-account`; `GET /auth/me` | Account flows |
| `POST /auth/google` | Google sign-in (OIDC, PKCE) |
| `POST /checks` | One multipart `file` with an `Idempotency-Key`. 201 with `saved` when a record passes, else 200 with `saved: null` |
| `POST /checks/preview` | Same file plus column settings and fixes; saves nothing |
| `GET /checks?limit=20&cursor=` | Your summaries, newest first, cursor-paginated (max 50) |
| `POST /checks/evaluate` | Queues a model comparison job (202) |
| `GET /jobs/:id`, `POST /jobs/:id/retry` | Poll or requeue a job you own |
| `GET /google/status`; `POST /google/authorize`, `/google/disconnect` | Sheets permission |
| `POST /imports` | Queues an import to a new spreadsheet (202, `Idempotency-Key`) |
| `GET /gmail/status`; `POST /gmail/authorize`, `/gmail/send`, `/gmail/disconnect` | Direct Gmail sending (`Idempotency-Key` on send) |
| `GET /health`, `GET /ready` | Liveness; readiness (Mongo connected, migrated and a replica set) |

Another user's checks, jobs and connections answer 404. Rate limits answer 429 with `Retry-After`:

- auth routes: 20 failed attempts per 5 minutes per network (successful sign-ups and sign-ins never count);
- failed refreshes: 30 per 15 minutes;
- the API: 100 per minute;
- new-file checks and comparisons: a burst of 10, then one every 6 s (Recheck and fix previews only use the API limit);
- email: a burst of 5, then one every 30 s.

Counters live in process memory; see the design decisions for the Redis upgrade.

File selection sends nothing. Submitting uploads the file to Express, which decodes strict UTF-8, parses logical CSV records, applies pure rules, and returns session-only rows. React renders values as text and serializes passing rows into an in-memory download. API responses use `Cache-Control: no-store`.

## Model comparison

After adding a derived column in **Fixes**, open **Evaluate for ML** and select a prediction target. The comparison uses numeric predictors from passing rows, requires 50 eligible rows and at least 10 per class for binary classification, and excludes identifiers and columns derived from the target. You can also exclude predictors that would be unavailable at prediction time. Non-finite values and magnitudes above 1 trillion are unusable in the comparison. Repeated IDs or time-ordered dates require confirming that the random folds are appropriate.

Ridge regression uses mean absolute error. L2 logistic regression uses balanced accuracy. Both models use the same five seeded folds and fit imputation and scaling on training rows only. Results include per-fold scores and apply to this dataset and model.

The comparison runs as a background job; the page polls it until it finishes.

## Rejected record contacts

Open **Contact** on a rejected record to call or copy a valid number, or review an email draft. Add a default dial code to use local numbers in phone, mobile, or tel columns. **Send via Gmail** opens a draft for you to review and send. Drafts stay in the active tab.

Direct Gmail sending is optional; see **Google setup** above for the client, scopes and redirect URI. It needs a verified account. The grant is encrypted and stored with your account. **Disconnect Gmail** removes it and attempts revocation at Google; if revocation is unconfirmed, the UI directs you to Google account settings. Direct sending requires you to confirm both addresses. Each draft carries an `Idempotency-Key`, so a retry after a lost response cannot send twice. If delivery is unknown, check Gmail Sent before trying again.

## Rules and limits

- UTF-8 comma CSV with optional BOM, LF/CRLF, quoted commas, doubled quotes and quoted newlines. Internal blank records are rejected; a final newline is a terminator. Broken quoting is a whole-file failure.
- The first row is the header. Columns are addressed by position, so repeated names work; an empty name shows as "Column N". Up to 200 columns. Excel workbooks, other encodings, other delimiters and a first row that looks like data (an email, a date, or all numbers) are refused. A headerless file made only of free text cannot be detected.
- Maximum **1 MiB**, **5,000 data records**, and **4,096 Unicode code points per cell**, inclusive. Limits return 413; unreadable/template/UTF-8 errors return 422 without a successful run.
- Rejected rows: wrong number of cells, a value that does not match its column's type, or an exact copy of an earlier row. Blank cells are only counted unless you mark the column required. Repeated values are allowed unless you mark the column unique. Logical record numbers include the header as record 1.
- Types are text, number, date or email. A non-text type needs at least 5 non-blank values with 90% agreement; on smaller files the header words "email" and "date" set it. ID, code, SKU, postal and phone headers, and numbers with leading zeros, stay text. Cells are never rewritten.
- Dates that could be day-first or month-first block cleaned export until you choose an order under **Columns**, then select **Recheck**. Original download and import remain available.
- Email uses `^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$` as a simple shape check, without a deliverability claim.
- Downloads preserve original passing values, header order and row order. Filtering the visible rejected list does not change the export.
- Block cleaned export if a header or passing cell contains tab/CR/LF in leading whitespace, or begins with `=`, `+`, `-`, or `@` after leading whitespace. Two whole-cell exceptions pass: a signed number such as `-12.50`, and a `+` country-code phone number of 8 to 15 digits. Show the affected record/column without rewriting values. This export restriction is separate from row rejection. With zero passing rows, only the original is available.

Checks and previews stay synchronous under these limits (tens of milliseconds). Model comparison and Sheets imports run as background jobs. See `docs/DESIGN-DECISIONS.md`.

## Privacy and limitations

Mongo stores:

- accounts (email, scrypt password hash, verification state);
- hashed refresh and email tokens;
- per-account check summaries: counts and counts by error code;
- job metadata;
- idempotency records;
- encrypted Google grants.

It does not store source CSVs, filenames, cells, row emails or per-row errors. Job payloads (the rows of a queued import or comparison) are encrypted temporary files, deleted when the job succeeds and expired with it. Results disappear on refresh; the app does not persist them in localStorage or IndexedDB. Structured logs redact credentials, contact details and CSV values. Deleting an account removes everything it owns in one transaction.

Summaries saved before accounts existed (the `check_runs` collection) have no owner, so they are not shown to anyone; they are left in place untouched.

Rate-limit counters and job files are per instance, so this setup supports one app instance. See `docs/DESIGN-DECISIONS.md` for what changes with more.

Third-party UI and asset credits are in [frontend/ATTRIBUTIONS.md](frontend/ATTRIBUTIONS.md) and source comments.
