# backend/src/modules/checks/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [controller.ts](controller.ts) | Authenticated requests with uploaded bytes or validated history query. | Check/preview JSON, a queued job id or summary history. | Return row data only in the response; idempotency remembers summary identity. |
| [policy.ts](policy.ts) | No runtime input. | Frozen, browser-safe limits and timing defaults. | Edit these values once; do not copy them into callers. |
| [repository.ts](repository.ts) | Models, owner id, counts and optional history cursor. | A summary, a page of summaries or no matching record. | Filter reads by owner; never persist filenames, cell values or row errors. |
| [routes.ts](routes.ts) | Feature services/settings and incoming HTTP requests. | An Express router with its validation, guards and responses. | Run authentication and validation before the feature action. |
| [schemas.ts](schemas.ts) | Untrusted request fields through Zod parse/safeParse. | Validated request values or field-level Zod issues. | Reject unknown fields; the browser can import these schemas without server code. |
| [service.ts](service.ts) | Account id, CSV bytes, request fields and repositories. | Checked rows, a preview, account history or a queued evaluation. | Store only summary counts; preview does not write check history. |


## Read this flow first

A check takes an authenticated account and one CSV upload. It returns the original header, passing and rejected records, counts, and export eligibility. If any row passes, only the summary counts are stored for that account. A preview takes the same bytes plus column settings/fixes and returns the new working copy without adding history.
