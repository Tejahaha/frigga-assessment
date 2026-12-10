export type ServerEnv = Readonly<{
  host: string;
  port: number;
  mongoDb: string;
  mongoUri: string;
  values: NodeJS.ProcessEnv;
}>;

/** Read and validate server-only settings once, before opening Mongo or listening. */
export function readServerEnv(values: NodeJS.ProcessEnv): ServerEnv {
  const port = Number(values.PORT ?? 3000);
  const host = values.HOST ?? "127.0.0.1";
  const mongoDb = values.MONGO_DB ?? "csv_preflight";
  const mongoUri = values.MONGO_URI ?? "mongodb://127.0.0.1:27017";
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !["127.0.0.1", "::1"].includes(host) ||
    !/^csv_preflight(?:_[a-zA-Z0-9_]+)?$/.test(mongoDb) ||
    !/^mongodb(?:\+srv)?:\/\//.test(mongoUri)
  ) throw new Error("Invalid environment: check HOST, PORT, MONGO_URI and MONGO_DB.");

  for (const name of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"] as const) {
    if (values[name] && values[name]!.length > 4096)
      throw new Error(`Invalid environment: check ${name}.`);
  }
  return Object.freeze({ host, port, mongoDb, mongoUri, values: { ...values } });
}
