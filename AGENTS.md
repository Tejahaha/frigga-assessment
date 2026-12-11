# Contributor guide

CSV Preflight: React frontend, Express + MongoDB backend, pure CSV rules. Setup and commands are in README.md.

## Project map

| Area | Where |
| --- | --- |
| UI, pages, styles | `frontend/src` (theme in `frontend/src/styles/theme.css`) |
| CSV rules and export logic | `backend/core/src` |
| Shared non-secret policy (limits, type rules, routes, rate limits, auth timings) | `shared/app.config.ts` |
| Request schemas shared by server and pages | `shared/schemas.ts` |
| HTTP modules (routes → controller → service → repository), middleware, Mongoose models, config | `backend/src` |
| Tests | `backend/tests/unit`, `backend/tests/integration` (real Mongo replica set), `frontend/src/**/*.test.tsx` |
| Browser checks, runners, local Mongo | `backend/scripts` |
| Fixtures and expected results | `backend/fixtures` |
| API contract | `backend/src/modules/docs/openapi.ts` + `backend/openapi.components.yaml` (`npm run openapi`) |
| Design decisions | `docs/DESIGN-DECISIONS.md` |

## Read on demand

Read only what the change touches.

- Styling: the affected component and `frontend/src/styles/theme.css`.
- Validation: the rule in `backend/core/src`, its fixture in `backend/fixtures`, and `backend/tests/unit.test.ts`.
- API or Sheets: the module in `backend/src/modules`, `shared/schemas.ts`, `backend/openapi.components.yaml`, `backend/tests/contract.ts`, and the matching integration test.
- Auth or accounts: `backend/src/modules/auth`, `backend/src/middleware/auth.ts`, `frontend/src/api/client.ts`, `frontend/src/auth`.

## Change rules

- Original downloads stay byte-exact. Cleaned downloads keep original header and row order and preserve cells except for user-applied fixes. Preview, cleaned download and Sheets import use the same working copy.
- Never store uploaded cells, row emails, filenames or per-row errors in Mongo. History is summary counts only, scoped to the owning account; another user's data answers 404.
- Secrets and Google tokens stay server-side; Google grants and job files are encrypted. The access token lives only in memory.
- Change shared limits, type rules and routes in `shared/app.config.ts`, and request shapes in `shared/schemas.ts`, not in copies.
- Record new architectural choices in `docs/DESIGN-DECISIONS.md`.
- Ask before adding a dependency.

## Verification

- Run the narrowest test that proves the change (`npm run test:unit`, `test:frontend`, `test:integration`, `test:e2e`, `test:import`, ...). `npm run verify` runs everything.
- User flows: exercise the built app in a browser. Persistence: real Mongo replica set, not mocks.
- Report the commands you actually ran, their results, and known limitations.
