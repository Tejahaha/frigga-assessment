# CSV Preflight

A React, Express and MongoDB application that checks a CSV before import. Choose a file, run the check, inspect rejected records, and download passing records when the spreadsheet formula guard permits it.

It works with any headered, comma-separated UTF-8 CSV: columns come from the file's header. Passing these checks does not guarantee acceptance by another importer. All included data is fictional.

## Requirements and setup

Use Node **22.20.0** and npm **10+**. Run all commands from the repository root. On Windows PowerShell, use `npm.cmd` and `npx.cmd` if script execution policy blocks `npm` or `npx`.

```sh
npm ci
npm run build
```

Start the project-owned MongoDB in one terminal:

```sh
npm run mongo:local
```

The first run downloads pinned MongoDB **7.0.24** into `.cache/mongodb`. The process binds to `127.0.0.1:27017`, keeps data in `.runtime/dev-mongo`, and fails if the port is occupied. Keep this terminal open; stop it with Ctrl+C.

In another terminal:

```sh
npm start
```

Open **http://127.0.0.1:3000**, then choose **Open checker**, or visit **/check** directly. Download the fictional demo or select `backend/fixtures/demo.csv`. Run check should show **100 total, 97 passed, 3 rejected**. Rejected records are 99 (one cell short), 100 (not an email), and 101 (exact copy of record 2). The cleaned download contains 97 unchanged data records.

Reloading clears the file, result rows and download; summary history remains in MongoDB.

## Configuration

Defaults work without an environment file. Copy `.env.example` to `.env` to override them; `npm start` reads `.env`. Keep credentials server-side and never commit `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Loopback bind address; also accepts `::1` |
| `PORT` | `3000` | HTTP port, 1–65535 |
| `MONGO_URI` | `mongodb://127.0.0.1:27017` | Project-owned MongoDB connection |
| `MONGO_DB` | `csv_preflight` | Must be `csv_preflight` or a suffixed name |

| `GOOGLE_CLIENT_ID` | unset | Optional. Enables Google Sheets import with `GOOGLE_CLIENT_SECRET` |
| `GOOGLE_CLIENT_SECRET` | unset | Optional. Server-side only; never sent to the browser |
| `GOOGLE_REDIRECT_URI` | `http://127.0.0.1:<PORT>/api/google/callback` | Must match the OAuth client exactly |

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
| Server environment variables and startup validation | `backend/src/lib/env.ts` |
| Fine-grained table, record-card and animation styles | `frontend/src/ui.css` and the relevant component stylesheet |

### Import or download (final step)

Use **Fixes** after a check to preview and apply duplicate removal, date alignment, filling blanks, or a new column calculated by multiplying two columns. Preview shows examples and affected rows, and **Undo last** rebuilds the previous working copy. Cleaned download and Sheets use that working copy. Original download retains the uploaded bytes and original Sheets import uses the uploaded rows.

After a check, the results page shows one source selector and one set of actions:

- **Cleaned CSV (recommended)** is selected after every new upload, e.g. "97 passing rows · 3 excluded." It is the same header and passing rows, in the same order, as the clean download. If no rows passed, or the formula guard blocks the export, Cleaned is unavailable, nothing is preselected, and the page asks you to choose Original yourself. It never switches source on its own.
- **Original CSV** is only used when you select it: "Includes all 100 rows, including 3 flagged rows." Its download is the exact uploaded bytes. If any cell could run as a spreadsheet formula, or the file could not be checked, the download first warns that it is not sanitized and should be imported as text.
- **Create Google Sheet** confirms the source, exact row count and that it creates a NEW spreadsheet in your Drive; for Original it also shows the flagged-row warning. It never appends to or overwrites an existing spreadsheet. Values are written with `valueInputOption=RAW`, so `00123` and `=1+1` stay text. A Sheet keeps parsed cell values, not CSV quoting or line endings. "Open Google Sheet" appears only after every row was acknowledged as written.
- **Download CSV** works without Google. **Download for Excel**, **Import into Airtable**, and **Import into Notion** download the selected CSV and show steps for finishing in that app. See the official guides for [Excel](https://support.microsoft.com/en-us/excel/keeping-leading-zeros-and-large-numbers), [Airtable](https://support.airtable.com/articles/9412806945-importing-third-party-data-into-airtable), and [Notion](https://www.notion.com/help/import-data-into-notion#csv).

If the file could not be read or exceeds a limit, direct import is unavailable and only the unchanged original can be downloaded, with a warning.

### Google OAuth setup (optional)

Without these variables the import button is disabled with an explanation and downloads keep working.

1. In [Google Cloud Console](https://console.cloud.google.com/), create or pick a project and enable the **Google Sheets API**.
2. Configure the OAuth consent screen. Add only the `https://www.googleapis.com/auth/drive.file` scope (the app can see only files it creates). While the app is in Testing, add your Google account as a test user.
3. Create an **OAuth client ID** of type **Web application**. Add the authorized redirect URI `http://127.0.0.1:3000/api/google/callback` (change the port if you changed `PORT`; set `GOOGLE_REDIRECT_URI` if you use a different one).
4. Copy `.env.example` to `.env` and fill in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. `.env` is ignored by Git; do not commit it or paste secrets into issues or logs.
5. Restart `npm start`, run a check, and choose **Create Google Sheet**. Allow pop-ups for `127.0.0.1`: consent opens in a pop-up so the checked file stays in your tab.

How tokens and uploads are handled: the code exchange and all Google API calls happen on the server. The access token stays in server memory, keyed by an httpOnly `SameSite=Lax` cookie; it is never sent to the browser, written to MongoDB, or logged, and it is forgotten when the server restarts. No refresh token is requested. The uploaded bytes stay in the browser tab for the active run and are re-sent with the import request; the server rebuilds the dataset with the same parser and refuses if the row count differs from what you confirmed. If the page reloads during sign-in, the upload is gone and the page asks you to upload it again. Each confirmed import has a key: repeat clicks cannot create a second spreadsheet, and if the spreadsheet was created but the write failed, **Retry import** writes into that same spreadsheet.

`npm run test:import` verifies this path in a real browser against the built app, real MongoDB, and a local stub that plays Google (consent, token, Sheets API). It does not call Google; verify a live import yourself after setting up credentials.

For optional Vite development, keep the API running and use:

```sh
npx vite --config frontend/vite.config.js --configLoader native
```

Vite proxies `/api` to port 3000. `npm run dev` builds and starts the combined application.

## Project structure

```text
frontend/
  src/              React landing page, checker, results and UI components
  public/demo.csv   Fictional downloadable demo
  ATTRIBUTIONS.md   Third-party sources and license notices
backend/
  src/              Express API, Mongo repository and server entry point
  core/src/         Pure CSV parsing, rules, types and export serialization
  fixtures/         Synthetic CSVs and independent expected results
  tests/            Unit, startup, HTTP and real Mongo integration tests
  scripts/          Test runners, local Mongo, browser checks and measurements
  openapi.yaml      API contract
shared/
  app.config.ts     Non-secret limits, type rules and routes used by frontend and backend
.github/workflows/  CI verification
AGENTS.md           Contributor and coding-agent guide
```

The frontend imports shared types and the browser-safe CSV serializer from `backend/core`. It does not import the Mongo repository or receive database credentials.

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

Then run:

```sh
npm run verify
```

The gate runs lint, type checking, unit tests, real Mongo integration/startup tests, the production build, browser E2E, UI checks, headline and WebGL checks, smoke, and measurements. Individual commands:

```sh
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration
npm run build
npm run test:e2e
npm run test:import
npm run test:ui
npm run test:hero
npm run test:ghost
npm run smoke
npm run measure
```

Tests start their own real MongoDB processes with disposable test-named databases and project-local runtime directories. They do not use a development database. Browser checks exercise the built app, verify 100/97/3 and downloaded values, inspect persisted summary fields, test reload/restart, and induce an isolated Mongo outage and recovery. `smoke` runs the same critical E2E suite. The POSIX signal-shutdown test is explicitly skipped on Windows and exercised by Linux CI.

Generated logs, screenshots, traces and measurements go under ignored `evidence/`; exact gate results are in `evidence/final-gate.json`. `.cache/` holds downloaded tools, and `.runtime/` holds generated test compilation and local databases. None belongs in Git.

`npm run fixtures` regenerates synthetic fixtures. `npm run measure` records one local HTTP timing sample each for 100, 1,000 and 5,000 records; these are not production capacity guarantees. CI uses Node 22.20.0 and MongoDB 7.0.24 from the pinned Docker image.

## API and data flow

See [the OpenAPI contract](backend/openapi.yaml) for request and response schemas.

| Route | Behavior |
| --- | --- |
| `POST /api/checks` | One multipart `file`. Returns 201 with `saved` when at least one record passes, or 200 with `saved: null` when none pass. |
| `POST /api/checks/preview` | Same file plus optional column settings; saves nothing |
| `GET /api/checks?limit=20` | Newest summaries first; hard cap of 50 |
| `GET /api/health` | Process liveness |
| `GET /api/ready` | Mongo connectivity; 503 when unavailable |
| `GET /api/google/status` | Whether import is configured and this session is connected |
| `GET /api/google/start`, `/api/google/callback` | OAuth pop-up flow, `drive.file` scope |
| `POST /api/imports` | Create a new spreadsheet from `cleaned` or `original` and write all rows (RAW) |

File selection sends nothing. Submit uploads to Express, which decodes strict UTF-8, parses logical CSV records, applies pure rules, and returns session-only rows. An initial check saves a summary if at least one row passes. React renders values as text and serializes passing rows into an in-memory download. The built frontend and API share one origin. API 404s remain JSON; responses use `Cache-Control: no-store`.

## Model comparison

After adding a derived column in **Fixes**, open **Evaluate for ML** and select a prediction target. The comparison uses numeric predictors from passing rows, requires 50 eligible rows and at least 10 per class for binary classification, and excludes identifiers and columns derived from the target. You can also exclude predictors that would be unavailable at prediction time. Non-finite values and magnitudes above 1 trillion are unusable in the comparison. Repeated IDs or time-ordered dates require confirming that the random folds are appropriate.

Ridge regression uses mean absolute error. L2 logistic regression uses balanced accuracy. Both models use the same five seeded folds and fit imputation and scaling on training rows only. Results include per-fold scores and apply to this dataset and model.

## Rejected record contacts

Open **Contact** on a rejected record to call or copy a valid number, or review an email draft. Add a default dial code to use local numbers in phone, mobile, or tel columns. **Send via Gmail** opens a draft for you to review and send. Drafts stay in the active tab.

Direct Gmail sending is optional. In Google Cloud, enable the [Gmail API](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send), create a web OAuth client for Gmail, and configure the consent screen for `openid`, `email`, and `https://www.googleapis.com/auth/gmail.send`. Add your account as a test user while the app is in Testing. Register `http://127.0.0.1:3000/api/gmail/callback` as the authorized redirect URI, adjusting the port to match the app. Use a separate Google Cloud project if revoking the Gmail grant must be independent of your Sheets grant.

In your local `.env`, set `GMAIL_SEND_ENABLED=true`, the Gmail OAuth client ID and secret, and a 32-byte random key encoded as base64 or base64url for `GMAIL_TOKEN_KEY`. Restart and use the same loopback origin as the redirect configuration. The refresh grant is encrypted in `.runtime/gmail/` and bound to the browser's httpOnly cookie. **Disconnect Gmail** removes that local grant and attempts revocation at Google. If revocation is unconfirmed, the UI directs you to Google account settings. Direct sending requires you to confirm both addresses. If delivery is unknown, check Gmail Sent before trying again.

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

Synchronous processing is deliberate under bounded limits. A queue would need measured workload evidence to justify its complexity.

## Privacy and limitations

Mongo stores only `_id`, `createdAt`, `templateVersion`, total/passed/rejected counts, and counts by error code. It does not store source CSVs, filenames, cells, emails, hashes or per-row errors. Results disappear on refresh; the app does not persist them in localStorage or IndexedDB. Structured logs exclude uploaded content and connection strings.

This is one private instance with shared summary history, without accounts, per-user isolation or automatic retention. Public hosting would require access control, isolation and a retention policy. Network loss or lost write acknowledgement can leave an ambiguous outcome; uploads are never retried automatically. Check history before deliberately rerunning a file.

Third-party UI and asset credits are in [frontend/ATTRIBUTIONS.md](frontend/ATTRIBUTIONS.md) and source comments.
