// The only place that reads process.env. Everything else receives `Settings` as a parameter.
// Invalid input stops startup with the names of the bad keys, never their values.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { appConfig } from "../../shared/app.config.js";

export type OAuthClient = Readonly<{ clientId: string; clientSecret: string }>;
export type GoogleEndpoints = Readonly<{
  authUrl: string; tokenUrl: string; userinfoUrl: string; revokeUrl: string; sheetsUrl: string; gmailSendUrl: string;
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
  email: Readonly<{ from: string; smtpUrl?: string }>;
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

const optional = z.string().max(4096).optional().transform((value) => value || undefined);
const flag = z.enum(["true", "false", ""]).optional().transform((value) => value === "true");
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.union([z.ipv4(), z.ipv6(), z.literal("localhost")]).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGO_DB: z.string().regex(/^csv_preflight(?:_[a-zA-Z0-9_]+)?$/).default("csv_preflight"),
  MONGO_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\/[^/?#\s]+/).default("mongodb://127.0.0.1:27017/?replicaSet=rs0"),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).optional(),
  FRONTEND_ORIGIN: z.url({ protocol: /^https?$/ }).optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  UPLOAD_BURST: z.coerce.number().int().min(1).max(1000).optional(),
  LOG_LEVEL: z.enum(["error", "warn", "info", "debug"]).default("info"),
  JWT_SECRET: z.string().min(32).max(512).optional(),
  TOKEN_ENCRYPTION_KEY: z.string().regex(/^[A-Za-z0-9+/_-]{43}=?$/).optional(),
  EMAIL_FROM: z.string().max(320).default("CSV Preflight <no-reply@localhost>"),
  SMTP_URL: z.union([z.literal(""), z.string().regex(/^smtps?:\/\//)]).optional().transform((value) => value || undefined),
  SENTRY_DSN: z.url().optional(),
  SENTRY_FRONTEND_DSN: z.url().optional(),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  GOOGLE_LOGIN_ENABLED: flag,
  GMAIL_SEND_ENABLED: flag,
  GMAIL_CLIENT_ID: optional,
  GMAIL_CLIENT_SECRET: optional,
  GOOGLE_TEST_STUB_ORIGIN: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/).optional(),
});

/** Reads and validates the environment. Throws "Invalid environment: check A, B." */
export function readSettings(values: NodeJS.ProcessEnv, warn: (message: string) => void = () => {}): Settings {
  const parsed = schema.safeParse(values);
  const fail = (fields: string[]) => {
    throw new Error(`Invalid environment: check ${[...new Set(fields)].join(", ")}.`);
  };
  if (!parsed.success) fail(parsed.error.issues.map((issue) => String(issue.path[0] ?? "environment")));
  const e = parsed.data!;
  const production = e.NODE_ENV === "production";
  if (production) {
    const missing = (["JWT_SECRET", "TOKEN_ENCRYPTION_KEY", "APP_ORIGIN", "SMTP_URL"] as const).filter((key) => !e[key]);
    if (missing.length) fail(missing);
  }
  if (e.GOOGLE_TEST_STUB_ORIGIN && e.NODE_ENV !== "test") fail(["GOOGLE_TEST_STUB_ORIGIN"]);
  // Development may start without secrets: ephemeral ones mean sessions and Google links end at restart.
  const secret = (value: string | undefined, name: string, make: () => Buffer) => {
    if (value) return null;
    warn(`${name} is not set; using a temporary value until restart.`);
    return make();
  };
  const jwtSecret = e.JWT_SECRET ? Buffer.from(e.JWT_SECRET, "utf8") : secret(e.JWT_SECRET, "JWT_SECRET", () => randomBytes(32))!;
  const encryptionKey = e.TOKEN_ENCRYPTION_KEY
    ? Buffer.from(e.TOKEN_ENCRYPTION_KEY.replace(/\+/g, "-").replace(/\//g, "_").replace(/=$/, ""), "base64url")
    : secret(e.TOKEN_ENCRYPTION_KEY, "TOKEN_ENCRYPTION_KEY", () => randomBytes(32))!;
  if (encryptionKey.length !== 32) fail(["TOKEN_ENCRYPTION_KEY"]);
  const host = e.HOST === "::1" ? "[::1]" : e.HOST === "0.0.0.0" || e.HOST === "::" ? "127.0.0.1" : e.HOST;
  const appOrigin = new URL(e.APP_ORIGIN ?? `http://${host}:${e.PORT}`).origin;
  const client = (id?: string, secretValue?: string) => (id && secretValue ? Object.freeze({ clientId: id, clientSecret: secretValue }) : null);
  const sheets = client(e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET);
  if (e.GOOGLE_LOGIN_ENABLED && !sheets) fail(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  const gmail = e.GMAIL_SEND_ENABLED ? client(e.GMAIL_CLIENT_ID, e.GMAIL_CLIENT_SECRET) : null;
  if (e.GMAIL_SEND_ENABLED && !gmail) fail(["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET"]);
  const stub = e.GOOGLE_TEST_STUB_ORIGIN;
  return Object.freeze({
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    mongoUri: e.MONGO_URI,
    mongoDb: e.MONGO_DB,
    appOrigin,
    frontendOrigin: e.FRONTEND_ORIGIN ? new URL(e.FRONTEND_ORIGIN).origin : appOrigin,
    trustProxy: e.TRUST_PROXY,
    uploadBurst: e.UPLOAD_BURST ?? appConfig.rateLimits.uploads.burst,
    logLevel: production && e.LOG_LEVEL === "debug" ? "info" : e.LOG_LEVEL,
    jwtSecret,
    jwtIssuer: appOrigin,
    encryptionKey,
    scryptCost: 2 ** 17,
    email: Object.freeze({ from: e.EMAIL_FROM, smtpUrl: e.SMTP_URL }),
    sentryDsn: e.SENTRY_DSN,
    sentryFrontendDsn: e.SENTRY_FRONTEND_DSN,
    sheets,
    googleLogin: e.GOOGLE_LOGIN_ENABLED ? sheets : null,
    gmail,
    google: Object.freeze(stub ? {
      authUrl: `${stub}/auth`, tokenUrl: `${stub}/token`, userinfoUrl: `${stub}/userinfo`,
      revokeUrl: `${stub}/revoke`, sheetsUrl: `${stub}/sheets`, gmailSendUrl: `${stub}/gmail/send`,
    } : {
      authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      userinfoUrl: "https://openidconnect.googleapis.com/v1/userinfo",
      revokeUrl: "https://oauth2.googleapis.com/revoke",
      sheetsUrl: "https://sheets.googleapis.com",
      gmailSendUrl: "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    }),
    uploadDir: ".runtime/uploads",
    fetch: globalThis.fetch,
  });
}
