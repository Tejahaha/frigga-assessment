// Server entry point: read env, connect Mongo (best effort), listen, stop cleanly.
import { createApp } from "./app.js";
import { Repository } from "./repository.js";
import { googleConfigFromEnv } from "./google.js";
import { gmailConfigFromEnv } from "./gmail.js";
import { readServerEnv } from "./lib/env.js";

const env = readServerEnv(process.env);
const { port, host, mongoDb: db, mongoUri: uri } = env;
let repo: Repository;
try {
  repo = new Repository(uri, db);
} catch {
  throw new Error("Invalid environment: check MONGO_URI.");
}
// Mongo down at startup is not fatal: the server starts and requests return 503
// until the database is reachable (Repository retries on the next call).
try {
  await repo.initialize();
} catch {
  console.error(JSON.stringify({ event: "database_unavailable" }));
}
// Optional: Google Sheets import is off unless GOOGLE_CLIENT_ID/SECRET are set.
const google = googleConfigFromEnv(env.values, port);
const gmail = gmailConfigFromEnv(env.values, host, port);
const server = createApp(repo, undefined, google, gmail).listen(port, host, () =>
  console.log(JSON.stringify({ event: "listening", host, port })),
);
server.requestTimeout = 10_000;
server.headersTimeout = 5_000;
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await repo.client.close();
}
function requestStop() {
  void stop().catch(() => {
    console.error(JSON.stringify({ event: "shutdown_failed" }));
    process.exitCode = 1;
  });
}
process.on("SIGTERM", requestStop);
process.on("SIGINT", requestStop);
