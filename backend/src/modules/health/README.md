# backend/src/modules/health/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [routes.ts](routes.ts) | Feature services/settings and incoming HTTP requests. | An Express router with its validation, guards and responses. | Allow public health checks; readiness requires migrations and a replica set. |


## Read this flow first

GET /health answers whether the process is alive. GET /ready also needs Mongo to answer, migrations to have run, and a replica set. These routes do not require sign-in. A process can be alive while readiness returns 503.
