// Integration tests run against a dedicated test database on a replica set (transactions need one).
// MONGO_TEST_URI points at your own test replica set; without it, a throwaway single-node replica set
// is started from the pinned mongod binary in .cache/mongodb and removed afterwards.
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext { mongoUri: string }
}

let replSet: MongoMemoryReplSet | undefined;

export async function setup(project: TestProject) {
  if (process.env.MONGO_TEST_URI) return project.provide("mongoUri", process.env.MONGO_TEST_URI);
  process.env.MONGOMS_DOWNLOAD_DIR ??= path.resolve(".cache/mongodb");
  mkdirSync(path.resolve(".runtime"), { recursive: true });
  replSet = await MongoMemoryReplSet.create({
    binary: { version: "7.0.24", downloadDir: process.env.MONGOMS_DOWNLOAD_DIR },
    replSet: { count: 1, name: "rs0", storageEngine: "wiredTiger" },
  });
  await replSet.waitUntilRunning();
  project.provide("mongoUri", replSet.getUri());
}

export async function teardown() {
  await replSet?.stop();
}
