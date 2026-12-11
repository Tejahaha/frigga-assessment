# backend/scripts/

Tooling that is **not** part of the running server: test runners, browser suites, a local Mongo, the fixtures generator and the full `verify` gate. All of them are started through root `package.json` scripts.

**Shared conventions:**
- Every script that needs Mongo starts its **own throwaway** Mongo under `.runtime/mongo-<uuid>`, using the pinned binary (7.0.24) cached in `.cache/mongodb`. It never connects to your dev database.
- Database names must match `csv_preflight_test_*` (`testDatabase()` refuses others).
- Browsers come from `.cache/playwright`. Temp files go to `.runtime/`.
- Results and screenshots go to `evidence/` (git-ignored).
- The TypeScript scripts are compiled by `run.mjs` (`tsconfig.tests.json`) into `.runtime/compiled/`. The `.mjs` browser suites import that compiled output, which is why their npm scripts run `compile:tests` first.
- Each browser suite runs the **built** server (`dist/backend/src/main.js`), so run `npm run build` first.

| npm script | File | Port |
| --- | --- | --- |
| `verify` | `gate.mjs` | (none) |
| `mongo:local` | `local-mongo.ts` via `run.mjs` | 27017 |
| `test:integration` | vitest via `run.mjs` | (none) |
| `test:e2e` / `smoke` | `e2e.ts` via `run.mjs` | 3187 |
| `test:import` | `import-e2e.ts` via `run.mjs` | 3191, 3192 + Google stub on a random port |
| `measure` | `measure.ts` via `run.mjs` | in-process |
| `fixtures` | `fixtures.ts` via `run.mjs` | (none) |
| `test:ui` | `ui-smoke.mjs` | 3193 |
| `test:hero` | `hero-smoke.mjs` (+ `hero-reference.mjs`) | 3194 |
| `test:ghost` | `ghost-smoke.mjs` (+ `hero-reference.mjs`) | 3195 |

If a port is taken (another run still going), that suite fails to start: stop the other run and retry.

---

### `gate.mjs` (`npm run verify`)
- **What it is:** runs these 13 steps in order, stopping at the first failure:
  1. lint
  2. typecheck
  3. unit tests
  4. frontend tests
  5. integration tests
  6. build
  7. e2e
  8. import
  9. ui
  10. hero
  11. ghost
  12. smoke
  13. measure
  Each step's output goes to `evidence/final-<task>.log`; the summary goes to `evidence/final-gate.json`.
- **Maintains:** one command that proves the whole app works before a commit. CI (`.github/workflows/check.yml`) relies on the same scripts.
- **Likely changes:**
  - **Adding a new suite:** add its npm script name to the list.
  - **Removing a slow step locally:** don't edit the list. Run the individual scripts instead.

### `run.mjs`
- **What it is:** compiles the test TypeScript (`tsconfig.tests.json` → `.runtime/compiled`), sets `TEMP`, Playwright and Mongo cache paths, then runs one named task: `mongo`, `integration`, `e2e`, `import`, `measure` or `fixtures`.
- **Likely change:** **a new TypeScript script.** Add it to `tasks` and add an npm script that calls `node backend/scripts/run.mjs <name>`.

### `mongo.ts`
- **What it is:** helpers for tests and scripts.
  - `isolatedMongo()`: a standalone throwaway Mongo.
  - `isolatedReplSet()`: a single-node replica set on a free port. Transactions need a replica set.
  - `testDatabase()`: the name guard.
  - `signInBrowser()`: creates a verified account through the real API, flipping `emailVerified` in the test DB in place of clicking the email link, then signs in through the login page.
  - `openDb()`: a raw connection for assertions.
- **Maintains:** browser suites start signed in with a real refresh cookie.
- **Likely changes:**
  - **Login page labels or button text:** if you change "Email", "Password" or "Sign in" on the login page, update `signInBrowser`, or every browser suite fails at sign-in.
  - **Mongo version:** change it here, in `local-mongo.ts` and in `tests/setup/mongo.ts` together. The first run then downloads the new binary.

### `local-mongo.ts` (`npm run mongo:local`)
- **What it is:** your **persistent** development Mongo: replica set `rs0` on 127.0.0.1:27017, with data in `.runtime/dev-mongo`. It exits with a message if the port is taken (for example by a system MongoDB service). It prints the `MONGO_URI` to put in `.env`.
- **Likely changes:**
  - **A different port or data folder:** set `LOCAL_MONGO_PORT` or `LOCAL_MONGO_DIR` instead of editing, and update `MONGO_URI` to match.

### `e2e.ts` (`npm run test:e2e`, also `smoke`)
- **What it is:** the main browser test on the built server with real Mongo. It covers sign-in, uploading the demo file, the 100/97/3 counts, the original download byte-for-byte, the cleaned export (97 rows), history, a database outage and recovery, and more. It writes `evidence/built-server.log`.
- **Maintains:** the core user journey works end to end.
- **Likely change:** **UI text or flow changes** on the checker. Update the matching locators and assertions here. Never weaken the count or byte-equality checks.

### `import-e2e.ts` (`npm run test:import`)
- **What it is:** a browser test of the final export step. A local HTTP stub stands in for Google (consent, token, Sheets API, Gmail). It covers consent allow, deny and hold, RAW values, retry without duplicate spreadsheets, and Gmail send. It writes `evidence/import/`.
- **Maintains:** the browser → server → Google request path, without needing a real Google account.
- **Likely change:** **new Google behaviour.** Teach the stub the new endpoint (`stub` handler at the top) and assert the calls it records.

### `ui-smoke.mjs` (`npm run test:ui`)
- **What it is:** a broad UI walk-through:
  - layouts at several widths;
  - keyboard focus;
  - the column panel, fixes, account page and auth pages;
  - a "database down" step that stops Mongo mid-session.
  It writes screenshots to `evidence/ui/<round>-pass/`.
- **Likely change:** **UI changes.** Update selectors and expected text. The database-down step is timing-sensitive; a rare timeout there is usually a slow machine, not a bug.

### `hero-smoke.mjs` and `hero-reference.mjs` (`npm run test:hero`)
- **What it is:** checks the landing hero headline animation:
  - the outline draw and four-color wipe run on fresh load and reload;
  - hover redraws the outline while keeping the fill in place;
  - the layout matches a reduced-motion reference rendering at five widths.
  `hero-reference.mjs` holds the shared title and the reference measurement. The suite writes `evidence/stroke-text/`.
- **Likely change:** **changing the hero headline.** Update `heroTitle` in `hero-reference.mjs`. Both hero and ghost suites use it.

### `ghost-smoke.mjs` (`npm run test:ghost`)
- **What it is:** checks the GhostFibers WebGL background:
  - it renders, animates, and pauses offscreen;
  - it respects reduced motion;
  - it recovers from a lost WebGL context;
  - it falls back without WebGL;
  - sign-in shares the same fibers.
  It writes `evidence/ghost/`.
- **Likely change:** **moving or removing the fibers on a page.** Update the matching assertion (for example `signInSharesHeroFibers`).

### `measure.ts` (`npm run measure`)
- **What it is:** timing measurements. It signs up in-process (supertest), uploads synthetic 100, 1,000 and 5,000-record files and records durations and memory to `evidence/performance.json`.
- **Likely change:** **adding a size to measure.** Edit the `[100, 1000, 5000]` list.

### `fixtures.ts` (`npm run fixtures`)
- **What it is:** generates fictional orders data. It **rewrites**:
  - `backend/fixtures/demo.csv`;
  - `demo.expected.json`;
  - `export-blocked.csv`;
  - `malformed.csv`;
  - **and `frontend/public/demo.csv`**, the demo users try on the site.
  `synthetic(n)` is also used by `measure.ts`.
- **Maintains:** the demo's three planted problems:
  - record 99 has one cell too few;
  - record 100 has a bad email;
  - record 101 is an exact copy of record 2.
  These give 100 total, 97 passed and 3 rejected.
- **Likely change:** **changing the demo data.** Edit `order()` or the planted rows. You must also update the hard-coded expectations written to `demo.expected.json` in this same file. Unit, e2e and UI tests assert those numbers. See `backend/fixtures/README.md`.
