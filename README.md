# AnyCSV

AnyCSV has two independent applications. Run npm commands from `backend/` or `frontend/`; there is no root npm workspace.

## Start the backend

```powershell
cd backend
npm ci
npm run dev
```

Copy `backend/.env.example` to `backend/.env`, then set `MONGO_URI` for a MongoDB replica set. The backend dev and start scripts load `.env` relative to `backend/`. The API listens on http://127.0.0.1:3000 by default. A replica set is required for transactions and `/ready`. In development, without `SMTP_URL`, account verification mail is printed in the backend terminal; open its one-use link after signing up. See [backend/README.md](backend/README.md).

## Start the frontend in a second terminal

```powershell
cd frontend
npm ci
npm run dev
```

Open http://127.0.0.1:5173. Vite proxies `/api` to http://127.0.0.1:3000 by default; `frontend/.env.local` can set `VITE_API_PROXY_TARGET`. For this two-process setup, set `APP_ORIGIN=http://127.0.0.1:5173` and `FRONTEND_ORIGIN=http://127.0.0.1:5173` in `backend/.env`. See [frontend/README.md](frontend/README.md) and [local troubleshooting](docs/troubleshooting.md).

Use Node 22.20.0 or later in the Node 22 series and npm 10+. On PowerShell, npm.cmd can be used in place of npm.

## Build and verify separately

Run npm run verify inside each folder. Backend verification runs lint, typecheck, formatting and the backend build. Frontend verification runs lint, typecheck and the Vite build. Neither command connects to Atlas. Automated tests and fixtures are not bundled.

For production, run npm run build and npm start inside backend. Build frontend separately and serve frontend/dist with a static host. The static host must rewrite app routes to index.html and reverse-proxy /api to the backend. Set backend APP_ORIGIN and FRONTEND_ORIGIN to that public browser origin. Vite preview can be used to inspect the frontend build locally; it is not the production API server.

## Folder boundaries

- backend/src handles HTTP, auth, Atlas and integrations; backend/core/src owns authoritative CSV validation.
- frontend/src/api/contracts holds local request paths, form validation and display policy.
- frontend/src/csv holds local response types, download formatting, formula checks and contact extraction.
- Neither application imports files from the other folder. API changes must keep the browser contracts compatible with backend/openapi.json.

## API and data flow

Interactive docs are at **/docs** in development (Scalar), the spec is at `/openapi.json`, and `npm run openapi` inside `backend/` writes `backend/openapi.json` plus a Postman collection and environment to `backend/docs/postman/`. All routes are under `/api/v1` except health:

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

Direct Gmail sending is optional; see the [Google settings in backend/.env.example](backend/.env.example) for separate clients, scopes and callback paths. It needs a verified account. The grant is encrypted and stored with your account. **Disconnect Gmail** removes it and attempts revocation at Google; if revocation is unconfirmed, the UI directs you to Google account settings. Direct sending requires you to confirm both addresses. Each draft carries an `Idempotency-Key`, so a retry after a lost response cannot send twice. If delivery is unknown, check Gmail Sent before trying again.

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
