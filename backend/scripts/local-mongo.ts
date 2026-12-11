import { MongoMemoryReplSet } from "mongodb-memory-server";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
// Project-owned single-node replica set (transactions need one). Never connects to an existing Mongo.
const dbPath = path.resolve(process.env.LOCAL_MONGO_DIR ?? ".runtime/dev-mongo");
const port = Number(process.env.LOCAL_MONGO_PORT ?? 27017);
// Fail when the port is taken (for example by a system MongoDB service): the library would silently move.
const probe = createServer();
await new Promise<void>((resolve) => {
  probe.once("error", () => {
    console.error(`Port ${port} is in use (another MongoDB?). Stop it or set LOCAL_MONGO_PORT, then update MONGO_URI.`);
    process.exit(1);
  });
  probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
});
mkdirSync(dbPath, { recursive: true });
const mongo = await MongoMemoryReplSet.create({
  binary: { version: "7.0.24", downloadDir: path.resolve(".cache/mongodb") },
  replSet: { name: "rs0", count: 1, storageEngine: "wiredTiger" },
  instanceOpts: [{ dbPath, port }],
});
console.log(
  `Project Mongo replica set rs0 on 127.0.0.1:${port}. Keep this terminal open. Data: ${path.relative(".", dbPath)}.\n` +
    `MONGO_URI=mongodb://127.0.0.1:${port}/?replicaSet=rs0`,
);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await mongo.stop({ doCleanup: false, force: false });
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
