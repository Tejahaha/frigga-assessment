# backend/tests/

Automated tests for the backend (vitest). Browser suites live in `backend/scripts/`.

| Command | Runs | Needs |
| --- | --- | --- |
| `npm run test:unit` | `unit/*.test.ts` | nothing |
| `npm run test:integration` | `integration/*.test.ts` | a Mongo replica set, started automatically |

**Rules these tests enforce:**
- Persistence is tested against **real Mongo** (a replica set, so transactions are real), never mocks.
- Every database name must match `csv_preflight_test_*`.
- Google is replaced by a local stub through `GOOGLE_TEST_STUB_ORIGIN`; no real Google calls are made.
- Don't weaken an assertion to make a change pass. If a test fails, either the change broke a rule listed in `AGENTS.md`, or the rule itself is changing on purpose. In the second case, update the test **and** `docs/DESIGN-DECISIONS.md`.

---

## setup/

### `setup/mongo.ts`
- **What it is:** the vitest global setup for the integration project. If `MONGO_TEST_URI` is set, it uses that replica set. Otherwise it starts a throwaway single-node replica set from `.cache/mongodb` and stops it afterwards. It provides the URI to tests through `inject("mongoUri")`.
- **Likely change:** **pointing tests at your own test cluster:** set `MONGO_TEST_URI`. Its database names must still match `csv_preflight_test_*`.

## Root

### `contract.ts`
- **What it is:** `contract(name, value)` validates a real response against a schema in `backend/openapi.components.yaml`, using Ajv.
- **Maintains:** the server's responses keep matching the published contract the frontend relies on.
- **Likely change:** **a new response type.** Add its schema to the yaml and its name to the union in this file.

## unit/: pure logic, no Mongo

### `unit/core.test.ts`
- **What it is:** the CSV rules engine (`backend/core`), covering:
  - reading: BOM, CRLF, quotes, Unicode, encodings, workbooks, other delimiters;
  - column typing and header words, plus ambiguous dates;
  - required/unique, duplicates and width errors;
  - the formula guard;
  - inclusive limits (bytes, records, cell length);
  - fixes, replay and undo;
  - the model comparison;
  - contact detection;
  - the demo fixture's exact expected totals and export.
- **Likely change:** a new rule in `core` gets a test here. If a change moves the demo counts, this file fails first.

### `unit/security.test.ts`
- **What it is:** tests for:
  - scrypt hashing;
  - sealed values that need the same key **and** context;
  - JWT: HS256 only, issuer and expiry;
  - token bucket arithmetic;
  - shared schemas: strict objects, normalised email, password rules;
  - log redaction;
  - the formula-injection guard on cleaned export.
- **Likely change:** **adding a new redacted field** to `lib/logger.ts`. Assert it here.

### `unit/config.test.ts`
- **What it is:** environment validation, covering:
  - defaults;
  - ports and hosts;
  - the DB-name pattern and Mongo URI;
  - the Google id+secret pairing;
  - unknown keys never echoed;
  - production secret requirements;
  - temporary secrets in development.
- **Likely change:** **a new env var** in `src/config.ts`. Add its valid and invalid cases here.

## integration/: the real app over HTTP (supertest) on real Mongo

### `integration/helpers.ts`
- **What it is:**
  - `testApp()` builds the real `createApp` against the test replica set. Logs are captured, emails go to an array, and rate limits are opened wide, except where a test exercises them.
  - Helpers sign up, verify and sign in users.
  - `testDatabase()` is the name guard.
- **Likely change:** **a new dependency or setting in `createApp`.** Thread it through here so every integration test gets it.

### `integration/auth.test.ts`
- **What it covers:**
  - signup never reveals existing accounts;
  - verification is single-use and gates Sheets and Gmail;
  - login answers generically, refresh rotates, and reuse logs the user out everywhere;
  - access tokens: tampering and expiry;
  - logout and logout-everywhere;
  - forgot/reset password;
  - change password keeps only the current session;
  - lockout after 10 failures;
  - account deletion in one transaction;
  - Google sign-in: state, PKCE, nonce, and pre-hijack.
- **Likely change:** any change to `modules/auth` or `lib/oauth.ts` lands here.

### `integration/checks.test.ts`
- **What it covers:**
  - the HTTP contract for checks, preview and history;
  - summaries store counts only;
  - inclusive limits over HTTP;
  - an idempotent upload replays; a different body under the same key conflicts;
  - a database outage: `/health` stays up, while `/ready` and writes answer 503 without driver details.

### `integration/import.test.ts`
- **What it covers:**
  - **Gmail:** separate consent, a protected stored grant, sends exactly once, disconnects, and is disabled when unconfigured.
  - **Sheets:**
    - the `drive.file` scope, PKCE, state, cancel, and the token kept server-side;
    - the binding cookie's flags;
    - RAW values;
    - column settings and the dataset hash checked before any Google call;
    - exact row counts;
    - no partial success and no duplicate spreadsheets on retry.

### `integration/jobs.test.ts`
- **What it covers:**
  - transient failures retry with backoff, and permanent ones stop;
  - at most 2 jobs run at once;
  - a job whose worker died is requeued and completes;
  - a live lock is not stolen;
  - a worker only claims job types it can run.

### `integration/ownership.test.ts`
- **What it covers:** checks, history, jobs and Google connections are scoped to their owner. Another user's resource answers 404.
- **Likely change:** **a new user-owned resource.** Add a cross-user case here.

### `integration/security.test.ts`
- **What it covers:**
  - one error shape, with a `requestId` that also appears in the logs and no stack traces;
  - security headers (CSP, nosniff, frame-ancestors, no `x-powered-by`);
  - CORS allows only the frontend origin;
  - state-changing requests need the right Origin;
  - logs exclude secrets, emails and CSV values;
  - every rate limit answers 429 with `Retry-After`.

### `integration/startup.test.ts`
- **What it covers:**
  - an invalid environment is refused without revealing values;
  - a cold start with Mongo absent, then recovery, runs migrations and serves requests.
