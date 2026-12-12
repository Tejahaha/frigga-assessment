# backend/src/modules/jobs/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [policy.ts](policy.ts) | No runtime input. | Frozen, browser-safe limits and timing defaults. | Edit these values once; do not copy them into callers. |
| [repository.ts](repository.ts) | Settings/models, owner id, job id and payload/progress/outcome. | Job documents, decrypted payloads/results or write results. | Owner-scope user reads; bind encrypted files to job id and direction. |
| [routes.ts](routes.ts) | Feature services/settings and incoming HTTP requests. | An Express router with its validation, guards and responses. | Run authentication and validation before the feature action. |
| [worker.ts](worker.ts) | Job repository, registered handlers, logger and worker options. | A worker with start/stop; handlers update progress and final results. | Claim work atomically, recover expired locks and wait for in-flight work on stop. |


## Read this flow first

A user polls GET /api/v1/jobs/:id with a bearer token. The response reports status, attempts and any available result/error. Another owner sees 404. The worker uses the repository directly to claim work; it does not enter through a user HTTP route. policy.ts owns attempts, lock time, polling and retention.
