/**
 * Validate deployment settings before starting the server.
 *
 * Takes: An environment object and an optional warning callback.
 * Returns: A frozen Settings object, or an error naming the invalid keys.
 * Expected: Generate temporary secrets only outside production; never print secret values.
 */
import { rateLimitPolicy } from "./middleware/rateLimit.policy.js";
// The only place that reads process.env. Everything else receives `Settings` as a parameter.
// Invalid input stops startup with the names of the bad keys, never their values.
import { randomBytes } from "node:crypto";
import { z } from "zod";

export type OAuthClient = Readonly<{
  clientId: string;
  clientSecret: string;
}>;

export type GoogleEndpoints = Readonly<{
  authUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  revokeUrl: string;
  sheetsUrl: string;
  gmailSendUrl: string;
}>;

export type Settings = Readonly<{
  env: "development" | "test" | "production";
  host: string;
  port: number;
  mongoUri: string;
  mongoDb: string;
  /** Public origin of this server: OAuth redirect URIs and email links are built from it. */
  appOrigin: string;
  /** The only browser origin allowed by CORS and the state-changing Origin check. */
  frontendOrigin: string;
  trustProxy: number;
  uploadBurst: number;
  logLevel: "error" | "warn" | "info" | "debug";
  jwtSecret: Buffer;
  jwtIssuer: string;
  encryptionKey: Buffer;
  /** scrypt N. Production uses the OWASP minimum; tests inject a cheap value. */
  scryptCost: number;
  email: Readonly<{
    from: string;
    smtpUrl?: string;
  }>;
  sentryDsn?: string;
  sentryFrontendDsn?: string;
  /** Sheets import client (drive.file scope). */
  sheets: OAuthClient | null;
  /** Google sign-in reuses the Sheets client id, asking only for openid email. */
  googleLogin: OAuthClient | null;
  /** Direct Gmail sending uses its own client so the send scope stays separate. */
  gmail: OAuthClient | null;
  google: GoogleEndpoints;
  /** Directory for temporary job payloads; deleted after processing. */
  uploadDir: string;
  /** Tests replace provider calls; production uses the global fetch. */
  fetch: typeof fetch;
}>;

const optional = z
  .string()
  .max(4096)
  .optional()
  .transform((value) => value || undefined);
const flag = z
  .enum(["true", "false", ""])
  .optional()
  .transform((value) => value === "true");
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.union([z.ipv4(), z.ipv6(), z.literal("localhost")]).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGO_DB: z
    .string()
    .regex(/^csv_preflight(?:_[a-zA-Z0-9_]+)?$/)
    .default("csv_preflight"),
  MONGO_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/[^/?#\s]+/),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).optional(),
  FRONTEND_ORIGIN: z.url({ protocol: /^https?$/ }).optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  UPLOAD_BURST: z.coerce.number().int().min(1).max(1000).optional(),
  LOG_LEVEL: z.enum(["error", "warn", "info", "debug"]).default("info"),
  JWT_SECRET: z.string().min(32).max(512).optional(),
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .regex(/^[A-Za-z0-9+/_-]{43}=?$/)
    .optional(),
  EMAIL_FROM: z.string().max(320).default("AnyCSV <no-reply@localhost>"),
  SMTP_URL: z
    .union([z.literal(""), z.string().regex(/^smtps?:\/\//)])
    .optional()
    .transform((value) => value || undefined),
  SENTRY_DSN: z.url().optional(),
  SENTRY_FRONTEND_DSN: z.url().optional(),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  GOOGLE_LOGIN_ENABLED: flag,
  GMAIL_SEND_ENABLED: flag,
  GMAIL_CLIENT_ID: optional,
  GMAIL_CLIENT_SECRET: optional,
  GOOGLE_TEST_STUB_ORIGIN: z
    .string()
    .regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/)
    .optional(),
});

/** Reads and validates the environment. Throws "Invalid environment: check A, B." */
export function readSettings(
  values: NodeJS.ProcessEnv,
  warn: (message: string) => void = () => {},
): Settings {
  const parsed = schema.safeParse(values);
  const fail = (fields: string[]) => {
    throw new Error(`Invalid environment: check ${[...new Set(fields)].join(", ")}.`);
  };
  if (!parsed.success) {
    fail(parsed.error.issues.map((issue) => String(issue.path[0] ?? "environment")));
  }
  const environment = parsed.data!;
  const production = environment.NODE_ENV === "production";
  if (production) {
    const missing = (
      ["JWT_SECRET", "TOKEN_ENCRYPTION_KEY", "APP_ORIGIN", "SMTP_URL"] as const
    ).filter((key) => !environment[key]);
    if (missing.length) {
      fail(missing);
    }
  }
  if (environment.GOOGLE_TEST_STUB_ORIGIN && environment.NODE_ENV !== "test") {
    fail(["GOOGLE_TEST_STUB_ORIGIN"]);
  }
  // Development may start without secrets: ephemeral ones mean sessions and Google links end at restart.
  const secret = (value: string | undefined, name: string, make: () => Buffer) => {
    if (value) {
      return null;
    }
    warn(`${name} is not set; using a temporary value until restart.`);
    return make();
  };
  const jwtSecret = environment.JWT_SECRET
    ? Buffer.from(environment.JWT_SECRET, "utf8")
    : secret(environment.JWT_SECRET, "JWT_SECRET", () => randomBytes(32))!;
  const encryptionKey = environment.TOKEN_ENCRYPTION_KEY
    ? Buffer.from(
        environment.TOKEN_ENCRYPTION_KEY.replace(/\+/g, "-").replace(/\//g, "_").replace(/=$/, ""),
        "base64url",
      )
    : secret(environment.TOKEN_ENCRYPTION_KEY, "TOKEN_ENCRYPTION_KEY", () => randomBytes(32))!;
  if (encryptionKey.length !== 32) {
    fail(["TOKEN_ENCRYPTION_KEY"]);
  }
  // A listening address is not always a usable public URL.
  let publicHost = environment.HOST;
  if (publicHost === "::1") {
    publicHost = "[::1]";
  } else if (publicHost === "0.0.0.0" || publicHost === "::") {
    publicHost = "127.0.0.1";
  }
  const appOrigin = new URL(environment.APP_ORIGIN ?? `http://${publicHost}:${environment.PORT}`)
    .origin;
  const client = (id?: string, secretValue?: string) =>
    id && secretValue ? Object.freeze({ clientId: id, clientSecret: secretValue }) : null;
  const sheets = client(environment.GOOGLE_CLIENT_ID, environment.GOOGLE_CLIENT_SECRET);
  if (environment.GOOGLE_LOGIN_ENABLED && !sheets) {
    fail(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  }
  const gmail = environment.GMAIL_SEND_ENABLED
    ? client(environment.GMAIL_CLIENT_ID, environment.GMAIL_CLIENT_SECRET)
    : null;
  if (environment.GMAIL_SEND_ENABLED && !gmail) {
    fail(["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET"]);
  }
  const stub = environment.GOOGLE_TEST_STUB_ORIGIN;
  return Object.freeze({
    env: environment.NODE_ENV,
    host: environment.HOST,
    port: environment.PORT,
    mongoUri: environment.MONGO_URI,
    mongoDb: environment.MONGO_DB,
    appOrigin,
    frontendOrigin: environment.FRONTEND_ORIGIN
      ? new URL(environment.FRONTEND_ORIGIN).origin
      : appOrigin,
    trustProxy: environment.TRUST_PROXY,
    uploadBurst: environment.UPLOAD_BURST ?? rateLimitPolicy.uploads.burst,
    logLevel: production && environment.LOG_LEVEL === "debug" ? "info" : environment.LOG_LEVEL,
    jwtSecret,
    jwtIssuer: appOrigin,
    encryptionKey,
    scryptCost: 2 ** 17,
    email: Object.freeze({ from: environment.EMAIL_FROM, smtpUrl: environment.SMTP_URL }),
    sentryDsn: environment.SENTRY_DSN,
    sentryFrontendDsn: environment.SENTRY_FRONTEND_DSN,
    sheets,
    googleLogin: environment.GOOGLE_LOGIN_ENABLED ? sheets : null,
    gmail,
    google: Object.freeze(
      stub
        ? {
            authUrl: `${stub}/auth`,
            tokenUrl: `${stub}/token`,
            userinfoUrl: `${stub}/userinfo`,
            revokeUrl: `${stub}/revoke`,
            sheetsUrl: `${stub}/sheets`,
            gmailSendUrl: `${stub}/gmail/send`,
          }
        : {
            authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
            tokenUrl: "https://oauth2.googleapis.com/token",
            userinfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
            revokeUrl: "https://oauth2.googleapis.com/revoke",
            sheetsUrl: "https://sheets.googleapis.com",
            gmailSendUrl: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
          },
    ),
    uploadDir: ".runtime/uploads",
    fetch: globalThis.fetch,
  });
}
