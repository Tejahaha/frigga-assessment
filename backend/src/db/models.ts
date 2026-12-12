/**
 * Define the Mongo documents and indexes.
 *
 * Takes: A Mongoose connection.
 * Returns: Typed models for accounts, summaries, jobs, grants, tokens and migrations.
 * Expected: Persist check counts, not CSV cells, source filenames or per-row errors.
 */
// Mongoose schemas for every collection. No schema stores uploaded cells, filenames or per-row errors.
// Indexes are created by migration 001, not on boot (autoIndex is off).
import { Schema, type Connection, type InferSchemaType, type Model } from "mongoose";

const opts = { timestamps: true, versionKey: false, strict: "throw" } as const;
const userSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    /** Null for accounts created through Google sign-in until a password is set. */
    passwordHash: { type: String, default: null },
    emailVerified: { type: Boolean, default: false },
    /** Bumped by "log out everywhere", password reset and refresh-token reuse; access tokens carry it. */
    tokenVersion: { type: Number, default: 0 },
    googleSub: { type: String, default: null },
    failedLogins: { type: Number, default: 0 },
    failedLoginsSince: { type: Date, default: null },
    lockedUntil: { type: Date, default: null },
  },
  opts,
);
userSchema.index({ email: 1 }, { unique: true });
userSchema.index(
  { googleSub: 1 },
  { unique: true, partialFilterExpression: { googleSub: { $type: "string" } } },
);
const refreshTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    /** SHA-256 of the opaque cookie value; the value itself is never stored. */
    tokenHash: { type: String, required: true },
    /** Every rotation of one login shares a family; reuse of an old member revokes the family. */
    family: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  opts,
);
refreshTokenSchema.index({ tokenHash: 1 }, { unique: true });
refreshTokenSchema.index({ userId: 1, family: 1 });
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
/** Single-use links: email verification and password reset. */
const accountTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    purpose: { type: String, enum: ["verify", "reset"], required: true },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  opts,
);
accountTokenSchema.index({ tokenHash: 1 }, { unique: true });
accountTokenSchema.index({ userId: 1, purpose: 1 });
accountTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const checkSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    templateVersion: { type: String, required: true },
    counts: {
      total: { type: Number, required: true },
      passed: { type: Number, required: true },
      rejected: { type: Number, required: true },
    },
    errorCounts: { type: Map, of: Number, default: {} },
  },
  { ...opts, timestamps: { createdAt: true, updatedAt: false } },
);
checkSchema.index({ userId: 1, createdAt: -1, _id: -1 });
const idempotencySchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    key: { type: String, required: true },
    route: { type: String, required: true },
    requestHash: { type: String, required: true },
    status: { type: String, enum: ["in_progress", "done", "failed"], required: true },
    /** Id the guarded work creates (check summary, job); a retry after a failure reuses it, so it cannot duplicate. */
    resourceId: { type: Schema.Types.ObjectId, required: true },
    /** Small replay record (status + ids), never row data. */
    response: { type: Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
  },
  opts,
);
idempotencySchema.index({ userId: 1, key: 1 }, { unique: true });
idempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const jobSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, enum: ["evaluate", "sheets_import"], required: true },
    status: { type: String, enum: ["queued", "running", "succeeded", "failed"], default: "queued" },
    attempts: { type: Number, default: 0 },
    runAfter: { type: Date, default: () => new Date() },
    lockedUntil: { type: Date, default: null },
    /** File name of the encrypted payload under the upload directory. */
    payloadRef: { type: String, default: null },
    /** Non-sensitive result (ids, counts); results that echo headers go to an encrypted file instead. */
    result: { type: Schema.Types.Mixed, default: null },
    resultRef: { type: String, default: null },
    /** Progress a retry must keep, e.g. the spreadsheet already created. */
    progress: { type: Schema.Types.Mixed, default: null },
    error: { type: Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, default: null },
  },
  opts,
);
jobSchema.index({ status: 1, runAfter: 1 });
jobSchema.index({ userId: 1, _id: -1 });
jobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
/** Google permissions for one user. Tokens are AES-256-GCM sealed with the user id as associated data. */
const googleConnectionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    purpose: { type: String, enum: ["sheets", "gmail"], required: true },
    sealed: { type: String, required: true },
  },
  opts,
);
googleConnectionSchema.index({ userId: 1, purpose: 1 }, { unique: true });
/** OAuth round trips (login, sheets, gmail): single use, bound to the browser that started them. */
const oauthStateSchema = new Schema(
  {
    stateHash: { type: String, required: true },
    purpose: { type: String, enum: ["login", "sheets", "gmail"], required: true },
    userId: { type: Schema.Types.ObjectId, default: null },
    bindHash: { type: String, required: true },
    /** PKCE verifier and OIDC nonce, sealed. */
    sealed: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  opts,
);
oauthStateSchema.index({ stateHash: 1 }, { unique: true });
oauthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const migrationSchema = new Schema(
  { _id: String, appliedAt: { type: Date, required: true } },
  { versionKey: false },
);

export type UserDoc = InferSchemaType<typeof userSchema>;

export type JobDoc = InferSchemaType<typeof jobSchema>;

export function createModels(connection: Connection) {
  const model = <T>(name: string, schema: Schema<T>, collection: string) =>
    (connection.models[name] as Model<T> | undefined) ??
    connection.model<T>(name, schema, collection);
  return {
    User: model("User", userSchema, "users"),
    RefreshToken: model("RefreshToken", refreshTokenSchema, "refreshTokens"),
    AccountToken: model("AccountToken", accountTokenSchema, "accountTokens"),
    Check: model("Check", checkSchema, "checks"),
    IdempotencyKey: model("IdempotencyKey", idempotencySchema, "idempotencyKeys"),
    Job: model("Job", jobSchema, "jobs"),
    GoogleConnection: model("GoogleConnection", googleConnectionSchema, "googleConnections"),
    OAuthState: model("OAuthState", oauthStateSchema, "oauthStates"),
    Migration: model("Migration", migrationSchema, "migrations"),
  };
}

export type Models = ReturnType<typeof createModels>;
