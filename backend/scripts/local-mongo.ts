import { MongoMemoryServer } from "mongodb-memory-server";
import { mkdirSync } from "node:fs";
import path from "node:path";
const dbPath = path.resolve(".runtime/dev-mongo");
mkdirSync(dbPath, { recursive: true });
// Explicit project-owned persistent directory. Never connects to an existing Mongo.
const mongo = await MongoMemoryServer.create({
  binary: { version: "7.0.24", downloadDir: path.resolve(".cache/mongodb") },
  instance: {
    dbPath,
    port: 27017,
    portGeneration: false,
    ip: "127.0.0.1",
    dbName: "csv_preflight",
  },
});
console.log(
  "Project Mongo is listening on 127.0.0.1:27017; DB csv_preflight. Keep this terminal open. Data: .runtime/dev-mongo.",
);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await mongo.stop({ doCleanup: false, force: false });
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
