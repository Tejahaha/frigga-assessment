# backend/src/db/

## Files at a glance

Each source file starts with its input, output and expected-behavior notes. The same boundaries are summarized here so you can choose what to read first.

| File | Takes | Returns or produces | Expected behavior |
| --- | --- | --- | --- |
| [connection.ts](connection.ts) | Mongo URI, database name, logger and optional retry interval. | Models, connection, initial-start promise, readiness check and close function. | Retry unavailable Mongo; readiness requires migrations and a replica set. |
| [migrations.ts](migrations.ts) | The database models. | The names of migrations applied on this run. | Record completed migrations so later starts do not repeat them. |
| [models.ts](models.ts) | A Mongoose connection. | Typed models for accounts, summaries, jobs, grants, tokens and migrations. | Persist check counts, not CSV cells, source filenames or per-row errors. |


Everything about MongoDB: one connection, the schemas, and the migrations. Only repositories (`modules/*/repository.ts`) and a few helpers (`lib/connections.ts`, `lib/oauth.ts`, `middleware/idempotency.ts`, `middleware/auth.ts`) use these models.


---

### `connection.ts`
- **What it is:** `openDatabase(uri, dbName, logger)` creates one Mongoose connection and returns `{ connection, models, started, ready(), close() }`.
  - It keeps retrying every 2 s until Mongo answers, then runs migrations.
  - `ready()` is true only when the connection is open, migrations have run, and the server is a replica set.
- **Maintains:**
  - **Fast failure:**
    - `bufferCommands: false` and a 1.5 s server-selection timeout, so a request fails with 503 instead of hanging while Mongo is away;
    - `autoIndex: false`, so indexes come only from migrations.
  - **Global Mongoose safety:**
    - `sanitizeFilter: true` strips `$` operators from filters built from user input. A trusted operator filter must be wrapped in `mongoose.trusted(...)`, as the repositories do.
    - `strictQuery: "throw"` makes a filter on an unknown field an error.
  - **Pool size:** `maxPoolSize: 10`.
- **When changed:** every database call, plus the `/ready` check that container platforms use.
- **Likely changes:**
  - **Raising `maxPoolSize`:** for many concurrent requests on one instance.
  - **Raising the timeouts:** for a slow network to a hosted cluster (Atlas in another region). The trade-off: requests wait longer before answering 503 during an outage.
  - **Turning off `sanitizeFilter`:** don't. It is the NoSQL-injection guard. If a query needs `$in`/`$lt`, wrap it in `mongoose.trusted`.

### `models.ts`
- **What it is:** a Mongoose schema for every collection.

  | Model → collection | Holds | Expires |
  | --- | --- | --- |
  | `User` → `users` | email, password hash (or null for Google-only), verified flag, `tokenVersion`, Google `sub`, lockout counters | never |
  | `RefreshToken` → `refreshTokens` | SHA-256 of the cookie value, rotation `family`, `revokedAt` | TTL at `expiresAt` (7 days) |
  | `AccountToken` → `accountTokens` | hashed single-use verify/reset links | TTL at `expiresAt` |
  | `Check` → `checks` | history: counts and error-code counts only | never (deleted with the account) |
  | `IdempotencyKey` → `idempotencyKeys` | key, request hash, status, small replay record | TTL 24 h |
  | `Job` → `jobs` | job status, attempts, lock, progress, small result; the payload is an encrypted file | TTL after finishing (1 h) |
  | `GoogleConnection` → `googleConnections` | sealed Sheets/Gmail grant per user and purpose | never (removed on disconnect) |
  | `OAuthState` → `oauthStates` | hashed state, browser binding, sealed PKCE verifier and nonce | TTL 10 min |
  | `Migration` → `migrations` | ids of applied migrations | never |

- **Maintains:**
  - **The privacy rule:** no schema stores uploaded cells, filenames, row emails or per-row errors.
  - **Strictness:** `strict: "throw"` refuses writes with unknown fields.
  - **Constraints:** unique indexes on email and Google `sub`, and one connection per user and purpose.
- **When changed:** stored data. Indexes are **not** created from schema changes, because `autoIndex` is off.
- **Likely changes and their effects:**
  - **New field:** add it to the schema. Without that, writes containing it throw. Existing documents read it as its `default`.
  - **New or changed index:** declaring it in the schema is not enough. Add a migration (see below), or it never exists on existing databases.
  - **New collection:** add a schema and a `model(...)` line in `createModels`, plus a migration to create its indexes. If it holds per-user data, add it to `deleteAccount` in `modules/auth/repository.ts`, or account deletion leaves it behind.
  - **Changing a TTL** (for example keeping finished jobs longer): the TTL index itself has `expireAfterSeconds: 0`; the lifetime is the `expiresAt` value that code writes. Change the timings in `backend/src/modules/jobs/policy.ts` instead.

### `migrations.ts`
- **What it is:** an ordered list of `{ id, up(models) }`. `migrate()` runs, once each, the entries whose id isn't yet in the `migrations` collection. It runs at every startup after connecting.
  - `001_create_indexes` builds every model's indexes.
- **Maintains:** every database, old or new, ends up with the same indexes and data shape.
- **When changed:** the next startup on every environment.
- **Likely changes:**
  - **Adding an index or reshaping data:** **append** a new entry, for example `002_add_x_index`, whose `up` calls `models.X.createIndexes()` or runs the data change.
  - **Never edit or reorder an applied migration.** Databases that already ran it skip it, so the change would only reach new databases.
  - **A failing migration** stops `started` from resolving. The server retries every 2 s, `/ready` stays false, and the job worker never starts, because `main.ts` starts it after `started`. Requests may still be served, because the connection itself is open. Make `up` idempotent, so a retry after a partial run is safe.

## Database connection

Set `MONGO_URI` to your Atlas connection string and `MONGO_DB` to the database name. A replica set is required for account-deletion transactions and readiness. There is no bundled local Mongo process or localhost fallback.
