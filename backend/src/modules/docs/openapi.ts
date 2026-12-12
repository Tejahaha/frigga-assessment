/**
 * Describe the HTTP API from its request schemas and response components.
 *
 * Takes: Browser-safe request schemas and the response-component YAML.
 * Returns: The OpenAPI document returned by loadOpenApi.
 * Expected: Keep documented request shapes tied to the schemas the API enforces.
 */
import { apiRoutes } from "../../routes.js";
import { importFieldsSchema } from "../sheets/schemas.js";
import { gmailSendSchema } from "../gmail/schemas.js";
import { historyQuerySchema } from "../checks/schemas.js";
import {
  signupSchema,
  loginSchema,
  emailOnlySchema,
  tokenSchema,
  resetPasswordSchema,
  changePasswordSchema,
  deleteAccountSchema,
  emptySchema,
} from "../auth/schemas.js";
// OpenAPI 3.1 built from the Zod request schemas (z.toJSONSchema) plus the CSV result components in
// backend/openapi.components.yaml. `npm run openapi` writes it to backend/openapi.json.
import { z } from "zod";

const routes = apiRoutes;

type EndpointDescription = {
  method: "get" | "post";
  path: string;
  tag: string;
  summary: string;
  auth?: boolean;
  idempotent?: boolean;
  body?: z.ZodType;
  multipart?: string[];
  query?: z.ZodType;
  params?: boolean;
  ok: number;
  data?: string | object;
};

const requestJsonSchema = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
const schemaReference = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const objectSchema = (properties: Record<string, object>) => ({
  type: "object",
  required: Object.keys(properties),
  properties,
});
const stringSchema = { type: "string" },
  booleanSchema = { type: "boolean" };
const session = objectSchema({ accessToken: stringSchema, user: schemaReference("User") });
const job = objectSchema({ jobId: stringSchema, status: stringSchema });
const endpoints: EndpointDescription[] = [
  {
    method: "get",
    path: routes.health,
    tag: "health",
    summary: "Process is up",
    ok: 200,
    data: objectSchema({ status: stringSchema }),
  },
  {
    method: "get",
    path: routes.ready,
    tag: "health",
    summary: "Mongo reachable, migrated and a replica set",
    ok: 200,
    data: objectSchema({ status: stringSchema }),
  },
  {
    method: "post",
    path: routes.signup,
    tag: "auth",
    summary: "Create an account (always 202; never reveals whether the email exists)",
    body: signupSchema,
    ok: 202,
    data: objectSchema({ message: stringSchema }),
  },
  {
    method: "post",
    path: routes.login,
    tag: "auth",
    summary: "Sign in; sets the refresh cookie",
    body: loginSchema,
    ok: 200,
    data: session,
  },
  {
    method: "post",
    path: routes.refresh,
    tag: "auth",
    summary: "Rotate the refresh cookie and get a new access token",
    ok: 200,
    data: session,
  },
  {
    method: "post",
    path: routes.logout,
    tag: "auth",
    summary: "End this session",
    ok: 200,
    data: objectSchema({ loggedOut: booleanSchema }),
  },
  {
    method: "post",
    path: routes.logoutAll,
    tag: "auth",
    summary: "End every session",
    auth: true,
    ok: 200,
    data: objectSchema({ loggedOut: booleanSchema }),
  },
  {
    method: "get",
    path: routes.me,
    tag: "auth",
    summary: "Current account",
    auth: true,
    ok: 200,
    data: schemaReference("User"),
  },
  {
    method: "post",
    path: routes.verifyEmail,
    tag: "auth",
    summary: "Confirm an email address",
    body: tokenSchema,
    ok: 200,
    data: objectSchema({ verified: booleanSchema }),
  },
  {
    method: "post",
    path: routes.resendVerification,
    tag: "auth",
    summary: "Send a new verification link",
    auth: true,
    body: emptySchema,
    ok: 202,
    data: objectSchema({ message: stringSchema }),
  },
  {
    method: "post",
    path: routes.forgotPassword,
    tag: "auth",
    summary: "Email a reset link (always 202)",
    body: emailOnlySchema,
    ok: 202,
    data: objectSchema({ message: stringSchema }),
  },
  {
    method: "post",
    path: routes.resetPassword,
    tag: "auth",
    summary: "Set a new password; ends every session",
    body: resetPasswordSchema,
    ok: 200,
    data: objectSchema({ reset: booleanSchema }),
  },
  {
    method: "post",
    path: routes.changePassword,
    tag: "auth",
    summary: "Change password; ends other sessions",
    auth: true,
    body: changePasswordSchema,
    ok: 200,
    data: session,
  },
  {
    method: "post",
    path: routes.deleteAccount,
    tag: "auth",
    summary: "Delete the account and everything it owns",
    auth: true,
    body: deleteAccountSchema,
    ok: 200,
    data: objectSchema({ deleted: booleanSchema }),
  },
  {
    method: "post",
    path: routes.googleLogin,
    tag: "auth",
    summary: "Start Google sign-in (OIDC + PKCE)",
    ok: 200,
    data: objectSchema({ url: stringSchema }),
  },
  {
    method: "get",
    path: routes.checks,
    tag: "checks",
    summary: "Your check summaries, newest first",
    auth: true,
    query: historyQuerySchema,
    ok: 200,
    data: objectSchema({
      items: { type: "array", items: schemaReference("Summary") },
      nextCursor: { type: ["string", "null"] },
    }),
  },
  {
    method: "post",
    path: routes.checks,
    tag: "checks",
    summary: "Check a CSV; saves counts when a record passes",
    auth: true,
    idempotent: true,
    multipart: ["file"],
    ok: 201,
    data: "CheckResponse",
  },
  {
    method: "post",
    path: routes.checksPreview,
    tag: "checks",
    summary: "Recheck with column settings and fixes; saves nothing",
    auth: true,
    multipart: ["file", "overrides", "operations"],
    ok: 200,
    data: "PreviewResult",
  },
  {
    method: "post",
    path: routes.checksEvaluate,
    tag: "checks",
    summary: "Queue a model comparison job",
    auth: true,
    multipart: ["file", "overrides", "operations", "choices"],
    ok: 202,
    data: job,
  },
  {
    method: "get",
    path: `${routes.jobs}/{id}`,
    tag: "jobs",
    summary: "Poll a job you own",
    auth: true,
    params: true,
    ok: 200,
    data: objectSchema({
      id: stringSchema,
      type: stringSchema,
      status: stringSchema,
      attempts: { type: "integer" },
      result: {},
      error: {},
    }),
  },
  {
    method: "post",
    path: `${routes.jobs}/{id}/retry`,
    tag: "jobs",
    summary: "Requeue a failed job",
    auth: true,
    params: true,
    ok: 202,
    data: objectSchema({ id: stringSchema, status: stringSchema }),
  },
  {
    method: "get",
    path: routes.googleStatus,
    tag: "google",
    summary: "Sheets permission state",
    auth: true,
    ok: 200,
    data: objectSchema({ configured: booleanSchema, connected: booleanSchema }),
  },
  {
    method: "post",
    path: routes.googleAuthorize,
    tag: "google",
    summary: "Google consent URL for Sheets (verified accounts)",
    auth: true,
    ok: 200,
    data: objectSchema({ url: stringSchema }),
  },
  {
    method: "post",
    path: routes.googleDisconnect,
    tag: "google",
    summary: "Forget the Sheets permission",
    auth: true,
    ok: 200,
    data: objectSchema({ disconnected: booleanSchema }),
  },
  {
    method: "post",
    path: routes.imports,
    tag: "google",
    summary: "Queue an import to a new Google Sheet",
    auth: true,
    idempotent: true,
    multipart: ["file", ...Object.keys(importFieldsSchema.shape)],
    ok: 202,
    data: job,
  },
  {
    method: "get",
    path: routes.gmailStatus,
    tag: "gmail",
    summary: "Gmail sending state",
    auth: true,
    ok: 200,
    data: "GmailStatus",
  },
  {
    method: "post",
    path: routes.gmailAuthorize,
    tag: "gmail",
    summary: "Google consent URL for gmail.send",
    auth: true,
    ok: 200,
    data: objectSchema({ url: stringSchema }),
  },
  {
    method: "post",
    path: routes.gmailSend,
    tag: "gmail",
    summary: "Send one message",
    auth: true,
    idempotent: true,
    body: gmailSendSchema,
    ok: 200,
    data: "GmailReceipt",
  },
  {
    method: "post",
    path: routes.gmailDisconnect,
    tag: "gmail",
    summary: "Revoke and forget Gmail",
    auth: true,
    ok: 200,
    data: "GmailDisconnect",
  },
];

export function buildOpenApi(components: Record<string, object>) {
  const paths: Record<string, Record<string, object>> = {};
  for (const op of endpoints) {
    const parameters: object[] = [];
    if (op.params) {
      parameters.push({
        name: "id",
        in: "path",
        required: true,
        schema: { type: "string", pattern: "^[a-f0-9]{24}$" },
      });
    }
    if (op.query) {
      for (const [name, schema] of Object.entries(
        (
          requestJsonSchema(op.query) as {
            properties: Record<string, object>;
          }
        ).properties,
      )) {
        parameters.push({ name, in: "query", required: false, schema });
      }
    }
    if (op.idempotent) {
      parameters.push({
        name: "Idempotency-Key",
        in: "header",
        required: true,
        schema: { type: "string", format: "uuid" },
      });
    }
    const data = typeof op.data === "string" ? schemaReference(op.data) : (op.data ?? {});
    paths[op.path] ??= {};
    paths[op.path][op.method] = {
      tags: [op.tag],
      summary: op.summary,
      ...(op.auth ? { security: [{ bearer: [] }] } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(op.body
        ? {
            requestBody: {
              required: true,
              content: { "application/json": { schema: requestJsonSchema(op.body) } },
            },
          }
        : {}),
      ...(op.multipart
        ? {
            requestBody: {
              required: true,
              content: {
                "multipart/form-data": {
                  schema: {
                    type: "object",
                    required: ["file"],
                    properties: Object.fromEntries(
                      op.multipart.map((name) => [
                        name,
                        name === "file" ? { type: "string", format: "binary" } : stringSchema,
                      ]),
                    ),
                  },
                },
              },
            },
          }
        : {}),
      responses: {
        [op.ok]: {
          description: "Success",
          content: {
            "application/json": { schema: objectSchema({ success: { const: true }, data }) },
          },
        },
        default: {
          description: "Error envelope",
          content: { "application/json": { schema: schemaReference("Error") } },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "AnyCSV API",
      version: "1.0.0",
      description:
        "Every response is { success, data } or { success: false, error: { code, message, details?, requestId } }. State-changing requests need an Origin header matching the frontend.",
    },
    paths,
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      schemas: {
        ...components,
        User: objectSchema({
          id: stringSchema,
          email: stringSchema,
          emailVerified: booleanSchema,
          hasPassword: booleanSchema,
          googleLinked: booleanSchema,
        }),
      },
    },
  };
}

/** Loads the yaml components (dev tooling only: `yaml` is a dev dependency). */
export async function loadOpenApi() {
  const [{ readFile }, { parse }] = await Promise.all([import("node:fs/promises"), import("yaml")]);
  const file = parse(await readFile("openapi.components.yaml", "utf8"));
  return buildOpenApi(file.components.schemas);
}
