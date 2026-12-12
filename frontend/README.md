# frontend/

An independent React/Vite application. Install and run this folder without the backend source tree.

## Commands

```sh
npm ci
npm run dev
```

The browser opens at http://127.0.0.1:5173. Start the API separately on port 3000. Set VITE_API_PROXY_TARGET in frontend/.env.local if its address differs. Only public browser configuration belongs here; Atlas, SMTP, encryption and Google secrets stay in backend/.env.

npm run build checks TypeScript and writes dist/. npm run preview serves that build locally with the same API proxy. npm run verify runs lint and the build. Each command uses this folder's dependencies and configuration.

## How requests reach the backend

The browser requests relative /api paths. Vite forwards those requests to the API and keeps the original browser origin. The backend should use APP_ORIGIN and FRONTEND_ORIGIN http://127.0.0.1:5173 in development. Register Google callbacks under that public origin with their /api/v1/... paths; they pass through Vite too. This keeps HttpOnly cookies and OAuth BroadcastChannel messages on the same origin.

Local HTML navigation through `localhost` redirects to `127.0.0.1` in both development and preview, preserving the port, path and query. This prevents login submissions from using the wrong browser origin. See [local troubleshooting](../docs/troubleshooting.md).

For production, use a static host with an index.html fallback and a reverse proxy for /api. The build has no dependency on a running API, but signed-in features need that API at runtime. Vite's proxy is development/preview configuration, not a setting embedded in the production bundle.

## Source folders

| Folder | Owns |
| --- | --- |
| src/app/ | Startup, routing, navigation and global styles |
| src/features/landing/ | Home page, headline animation and walkthrough |
| src/features/checks/ | Uploads, results, rules, fixes, templates and history |
| src/features/auth/ | Account-entry pages, session context and form schemas |
| src/features/account/ | Account settings |
| src/features/import/ | Downloads, Sheets import and destination guides |
| src/features/contacts/ | Row contact actions and Gmail |
| src/features/evaluation/ | Model-comparison controls and requests |
| src/features/stories/ | Guided product examples |
| src/shared/ | Reusable API, types, controls, branding and helpers |
| public/branding/ | Logos, product marks, icons, backgrounds and brand designs |
| public/landing/ | Walkthrough video, posters and illustration |
| public/checks/ | Downloadable fictional demo |

Each feature folder has a short README describing its files and boundaries. The app starts from src/app/main.tsx. Global CSS stays in app/styles/ in its existing order; feature-only styles stay with the feature.

The browser has its own API contracts and helpers. The backend remains authoritative for validation, account security and CSV checks. Keep the frontend contracts compatible when the API changes. No frontend source imports backend files.
