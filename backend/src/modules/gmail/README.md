# backend/src/modules/gmail/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [policy.ts](policy.ts) | No runtime input. | Frozen, browser-safe limits and timing defaults. | Edit these values once; do not copy them into callers. |
| [routes.ts](routes.ts) | Feature services/settings and incoming HTTP requests. | An Express router with its validation, guards and responses. | Run authentication and validation before the feature action. |
| [schemas.ts](schemas.ts) | Untrusted request fields through Zod parse/safeParse. | Validated request values or field-level Zod issues. | Reject unknown fields; the browser can import these schemas without server code. |
| [service.ts](service.ts) | Settings/grant store, then sender, recipient, subject and message text. | Connection status, disconnect result or a send receipt/error. | Remember uncertain sends at the HTTP boundary; do not blindly resend. |


## Read this flow first

Sending takes a verified account, a connected sender, a retry key, and sender/to/subject/body fields. It returns a send receipt or a clear refused/unknown outcome. A retry key prevents an uncertain send from being sent again automatically. policy.ts owns draft bounds; schemas.ts validates the draft before the service contacts Google.
