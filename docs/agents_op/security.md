# Security review of AnyCSV

> Historical investigation: the test suites, runners and fixtures referenced below were later removed at the project owner's request. These command results describe the earlier checkout, not the current verification setup.

## Status update - 12 December 2026

The two security findings in this report have been checked against the current source code and are still open. No security fix was implemented during the CSV bug fixes. The explanations below distinguish what was confirmed from what still needs changing.

### Production can still be configured to use an insecure address

The settings accept an address starting with http:// in production. Login and Google connection cookies receive the browser's secure-only setting only when the application address starts with https://. This confirms the configuration weakness described below. Whether a deployed site is exposed depends on its actual hosting setup, which was not inspected.

To resolve it, production startup should reject application and frontend addresses that do not use HTTPS. Tests should prove that insecure production addresses are rejected and secure ones are accepted. That change and those tests have not been made yet.

### Repeated signup can still replace a verification link

Signing up again with an unverified account's email creates a new verification link and deletes the previous verification tokens. Someone who knows that address can therefore make an earlier link stop working. This does not give them the link or access to the account.

One detail in the original report needs clarification: successful signup requests do not count toward the authentication failure limit. The email request limit and general API limit provide the relevant request bounds. These limits do not prevent the replacement behavior itself.

To resolve it, the app needs an agreed rule for preserving valid links or limiting replacement for each account, with a test covering repeated signup and use of the earlier link. No such change was made during this work.

### Verification emails not reaching the inbox

A separate local delivery problem was diagnosed: SMTP_URL was empty and the sender used a localhost address. In this development setup, the app prints verification emails in the server terminal instead of delivering them to an inbox. This explains the missing messages locally; it is not a fix for either security finding above.

Real delivery still requires working mail-server credentials and an approved sender, followed by restarting the server. No credentials were added and no real email was sent during this investigation. No secret values are recorded here.

### What was verified afterwards

An initial rerun of npm.cmd run test:unit passed all 38 tests present at that point. After the separate CSV fixes and additional tests, the unit suite passed 45 tests and the built-app browser suite passed with real disposable Mongo. Those results do not prove that either security finding has been resolved. The original offline dependency audit was not repeated, and no production security test was performed.

---

Reviewed: 2026-12-12. Scope: the local `frigga-csv` working tree, including uncommitted changes on `main`. This is a bounded code review with unit tests and an offline dependency audit. It is not a penetration test of a running deployment. No production service, real account, third-party endpoint, or personal data was tested. No secret values are included here.

## What I did

1. Read `AGENTS.md`, security and architecture sections of `docs/DESIGN-DECISIONS.md`, and `testing/REDTEAM.md`.
2. Checked `git status --short --branch` and `git diff` for the security-relevant uncommitted changes. The tree already contained numerous edits; this review used the files as they stood and did not attribute those edits to this review.
3. Read the auth routes, controller, service, repository, middleware, crypto, and OAuth helpers; the app composition and runtime configuration; request schemas and shared limits; Mongo models and check/job repositories; Google Sheets and Gmail routes/services; upload, idempotency, HTTP, error, and logging middleware; CSV parsing/export code; the browser API client; and the existing integration security test.
4. Mapped request and data flows before assessing findings. I used source inspection and existing tests, not unrestricted fuzzing or external traffic.
5. Ran `C:\Program Files\nodejs\npm.cmd run test:unit`: **3 test files, 38 tests passed**.
6. Ran `C:\Program Files\nodejs\npm.cmd audit --offline --omit=dev --json`: **0 advisories in the local audit cache** across 191 reported production dependencies. Offline audit coverage depends on what is cached; it cannot establish that no current advisory exists.
7. Attempted `C:\Program Files\nodejs\npm.cmd run test:integration`. TypeScript could not write generated files under `dist` (`TS5033`, `EPERM`) in the read-only environment, so no integration test ran. An elevated retry could not start because process setup failed. No local API or Mongo test result is claimed from this attempt.
8. Rechecked `git status --short` after testing. It showed the same existing worktree changes; the review made no source change.

The first attempt to invoke `npm` by its PowerShell alias was blocked by the machine's PowerShell script execution policy. Running `npm.cmd` directly resolved that for the unit suite and offline audit.

## Trust boundaries and data flows

| Boundary | Relevant flow and control observed |
| --- | --- |
| Browser to API | The React client keeps the access token in module memory and sends it as a bearer token. A refresh token is sent as an HttpOnly cookie. The server checks Origin on state-changing API requests, applies one-origin CORS, authenticates bearer tokens, validates request bodies, and limits requests. |
| API to MongoDB | Users, token hashes, account-scoped check summaries, job metadata, idempotency records, OAuth state, and encrypted Google grants are modeled in Mongoose. Check history and job reads include `userId` filters. The reviewed check schema stores counts and error counts rather than row values. |
| API to local job files | Evaluation and Sheets payloads can contain uploaded values. The job repository writes them as AES-256-GCM sealed files, with job-specific associated data, rather than Mongo fields. Files are removed after success or during cleanup. |
| API to Google | Separate OAuth purposes and scopes are used for sign-in, Sheets (`drive.file`), and Gmail (`gmail.send`). OAuth state is single-use, browser-bound, and includes PKCE; sign-in also uses a nonce. Grants are encrypted per user and purpose. Sheets sends values with `valueInputOption=RAW`; Gmail sending requires a connected grant and uses an idempotency key. No real Google request was made in this review. |
| CSV to downloads and Sheets | Uploaded bytes are decoded as UTF-8 and parsed under size, row, column, and field limits. The original file is intended to remain byte-exact. Cleaned output and Sheets import derive from the replayed working copy. The reviewed export guard blocks formula-risk cells in cleaned and rejected-row downloads; Sheets uses RAW values. These are code observations and unit-test coverage, not an end-to-end proof for every input. |

## Findings

### 1. Medium: production configuration permits an HTTP application origin

**Affected code:** `backend/src/config.ts` (`APP_ORIGIN` and `FRONTEND_ORIGIN` schema and production validation); `backend/src/modules/auth/controller.ts` (refresh cookie options); `backend/src/lib/oauth.ts` (OAuth binding cookie and redirect URI construction).

**Evidence:** The configuration schema accepts both `http:` and `https:` URLs. Production validation requires `APP_ORIGIN` to exist but does not require HTTPS. Both auth and OAuth cookies set `Secure` only when `settings.appOrigin.startsWith("https:")`. Redirect URIs are built from the same origin.

**Safe reproduction:** In an isolated process with dummy required secrets and no server start, pass `NODE_ENV=production` and an `http://` `APP_ORIGIN` to `readSettings`. The source shows that this passes the scheme rule and produces a non-HTTPS origin. This reproduction was assessed from code; it was not executed, and no live deployment configuration was inspected.

**Impact and precondition:** If an operator exposes such a production deployment across an untrusted network, auth and OAuth traffic can use cleartext HTTP, and cookies lack `Secure`. An HTTPS-enforcing reverse proxy or private network may reduce actual exposure; those deployment facts were not verified.

**Remediation:** Reject non-HTTPS `APP_ORIGIN` and `FRONTEND_ORIGIN` when `NODE_ENV=production`; add a configuration test for the rejection. Keep any loopback exception explicit and limited to test or development.

**Assessment:** Confirmed configuration weakness, high confidence in the code behavior. Exploitability of a particular deployment is unknown.

### 2. Low: repeated signup can invalidate an unverified user's earlier link

**Affected code:** `backend/src/modules/auth/service.ts` (`signup` and `sendVerification`); `backend/src/modules/auth/repository.ts` (`saveAccountToken`).

**Evidence:** Signup for an existing unverified email calls `sendVerification`. Saving a new verification token first deletes all existing verification tokens for that user and purpose. An earlier link therefore stops working after another signup request for the same address.

**Safe reproduction:** With a disposable account and captured test email only, sign up the same unverified address twice, then attempt the first verification link. This was traced through code but not run because the integration suite could not start.

**Impact and precondition:** Someone who knows an unverified account's email can delay verification by causing link replacement. Auth and outbound-email rate limits bound the rate; they do not remove the disruption. This does not give the requester the verification token or account access.

**Remediation:** Preserve an existing valid verification token until expiry, or rate-limit replacement per account and make the latest-link behavior clear to the recipient.

**Assessment:** Confirmed token-replacement behavior, high confidence. Practical abuse was not demonstrated against a running local API.

## Controls checked in code

- **Authentication:** Passwords use scrypt with per-hash cost parameters and constant-time comparison. Access JWTs are signed with a fixed HS256 header, short expiry, issuer, and user token version. Refresh cookies are HttpOnly and SameSite=Strict, rotate on use, and are stored only as hashes. Reuse of a retired token invalidates sessions. Password reset and logout-everywhere bump the token version. These properties were read in `backend/src/lib/crypto.ts`, auth service/repository, and middleware.
- **OAuth:** State is hashed, expires, is consumed once, and is bound to an HttpOnly cookie; PKCE is used. The sign-in callback checks issuer, audience, expiry, nonce, verified email, and required identity fields after exchanging the code at the configured token endpoint. The ID token signature is not checked locally; the design relies on the direct TLS token response. I did not test provider behavior.
- **Authorization:** Reviewed check history and job read/retry queries include the calling `userId`; absent or other-owner records use the same not-found path. Google grant lookup and removal are also scoped by user and purpose. Cross-account HTTP tests were not run.
- **Input and abuse:** Zod objects are strict; multipart parsing uses memory storage with one file and configured limits; CSV parsing rejects invalid UTF-8 and enforces record and field limits. API, auth, refresh, upload, and email rate limits exist. Idempotency keys are required for check upload, Sheets import, and Gmail send. The reviewed code does not establish protection against every possible resource-exhaustion pattern.
- **Data handling:** Reviewed Mongo schemas and check insertion copy only summary fields. Google grants and job files are encrypted with AES-256-GCM and context-specific associated data. Request logging strips query strings and does not intentionally log bodies; error responses use generic 5xx messages. The browser API client keeps access tokens in memory. I did not inspect a running database, logs, source maps, build output, or repository history for leakage.
- **Exports and Google actions:** Formula-risk checks gate cleaned and rejected-row CSV exports. Original downloads intentionally preserve source bytes and may contain formula-like text, so recipients should treat untrusted originals as data. Sheets writes with RAW input. Gmail requires a connected sender and records final uncertain/refused outcomes under its idempotency key. No real send or import was attempted.

## What remains unverified

The integration suite and local disposable HTTP/Mongo tests did not run. Consequently this review does not confirm cross-account isolation, session rotation/replay behavior, OAuth callbacks, cookie flags in actual responses, CSRF rejection, upload edge cases, persisted Mongo contents, job-file encryption on disk, or log redaction at runtime. I did not inspect real `.env` values, credentials, browser storage, production configuration, third-party services, repository history, or generated artifacts. No high-volume or unbounded test was performed.

**Overall risk:** The code contains one configuration-dependent transport weakness and one bounded verification disruption risk. The observed controls are useful, but the incomplete runtime coverage means this report does not certify the application as secure.
