# backend/src/modules/auth/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [controller.ts](controller.ts) | Validated account input, browser cookies and OAuth callbacks. | Session JSON, account responses, cookie changes or redirects. | Keep password/session decisions in the service; never return refresh tokens in JSON. |
| [policy.ts](policy.ts) | No runtime input. | Frozen, browser-safe limits and timing defaults. | Edit these values once; do not copy them into callers. |
| [repository.ts](repository.ts) | Models and explicit account/token arguments. | Documents, write results or an account-deletion transaction. | Consume links once; retire refresh tokens atomically. |
| [routes.ts](routes.ts) | Feature services/settings and incoming HTTP requests. | An Express router with its validation, guards and responses. | Run authentication and validation before the feature action. |
| [schemas.ts](schemas.ts) | Untrusted request fields through Zod parse/safeParse. | Validated request values or field-level Zod issues. | Reject unknown fields; the browser can import these schemas without server code. |
| [service.ts](service.ts) | Repositories, settings, email sender and account action arguments. | Public accounts/sessions or a completed account change; invalid actions throw. | Hash passwords, rotate refresh tokens and scope account changes to the caller. |


## Read this flow first

A login takes an email and password. On success it returns an access token and public user, and sets the refresh cookie. On failure it returns a safe account error. Passwords and refresh tokens are not returned as public user fields. Policy and schemas stay in this folder; both the browser and server read the same password rules.
