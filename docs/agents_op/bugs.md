# AnyCSV defect investigation — 2026-12-12

> Historical investigation: the test suites, runners and fixtures referenced below were later removed at the project owner's request. These command results describe the earlier checkout, not the current verification setup.

## Continued investigation - 12 December 2026

This section records a new investigation after the two CSV fixes. Read this section before the older findings below. I read AGENTS.md, this report, the README local setup and browser instructions, and the relevant runners before testing. I did not modify application code, existing tests, dependencies, or configuration files. Existing working-tree edits were left in place. All probe accounts, addresses, files, tokens, and messages were synthetic. Database work used repository-created disposable MongoDB 7.0.24 services and csv_preflight_test_* databases. Google and Gmail behavior used the local stub; no real message or import was sent. MONGO_TEST_URI was not set. The development server and its database were not intentionally used or stopped.

### Commands, complete output, and results

Evidence for this investigation is under evidence/investigation-20261212/. This directory is ignored by Git, so retain or copy it when sharing this report. verify.log contains the outer gate output. verify-full-output.log also includes the complete child-task output; the individual final-*.log files and final-gate.json were copied before later runs could replace them. No output was truncated in these saved logs.

I ran npm.cmd run verify in PowerShell with both output streams captured by Tee-Object. It exited 1 after the frontend tests. Lint and typecheck passed. The unit suite passed 48 tests in five files. Frontend tests had 22 passes and one failure in six files. No integration or browser result is claimed from the gate itself.

After the gate stopped, I ran the six requested tasks separately. The capture harness invoked Node with the installed npm CLI and run <task>, the same npm task entry points used by npm.cmd. It saved both output streams to the following files and continued after failures. results.json and clean-results.json record exit codes and timings. The first harness incorrectly supplied empty error-reporting URLs; the corrected harness removed optional service settings instead. It also removed external mail credentials, Google credentials and MONGO_TEST_URI so repository fixtures supplied their own local settings. No .env file was loaded by these runners.

| Requested command | Observed result | Full output |
| --- | --- | --- |
| npm.cmd run test:integration | First attempt: 41 passed, one failed, one skipped because of the launcher's empty URL settings. Corrected environment: 42 passed, one skipped in nine files; exit 0. | test-integration.log; test-integration-clean.log |
| npm.cmd run build | Passed, exit 0. Dependency comment warnings did not stop the build. | build.log |
| npm.cmd run test:e2e | First attempt failed during startup/cleanup because of the empty URL settings. Corrected environment passed, exit 0. | test-e2e.log; test-e2e-clean.log |
| npm.cmd run test:import | First attempt could not start because of the empty URL settings. Corrected standard runner reached the checker, then timed out on a disabled Create Google Sheet button; exit 1. An isolated copy using fresh ports later passed all its assertions; this does not change the standard runner's failed result. | test-import.log; test-import-clean.log; import-isolated-browser-cache.log |
| npm.cmd run test:ui | First attempt could not start because of the empty URL settings. Corrected environment passed, exit 0. | test-ui.log; test-ui-clean.log |
| npm.cmd run measure | Passed, exit 0. Synthetic uploads of 100, 1,000 and 5,000 rows each returned 201 and all rows passed. One local HTTP sample per size took 41, 44 and 78 ms respectively; these are observations, not a performance guarantee. | measure.log; performance.json |

The integration skip is the documented POSIX shutdown test on Windows. The repository's runners created the disposable Mongo services automatically; there was no need to connect to or start a development database. The browser suites used the already-installed Chromium under .cache/playwright. No browser or dependency download was needed.

### Confirmed product bug: a delayed refresh can undo sign-out

> Fixed on 13 December 2026 in `frontend/src/shared/api/client.ts`. A refresh result is dropped if the session changed while it was pending, and sign-out waits for a running refresh. The investigation below describes the code before the fix.

**Priority and impact:** Medium. A user can sign out and then have the old account reappear when an earlier refresh finishes. In a controlled HTTP reproduction, the restored access token was accepted by a protected endpoint even though logout had returned success and the refresh-token records had been removed. This is a same-session race, not evidence that one account can read another account's data. The access-token lifetime is currently 15 minutes; I did not wait through expiry or demonstrate a browser exploit.

**First repository stack frame:** frontend/src/api/races.test.tsx:35, where the test expects the last session update to be signed out but receives synthetic-user. Tracing the caller leads to frontend/src/api/client.ts:55, where refreshSession applies the response with setSession(session). The real sign-out path is frontend/src/auth/AuthContext.tsx:36-39: it posts logout and clears the local session.

**Smallest reproduction:** Start with one synthetic session. Hold the refresh response, clear the session, then release a successful response containing the earlier session. The session listener receives signedOut followed by signedIn. The existing targeted test reproduces this without any network or database.

**Exact targeted command:** npm.cmd run test:frontend -- frontend/src/api/races.test.tsx -t 'signing out while refresh is pending'. Result: one failure, one test filtered out; exit 1. Full output: signout-race.log. PowerShell also formats native stderr as a NativeCommandError; the underlying failure is the assertion above, not a shell execution failure.

**Stronger local reproduction:** node evidence/investigation-20261212/signout-http-probe.mjs. This probe runs the current TypeScript client source, transpiled without changing it, against the real application and a disposable replica set. It signs in a synthetic account, obtains but holds a successful refresh response, logs out with the original cookie, clears the client session, then releases the held response. Logout returns 200, the client reports signedOut then signedIn, and /api/v1/auth/me accepts the restored token. The database contains zero refresh tokens afterwards. It deletes its disposable database and stops its server and Mongo service. Result: exit 0, meaning the expected defect was reproduced; see signout-http-probe.log and the probe source. This is an HTTP/client-module reproduction, not a full browser logout reproduction.

**Likely cause:** refreshSession has no session revision or cancellation check before applying a late result. Ordinary logout revokes the refresh-token family but does not bump the user's access-token version; the auth middleware therefore still accepts an otherwise valid access token. Removing the refresh-token records does not prevent the browser module from restoring its old in-memory token.

**Fix approach:** Track the session revision at refresh start. Sign-out and account changes must invalidate older work. Before applying a refresh result, check that it still belongs to the current session; return no session for discarded work so callers cannot retry with it. Review late failures as well, so an old failed refresh cannot clear a newer login. Decide separately whether ordinary logout should also revoke already-issued access tokens.

**Regression test:** Keep the existing failing race test. Add the real-API sequence with a held refresh and successful logout, and a test proving that an old response cannot replace a different account's newer login. No fix or test change was made in this investigation.

### Test-runner defect: cleanup can hide the actual startup failure

**Evidence and first repository frame:** The initial E2E output ends at .runtime/compiled/backend/scripts/e2e.js:45 with Owned API process did not terminate within 3 seconds. The source is the stop function in backend/scripts/e2e.ts. initial-e2e-server.log shows that the child had already exited after rejecting the two empty URL settings.

**Smallest reproduction:** Spawn a child that exits successfully, wait for its exit, then attach a new exit listener and call kill. There is no second exit event and kill returns false. This sequence is included in node evidence/investigation-20261212/minimal-probes.mjs; its output is in minimal-probes.log.

**Impact and cause:** Cleanup waits for an event that has already happened and throws a timeout, masking the earlier startup error. This affects test reliability and diagnosis; it is not evidence that a running application fails to shut down.

**Fix approach and regression test:** Check exitCode and signalCode before waiting, handle an already-exited child, and preserve the original failure if cleanup also fails. Add a runner test for a child that exits before cleanup starts. No runner was changed.

### Environment and setup failures, kept separate from product bugs

**Empty optional URLs introduced by this investigation:** The first capture harness set SENTRY_DSN and SENTRY_FRONTEND_DSN to empty strings to disable external error reporting. The configuration schema treats a supplied empty string as an invalid URL. The integration failure's first repository frame was waitFor in backend/tests/integration/startup.test.ts:25, called at line 80; child output said Invalid environment: check SENTRY_DSN, SENTRY_FRONTEND_DSN. Import failed at startApp in the compiled import runner, and UI failed at backend/scripts/ui-smoke.mjs:38. initial-import-server.log and initial-ui-server.log show the same actual cause. These were launcher mistakes, not confirmed application defects. Removing the settings entirely fixed startup. minimal-probes.mjs confirms that empty values fail and absent values pass. A future capture harness should omit unused optional settings and validate its child environment before running the suites.

**Browser cache in the isolated diagnostic copy:** The first command node evidence/investigation-20261212/import-isolated.mjs failed at its browser launch because Playwright looked in the user's default cache. Its static import loaded Playwright before the in-file environment assignment. Full output is in import-isolated.log. I then ran these PowerShell commands:

    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD '.cache/playwright'
    node evidence/investigation-20261212/import-isolated.mjs

That run passed and is captured in import-isolated-browser-cache.log. This was a diagnostic-script setup failure, not an application failure. The normal repository runner already sets the correct cache path. The diagnostic copy changed only its local import locations, service environment, and the two application ports; its workflow assertions were retained. No application or repository runner file was edited.

**Native browser-test warnings:** jsdom reported missing scrollTo and canvas implementations during frontend tests. They are environment limitations and did not cause the sign-out assertion. No new dependency was installed to suppress them.

**Sandbox/process inspection:** A read-only Get-CimInstance query was denied in the sandbox and was retried with approval. The later port inspection did not identify a listener on 3191, 3192 or 3193 at that time. No unrelated process was terminated. This does not establish what owned a port at the earlier failure time.

### Import failure: reproduced in the suite, underlying cause still unverified

**Failure and first repository frame:** In the corrected standard runner, confirmImport timed out at .runtime/compiled/backend/scripts/import-e2e.js:145, called at line 166. The corresponding source is confirmImport in backend/scripts/import-e2e.ts, invoked for the first canceled-consent scenario. The Create Google Sheet button stayed disabled for 30 seconds. import-clean-failure.png visibly says Verify your email to create a Sheet. The check and cleaned download had already succeeded. Full output and server log are test-import-clean.log and import-clean-server.log.

**Trace and smallest control:** frontend/src/ImportPanel.tsx disables that button for an unverified account. The browser helper in backend/scripts/mongo.ts is supposed to mark the newly created disposable account verified before login, but does not assert that its direct update matched a user. I ran node evidence/investigation-20261212/verified-import-probe.mjs with one data row and an isolated app. The stored account and login response both reported verified, and the import button was enabled. See verified-import-probe.json, verified-import-probe.log and verified-import-probe.png. Its unused Google endpoint is loopback and it does not submit an import or make a provider request.

**Additional evidence:** The copied import runner with fresh available application ports passed the full workflow, including the 97-row cleaned import, 100-row original import, exact original bytes, retry into the same sheet, fix replay, the local Gmail stub, and model comparison. See import-isolated-browser-cache.log and isolated-import-results.json. Browser pageErrors was empty. That passing diagnostic does not erase the standard command's failure.

**Assessment, impact and likely cause:** The account precondition differed between the failing suite and the smaller control. A fixed-port collision or test-account setup mismatch is a possibility, but neither was proven. There is insufficient evidence to call verification gating a product bug: the button should be disabled for an unverified account. The direct impact demonstrated here is blocked import-suite coverage.

**Fix approach and regression test:** Assert the helper's update matched exactly one account and assert that the login response reports verified. Prefer available ports, verify that the server answering health checks is the child just started, and fail immediately if that child exits. Add a runner regression where a requested port is occupied and confirm the suite refuses to use the existing server. Do not remove the product's verification guard to make the suite pass.

### Rechecked fixes, passing coverage, and remaining limits

node evidence/investigation-20261212/minimal-probes.mjs passed against the newly built code. The original duplicate example now removes record 2, keeps the valid record 3, and reports one passing row. The quoted semicolon example returns the expected two headers and two passing rows. These two original defects remain fixed in this working tree.

The clean built-app suite passed demo counts, exact downloaded values, summary-only persistence, restart, malformed and blocked files, stale responses, database outage/recovery, independent history and keyboard interactions. browser-results.json records its observations. The UI suite passed at widths 1440, 1024, 768, 390 and 320 with no horizontal overflow or page errors; it also checked dark mode, reduced motion and outage/recovery. ui-observations.json records measured positions, including a counts top of about 318 pixels in the 390-pixel viewport. Screenshots and a trace remain under evidence/ui/02-pass/.

The main gate is still red because of the confirmed sign-out race. The standard import command also remains recorded as failed despite the passing isolated diagnostic. Live Google and SMTP delivery, production configuration, a full-browser sign-out-race reproduction, exhaustive accessibility, zoom/landscape combinations, and 5,000-row browser rendering were not established by this follow-up. The measurement task exercises HTTP and persistence, not browser rendering. Separate hero/ghost suites and the audit command did not run because the gate stopped; no result is claimed for them. No application fix is claimed from this investigation.

---

## Fix update - 12 December 2026

Both bugs below have now been fixed in the application code. The original investigation is kept below as a record of what was wrong. Its statements about unchanged code and blocked browser checks describe that earlier investigation, not this follow-up.

### Keeping the valid row when removing duplicates

Previously, the app kept whichever matching row appeared first. If that row had a bad date, it could keep the bad row and delete a later row that passed every check.

Duplicate removal now asks the existing checker which rows pass before choosing what to keep. For each repeated value, it keeps the passing row. If none passes, it keeps the first occurrence so the user can still repair it. Rows stay in their original order. Blank values and rows with the wrong number of cells are left alone. This rule also applies when comparing complete rows.

The change is in backend/core/src/operations.ts. The new tests check that the valid row survives, the cleaned download contains the expected unchanged cells, and the original input bytes are unchanged. They also check email matching regardless of letter case, several invalid matches, blank values, rows with missing cells, complete-row duplicates, and replaying without the fix.

### Reading semicolon files with quoted commas

Previously, a comma anywhere in the first line made the app assume the file used commas between columns. A heading such as "Name, full" therefore confused it, even when semicolons separated the actual columns.

The app now counts separators only outside quoted headings. It understands doubled quotation marks inside a heading and continues across a line break when that break belongs inside a quoted heading. It still prefers commas when actual comma separators are present.

The change is in backend/core/src/read.ts. The new tests check the reported semicolon file, quoted commas, quotation marks inside headings, headings containing line breaks, the conversion notice, and cleaned output. A comma-separated control with a quoted semicolon also passes.

### How the fixes were checked

New checks were added to backend/tests/unit/core.test.ts. Existing assertions were not weakened or removed. I also executed the original production code in temporary separate files: it still removed the only passing row and rejected the semicolon example. Those temporary files were removed afterwards.

- npm.cmd run test:unit: passed, 45 tests across four files.
- npm.cmd run build: passed. The build printed warnings about comments in a dependency.
- npm.cmd run typecheck: passed.
- npx.cmd eslint backend/core/src/operations.ts backend/core/src/read.ts backend/tests/unit/core.test.ts: passed.
- npm.cmd run test:e2e: passed against the built app and a real disposable Mongo replica set. It checked the demo, unchanged download values, stored summaries, restart, bad CSV, export blocking, stale responses, database outage, and desktop/mobile flows.
- npm.cmd run test:frontend: 22 tests passed and one failed. The failure concerns a pending session refresh restoring a signed-out user, outside these CSV changes. It remains unresolved by this work.
- npm.cmd run lint: failed on four unnecessary quotation-mark escapes in the existing backend/tests/unit/boundaries.test.ts file. That file was not changed by this fix.

The exact two bug examples are covered by core tests. The general browser suite passed, but no new browser scenario was added specifically for either example. No dependency was added.

---

Scope: local checkout on `main`, synthetic data only. No production account, external user, or customer data was used. This is a partial product audit: the local execution sandbox denied writes needed by the browser and integration runners, so their flows remain unverified. The two findings below were reproduced by executing the built CSV core directly and traced to the corresponding TypeScript source. No application code was changed.

## Confirmed bugs

### 1. High — Remove duplicates can delete the only passing row

- **Location:** Fixes on `/check`; `POST /api/v1/checks/preview`; `backend/core/src/operations.ts`, `replay()` `remove_duplicates` branch (the `seen` set and row filter). `backend/core/src/index.ts`, `checkRecord()`/`checkUnique()` provides the contrasting rule that rejected rows do not reserve unique values.
- **Preconditions:** A column is marked unique. An earlier record has a defect in another column; a later record uses the same unique value and is otherwise valid.
- **Reproduction:** Use `email,date\na@example.test,bad\na@example.test,2026-12-12\n`, override `[{"position":1,"unique":true}]`, then preview/apply `[{"kind":"remove_duplicates","position":1}]`.
- **Expected:** The passing record remains, or the fix clearly refuses to remove it. The original check has one passing and one rejected record.
- **Actual:** `inspect` returns `{total:2,passed:1,rejected:1}`. `replay` removes record 3 and returns `{total:1,passed:0,rejected:1}`. The only passing record is lost from the working copy and cleaned export becomes unavailable.
- **Evidence:** Direct Node execution against `dist/backend/core/src` printed `before {"total":2,"passed":1,"rejected":1}` and `after {"counts":{"total":1,"passed":0,"rejected":1},"removed":[3]...}`. The source puts every first unique value into `seen` before checking whether that row passes other validation. The checker itself reserves unique values only for otherwise valid rows.
- **Impact:** A one-click fix can silently exclude valid data. Undo can restore the prior working copy, but a user who exports after applying the fix loses that record.
- **Cause (verified):** `remove_duplicates` chooses the first value from all equal-width rows; it does not account for validation failures before choosing the row to retain.
- **Smallest fix to consider:** Select the retained row using the same passing-row eligibility as validation, then remove later duplicates. Define behavior for two invalid rows sharing a value, and preserve stable record order. Check both column-based and whole-row removal for the same pattern.
- **Regression test:** In `backend/tests/unit/core.test.ts`, assert the above input retains record 3 after column-based removal and still has one passing row. Add an API preview integration assertion once Mongo-backed tests are available.
- **Confidence:** High for the pure fix behavior; browser presentation was not exercised.

### 2. Medium — Valid semicolon CSV with a comma in a quoted header is rejected

- **Location:** File checking on `/check`; `POST /api/v1/checks`; `backend/core/src/read.ts`, `pickDelimiter()` and `parseText()`.
- **Preconditions:** A semicolon-delimited UTF-8 file has a quoted header cell containing a comma.
- **Reproduction:** Check the bytes `"Name, full";Note\nAlice;ok\nBob;fine\n`.
- **Expected:** Two columns (`Name, full`, `Note`), two passing records, and the existing semicolon conversion notice.
- **Actual:** `inspect` throws `AppError` with status 422 and code `CSV_SYNTAX`: `Line 1 has text right after a closing quote ("abc"x). Put a comma after the quote...` The file is valid semicolon CSV; the message asks the user to change valid input.
- **Evidence:** Direct Node execution produced the error above, with the first repository frame at `read.ts` `explainParseError()` (compiled `read.js:94`). A control case with unquoted `Name;Note` parsed into two columns and two passing rows. `pickDelimiter()` tests `firstLine.includes(",")`, including commas inside quotes, before counting semicolons.
- **Impact:** Some valid exports from semicolon-locale tools cannot be checked, fixed, or cleaned.
- **Cause (verified):** The delimiter heuristic treats a comma inside a quoted first-line field as a separator.
- **Smallest fix to consider:** Count candidate delimiters outside quoted fields in the first logical header record, handling escaped quotes, before choosing the delimiter. Preserve the unchanged original download.
- **Regression test:** Add the quoted-header case to `backend/tests/unit/core.test.ts` and assert headers, counts, notice, and cleaned CSV. Include a comma-delimited control whose header contains a quoted semicolon.
- **Confidence:** High for the core/API input path; the browser was not exercised.

## Checked without finding a defect

- `npm.cmd run test:unit`: 3 files, 38 tests passed.
- `npm.cmd run test:frontend`: 4 files, 18 tests passed. jsdom printed unsupported `scrollTo`/canvas messages; these are test-environment limitations, not established product defects.
- `npm.cmd run lint` and `npm.cmd run typecheck`: passed.
- Direct core probes: 200 columns and 5,000 records passed; 201 columns returned `COLUMN_LIMIT` 413; 5,001 records returned `RECORD_LIMIT` 413. These probes did not exercise rendering or HTTP upload limits.
- Read `AGENTS.md`, `README.md`, `docs/DESIGN-DECISIONS.md`, `shared/app.config.ts`, `backend/openapi.components.yaml`, `backend/src/modules/docs/openapi.ts`, `backend/tests/contract.ts`, core parser/fix/export code, API client, configuration, relevant unit tests, and the test runner. Inspected `.env.example` variable **names only**; no secret values were printed.

## Unverified areas and execution limitation

The following workflows were **not verified**: landing/navigation/responsive/accessibility, sign-up/login/recovery/OAuth/session/account deletion, browser upload and result controls, preview races and undo UI, HTTP API and Mongo persistence, Google Sheets/Gmail local stub, downloads in a browser, outage/recovery, 200-column UI, narrow/zoom/landscape layouts, and 5,000-record browser handling. Source review and passing tests do not establish these flows work.

`npm.cmd run verify` stopped before lint because the sandbox returned `EPERM` while opening `evidence/final-lint.log`. `npm.cmd run test:e2e` stopped during TypeScript compilation because the sandbox returned `EPERM` for `.runtime/compiled/...`. An escalated runner request failed to create a process (`helper_unknown_error: setup refresh had errors`); no browser or integration suite ran. These are execution limitations, not product bugs. The same write restriction prevented starting the supported disposable Mongo/app stack. No database was altered.

## Exact commands and probes run

- `Get-Location; git status --short --branch; rg --files ...` — checkout identified as `main`; `rg` unavailable.
- PowerShell `Get-Content`/`Get-ChildItem` reads of the documentation and files listed above.
- `node --version` → `v22.20.0`; `npm.cmd --version` → `10.9.3`.
- `npm.cmd run verify` → blocked by evidence-log `EPERM`.
- `npm.cmd run test:unit` → 38 passed.
- `npm.cmd run test:frontend` → 18 passed.
- `npm.cmd run lint` → passed.
- `npm.cmd run typecheck` → passed.
- `npm.cmd run test:e2e` → blocked by compilation `EPERM`.
- PowerShell here-strings piped to `node --input-type=module`, importing `dist/backend/core/src/index.js` and `operations.js`, for the two reproductions and the four limit boundaries. These commands used in-memory synthetic strings and did not write files.

## Follow-up verification once the local runner can write artifacts

Run `npm.cmd run test:integration`, `npm.cmd run build`, `npm.cmd run test:e2e`, `npm.cmd run test:import`, `npm.cmd run test:ui`, and `npm.cmd run measure` using the documented disposable test services. Then exercise the built app with synthetic fixtures for malformed/empty/formula/ambiguous-date CSV, long values and filenames, account and recovery routes, rapid fix actions, source-specific downloads, Sheets stub consent/import, keyboard focus, reduced motion, responsive widths and zoom. Record request/response evidence and measured geometry before calling any additional issue confirmed.
