# Contributor guide

CSV Preflight: React frontend, Express + MongoDB backend, pure CSV rules. Setup and commands are in README.md.

## Project map

| Area | Where |
| --- | --- |
| UI, pages, styles | `frontend/src` (theme in `frontend/src/styles/theme.css`) |
| CSV rules and export logic | `backend/core/src` |
| Shared non-secret policy (limits, type rules, routes) | `shared/app.config.ts` |
| HTTP, Mongo repository, Google Sheets | `backend/src` |
| Tests | `backend/tests` (unit, integration, startup, import) |
| Browser checks, runners, local Mongo | `backend/scripts` |
| Fixtures and expected results | `backend/fixtures` |
| API contract | `backend/openapi.yaml` |

## Read on demand

Read only what the change touches.

- Styling: the affected component and `frontend/src/styles/theme.css`.
- Validation: the rule in `backend/core/src`, its fixture in `backend/fixtures`, and `backend/tests/unit.test.ts`.
- API or Sheets: `backend/openapi.yaml`, `backend/tests/contract.ts`, and the integration or import tests.

## Change rules

- Original downloads stay byte-exact. Cleaned downloads keep original header and row order and preserve cells except for user-applied fixes. Preview, cleaned download and Sheets import use the same working copy.
- Never store uploaded cells, emails, filenames or per-row errors in Mongo. History is summary counts only.
- Secrets and Google tokens stay server-side.
- Change shared limits, type rules and routes in `shared/app.config.ts`, not in copies.
- Ask before adding a dependency.

## Verification

- Run the narrowest test that proves the change (`npm run test:unit`, `test:integration`, `test:e2e`, `test:import`, ...). `npm run verify` runs everything.
- User flows: exercise the built app in a browser. Persistence: real Mongo, not mocks.
- Report the commands you actually ran, their results, and known limitations.
