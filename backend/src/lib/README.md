# backend/src/lib/

Helpers shared by middleware and feature modules. None of these files register routes. Security-sensitive code lives here, so a change here affects every feature that uses it.

---

### `crypto.ts`
- **What it is:** small wrappers on `node:crypto`:
  - `hashPassword`/`verifyPassword`: scrypt. The output looks like `scrypt$N$r$p$salt$hash`; the cost travels with the hash.
  - `dummyHash`: makes "unknown email" take as long as "wrong password".
  - `randomToken`, `sha256`.
  - `encrypt`/`decrypt`: AES-256-GCM, bound to a **context string** (for example `google:sheets:<userId>`), so a sealed value can't be moved to another user or purpose.
  - `signJwt`/`verifyJwt`: hand-written HS256 access tokens. Only the HS256 header is accepted; issuer and expiry are checked.
- **Maintains:**
  - Password storage.
  - Encryption of Google grants, job files and OAuth state.
  - The access-token format.
  - Constant-time comparisons.
- **When changed:** login, every signed-in request, every stored Google grant and every queued job. `tests/unit/security.test.ts` covers it.
- **Likely changes:**
  - **Raising scrypt cost:** change `scryptCost` in `config.ts`. Existing hashes keep verifying with their stored cost; new hashes use the new one.
  - **Moving to RS256 or key rotation:** replace `signJwt`/`verifyJwt` with the `jose` library (see the `ponytail:` comment). That requires asking before adding the dependency.
  - **Changing the encryption format or a context string:** everything already sealed becomes unreadable. Grants then read as "not connected", and queued jobs fail.

### `errors.ts`
- **What it is:** typed errors on top of `core`'s `AppError`. Each has an HTTP status and a stable `code`:

  | Class | Status |
  | --- | --- |
  | `ValidationError` | 400 |
  | `AuthError` | 401 |
  | `ForbiddenError` | 403 |
  | `NotFoundError` | 404 |
  | `ConflictError` | 409 |
  | `PayloadTooLargeError` | 413 |
  | `RateLimitError` | 429, with a `Retry-After` value |
  | `UnavailableError` | 503 |

  `waitText` formats wait times as "40 seconds" or "3 minutes".
- **Maintains:** every expected failure has a stable `code` the frontend can branch on. Anything not thrown as one of these becomes a generic 500.
- **When changed:** the shape and status of error responses.
- **Likely change:** **a new error kind**, for example 422. Throw `new AppError(422, "CODE", "message")` directly; a class is only needed if it is used in many places. Renaming a `code` breaks frontend checks that compare against it.

### `logger.ts`
- **What it is:** one pino logger. It writes JSON in production, pretty output in development, and nothing in tests unless a test passes a destination.
  - `REDACT` lists the paths replaced with `[redacted]`: auth headers, cookies, passwords, tokens, secrets, emails, phone numbers, subjects, bodies, cells, rows and values.
  - `brief(err)` trims driver errors to their name and message.
- **Maintains:** logs never contain credentials, contact details or CSV content. `tests/integration/security.test.ts` checks this.
- **When changed:** every log line.
- **Likely changes:**
  - **Logging a new field that could hold personal data:** add its key to `REDACT`, or it is logged in clear text.
  - **Shipping logs elsewhere** (Datadog, Loki): add a pino transport in production. Redaction still applies first.
  - **Log level:** set `LOG_LEVEL` in `.env`. Production refuses `debug` and uses `info` instead.

### `oauth.ts`
- **What it is:** the Google OAuth round trip, shared by sign-in, Sheets and Gmail.
  - `beginOAuth` creates the state, PKCE verifier and nonce. It stores them hashed and sealed in `oauthStates` (10 min) and sets an HttpOnly `preflight_oauth` cookie that binds the flow to this browser. It then returns Google's consent URL.
  - `finishOAuth` consumes the state once. It returns null if the state is unknown, expired, reused, or from another browser.
  - `exchangeCode` trades the authorization code for tokens.
  - `popupResult` renders the tiny page the consent popup lands on. It posts one fixed word to the app over `BroadcastChannel`. For Sheets it can stay open and navigate to the new spreadsheet.
- **Maintains:** login-CSRF and code-injection protection: someone else's Google grant can never attach to your account. Redirect URIs are `APP_ORIGIN` plus the route from `appConfig.apiRoutes`.
- **When changed:** all three Google flows. `tests/integration/auth.test.ts` and `import.test.ts` exercise it against a local Google stub.
- **Likely changes:**
  - **Changing callback paths:** edit `shared/app.config.ts` → `apiRoutes`. Update the authorized redirect URIs in Google Cloud Console too, or Google answers `redirect_uri_mismatch`.
  - **Popup page text:** edit `popupResult`. Keep it echoing nothing from the request (XSS), and keep the `nonce` on the script (CSP).
  - **Extending the 10-minute state lifetime:** edit `auth.oauthStateMs` in `shared/app.config.ts`.

### `connections.ts`
- **What it is:** load/save/remove of a user's Google grant per purpose (`sheets` or `gmail`). Grants are sealed with AES-GCM, using `google:<purpose>:<userId>` as the context.
- **Maintains:**
  - Tokens never leave the server; the browser only learns connected or not.
  - A grant that can't be decrypted counts as "not connected" rather than an error.
- **When changed:** Sheets import and Gmail send.
- **Likely change:** **storing more about a grant**, for example its scopes. Add the field to `SheetsGrant`/`GmailGrant`; it is sealed with the rest. Old grants simply lack it.

### `sentry.ts`
- **What it is:** turns on Sentry error reporting when `SENTRY_DSN` is set. Before sending, it strips headers, cookies, query strings, bodies and `extra`, reduces the user to an id, and drops http/console breadcrumbs. Only unexpected 500s are reported (see `middleware/errors.ts`).
- **Maintains:** no personal or CSV data reaches Sentry.
- **When changed:** error-monitoring output only.
- **Likely changes:**
  - **Enabling performance tracing:** raise `tracesSampleRate`. That adds overhead, and URLs are then sent with traces.
  - **Using another provider:** replace this file and the `Sentry.captureException` call in `middleware/errors.ts`.
