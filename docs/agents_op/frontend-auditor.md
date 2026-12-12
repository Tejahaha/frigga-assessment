# Frontend audit

Date: 2026-12-12. Commit: `132d4dcf336d0d13a2a2cab82543fb0de653e0e2`. This review reads the working tree, including unrelated uncommitted changes.

## Summary

AnyCSV has a public landing page and a protected CSV checker. The checker uploads a file for server-side analysis, displays rejected rows, offers column rules and fix previews, then downloads the selected copy or imports it to Google Sheets. Gmail contact actions, history summaries, authentication, and account settings are also reachable. Evidence: `frontend/src/app/App.tsx:81`, `frontend/src/features/checks/Checker.tsx:340`, `frontend/src/features/checks/Checker.tsx:517`, `frontend/src/features/checks/Checker.tsx:555`, `frontend/src/features/account/AccountPage.tsx:94`.

## Screen map and routes

The root mounts `AuthProvider` around `App`; the checker renders upload, results, issue list, rules, fixes, comparison, export, contact dialog, story guide, and history. Evidence: `frontend/src/app/main.tsx:18`, `frontend/src/app/App.tsx:80`, `frontend/src/features/checks/Checker.tsx:340`, `frontend/src/features/checks/Checker.tsx:451`, `frontend/src/features/checks/Checker.tsx:517`, `frontend/src/features/checks/Checker.tsx:545`, `frontend/src/features/checks/Checker.tsx:555`, `frontend/src/features/checks/Checker.tsx:569`, `frontend/src/features/checks/Checker.tsx:579`, `frontend/src/features/checks/Checker.tsx:766`.

| Path | Sign-in? | What it shows | File |
| --- | --- | --- | --- |
| `/` | No | Hero, demo download, sample stories and feature overview | `frontend/src/app/App.tsx:81`; `frontend/src/features/landing/Landing.tsx:33` |
| `/check` | Yes | CSV workspace and history | `frontend/src/app/App.tsx:81`; `frontend/src/features/checks/Checker.tsx:340` |
| `/account` | Yes | Profile, verification, password, connections, sessions and deletion | `frontend/src/app/App.tsx:82`; `frontend/src/features/account/AccountPage.tsx:94` |
| `/login` | No | Password and Google sign-in | `frontend/src/features/auth/AuthPages.tsx:360`; `frontend/src/features/auth/AuthPages.tsx:212` |
| `/signup` | No | Registration | `frontend/src/features/auth/AuthPages.tsx:361`; `frontend/src/features/auth/AuthPages.tsx:245` |
| `/verify-email` | No | Verification status | `frontend/src/features/auth/AuthPages.tsx:362`; `frontend/src/features/auth/AuthPages.tsx:260` |
| `/forgot-password` | No | Reset-link request | `frontend/src/features/auth/AuthPages.tsx:363`; `frontend/src/features/auth/AuthPages.tsx:305` |
| `/reset-password` | No | New password | `frontend/src/features/auth/AuthPages.tsx:364`; `frontend/src/features/auth/AuthPages.tsx:323` |
| Any other path | No | Missing-page state | `frontend/src/app/App.tsx:16`; `frontend/src/app/App.tsx:83` |

Protected pages wait for session refresh, then send signed-out users to login. Evidence: `frontend/src/features/auth/AuthContext.tsx:56`, `frontend/src/features/auth/AuthContext.tsx:60`.

## Flow traces

- **Upload and check:** The file input selects a CSV. `runCheck` enforces size, snapshots the original bytes, posts the Blob to `/api/v1/checks`, stores the result and original in React state, and refreshes saved history. Evidence: `frontend/src/features/checks/Checker.tsx:365`, `frontend/src/features/checks/Checker.tsx:204`, `frontend/src/features/checks/Checker.tsx:220`, `frontend/src/features/checks/api.ts:14`.
- **Results and history:** The result shows counts and notices, filters and sorts issues, and can download rejected rows. `useCheckHistory` loads summaries on mount and after a saved run. Evidence: `frontend/src/features/checks/Checker.tsx:429`, `frontend/src/features/checks/Checker.tsx:451`, `frontend/src/features/checks/Checker.tsx:480`, `frontend/src/features/checks/useCheckHistory.ts:11`, `frontend/src/features/checks/Checker.tsx:229`.
- **Rules and templates:** `ColumnPanel` edits column settings. `RuleTemplates` matches original column labels and saves named overrides under a user-scoped localStorage key. A recheck posts the original Blob, overrides and operations to `/checks/preview`. Evidence: `frontend/src/features/checks/Checker.tsx:519`, `frontend/src/features/checks/components/ColumnPanel.tsx:105`, `frontend/src/features/checks/components/RuleTemplates.tsx:12`, `frontend/src/features/checks/components/RuleTemplates.tsx:29`, `frontend/src/features/checks/Checker.tsx:243`, `frontend/src/features/checks/api.ts:21`.
- **Fix preview:** The user can preview duplicate removal, date alignment, blank fill or multiplication. Apply stores the preview report as the working result; Undo rechecks without the last operation. Evidence: `frontend/src/features/checks/components/FixPanel.tsx:8`, `frontend/src/features/checks/components/FixPanel.tsx:80`, `frontend/src/features/checks/components/FixPanel.tsx:175`, `frontend/src/features/checks/Checker.tsx:264`, `frontend/src/features/checks/Checker.tsx:285`.
- **Comparison:** The lazy panel submits model choices and the CSV to `/checks/evaluate`, then polls the job. Evidence: `frontend/src/features/checks/Checker.tsx:39`, `frontend/src/features/checks/Checker.tsx:545`, `frontend/src/features/evaluation/EvaluatePanel.tsx:44`, `frontend/src/features/evaluation/api.ts:6`.
- **Export:** `ImportPanel` selects cleaned or original. Browser downloads use `exportCSV` or the original Blob; Excel, Airtable and Notion buttons download CSV and show guides. Sheets import sends the original file, source, overrides and operations to `/imports`, then polls a job. Evidence: `frontend/src/features/import/ImportPanel.tsx:82`, `frontend/src/features/import/ImportPanel.tsx:142`, `frontend/src/features/import/ImportPanel.tsx:359`, `frontend/src/features/import/ImportPanel.tsx:232`, `frontend/src/features/import/api.ts:11`, `frontend/src/features/import/csv.ts:29`.
- **Contact and Gmail:** An issue can open `ContactPanel` for phone copy/call, Gmail link, Google consent and a confirmed send. The send request includes an idempotency key. Evidence: `frontend/src/features/checks/Checker.tsx:502`, `frontend/src/features/contacts/ContactPanel.tsx:79`, `frontend/src/features/contacts/ContactPanel.tsx:96`, `frontend/src/features/contacts/ContactPanel.tsx:116`, `frontend/src/features/contacts/ContactPanel.tsx:161`, `frontend/src/features/contacts/api.ts:11`.
- **Authentication and account:** Login and refresh set the in-memory session. Signup, verification, password reset and account actions call the auth API. Account also loads Sheets and Gmail status and can disconnect them. Evidence: `frontend/src/features/auth/AuthContext.tsx:18`, `frontend/src/features/auth/AuthPages.tsx:245`, `frontend/src/features/auth/AuthPages.tsx:275`, `frontend/src/features/auth/AuthPages.tsx:342`, `frontend/src/features/account/AccountPage.tsx:61`, `frontend/src/features/account/AccountPage.tsx:122`, `frontend/src/features/account/AccountPage.tsx:150`.

## Concept inventory

| Concept | Found? | How | Evidence |
| --- | --- | --- | --- |
| Structure and routing | Yes | Feature folders and a path switch | `frontend/src/app/App.tsx:50`; `frontend/src/app/router.ts:21` |
| Components and design system | Yes | Shared button and table; theme and page CSS | `frontend/src/app/main.tsx:11`; `frontend/src/features/checks/Checker.tsx:11` |
| State | Yes | React state/context and localStorage templates | `frontend/src/features/checks/Checker.tsx:100`; `frontend/src/features/auth/AuthContext.tsx:18`; `frontend/src/features/checks/components/RuleTemplates.tsx:54` |
| Data fetching | Yes | Central fetch client and job polling | `frontend/src/shared/api/client.ts:68`; `frontend/src/shared/api/client.ts:81` |
| Forms and validation | Yes | Local auth schemas and file-size guard | `frontend/src/features/auth/AuthPages.tsx:245`; `frontend/src/features/checks/Checker.tsx:206` |
| Client auth | Yes | In-memory access token, cookie refresh, route guard | `frontend/src/shared/api/client.ts:17`; `frontend/src/shared/api/client.ts:47`; `frontend/src/features/auth/AuthContext.tsx:56` |
| Browser security | Yes | Safe return path and formula-risk export check | `frontend/src/app/router.ts:43`; `frontend/src/features/import/csv.ts:19` |
| Errors, loading and empty states | Yes | Alerts, status and starter content | `frontend/src/app/App.tsx:80`; `frontend/src/features/checks/Checker.tsx:391`; `frontend/src/features/checks/Checker.tsx:421` |
| Accessibility | Yes | Skip link, focus management and live status | `frontend/src/app/App.tsx:63`; `frontend/src/features/checks/Checker.tsx:145`; `frontend/src/features/checks/Checker.tsx:404` |
| Responsive styling | Yes | App and checker breakpoints | `frontend/src/app/styles/ui.css:71`; `frontend/src/features/checks/styles/checker.css:97` |
| Performance | Yes | Lazy pages and comparison; no worker in traced CSV path | `frontend/src/app/App.tsx:7`; `frontend/src/features/checks/Checker.tsx:39`; `frontend/src/features/checks/api.ts:14` |
| Animation | Yes | Landing motion and reduced-motion support | `frontend/src/features/landing/components/ScrambledText.tsx:98`; `frontend/src/features/checks/styles/checker.css:114` |
| Integrations | Yes | Sheets, Gmail and Sentry | `frontend/src/features/import/api.ts:19`; `frontend/src/features/contacts/api.ts:11`; `frontend/src/shared/observability/sentry.ts:7` |
| Observability | Yes | Sentry config and 5xx request IDs | `frontend/src/shared/observability/sentry.ts:7`; `frontend/src/shared/observability/sentry.ts:22` |
| Quality and delivery | Partial | Lint/typecheck passed; builds blocked by sandbox | `frontend/package.json:9`; `frontend/package.json:15` |

## CSV execution and data transfer

The full file leaves the browser for checking, preview, comparison and Sheets import. The browser preserves an original Blob, builds cleaned/rejected downloads from response rows, computes a cleaned dataset hash and blocks formula-risk rejected downloads. Server-side CSV rules live under `backend/core/src`. Evidence: `frontend/src/features/checks/Checker.tsx:220`, `frontend/src/features/checks/api.ts:14`, `frontend/src/features/checks/api.ts:21`, `frontend/src/features/evaluation/api.ts:6`, `frontend/src/features/import/ImportPanel.tsx:235`, `frontend/src/features/import/csv.ts:29`, `frontend/src/features/import/csv.ts:57`, `frontend/src/features/import/api.ts:13`, `backend/core/src/read.ts:1`, `backend/core/src/operations.ts:1`.

## Leftovers

No unreachable page or always-off flag was confirmed in the traced route tree. `GhostFibers` and `ScrambledText` need a separate import-reachability check before classing them as dead. Evidence for the rendered route tree: `frontend/src/app/App.tsx:81`.

## Risks and limitations

- Full CSV bytes and filenames are transmitted for checks and previews; that is a meaningful privacy consideration for uploads. Evidence: `frontend/src/features/checks/api.ts:16`, `frontend/src/features/checks/api.ts:25`.
- Templates retain original header names in localStorage, visible to other users of the same browser profile. Evidence: `frontend/src/features/checks/components/RuleTemplates.tsx:13`, `frontend/src/features/checks/components/RuleTemplates.tsx:54`.
- A reload during Google consent loses the in-memory upload and requires re-upload; the UI explicitly handles this case. Evidence: `frontend/src/features/checks/Checker.tsx:154`, `frontend/src/features/import/ImportPanel.tsx:205`.

## Verification

`npm.cmd run verify` in `frontend/`: lint and TypeScript passed; Vite transformed 3,172 modules, then failed with sandbox EPERM clearing `dist`. `npm.cmd run verify` in `backend/`: lint, TypeScript and formatting passed; build failed with sandbox EPERM writing `dist`. PowerShell blocked plain `npm run verify` before it ran. No test script is listed in `frontend/package.json:9`; bundle size is unavailable without a completed build. Live browser and external-service flows were not exercised.

## Interview notes

- **Routing:** A path switch selects the page. Checker and account require a session (`frontend/src/app/App.tsx:81`; `frontend/src/features/auth/AuthContext.tsx:56`).
- **State:** The file and edits live in the tab. Rule templates live in browser storage (`frontend/src/features/checks/Checker.tsx:102`; `frontend/src/features/checks/components/RuleTemplates.tsx:54`).
- **API:** A central client attaches the token and retries after refresh. Long tasks are polled (`frontend/src/shared/api/client.ts:68`; `frontend/src/shared/api/client.ts:81`).
- **Forms:** Auth forms validate locally. Upload checks file size before posting (`frontend/src/features/auth/AuthPages.tsx:245`; `frontend/src/features/checks/Checker.tsx:206`).
- **CSV:** The server receives the source for check and preview. The browser assembles downloads from the result (`frontend/src/features/checks/api.ts:14`; `frontend/src/features/import/csv.ts:37`).
- **Accessibility:** The app offers a skip link and announces results. A fresh check moves focus to the results (`frontend/src/app/App.tsx:63`; `frontend/src/features/checks/Checker.tsx:145`).
- **Responsive design:** Layout changes at narrow widths. Reduced-motion rules cover animation (`frontend/src/app/styles/ui.css:71`; `frontend/src/features/checks/styles/checker.css:114`).
- **Integrations:** Sheets import runs as a job. Gmail sending requires confirmation (`frontend/src/features/import/api.ts:19`; `frontend/src/features/contacts/ContactPanel.tsx:274`).
- **Observability:** Sentry starts from client config. Server errors include request IDs (`frontend/src/shared/observability/sentry.ts:7`; `frontend/src/shared/observability/sentry.ts:22`).
- **Delivery:** Lint and type checks passed. The build could not write generated output (`frontend/package.json:15`; verification result above).
