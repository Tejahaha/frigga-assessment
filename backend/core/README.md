# backend/core/

The CSV rules engine. **Pure functions only**: no database, no network, no files. It takes bytes and settings and returns results. The API (`backend/src`) calls it, and the browser test scripts import the compiled version to compute expected results.

Because it is pure, a change here changes every place a CSV is judged: the first check, every recheck and preview, the cleaned download, the Google Sheets import and the model comparison. Those all run the same functions on the same working copy, so they stay in agreement.

**Before changing anything here:**
- Read the change rules in `AGENTS.md`: original downloads stay byte-exact; cleaned downloads keep header and row order.
- Run `npm run test:unit` (`backend/tests/unit/core.test.ts`).
- If counts on the demo file change, see `backend/fixtures/README.md`.

Most tunable numbers (limits, inference thresholds, header words, email pattern, evaluation settings) are **not** in this folder. They live in `shared/app.config.ts` under `csv` and `evaluation`.

## Pipeline

```
bytes ─► read.ts      decode UTF-8, pick delimiter, parse quotes   (refuse with a line number)
      ─► index.ts     header row, limits, per-row checks            → CheckResult
      ─► columns.ts   column types, evidence, user overrides
      ─► operations.ts  replay user fixes (dedupe, dates, fill, multiply) → PreviewResult
      ─► export.ts    cleaned rows / CSV, formula-injection guard
      ─► evaluate.ts  optional: does a new column improve a simple model?
```

---

### `src/index.ts`
- **What it is:** the entry point and the main checker. `inspect(bytes, overrides)` runs reading, then the header, then the columns, then every data row, then the export eligibility check. It also exports the shared types (`CheckResult`, `Summary`, `Issue`, `Row`) and `LIMITS`.
- **Maintains:**
  - **Per-row error codes:** `WRONG_COLUMN_COUNT`, `DUPLICATE_ROW`, `REQUIRED`, `TYPE_CONFLICT`, `DUPLICATE_VALUE`.
  - **Pass/reject counts.** Invariant: total = passed + rejected.
  - **The `Summary` shape**, which is the only thing saved to history: counts and error-code counts, never values.
  - **Export eligibility:** ambiguous dates and formula cells block export.
- **When changed:** the response the frontend renders changes. So do history counts, the demo fixture expectations, `openapi.components.yaml` (`CheckResult`) and the browser tests that assert counts.
- **Likely changes:**
  - **A new row rule or error code:**
    - add the code where the row is checked;
    - add it to `Issue["code"]` and to the `Issue` schema in `openapi.components.yaml`;
    - give it a frontend message.
    - **Effect:** rows that used to pass may now be rejected, so the demo counts (100/97/3) can move.
  - **Treating exact duplicate rows differently:** this changes `DUPLICATE_ROW` handling and the demo's third rejected record.
  - **Adding a field to `Summary`:** the field then gets stored in Mongo (`src/db/models.ts` → `checkSchema`, and `checks/repository.ts`). Never add values or column names: history holds counts only.

### `src/read.ts`
- **What it is:** turns raw bytes into records.
  - `decodeUtf8` refuses Excel workbooks and anything that isn't UTF-8.
  - `pickDelimiter` detects `;`, tab or `|` when the file isn't comma-separated.
  - `parseText` keeps a stray quote inside a value and refuses unclosed quotes, naming the line.
  - `explainTooShort` turns an empty, blank-only or header-only file into a plain message.
- **Maintains:** whole-file errors (`422`) with the line number and cause. Their texts come from `appConfig.messages`. It also produces the "notices" for things it repaired on the user's behalf.
- **When changed:** which files are accepted at all.
- **Likely changes:**
  - **Supporting another delimiter:** add it to `pickDelimiter`.
    - **Effect:** files using it are read instead of refused, and the cleaned CSV still uses commas.
  - **Accepting another encoding:** this changes `decodeUtf8`.
    - **Effect:** non-UTF-8 files stop being refused. Original-download byte equality still holds, because the original bytes are never re-encoded.
  - **Rewording an error:** edit `shared/app.config.ts` → `messages`, not this file. Most tests match on error **codes**; a few also check the text.

### `src/columns.ts`
- **What it is:** column typing and per-cell matching.
  - **Types:** `text`, `number`, `date`, `email`.
  - `buildColumns` infers each column's type from its cells. A type is chosen when at least `inference.minValues` non-blank cells agree at the `inference.agreement` rate. Header words in `textHeaderWords` force text (so `zip` stays text), and words in `typedHeaderWords` set the type on small files.
  - It then applies user overrides: type, required, unique, date order.
  - `parseOverrides` validates the `overrides` request field.
  - `toIsoDate` normalises a date.
- **Maintains:**
  - Dates must be real calendar dates.
  - An ambiguous date like 03/04/2026 waits for the user to choose DMY or MDY (`needsDateOrder`).
  - Cells are compared trimmed and never rewritten.
- **When changed:** which cells raise `TYPE_CONFLICT`, and the column panel in the UI.
- **Likely changes:**
  - **Inference thresholds or header words:** edit `shared/app.config.ts` → `csv.inference`, `textHeaderWords` or `typedHeaderWords`.
    - **Effect:** columns get a different auto-detected type, which changes rejections on files that don't set the type themselves.
  - **A new type (for example `url`):**
    - add it to `TYPES`;
    - add a matcher in `matches`;
    - update the `ColumnOverride` and `Column` schemas in `openapi.components.yaml` and the frontend type picker.
  - **A stricter number pattern (`NUMBER`):** values like `.5` or `+3` would start being rejected in number columns.

### `src/operations.ts`
- **What it is:** user fixes, replayed in order on top of the original file.
  - **Fixes:** `remove_duplicates`, `align_dates`, `fill_blanks` and `multiply`, which adds a column from two others.
  - `replay(bytes, overrides, operations)` re-runs the checker on the result and reports, per fix, which values changed and which rows were removed.
  - `parseOperations` validates the request field. It caps the count at `maxOperations` and refuses unsafe names and fill values, for example formula text.
- **Maintains:** undo by replay. Removing the last fix and replaying gives back the earlier table. Record numbers keep pointing at the original file.
- **When changed:** preview, apply and undo in the checker, the cleaned download, and the Sheets import. All of these call `replay`.
- **Likely changes:**
  - **A new fix kind:**
    - add it to the `Operation` union;
    - parse it in `parseOperations`;
    - apply it in `replay`;
    - add the UI.
  - **Raising `maxOperations`** (in `shared/app.config.ts`): more fixes per file, and slower previews for large files.

### `src/export.ts`
- **What it is:**
  - `exportRows` and `exportCSV` build the cleaned dataset: the header plus the passing rows, with original values in original order. The CSV uses CRLF line endings.
  - `isFormulaRisk` is the spreadsheet formula-injection guard: cells starting with `=`, `+`, `-`, `@`, tab, CR or LF are flagged, except signed numbers and `+country` phone numbers.
- **Maintains:** cleaned download and Sheets import use **the same** `exportRows` output. A file with a formula-risk cell in a passing row cannot be exported cleaned (`EXPORT_BLOCKED`).
- **When changed:** what users download and what lands in Google Sheets.
- **Likely changes:**
  - **Loosening the formula guard:** for example, allowing `-` text.
    - **Effect:** that text could execute as a formula when the CSV is opened in Excel or Sheets. Treat this as a security change. `tests/unit/security.test.ts` covers it.
  - **LF instead of CRLF:** downloads change byte-for-byte. The cleaned-export tests would need updating.

### `src/evaluate.ts`
- **What it is:** an optional "does this column help?" comparison.
  - **Models:** ridge regression for numeric targets, L2 logistic regression for categories.
  - **Method:** k-fold cross-validation with a fixed seed, measured with vs without the candidate column, with leakage and sample-size checks.
  - `parseEvaluation` validates the user's choices.
  - It runs inside a background job (`checks/service.ts` → `evaluateHandler`).
- **Maintains:**
  - Determinism: the same file and choices always give the same verdict.
  - Refusal (`422 EVALUATION_UNAVAILABLE`) when data is too small or leaks the target.
- **When changed:** only the evaluation panel and the `Evaluation` schema.
- **Likely changes:**
  - **Edit `shared/app.config.ts` → `evaluation`:**
    - `minimumRows`, `folds`, `lambda`, `iterations` or `seed`;
    - **Effect:** verdicts and runtime change.
  - **Changing the seed:** fold splits change, so results on the same file shift slightly. The unit test pins deterministic behaviour.

### `src/contact.ts`
- **What it is:** finds actionable contacts (emails and phone numbers) on a rejected row, so the UI can offer "email this person".
  - `isContactEmail` is stricter than the column email rule: one address, with no separators or header syntax.
  - `findContacts` skips ID, ZIP and account-like columns and adds a dial code to local numbers only under phone headers.
- **Maintains:** the Gmail send route also uses `isContactEmail` to vet the sender profile.
- **When changed:** which contact buttons appear on rejected rows.
- **Likely change:** **excluding more header words from phone detection:** edit the word list in `findContacts`.

### `src/errors.ts`
- **What it is:** `AppError(status, code, message, details)`, the one error class. Core throws it; `src/lib/errors.ts` extends it; the API error handler turns it into JSON.
- **When changed:** every error response. Keep the constructor signature stable.
- **Likely change:** none.

### `package.json`
- **What it is:** a stub naming `@preflight/core` as an ES module. Built by the root `tsconfig`.
- **Likely change:** none.
