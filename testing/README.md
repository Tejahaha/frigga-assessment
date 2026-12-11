# Test CSVs

All data is fictional. Results below were checked against `backend/core` (`inspect`, `replay`, `evaluate`, `findContacts`). Counts are total/passed/rejected.

## good/ — every row passes and download/Sheets export is allowed

| File | What it exercises |
| --- | --- |
| 01-people-100 | 100 rows, `name,email,department` like the demo |
| 02-contacts-email-phone | 40 rows; each has a contact email and a `+91` phone (Contact panel) |
| 03-sales-regression | 120 rows, ISO dates, numbers. Evaluate: fix `units × unit_price`, target `revenue`, regression → improved |
| 04-churn-classification | 200 rows. Evaluate: fix `monthly_spend × tenure_months`, target `churned`, classification → runs |
| 05-inventory-text-codes | SKU, ZIP and account numbers with leading zeros stay text |
| 06-unicode-quoted-bom-crlf | BOM, CRLF, accents, CJK, Hindi, emoji, quoted commas/newlines/quotes |
| 07-dates-day-first | `25/03/2025` style, unambiguous, no date-order prompt |
| 08-dates-month-first | `03/25/2025` style, unambiguous |
| 09-signed-balances | `-42.50`, `+7` are numbers, not formulas |
| 10-max-5000-records | Exactly the 5,000-record limit |
| 11-minimal-one-row | Header + one row |
| 12-optional-blanks | Blank optional cells pass (no column is required by default) |

## bad/ — rejected file, rejected rows, blocked export, or failing feature

| File | Expected |
| --- | --- |
| 01-empty-file, 02-header-only, 18-only-blank-lines | 422 `EMPTY_CSV`, each with its own message (0 bytes / header only / blank lines) |
| 03-no-header | 422 `NO_HEADER` |
| 04-semicolon, 05-tab, 06-pipe | Accepted 1/1/0, with a notice naming the delimiter; the cleaned CSV uses commas |
| 07-broken-quotes | 422 `CSV_SYNTAX`: "Line 2 opens a quote that is never closed" |
| 08-stray-quote-in-field | Accepted 1/1/0: the quote is kept in the value, with a notice naming the line |
| 09-latin1, 10-utf16le-with-bom, 11-utf16le-no-bom | 422 `INVALID_UTF8` |
| 12-excel-xlsx-renamed, 13-excel-xls-renamed | 422 `EXCEL_FILE` |
| 14-too-many-records-5001 | 413 `RECORD_LIMIT` |
| 15-too-many-columns-201 | 413 `COLUMN_LIMIT` |
| 16-field-too-long-4097 | 413 `FIELD_LIMIT` |
| 17-file-over-1mib | 413 `FILE_LIMIT` |
| 20-wrong-column-count | 4/2/2 `WRONG_COLUMN_COUNT` |
| 21-duplicate-rows | 4/2/2 `DUPLICATE_ROW` |
| 22-type-conflicts | 13/10/3 `TYPE_CONFLICT` (bad email, number, impossible date) |
| 23-formula-injection | 5/5/0, export blocked `FORMULA_PREFIX` |
| 24-formula-in-header | 1/1/0, export blocked `FORMULA_PREFIX` |
| 25-ambiguous-dates, 26-mixed-date-orders | export blocked `DATE_ORDER` until you pick day/month order |
| 27-all-rows-rejected | 3/0/3, nothing to download or import |
| 28-blank-required-values | Mark `name` and `email` required → 4/1/3 `REQUIRED` |
| 29-duplicate-emails | Mark `email` unique → 4/2/2 `DUPLICATE_VALUE` (case/space-insensitive) |
| 30-internal-blank-record | 3/2/1 `WRONG_COLUMN_COUNT` |
| 40-evaluate-too-few-rows | Evaluate (fix `units × price`, target `revenue`) → needs 50 rows |
| 41-evaluate-one-class | Evaluate classification on `churned` → target is constant |
| 42-contact-unsafe-emails | Multi-address, `Name <addr>`, CRLF header injection: no usable contacts |
