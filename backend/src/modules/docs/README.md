# backend/src/modules/docs/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [openapi.ts](openapi.ts) | Browser-safe request schemas and the response-component YAML. | The OpenAPI document returned by loadOpenApi. | Keep documented request shapes tied to the schemas the API enforces. |
| [routes.ts](routes.ts) | Feature services/settings and incoming HTTP requests. | An Express router with its validation, guards and responses. | Serve public API documentation only when mounted by the development app. |
| [write.ts](write.ts) | The OpenAPI document and repository output paths. | backend/openapi.json and docs/postman files on disk. | Run through npm run openapi; generated files are not hand-edited. |


## Read this flow first

In development, GET /docs serves the API-reference page and GET /openapi.json returns the specification. These routes do not require sign-in. Request shapes come from each feature?s schemas.ts; response components come from backend/openapi.components.yaml. The write script generates the committed specification and Postman files.
