# Contributor guide

AnyCSV: React frontend, Express + MongoDB backend, pure CSV rules. Setup and commands are in README.md.

## Project map

| Area | Where |
| --- | --- |
| UI, pages, styles | `frontend/src` (theme in `frontend/src/app/styles/theme.css`) |
| CSV rules and export logic | `backend/core/src` |
| Non-secret limits, routes and timings | Owning backend policy files; see `backend/README.md` |
| Request validation | Backend feature schemas; independent browser form schemas in `frontend/src/features/auth/auth.schemas.ts` |
| HTTP modules (routes → controller → service → repository), middleware, Mongoose models, config | `backend/src` |
| API contract | `backend/src/modules/docs/openapi.ts` + `backend/openapi.components.yaml` (`npm run openapi`) |
| Design decisions | `docs/DESIGN-DECISIONS.md` |

## Read on demand

Read only what the change touches.

- Styling: the affected component and `frontend/src/app/styles/theme.css`.
- Validation: the relevant rule in `backend/core/src` and its owning folder README.
- API or Sheets: the module in `backend/src/modules`, its `schemas.ts`, and `backend/openapi.components.yaml`.
- Auth or accounts: `backend/src/modules/auth`, `backend/src/middleware/auth.ts`, `frontend/src/shared/api/client.ts`, `frontend/src/features/auth`.

## Change rules

- Original downloads stay byte-exact. Cleaned downloads keep original header and row order and preserve cells except for user-applied fixes. Preview, cleaned download and Sheets import use the same working copy.
- Never store uploaded cells, row emails, filenames or per-row errors in Mongo. History is summary counts only, scoped to the owning account; another user's data answers 404.
- Secrets and Google tokens stay server-side; Google grants and job files are encrypted. The access token lives only in memory.
- Backend policy/schema files own server validation. The independent frontend keeps compatible local contracts. Never import across frontend/backend folder boundaries or copy server secrets into browser code.
- Record new architectural choices in `docs/DESIGN-DECISIONS.md`.
- Ask before adding a dependency.

## Verification

- Run npm run verify independently from backend/ and frontend/. There is no root npm command.
- Automated tests, local Mongo runners and test fixtures are not included.
- Do not connect to or alter Atlas data for routine code verification. Manually exercise live flows only within the user's authorized scope.
- Report the commands actually run, their results and known limitations.
