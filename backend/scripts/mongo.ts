import { MongoMemoryServer } from "mongodb-memory-server";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
export async function isolatedMongo() {
  process.env.MONGOMS_DOWNLOAD_DIR = path.resolve(".cache/mongodb");
  process.env.TEMP = path.resolve(".runtime");
  process.env.TMP = process.env.TEMP;
  mkdirSync(process.env.TEMP, { recursive: true });
  const dbPath = path.resolve(".runtime/mongo-" + randomUUID());
  mkdirSync(dbPath, { recursive: true });
  return MongoMemoryServer.create({
    binary: {
      version: "7.0.24",
      downloadDir: process.env.MONGOMS_DOWNLOAD_DIR,
    },
    instance: { dbPath, ip: "127.0.0.1" },
  });
}
export function testDatabase(name: string) {
  if (!/^csv_preflight_test_[a-z0-9_]+$/.test(name))
    throw new Error("Refusing non-test database");
  return name;
}
