# README Drift Reviewer — Manual run

Status: **Manual**. No automatic branch-push trigger was observed. Independent verification and outcome remain for the owner.

Commands run for this manual packaging pass: `npm.cmd run verify` independently in `frontend/` and `backend/`. Frontend lint and TypeScript checks passed, but Vite build exited 1 because it could not unlink a file in `frontend/dist` (`EPERM`). Backend lint, typecheck and format check passed, but TypeScript build exited 1 because it could not write `backend/dist` (`EPERM`). These are observed filesystem failures, not passing verification gates. No test suite or live sign-in was run.

## Findings from this checkout

- Root README setup described a prior laptop-specific `.env` move. `backend/dev.mjs` and `backend/package.json` load `backend/.env` when run from that folder; `backend/.env.example` lists settings. `frontend/vite.config.js` binds `127.0.0.1:5173` and proxies `/api` to `127.0.0.1:3000`. `backend/src/config.ts` defaults the API to `127.0.0.1:3000` and uses the configured origins. README updated.
- `backend/src/db/connection.ts` and `backend/src/modules/health/routes.ts` require MongoDB replica-set support for readiness. Without SMTP in development, `backend/src/services/email.ts` prints the signup verification mail to the backend terminal. README updated.
- README's “Google setup above” reference had no target. It now links to `backend/.env.example`, where the callback paths and separate Google settings are documented.
- `frontend/src/features/landing/Landing.tsx` imports `./styles/landing.css`; Git does not track that file. `frontend/src/features/landing/components/LaunchVideoCover.tsx` defaults to `landing/videos/walkthrough.mp4` and supports `VITE_DEMO_VIDEO_URL`. The untracked `frontend/public/landing/videos/demo.mp4` is not the bundled player source. Owner will inspect its content before any staging decision.
- `docs/troubleshooting.md` retains the localhost:5173 password sign-in error, origin configuration and a reported HTTP redirect retest. It explicitly says the original request headers and successful browser sign-in were not verified. This report is currently untracked.
- Older `docs/agents_op/` reports cite ignored `evidence/` logs and test runners absent from this checkout. Their historical results are not current verification. Exclude those reports and `docs/agents/*.txt` from this proposed docs set unless separately revised. A sign-out race in `docs/agents_op/bugs.md` was not reproduced here; sign-out logic was untouched.

## Independent verification / outcome — owner to fill

- Reviewer:
- Date and branch:
- Clean-checkout commands and results:
- Links and assets checked:
- Video privacy review:
- Decision on untracked `demo.mp4`:
- Outcome / remaining work:
