# AnyCSV / CSV Preflight test investigation

Date: 2026-12-12. Subject: the local `frigga-csv` working tree on `main`.

## Outcome and scope

This testing pass added 16 focused test cases using existing Vitest, Testing Library, Supertest, CSV serializers and disposable-Mongo helpers. Twelve cases executed: eleven passed and one revealed a session race. Four new integration cases are written and typechecked but have not executed. Application behavior, dependencies, request schemas and API contracts were not changed by this testing pass.

Final executed suite results: **48 unit tests passed; 22 frontend tests passed and 1 frontend regression failed.** Lint, typecheck and `git diff --check` passed. Mongo integration, production build, built-app browser workflows and HTTP performance measurement could not execute because of local artifact-write/process-launch restrictions. This is a partial verification report, not a certification that the app is safe.

Only synthetic CSV/account/token strings and repository fixtures were used. No environment secrets, browser profiles, production service, live Google account, development Mongo database or customer data were accessed. No network provider request was intentionally made. The integration additions use the project helper's disposable `csv_preflight_test_*` database names and local replica-set setup.

## Inspection before editing

Read `AGENTS.md`, `README.md`, root `package.json`, `docs/DESIGN-DECISIONS.md`, `backend/tests/README.md`, `backend/tests/contract.ts`, the request schemas in `shared/schemas.ts`, shared policy in `shared/app.config.ts`, response components in `backend/openapi.components.yaml`, and the OpenAPI builder. Inspected the unit, checker, story, API-client and auth-page test inventory; read the core unit tests and relevant security, checks, ownership, jobs, auth and provider integration tests. Read relevant core parsing/fix/export code, API-client session/polling code, column controls, template matching, job repository, crypto, Mongo setup and test runners. Reviewed browser runners and measurement methodology rather than assuming their names proved coverage.

`git status --short --branch` initially showed `main...origin/main`, no tracked changes and only untracked `docs/agents/`. `git diff` initially had no tracked changes. Thus the initial coverage assessment came from the actual working tree, not a committed-code index. `rg` was unavailable; subsequent discovery used PowerShell file listings and `Select-String`.

The high-risk gaps selected before edits were: accepted maximum column width; combined maximum row/column load under the byte cap; cell/order preservation across fixes and rejected export; retry-body/idempotency preservation; pending refresh versus sign-out; accessible pending/focus states; encrypted job files at rest and their job/direction binding; concurrent identical HTTP requests; and an accepted 200-column HTTP request paired with 201-column rejection.

Existing tests already address many other requested areas: CSV malformed/empty/encoding/date/formula cases, original byte and logical-row boundaries, deterministic evaluation, auth token rotation/reuse/expiry, account deletion, ownership, count-only persistence, rate limits, lost acknowledgements, provider scopes/state/PKCE/RAW writes, import retries and worker recovery. Their presence was treated as coverage inventory, not as an executed result for the blocked integration suite.

During this pass, independent changes appeared in `README.md`, `backend/core/src/operations.ts`, `backend/core/src/read.ts`, `backend/src/README.md`, `backend/tests/unit/core.test.ts`, `docs/DESIGN-DECISIONS.md`, and untracked `.github/` content. They were left untouched. The final unit count includes three independently added core tests for passing-row duplicate retention and quoted delimiter detection. Those three passed in the final working tree; this testing pass does not claim to have implemented those fixes. The existing `docs/agents/security.md` and `bugs.md` were also left untouched.

## Tests implemented in this pass

| File | Cases and assertions | Execution |
| --- | --- | --- |
| `backend/tests/unit/boundaries.test.ts` | Six cases: accept 200 headers/cells with exact parsed export equality and reject 201; process 5,000 unique rows × 200 columns within 1 MiB and compare every exported cell; preserve hostile-looking HTML/path text, Unicode, quoting and newlines through fill/undo without mutating input bytes; align rejected short/long records and their problem column; accept 50 operations and reject 51 plus null/fractional/prototype-extra settings; prevent generated column 201 and overlength fills. | All six passed. |
| `backend/tests/unit/performance.test.ts` | One bounded baseline: construct maximum-row/column and exact-byte inputs outside timing, warm once, then take five inspect+export samples each. Every sample asserts passing counts and nonempty output. No machine-dependent latency threshold. | Passed; measurements below. |
| `frontend/src/Checker.test.tsx` | One additional case: hold the upload response, check accessible pending state, attempt another click, assert only one request, release response, verify result heading focus and polite live announcement. | Passed; all six checker tests passed in narrow run. |
| `frontend/src/ColumnPanel.test.tsx` | Two cases: only six of 200 columns render at once; labelled search, empty state and problem jump expose/focus column 200. Pending/importing edits cannot commit; unlocked required rule emits its position. | Both passed. |
| `frontend/src/api/races.test.tsx` | Two cases: a mutation retries once after refresh with the identical body and idempotency key, then stops on another 401; delayed refresh must not resurrect a signed-out session. | Retry preservation passed. Sign-out regression fails and is retained. |
| `backend/tests/integration/job-files.test.ts` | Two cases against real Mongo: inspect sealed job files and Mongo documents for synthetic plaintext; read legitimate payload; reject ciphertext copied to another job, input copied to output and a flipped ciphertext bit. Retry keeps identity/progress, rejects another owner and repeated queued retry; successful completion deletes input. Worker is stopped so tests control job state. | Written and typechecked, not executed. |
| `backend/tests/integration/concurrent-checks.test.ts` | Two cases: four concurrent identical fixture uploads under one key yield valid success or in-progress responses, then one replay identity, one summary and one idempotency document; HTTP accepts 200 columns, rejects 201 with the published error shape and adds no rejected-input summary. Allows both documented concurrency outcomes without relying on request scheduling. | Written and typechecked, not executed. |

The edge-case skill checklist guided empty/limit/text/failure/concurrency assessment. No library was added. Browser-like state tests use fetch fakes; persistence tests use the existing real Mongo helper, not mocked persistence.

## Confirmed regression: delayed refresh restores a signed-out session

Location: `frontend/src/api/client.ts`, `refreshSession()` and `setSession()`.

Reproduce with the retained test:

```powershell
& 'C:\Program Files\nodejs\npm.cmd' run test:frontend -- frontend/src/api/races.test.tsx
```

The synthetic test starts a refresh whose response is held by a promise, calls `setSession(null)` to sign out, then resolves the earlier response with the prior session. Expected: the final session-change notification remains null. Actual: it contains `synthetic-user`; Vitest reports `expected 'synthetic-user' to be null` at the final assertion. The narrow run and repeated full frontend runs reproduced the same result.

The source applies a completed refresh using `setSession(session)` without checking whether the session changed while that request was pending. This can restore stale client identity after a local sign-out. It is not evidence of a server-side authentication bypass or a demonstrated live logout exploit; no browser/backend timing reproduction was possible here. A future fix should invalidate pending refresh results across sign-out/account replacement, then rerun the preserved regression and backend session tests. No fix or weakened assertion was applied in this pass.

## Commands actually invoked and outcomes

All npm commands used `C:\Program Files\nodejs\npm.cmd` from the repository root. PowerShell commands were run separately or in sequential batches; the result of each command was inspected, rather than relying on a batch's last exit code.

| Command / invocation | Observed result |
| --- | --- |
| `git status --short --branch`; `git branch --show-current`; `git diff`; `git diff --stat`; targeted `git diff -- <paths>` | Initial branch/tree established; later independent changes identified and preserved. |
| `Get-Content`, `Get-ChildItem`, `Select-String` over paths described above | Read-only inspection. One guessed frontend export path was absent; actual implementation was located in core export code. |
| `npm.cmd run test:unit -- backend/tests/unit/boundaries.test.ts` | Initially 3 passed, later expanded file 4 passed. |
| `npm.cmd run test:frontend -- frontend/src/api/races.test.tsx` | 1 passed, 1 failed: sign-out regression. |
| `npm.cmd run test:frontend -- frontend/src/Checker.test.tsx` | First test-development run failed because the test expected native disabled rather than the existing `aria-disabled` control. Second failed because the request had not yet started during asynchronous preparation. Corrected test to assert accessible state and await request start; no application change. |
| `npm.cmd run test:frontend -- frontend/src/Checker.test.tsx frontend/src/ColumnPanel.test.tsx` | 2 files, 8 tests passed after correcting those test assumptions. |
| `npm.cmd run test:unit -- backend/tests/unit/boundaries.test.ts backend/tests/unit/performance.test.ts` | 2 files, 7 tests passed. |
| `npm.cmd run test:unit -- backend/tests/unit/performance.test.ts --disableConsoleIntercept --reporter=verbose` | 1 passed; emitted the raw measurement JSON transcribed below. |
| `npm.cmd run test:unit` | Early full run: 41 passed. Later and final full runs: 5 files, 48 tests passed, final duration 2.63 s. Includes independently added core regressions. |
| `npm.cmd run test:frontend` | Early full run: 19 passed, 1 failed. Final full runs: 6 files, 22 passed, 1 failed, final duration 2.38 s. Sole failure is retained sign-out regression. jsdom also reports unsupported scroll/canvas APIs; these messages do not establish a browser result. |
| `npm.cmd run lint` | Initially passed; after new quoted-string cases found four unnecessary escapes in the new test. Removed those escapes. Final lint run passed with exit 0. |
| `npm.cmd run typecheck` | Passed repeatedly, including after new integration files were added. Final run exit 0. |
| `git diff --check` | Passed; Git also printed LF/CRLF normalization notices for independent working-tree files. |
| `npm.cmd run test:integration -- backend/tests/integration/job-files.test.ts` | Blocked before tests: TypeScript TS5033/EPERM opening `dist/...` output files. Important: this npm script does not forward a file filter to Vitest; it would run the full integration project after compilation. No narrow or full integration result is claimed. |
| `npm.cmd run test:integration` with elevated execution requested | Failed to create process: `helper_unknown_error: setup refresh had errors`. No Mongo started by this command. |
| `npm.cmd run build` with elevated execution requested | Same process-creation failure. No fresh production build result. |
| `npm.cmd run test:e2e`; `npm.cmd run test:import`; `npm.cmd run measure` in one elevated sequential command request | Command process failed to start with the same setup-refresh error; none of the three runners executed. |

The last job-file test edit replaced textual corruption with an explicit ciphertext-byte flip, ensuring an authenticated-data integrity test rather than depending on malformed base64 handling. It remains unexecuted, as do all four new integration cases.

## Bounded performance methodology and raw measurements

Executed source through Vitest on Node `v22.20.0`, Windows (`win32`), AMD Ryzen 9 8940HX with Radeon Graphics. Workloads use in-memory synthetic values. Data generation and serialization of inputs are outside the timed interval. Each workload gets one warmup; five sequential samples time `inspect(bytes)` plus `exportCSV(result)`. Count/output assertions occur after each sample. No real network, Mongo, browser, disk I/O or provider latency is included. Samples share one process and are not independent capacity experiments; no GC control, RSS/heap profiling, contention, multi-user load or SLA inference is claimed.

| Workload | Bytes | Timings (ms) | Median (ms) |
| --- | --- | --- | --- |
| 5,000 rows × 200 columns; unique first value, remaining cells blank | 1,019,780 | 327.68, 318.22, 297.31, 310.00, 317.23 | 317.23 |
| Exact 1 MiB; 300 rows with long note cells under the per-field cap | 1,048,576 | 33.69, 31.47, 31.15, 30.43, 31.61 | 31.47 |

The unit boundary tests separately compare every parsed output cell for the wide workload, verify 201-column refusal, operation limits and growth refusal. Existing executed core tests exercise exact byte size and one-byte overflow, logical row count and overflow, and Unicode field limits. Simultaneous maxima with all cells populated are impossible under the supported byte cap; the sparse wide workload respects that constraint. The existing HTTP `measure` runner was requested but never launched; no HTTP timings or failure-rate measurements are reported from this session.

## Safety evidence and its limits

Executed tests support bounded parsing, preservation of original input buffers, stable header/row/cell order for the tested cleaned exports, hostile text remaining data, formula-guard behavior in existing unit tests, fix caps, deterministic calculations, token/crypto primitives and strict schemas. Frontend tests support the observed pending/error/result states, named controls, targeted focus behavior and single-refresh retry behavior. These are specific regression protections, not exhaustive proof.

Source inspection shows account-scoped queries, count-only summary models, hashed session tokens, AES-GCM grants/job files, server-side provider calls, RAW Sheets writes, strict input schemas, origin checks and rate limits. Their integration tests exist, but none ran in this session. Therefore runtime Mongo privacy, encrypted grant persistence, cross-account access protection, refresh-cookie rotation, durable idempotency, job recovery and local-provider workflows are **unverified here**. The new sign-out test is an observed weakness despite those other controls.

The existing security report's production HTTP-origin and verification-link replacement findings were not reclassified as runtime-tested by this pass. No deployment configuration was examined. Safety claims in that report remain subject to its own stated evidence and limits.

## Unrun / blocked categories and follow-up

| Category | Remaining verification |
| --- | --- |
| HTTP contracts/auth/ownership/idempotency/limits | Run all integration tests against the disposable local replica set, including the new concurrency and column boundary cases. Typecheck is not runtime verification. |
| Mongo privacy/encrypted grants/job files/recovery | Execute existing persistence/provider/worker tests and new job-file tests. Account deletion, expired locks, ciphertext substitution and cleanup remain runtime-unverified in this pass. |
| Local Google-stub workflows | Run `npm.cmd run test:import` and integration provider tests; verify consent/cancel, RAW values, count/hash mismatch, partial writes, retries, deduplication, grants and Gmail uncertainty using only the local stub. |
| Production build | Run `npm.cmd run build` once artifact writes/process creation work. Existing `dist` was not treated as proof of current-source behavior. |
| Built-app browser flows | Run `npm.cmd run test:e2e` and `npm.cmd run test:ui`; verify actual downloads/original bytes, preview/apply/undo revisions, source selection, outage recovery and authentication in Chromium. No fresh browser was launched here. |
| Visual/accessibility/motion | `test:ui`, `test:hero`, `test:ghost` were not run. Keyboard operation, real screen-reader announcements, contrast, reduced motion, zoom, mobile layout and breakpoint focus require browser/manual checks. jsdom tests cover only named controls, live-region attributes and selected focus transitions. |
| Async edge cases | Sign-out race is confirmed; account switching, cross-tab Web Locks, aborted polling, out-of-order previews, import cancellation and rapid undo/recheck need further targeted tests/browser execution. |
| Hostile inputs | Exercised selected HTML/path-looking cells, invalid operation shapes and existing parser/formula/schema tests. No unrestricted fuzzing, exhaustive Unicode corpus, decompression stress or penetration testing. |
| Performance | Core baseline executed; HTTP `measure`, browser responsiveness, repeated concurrent uploads, memory peak and maximum-operation evaluation load were not measured. |
| Aggregate verification | `npm.cmd run verify` was not run: individual available suites were used and the retained failing frontend regression prevents an all-green aggregate. No audit or dependency-security result is claimed in this pass. |

Once local process execution is restored, rerun lint/typecheck/unit/frontend, the full integration suite, production build, e2e/import/UI/hero/ghost and HTTP measurement. Preserve the failing sign-out regression until the application fix is authorized and proven. The report intentionally leaves blocked results open rather than describing unexecuted coverage as passed.
