import { MongoMemoryReplSet, MongoMemoryServer } from "mongodb-memory-server";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

function prepare() {
  process.env.MONGOMS_DOWNLOAD_DIR = path.resolve(".cache/mongodb");
  process.env.TEMP = path.resolve(".runtime");
  process.env.TMP = process.env.TEMP;
  mkdirSync(process.env.TEMP, { recursive: true });
  const dbPath = path.resolve(".runtime/mongo-" + randomUUID());
  mkdirSync(dbPath, { recursive: true });
  return dbPath;
}
const binary = () => ({ version: "7.0.24", downloadDir: process.env.MONGOMS_DOWNLOAD_DIR });

/** Standalone throwaway Mongo (startup tests: no transactions needed). */
export async function isolatedMongo() {
  const dbPath = prepare();
  return MongoMemoryServer.create({ binary: binary(), instance: { dbPath, ip: "127.0.0.1" } });
}

/** Throwaway single-node replica set on a fixed port, so stop()/start() keeps the same URI. */
export async function isolatedReplSet() {
  const dbPath = prepare();
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => probe.once("listening", r));
  const port = (probe.address() as { port: number }).port;
  await new Promise((r) => probe.close(r));
  return MongoMemoryReplSet.create({
    binary: binary(),
    replSet: { name: "rs0", count: 1, storageEngine: "wiredTiger" },
    instanceOpts: [{ dbPath, port }],
  });
}

export function testDatabase(name: string) {
  if (!/^csv_preflight_test_[a-z0-9_]+$/.test(name))
    throw new Error("Refusing non-test database");
  return name;
}

type Page = {
  goto(url: string): Promise<unknown>;
  getByLabel(text: string, options?: { exact?: boolean }): { fill(value: string): Promise<void> };
  getByRole(role: "button", options: { name: string; exact?: boolean }): { click(): Promise<void> };
  waitForURL(url: string | RegExp): Promise<void>;
};

/**
 * Creates a verified account through the real API (signup, then the verification flag set in the
 * test database, standing in for the emailed link) and signs in through the login page, so the
 * browser holds the real refresh cookie. Returns to `next` afterwards.
 */
export async function signInBrowser(page: Page, url: string, uri: string, dbName: string, next = "/check", email = `user-${randomUUID().slice(0, 8)}@example.test`) {
  const password = "correct horse battery staple";
  const signup = await fetch(url + "/api/v1/auth/signup", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: url }, body: JSON.stringify({ email, password }),
  });
  if (signup.status !== 202) throw new Error(`Signup failed: ${signup.status}`);
  const connection = await mongoose.createConnection(uri, { dbName }).asPromise();
  try {
    await connection.db!.collection("users").updateOne({ email }, { $set: { emailVerified: true } });
  } finally {
    await connection.close();
  }
  await page.goto(`${url}/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(url + next);
  return { email, password };
}

/** Collection access for assertions (summary counts only ever live here). */
export async function openDb(uri: string, dbName: string) {
  return mongoose.createConnection(uri, { dbName }).asPromise();
}
