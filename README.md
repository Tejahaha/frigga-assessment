# CSV Preflight

A React, Express and MongoDB application that checks a CSV before import. Choose a file, run the check, inspect rejected records, and download passing records when the spreadsheet formula guard permits it.

The fixed template is `name,email,department`. Passing these checks does not guarantee acceptance by another importer. All included data is fictional.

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

Open **http://127.0.0.1:3000**, then choose **Open checker**, or visit **/check** directly. Download the fictional demo or select `backend/fixtures/demo.csv`. Run check should show **100 total, 97 passed, 3 rejected**. Rejected records are 99 (missing name), 100 (email format), and 101 (duplicate of record 2). The cleaned download contains 97 unchanged data records.

Reloading clears the file, result rows and download; summary history remains in MongoDB.

## Configuration

Defaults work without an environment file. Copy `.env.example` to `.env` to override them; `npm start` reads `.env`. Keep credentials server-side and never commit `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Loopback bind address; also accepts `::1` |
| `PORT` | `3000` | HTTP port, 1–65535 |
| `MONGO_URI` | `mongodb://127.0.0.1:27017` | Project-owned MongoDB connection |
| `MONGO_DB` | `csv_preflight` | Must be `csv_preflight` or a suffixed name |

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
.github/workflows/  CI verification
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
| `POST /api/checks` | One multipart `file`; returns 201 after the summary write is acknowledged |
| `GET /api/checks?limit=20` | Newest summaries first; hard cap of 50 |
| `GET /api/health` | Process liveness |
| `GET /api/ready` | Mongo connectivity; 503 when unavailable |

File selection sends nothing. Submit uploads to Express, which decodes strict UTF-8, parses logical CSV records, applies pure rules, saves a summary, and returns session-only rows. React renders values as text and serializes passing rows into an in-memory download. The built frontend and API share one origin. API 404s remain JSON; responses use `Cache-Control: no-store`.

## Rules and limits

- UTF-8 comma CSV with optional BOM, LF/CRLF, quoted commas, doubled quotes and quoted newlines. Internal blank records are rejected; a final newline is a terminator. Broken quoting is a whole-file failure.
- Require exactly lowercase `name`, `email`, and `department`, once each, in any order, after trimming header whitespace.
- Maximum **1 MiB**, **5,000 data records**, and **4,096 Unicode code points per cell**, inclusive. Limits return 413; unreadable/template/UTF-8 errors return 422 without a successful run.
- All fields are required after trimming. Email uses `^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$` as a simple shape check, without a deliverability claim. Missing email receives only the required-field error.
- Duplicate email comparison trims and lowercases within the current file. Only a locally valid row reserves its address; the first passing row wins. Logical record numbers include the header as record 1.
- Downloads preserve original passing values, header order and row order. Filtering the visible rejected list does not change the export.
- Block the entire export if a passing cell contains tab/CR/LF in leading whitespace, or begins with `=`, `+`, `-`, or `@` after leading whitespace. Show the affected record/field without rewriting values. This export restriction is separate from row rejection. Zero passing rows means no download.

Synchronous processing is deliberate under bounded limits. A queue would need measured workload evidence to justify its complexity.

## Privacy and limitations

Mongo stores only `_id`, `createdAt`, `templateVersion`, total/passed/rejected counts, and counts by error code. It does not store source CSVs, filenames, cells, emails, hashes or per-row errors. Results disappear on refresh; the app does not persist them in localStorage or IndexedDB. Structured logs exclude uploaded content and connection strings.

This is one private instance with shared summary history, without accounts, per-user isolation or automatic retention. Public hosting would require access control, isolation and a retention policy. Network loss or lost write acknowledgement can leave an ambiguous outcome; uploads are never retried automatically. Check history before deliberately rerunning a file.

Third-party UI and asset credits are in [frontend/ATTRIBUTIONS.md](frontend/ATTRIBUTIONS.md) and source comments.
