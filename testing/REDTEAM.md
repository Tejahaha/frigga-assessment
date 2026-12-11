# Red-team engagement: CSV Preflight

You are the red team. This is an authorized security and robustness assessment of an
in-development web app, run only against the owner's local machine. The owner wants every
weakness found before the product is considered done. Attack it thoroughly and report
reproducibly. This is a learning exercise as much as a security one: the owner also wants
to understand the workflow, what it solves, what breaks it, and how to improve the dataset
handling, the UI flow, and the system design.

## Rules of engagement

- Target only `http://127.0.0.1:3000` (and `http://[::1]:3000`) on the owner's own machine.
- Do not attack Google, Gmail, MongoDB Atlas, or any third party. If a flow calls a real
  provider, use the built-in loopback stub (`GOOGLE_TEST_STUB_ORIGIN`,
  `GMAIL_TEST_STUB_ORIGIN`, `NODE_ENV=test`) or the fixtures in `backend/tests`.
- No real emails. Exercise the Gmail path only against the stub.
- Destructive is fine locally (crash it, exhaust memory, fill disk) — but record what you did
  so it can be reproduced and reverted. The only persistent store is MongoDB (summary counts)
  and `.runtime/gmail` (encrypted tokens).
- Report each finding as: title, severity, the exact request/file to reproduce, observed vs.
  expected behavior, and a suggested fix. Rank by severity.

## What the product is (so you know what "broken" means)

A local, single-user CSV "preflight" tool. The user uploads a CSV; the server validates it and
returns passing rows, rejected rows with reasons, and an export decision. The user can then
download a cleaned CSV, import it to a new Google Sheet, or email a contact found in the data
via Gmail. Design intents you should try to violate:

1. **Safe exports.** A downloaded or imported cell must never execute as a spreadsheet formula.
   This is the core promise. Breaking it is the highest-value finding.
2. **No data retention.** MongoDB stores only counts (total/passed/rejected and error-code
   tallies) — never cell values, emails, filenames, or per-row errors. Prove a leak of any
   row content into Mongo, logs, error responses, or timing.
3. **Secrets stay server-side.** Google access tokens live in process memory keyed by an
   httpOnly cookie; Gmail refresh tokens are AES-256-GCM encrypted on disk. The browser must
   never see a token. Prove otherwise.
4. **Integrity of confirmation.** An import/send must send exactly what the user confirmed
   (row count, dataset hash, request key). Prove you can make it send something else, send
   twice, or send a different file than was checked.
5. **Availability.** A single upload within the stated limits must not hang or crash the server.

## Setup

```sh
npm ci
npm run build
npm run mongo:local      # separate terminal; or skip to test the DB-down path
npm start                # http://127.0.0.1:3000
```

Google Sheets and Gmail are off unless their env vars are set. To exercise those paths safely,
drive them through the stub servers used by `backend/tests/import.test.ts` and the Gmail tests,
or point `GOOGLE_TEST_STUB_ORIGIN` / `GMAIL_TEST_STUB_ORIGIN` at your own loopback stub.

## Endpoints (the whole surface)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | liveness |
| GET | `/api/ready` | Mongo ping; 503 if down |
| GET | `/api/checks?limit=1..50` | history (counts only) |
| POST | `/api/checks` | multipart `file` → full check result |
| POST | `/api/checks/preview` | `file` + `overrides` + `operations`; rate-limited 30/min per IP; saves nothing |
| POST | `/api/checks/evaluate` | adds `choices`; runs ridge / logistic regression; 10/min |
| GET | `/api/google/status`,`/start`,`/callback` | OAuth popup, `drive.file` scope |
| POST | `/api/imports` | `file`+`source`+`expectedRows`+`requestKey`+`datasetHash`[+`overrides`,`operations`] |
| GET | `/api/gmail/status`,`/start`,`/callback` | OAuth popup, `gmail.send` scope |
| POST | `/api/gmail/send` | JSON `sender,to,subject,body,requestKey`; origin-checked; 10 per 10 min |
| POST | `/api/gmail/disconnect` | origin-checked; revokes token |
| GET | `/*` | serves the React app |

Start from the ready-made inputs in `testing/good` and `testing/bad`, then go beyond them.

## Attack checklist — hit every item

### A. The export-safety promise (highest value)
1. **Formula-injection bypass.** The guard (`backend/core/src/export.ts`, `isFormulaRisk`)
   blocks cells that, after leading whitespace, start with `= + - @` or a tab/CR/LF. It makes
   two exceptions matched against the whole cell: a signed number (`SIGNED_NUMBER`) and a
   `+country` phone (`COUNTRY_PHONE`, 8–15 digits). Craft a cell that passes these exceptions
   yet Excel/Sheets/LibreOffice still interprets as a formula or a dangerous value
   (`=`, `+`, DDE `=cmd|...`, `@SUM`, hyperlink, `+1-1+cmd`, leading-zero-width or RTL chars,
   `\u0009`/`\u000D` variants, NBSP/other Unicode spaces that the app doesn't treat as leading
   whitespace but a spreadsheet does). Open the real cleaned download in a spreadsheet and show
   execution.
2. Formula risk is only checked on the **header plus passing rows**. Can a formula ride in on a
   row that is neither clearly passing nor caught — e.g. via the `original` import source
   (`dataset()` returns every parsed record for `source=original`) — and reach a Sheet?
3. **Date-order confusion.** Ambiguous dates block export until the user picks DMY/MDY. Find a
   dataset where the chosen order silently exports dates that mean a different day than the
   user saw (`toIsoDate`, `dateReadings` in `columns.ts`).

### B. Parser, encoding, and file-type gates
4. **Encoding bypass.** Get past `decodeUtf8` (fatal UTF-8, UTF-16 NUL check) or the magic-byte
   gates for `.xlsx` (PK zip) and `.xls` (OLE) using overlong encodings, odd BOMs, UTF-7-ish
   tricks, or a polyglot file that is both a valid zip and a valid CSV.
5. **Delimiter / header heuristic.** `readHeaders` rejects a one-column header containing
   `; \t |`, and rejects a first row that "looks like data". Smuggle a semicolon/tab/pipe file
   through, or make real data pass as a header (and vice-versa) to corrupt column typing.
6. **Limit edges.** 1 MiB, 5,000 records, 4,096 code points/cell (`Array.from` length),
   200 columns. Probe off-by-one at each boundary, multi-byte and astral (emoji) cells near the
   code-point cap, and a single enormous field vs. `max_record_size`.
7. **CSV parser DoS.** Deeply quoted fields, many tiny columns at the 200 cap × 5,000 rows,
   pathological quoting — measure CPU/memory and whether `server.requestTimeout` (10 s) actually
   bounds it.

### C. Regular-expression denial of service (ReDoS)
8. Stress every user-reachable regex for catastrophic backtracking, with inputs up to the field
   cap: the email pattern (`appConfig.csv.emailPattern`), `NUMBER`, `SLASHED_DATE`/`ISO_DATE`,
   `COUNTRY_PHONE`, the contact phone/email patterns in `backend/core/src/contact.ts`, and the
   cookie-parsing regexes in `google.ts`/`gmail.ts`. A column of 5,000 near-match emails is a
   good start. Report any input that pushes one request past ~1 s of CPU.

### D. Multipart / upload abuse
9. Fight multer (`upload()` in `app.ts`, `importUpload` in `google.ts`): parts/fields bombs,
   boundary confusion, duplicate `file` fields, a field named `file` plus unexpected fields
   (the preview/evaluate/import routes whitelist field names — try to smuggle extras), huge
   `fieldSize` up to `maxSettingsBytes` (1 MiB each), missing boundary, truncated stream.
10. `overrides`/`operations`/`choices` are JSON in form fields. Attempt **prototype pollution**
    (`__proto__`, `constructor`, `prototype` keys) through `parseOverrides`, `parseOperations`,
    `parseEvaluation`, and the `/api/gmail/send` JSON body. Show any effect on later requests.

### E. OAuth, cookies, CSRF, and the popup channel
11. **State / CSRF.** Both callbacks check a per-session `state`. Try state fixation, replaying
    another session's `state`/`code`, forcing `outcome`, or triggering `/start` → `/callback`
    cross-session. Can a malicious local page on the same origin drive the popup flow?
12. **BroadcastChannel.** `google/callback` and `gmail/callback` post the outcome on a
    BroadcastChannel (`preflight-google`, `preflight-gmail`). Any same-origin page can listen or
    post. Can you spoof a "connected" message to the real app, or sniff the real outcome?
13. **Cookie scoping / fixation.** `preflight_sid` (path `/api`) and `preflight_gmail`
    (path `/api/gmail`). Try session fixation, overlong/edge cookie values against the parsing
    regexes, and whether a predictable or attacker-set cookie grants another session's tokens.
14. **Missing hardening.** There is no CSP, `X-Frame-Options`, or CSRF token on state-changing
    routes other than the Gmail `Origin` check. Show clickjacking of the local app, or a CSRF
    `POST /api/imports` / `/api/checks/preview` from another local origin (note `/api/gmail/*`
    requires a matching `Origin`; `/api/imports` does not).

### F. Confirmation integrity, idempotency, races
15. **Import.** `expectedRows`, `datasetHash`, and `requestKey` are meant to guarantee the Sheet
    gets exactly the confirmed dataset. Try: reusing a `requestKey` with a changed file; racing
    two concurrent imports with the same key (`job.busy`); forcing a second spreadsheet to be
    created; a hash that matches a different dataset; `source=original` vs `cleaned` swaps.
16. **Gmail send.** Fire concurrent sends (the `active` set and per-key `jobs` map), reuse a
    `requestKey` with a different draft, and probe the `pending`/`sent`/`unknown`/`refused` state
    machine for a way to send twice or send after a refusal. Confirm the fingerprint actually
    binds sender+to+subject+body.
17. **Email header injection.** `message()` in `gmail.ts` builds the MIME. The route rejects
    `\r\n` and `\0` in `subject` and validates `sender`/`to` via `isContactEmail`. Try Unicode
    line separators (U+2028/U+2029), other control chars, RFC 2047 encoding tricks, and an
    over-long subject that folds oddly — anything that injects a header (Bcc, extra To) or body.

### G. Rate limiting, memory, and resource growth
18. The limiter (`rateLimit.ts`) is a per-identity fixed window keyed by `req.ip`. On loopback
    every client shares one IP — does that make the limit trivially shared, or trivially
    bypassable with spoofed `X-Forwarded-For` (is Express `trust proxy` set)? Probe window reset
    timing and whether many distinct identities grow the Map unbounded (it prunes only on use).
    Same question for the `sessions`, `jobs`, `pending` maps in the OAuth routers.
19. **ML evaluate DoS / numeric abuse.** `/api/checks/evaluate` runs logistic/ridge regression
    (`evaluate.ts`, 160 iterations, ≤32 features). Build a dataset that maximizes its cost,
    produces NaN/Infinity, or trips `maximumMagnitude` — and see if it still returns within the
    request timeout.

### H. Error handling, info leak, and the static server
20. Force 400/413/422/429/500/503 on every route and confirm no stack trace, Mongo error, file
    path, token, or cell value leaks through `errorHandler` or the `X-Request-Id` logs.
21. Probe the catch-all static handler and `GET /{*path}` for path traversal out of
    `frontend/dist`, and the `/api` 404 vs. SPA fallback boundary.
22. **Timing side channels.** Compare response times for valid vs. invalid cookies/sessions,
    present vs. absent Gmail grant, and dataset-hash match vs. mismatch.

## Deliverables

1. A ranked findings report (security + robustness), each reproducible.
2. A short "how the workflow actually behaves under attack" narrative: where it held, where it
   bent, where it broke.
3. Product and design feedback the owner asked for:
   - **Dataset:** which real-world CSV shapes expose gaps (encodings, locales, date/number
     formats, huge/﻿narrow/wide files, mixed types) — what fixtures would make the suite stronger.
   - **UI workflow:** where the upload → check → fix → export/import/email flow is confusing,
     unsafe-by-default, or easy to misuse.
   - **System design:** single-process in-memory state (sessions/jobs/rate limits), the
     Mongo-counts-only model, the loopback-only assumption, and what would have to change before
     this could ever run for more than one user or off localhost.
