import { z } from "zod";

export type ServerEnv = Readonly<{
  host: string;
  port: number;
  mongoDb: string;
  mongoUri: string;
  values: NodeJS.ProcessEnv;
}>;

// Server-only settings. Loopback host only, a project-scoped database name, and a
// Mongo connection string. GOOGLE_* secrets are optional and only length-capped here;
// the Google module decides whether the feature is on.
const schema = z.object({
  HOST: z.enum(["127.0.0.1", "::1"]).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGO_DB: z.string().regex(/^csv_preflight(?:_[a-zA-Z0-9_]+)?$/).default("csv_preflight"),
  MONGO_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//).default("mongodb://127.0.0.1:27017"),
  GOOGLE_CLIENT_ID: z.string().max(4096).optional(),
  GOOGLE_CLIENT_SECRET: z.string().max(4096).optional(),
  GOOGLE_REDIRECT_URI: z.string().max(4096).optional(),
});

/** Read and validate server-only settings once, before opening Mongo or listening. */
export function readServerEnv(values: NodeJS.ProcessEnv): ServerEnv {
  const parsed = schema.safeParse(values);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "environment")))].join(", ");
    throw new Error(`Invalid environment: check ${fields}.`);
  }
  const { HOST: host, PORT: port, MONGO_DB: mongoDb, MONGO_URI: mongoUri } = parsed.data;
  // values stays the caller's raw env, copied so later mutation of the input cannot change it.
  return Object.freeze({ host, port, mongoDb, mongoUri, values: { ...values } });
}
