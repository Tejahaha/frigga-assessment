// OpenAPI 3.1 built from the Zod request schemas (z.toJSONSchema) plus the CSV result components in
// backend/openapi.components.yaml. `npm run openapi` writes it to backend/openapi.json.
import { z } from "zod";
import { appConfig } from "../../../../shared/app.config.js";
import * as s from "../../../../shared/schemas.js";

const r = appConfig.apiRoutes;
type Op = {
  method: "get" | "post"; path: string; tag: string; summary: string; auth?: boolean; idempotent?: boolean;
  body?: z.ZodType; multipart?: string[]; query?: z.ZodType; params?: boolean; ok: number; data?: string | object;
};
const json = (schema: z.ZodType) => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const obj = (properties: Record<string, object>) => ({ type: "object", required: Object.keys(properties), properties });
const str = { type: "string" }, bool = { type: "boolean" };
const session = obj({ accessToken: str, user: ref("User") });
const job = obj({ jobId: str, status: str });

const ops: Op[] = [
  { method: "get", path: r.health, tag: "health", summary: "Process is up", ok: 200, data: obj({ status: str }) },
  { method: "get", path: r.ready, tag: "health", summary: "Mongo reachable, migrated and a replica set", ok: 200, data: obj({ status: str }) },
  { method: "post", path: r.signup, tag: "auth", summary: "Create an account (always 202; never reveals whether the email exists)", body: s.signupSchema, ok: 202, data: obj({ message: str }) },
  { method: "post", path: r.login, tag: "auth", summary: "Sign in; sets the refresh cookie", body: s.loginSchema, ok: 200, data: session },
  { method: "post", path: r.refresh, tag: "auth", summary: "Rotate the refresh cookie and get a new access token", ok: 200, data: session },
  { method: "post", path: r.logout, tag: "auth", summary: "End this session", ok: 200, data: obj({ loggedOut: bool }) },
  { method: "post", path: r.logoutAll, tag: "auth", summary: "End every session", auth: true, ok: 200, data: obj({ loggedOut: bool }) },
  { method: "get", path: r.me, tag: "auth", summary: "Current account", auth: true, ok: 200, data: ref("User") },
  { method: "post", path: r.verifyEmail, tag: "auth", summary: "Confirm an email address", body: s.tokenSchema, ok: 200, data: obj({ verified: bool }) },
  { method: "post", path: r.resendVerification, tag: "auth", summary: "Send a new verification link", auth: true, body: s.emptySchema, ok: 202, data: obj({ message: str }) },
  { method: "post", path: r.forgotPassword, tag: "auth", summary: "Email a reset link (always 202)", body: s.emailOnlySchema, ok: 202, data: obj({ message: str }) },
  { method: "post", path: r.resetPassword, tag: "auth", summary: "Set a new password; ends every session", body: s.resetPasswordSchema, ok: 200, data: obj({ reset: bool }) },
  { method: "post", path: r.changePassword, tag: "auth", summary: "Change password; ends other sessions", auth: true, body: s.changePasswordSchema, ok: 200, data: session },
  { method: "post", path: r.deleteAccount, tag: "auth", summary: "Delete the account and everything it owns", auth: true, body: s.deleteAccountSchema, ok: 200, data: obj({ deleted: bool }) },
  { method: "post", path: r.googleLogin, tag: "auth", summary: "Start Google sign-in (OIDC + PKCE)", ok: 200, data: obj({ url: str }) },
  { method: "get", path: r.checks, tag: "checks", summary: "Your check summaries, newest first", auth: true, query: s.historyQuerySchema, ok: 200, data: obj({ items: { type: "array", items: ref("Summary") }, nextCursor: { type: ["string", "null"] } }) },
  { method: "post", path: r.checks, tag: "checks", summary: "Check a CSV; saves counts when a record passes", auth: true, idempotent: true, multipart: ["file"], ok: 201, data: "CheckResponse" },
  { method: "post", path: r.checksPreview, tag: "checks", summary: "Recheck with column settings and fixes; saves nothing", auth: true, multipart: ["file", "overrides", "operations"], ok: 200, data: "PreviewResult" },
  { method: "post", path: r.checksEvaluate, tag: "checks", summary: "Queue a model comparison job", auth: true, multipart: ["file", "overrides", "operations", "choices"], ok: 202, data: job },
  { method: "get", path: `${r.jobs}/{id}`, tag: "jobs", summary: "Poll a job you own", auth: true, params: true, ok: 200, data: obj({ id: str, type: str, status: str, attempts: { type: "integer" }, result: {}, error: {} }) },
  { method: "post", path: `${r.jobs}/{id}/retry`, tag: "jobs", summary: "Requeue a failed job", auth: true, params: true, ok: 202, data: obj({ id: str, status: str }) },
  { method: "get", path: r.googleStatus, tag: "google", summary: "Sheets permission state", auth: true, ok: 200, data: obj({ configured: bool, connected: bool }) },
  { method: "post", path: r.googleAuthorize, tag: "google", summary: "Google consent URL for Sheets (verified accounts)", auth: true, ok: 200, data: obj({ url: str }) },
  { method: "post", path: r.googleDisconnect, tag: "google", summary: "Forget the Sheets permission", auth: true, ok: 200, data: obj({ disconnected: bool }) },
  { method: "post", path: r.imports, tag: "google", summary: "Queue an import to a new Google Sheet", auth: true, idempotent: true, multipart: ["file", ...Object.keys(s.importFieldsSchema.shape)], ok: 202, data: job },
  { method: "get", path: r.gmailStatus, tag: "gmail", summary: "Gmail sending state", auth: true, ok: 200, data: "GmailStatus" },
  { method: "post", path: r.gmailAuthorize, tag: "gmail", summary: "Google consent URL for gmail.send", auth: true, ok: 200, data: obj({ url: str }) },
  { method: "post", path: r.gmailSend, tag: "gmail", summary: "Send one message", auth: true, idempotent: true, body: s.gmailSendSchema, ok: 200, data: "GmailReceipt" },
  { method: "post", path: r.gmailDisconnect, tag: "gmail", summary: "Revoke and forget Gmail", auth: true, ok: 200, data: "GmailDisconnect" },
];

export function buildOpenApi(components: Record<string, object>) {
  const paths: Record<string, Record<string, object>> = {};
  for (const op of ops) {
    const parameters: object[] = [];
    if (op.params) parameters.push({ name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[a-f0-9]{24}$" } });
    if (op.query) for (const [name, schema] of Object.entries((json(op.query) as { properties: Record<string, object> }).properties))
      parameters.push({ name, in: "query", required: false, schema });
    if (op.idempotent) parameters.push({ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string", format: "uuid" } });
    const data = typeof op.data === "string" ? ref(op.data) : op.data ?? {};
    paths[op.path] ??= {};
    paths[op.path][op.method] = {
      tags: [op.tag], summary: op.summary,
      ...(op.auth ? { security: [{ bearer: [] }] } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(op.body ? { requestBody: { required: true, content: { "application/json": { schema: json(op.body) } } } } : {}),
      ...(op.multipart ? { requestBody: { required: true, content: { "multipart/form-data": { schema: {
        type: "object", required: ["file"], properties: Object.fromEntries(op.multipart.map((name) => [name, name === "file" ? { type: "string", format: "binary" } : str])),
      } } } } } : {}),
      responses: {
        [op.ok]: { description: "Success", content: { "application/json": { schema: obj({ success: { const: true }, data }) } } },
        default: { description: "Error envelope", content: { "application/json": { schema: ref("Error") } } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "CSV Preflight API", version: "1.0.0", description: "Every response is { success, data } or { success: false, error: { code, message, details?, requestId } }. State-changing requests need an Origin header matching the frontend." },
    paths,
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      schemas: {
        ...components,
        User: obj({ id: str, email: str, emailVerified: bool, hasPassword: bool, googleLinked: bool }),
      },
    },
  };
}

/** Loads the yaml components (dev tooling only: `yaml` is a dev dependency). */
export async function loadOpenApi() {
  const [{ readFile }, { parse }] = await Promise.all([import("node:fs/promises"), import("yaml")]);
  const file = parse(await readFile("backend/openapi.components.yaml", "utf8"));
  return buildOpenApi(file.components.schemas);
}
