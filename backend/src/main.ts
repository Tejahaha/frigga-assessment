// Server entry point: read env, connect Mongo (best effort), listen, stop cleanly.
import { createApp } from "./app.js";
import { Repository } from "./repository.js";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
const db = process.env.MONGO_DB ?? "csv_preflight";
const uri = process.env.MONGO_URI ?? "mongodb://127.0.0.1:27017";

// Local-only by design: loopback host, and DB name must start with csv_preflight.
// The error never echoes the values (they may hold credentials).
if (
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535 ||
  !["127.0.0.1", "::1"].includes(host) ||
  !/^csv_preflight(?:_[a-zA-Z0-9_]+)?$/.test(db) ||
  !/^mongodb(?:\+srv)?:\/\//.test(uri)
)
  throw new Error(
    "Invalid environment: check HOST, PORT, MONGO_URI and MONGO_DB.",
  );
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
const server = createApp(repo).listen(port, host, () =>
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
