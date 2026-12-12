# backend/src/modules/sheets/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [routes.ts](routes.ts) | Feature services/settings and incoming HTTP requests. | An Express router with its validation, guards and responses. | Run authentication and validation before the feature action. |
| [schemas.ts](schemas.ts) | Untrusted request fields through Zod parse/safeParse. | Validated request values or field-level Zod issues. | Reject unknown fields; the browser can import these schemas without server code. |
| [service.ts](service.ts) | Account grant, selected original/cleaned source, bytes and working-copy changes. | A queued import or a handler result with spreadsheet information. | Use RAW values; retry with the same stored spreadsheet id. |


## Read this flow first

An import takes a verified account, connected Google permission, one file, and the selected source (original or cleaned). Its request includes expectedRows and optional working-copy fields. The API returns a job id. The worker writes RAW values to a new spreadsheet and saves its id so a retry continues the same import. schemas.ts owns the multipart field shape.
