# backend/core/src/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [columns.ts](columns.ts) | Headers, cell values and optional overrides. | Column descriptions, validated overrides and date/type matching results. | Compare trimmed values without rewriting the original cells. |
| [contact.ts](contact.ts) | Row cells, their column descriptions and an optional country dial code. | Distinct usable email addresses and phone numbers. | Do not turn identifiers or arbitrary text into phone numbers. |
| [csv.policy.ts](csv.policy.ts) | No runtime input; consumers read these browser-safe constants. | Frozen csvPolicy and csvMessages definitions. | Change a rule here once so parser, upload checks and browser guidance agree. |
| [errors.ts](errors.ts) | An HTTP status, stable error code, message and optional details. | An AppError that callers can translate into an API response. | Keep unexpected implementation errors separate from expected user errors. |
| [evaluate.ts](evaluate.ts) | A checked working copy, applied operations and model choices. | Reproducible fold scores, a comparison verdict and warnings, or AppError. | Use passing rows only; refuse leakage and datasets too small for comparison. |
| [evaluation.policy.ts](evaluation.policy.ts) | No runtime input. | Frozen evaluationPolicy constants. | Keep model choices deterministic and bound numeric work. |
| [export.ts](export.ts) | A check result or cells to examine for spreadsheet formulas. | Cleaned/rejected CSV text, export rows, or a formula-risk decision. | Block unsafe exports; keep the original header and unchanged cell values. |
| [index.ts](index.ts) | CSV bytes and optional column rules. | Headers, column types, passing/rejected rows, counts and export eligibility. | Keep original cell values and row order; throw AppError for whole-file problems. |
| [operations.ts](operations.ts) | Original CSV bytes, column overrides and a list of operations. | A checked working copy, removed record numbers and examples of each change. | Prefer passing duplicates; preserve source bytes and surviving row order. |
| [read.ts](read.ts) | Uploaded bytes or decoded CSV text. | Parsed records and notices, or an AppError explaining why reading failed. | Detect separators outside quoted fields; preserve quoted commas and newlines. |
