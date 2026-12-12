# backend/src/middleware/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [auth.ts](auth.ts) | Settings/models, then the request token and current account record. | The current user in response locals, or an authentication/verification error. | Check token version against Mongo; never trust a decoded token by itself. |
| [errors.ts](errors.ts) | An error or success value, response and logger. | Success JSON or a safe status/code/message/request-id error response. | Hide unexpected error details; include retry timing for rate limits. |
| [http.ts](http.ts) | Settings/logger, then each HTTP request and response. | Request ids, logs, security headers, CORS and origin decisions. | Only the configured frontend origin may perform state-changing requests. |
| [idempotency.ts](idempotency.ts) | Models/logger, then account, Idempotency-Key, request fields and file bytes. | A claimed resource id, a replayed response or a conflict/validation error. | Reuse only a matching request; store a request hash instead of uploaded values. |
| [rateLimit.policy.ts](rateLimit.policy.ts) | No runtime input. | Frozen rateLimitPolicy values. | Every limiter reads its defaults here instead of keeping another copy. |
| [rateLimit.ts](rateLimit.ts) | Limiter settings, logger and the request identity. | Fixed-window middleware or token-bucket wait times. | Counters are per process; a rejected request receives retry guidance. |
| [schemas.ts](schemas.ts) | Untrusted record ids or idempotency keys through Zod parse/safeParse. | Validated identifiers, or Zod issues. | Reject unknown object fields and malformed identifiers. |
| [upload.ts](upload.ts) | The number of allowed form fields, then an HTTP upload. | The CSV buffer and fields on the request, or a safe upload error. | Enforce byte, file and field limits before feature code runs. |
| [validate.ts](validate.ts) | Zod schemas for body/query/params, then an HTTP request. | Parsed values in res.locals.input, or a field-level validation error. | Only validated values should reach controllers. |


Express middleware. Each file does one job in the request pipeline. Where each one runs is decided in `src/app.ts` (global) and in each `modules/*/routes.ts` (per route):

```
global : requestId → httpLogger → securityHeaders → cors
/api/v1: originCheck → identify → windowLimit("api")
route  : [requireAuth / requireVerified] → [bucketLimit / windowLimit] → [upload | express.json] → [validate] → [idempotent] → handler
end    : notFound → errorHandler
```

Order matters. Rate limits run before the body is parsed, so refused uploads are never read. Idempotency runs after validation, so a bad request does not burn its key.

---

### `http.ts`
- **What it is:** request plumbing.
  - `requestId`: a UUID per request, sent back as the `X-Request-Id` header. It also creates the per-request CSP nonce and sets `Cache-Control: no-store`.
  - `httpLogger`: one log line per request with route, status, duration and userId. Never the body, query or headers.
  - `securityHeaders`: helmet with a strict CSP. Scripts must be `'self'` or carry the nonce; framing is forbidden, and HSTS is on in production.
  - `cors`: allows only `FRONTEND_ORIGIN`, with credentials.
  - `originCheck`: CSRF defence. Every non-GET API request must carry an `Origin` (or `Referer`) equal to `FRONTEND_ORIGIN`, otherwise `403 ORIGIN`.
- **Maintains:** browser-side security for the whole site, including the frontend pages the same server sends.
- **When changed:** every response. `tests/integration/security.test.ts` asserts the headers, CORS and the Origin rule.
- **Likely changes:**
  - **Loading a script, font or image from another domain** (analytics, a font CDN): add that origin to the matching CSP directive (`scriptSrc`, `fontSrc`, `imgSrc`, `connectSrc`). Otherwise the browser blocks it and logs a CSP error.
  - **Allowing a second frontend origin:** `cors` and `originCheck` compare against one value. Change both to check a list, and add the setting in `config.ts`.
  - **Calling the API from Postman or curl:** send an `Origin` header equal to the frontend origin. The generated Postman collection already does this.

### `auth.ts`
- **What it is:**
  - `identify`: reads `Authorization: Bearer <jwt>` on every API request. If the token is valid **and** its `ver` matches the user's current `tokenVersion`, it sets `res.locals.user`. It never rejects on its own.
  - `requireAuth`: 401 when there is no user.
  - `requireVerified`: 403 `EMAIL_NOT_VERIFIED` for unverified accounts. It guards Sheets and Gmail.
  - `currentUser(res)`: reads the user.
- **Maintains:** "log out everywhere", password reset and refresh-token theft detection work by bumping `tokenVersion`, which kills every older access token at once. This costs one small Mongo read per authenticated request.
- **When changed:** who can call what.
- **Likely changes:**
  - **Guarding a new route:** add `requireAuth` (or `requireVerified`) to it.
  - **Dropping the per-request user lookup** for speed: access tokens would then survive logout-everywhere until they expire (15 min). Don't, unless that trade-off is acceptable.

### `rateLimit.ts`
- **What it is:**
  - `windowLimit`: an express-rate-limit fixed window, keyed by user id when signed in, otherwise by IP. It answers `429` with `Retry-After`.
  - `TokenBucket` and `bucketLimit`: burst N, then one token per refill interval. Used for uploads and email.
- **Maintains:** the limits in `backend/core/src/csv.policy.ts` → `rateLimits`:
  - API: 100 per minute.
  - Failed auth attempts: 20 per 5 min per IP.
  - Refresh: 30 per 15 min.
  - Uploads: a burst of 10, then 1 every 6 s.
  - Email: a burst of 5, then 1 every 30 s.
- **When changed:** how quickly users hit "Too many requests".
- **Likely changes:**
  - **Tuning a limit:** edit `backend/src/middleware/rateLimit.policy.ts`. `UPLOAD_BURST` in `.env` overrides only the upload burst.
  - **Running more than one server instance:** counters live in process memory (see the `Design note:` comment). Each instance counts separately, and counters reset on restart. Move to a shared store (Redis) at that point.

### `upload.ts`
- **What it is:** `upload(fields, required)`: multer with memory storage. It accepts one CSV file in the `file` field plus up to `fields` text fields. The size cap comes from `LIMITS.bytes` (1 MiB from `backend/core/src/csv.policy.ts`). Over-limit uploads get `413 LIMIT_FILE_SIZE`. Before answering, the rest of the body is drained, so the browser sees the 413 and not a connection reset.
- **Maintains:** uploaded files never touch disk or a public folder. The filename is ignored; the content is what gets checked.
- **When changed:** every upload route (checks, preview, evaluate, imports).
- **Likely changes:**
  - **Raising the file size limit:** edit `csvPolicy.maxFileBytes` in `backend/core/src/csv.policy.ts`. That also changes the browser's picker check, the parser limit and memory per request (files are held in RAM).
  - **Accepting a new text field on a route:** raise that route's `upload(n)` count, and validate the field (`validate` or the service's parser).

### `validate.ts`
- **What it is:** `validate({ body, query, params })` runs Zod schemas from the owning feature's `schemas.ts`. Parsed values go to `res.locals.input`. The first problem becomes a `400 VALIDATION` error with a per-field list.
- **Maintains:** every JSON body and query is checked at the trust boundary. The schemas are strict, so unknown fields fail.
- **When changed:** all validated routes.
- **Likely change:** **a new field in a request.** Change the schema in the owning feature's `schemas.ts`. The frontend form uses the same schema, so both sides agree. Then regenerate the spec with `npm run openapi`.

### `idempotency.ts`
- **What it is:** `idempotent(models, logger)`. It requires an `Idempotency-Key` UUID header and claims `(userId, key)` atomically in `idempotencyKeys`.

  | Request | Result |
  | --- | --- |
  | Same key + same request, finished | Stored response replayed (`Idempotent-Replayed: true`) |
  | Same key + different request | `409 IDEMPOTENCY_KEY_REUSED` |
  | Same key while the first is still running | `409 IDEMPOTENCY_IN_PROGRESS` |
  | Same key after a failure | Runs again with the **same** `resourceId`, so the summary or job isn't duplicated |

  It wraps `res.json` so the record is settled before the response leaves.
- **Maintains:** double clicks and network retries never create two history entries, two jobs, two spreadsheets or two sent emails. Records expire after 24 h.
- **When changed:** checks upload, Sheets import and Gmail send.
- **Likely changes:**
  - **Making a new state-changing route retry-safe:** add `idempotent(models, logger)` after `validate`, and create the resource with `res.locals.resourceId` as its id.
  - **Changing the 24 h `TTL_MS`:** shorter means an old retry may run twice; longer means more rows in Mongo.

### `errors.ts`
- **What it is:**
  - `notFound`: `404 "API route not found."`
  - `errorHandler`: turns any thrown error into `{ success: false, error: { code, message, details?, requestId } }`. Known `AppError`s keep their status and code. Body-parser errors become 413 or 400. Mongo outages become `503 DB_UNAVAILABLE`. Everything else becomes `500 INTERNAL` with a generic message. 5xx errors are logged, and 500s go to Sentry.
  - `ok(res, data, status)`: the success envelope `{ success: true, data }`.
- **Maintains:** one response shape, and no stack traces or driver details sent to the browser.
- **When changed:** every error response. The frontend `api/client.ts` reads this shape.
- **Likely change:** **mapping another library's error to a clean status.** Add a branch in the `safe` chain, as is done for `entity.too.large`.
