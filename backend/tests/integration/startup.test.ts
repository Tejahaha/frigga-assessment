// Ported from startup.test.ts (node:test). Spawns the built server (dist/) as a real process.
import { test } from "vitest";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { isolatedMongo } from "../../scripts/mongo.js";
import { testDatabase } from "./helpers.js";

const entry = "dist/backend/src/main.js";
const baseEnv = { ...process.env, NODE_ENV: "development", LOG_LEVEL: "info" };

async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await new Promise<void>((r) => probe.once("listening", r));
  const address = probe.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((r) => probe.close(() => r()));
  return address.port;
}
async function waitFor(output: () => string, text: string) {
  for (let i = 0; i < 100 && !output().includes(text); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(output(), new RegExp(text));
}

test.skipIf(process.platform === "win32")("POSIX graceful idle shutdown", async () => {
  const mongo = await isolatedMongo(), port = await freePort();
  const child = spawn(process.execPath, [entry], {
    env: { ...baseEnv, PORT: String(port), MONGO_URI: mongo.getUri(), MONGO_DB: testDatabase(`csv_preflight_test_shutdown_${Date.now()}`) },
    stdio: "pipe",
  });
  try {
    let output = "";
    child.stdout?.on("data", (b) => (output += b));
    await waitFor(() => output, "listening");
    const outcome = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Shutdown exceeded 5s")), 5000);
      child.once("exit", (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
      child.kill("SIGTERM");
    });
    assert.deepEqual(outcome, { code: 0, signal: null });
  } finally {
    if (child.exitCode === null) child.kill();
    await mongo.stop();
  }
});

test("startup rejects invalid environment without revealing values", () => {
  for (const env of [
    { PORT: "bad" },
    { HOST: "not a host" },
    { MONGO_DB: "personal" },
    { MONGO_URI: "invalid-synthetic" },
    { MONGO_URI: "mongodb://" },
    { NODE_ENV: "production", JWT_SECRET: "", TOKEN_ENCRYPTION_KEY: "" },
    { TOKEN_ENCRYPTION_KEY: "too-short-secret-value" },
  ]) {
    const r = spawnSync(process.execPath, [entry], { env: { ...baseEnv, ...env }, encoding: "utf8" });
    assert.notEqual(r.status, 0, JSON.stringify(env));
    assert.match(r.stderr, /Invalid environment: check /);
    assert.doesNotMatch(r.stderr, /too-short-secret-value|invalid-synthetic/);
  }
});

test("cold start with absent Mongo, then connection recovery runs migrations and serves requests", async () => {
  const mongo = await isolatedMongo(), uri = mongo.getUri(), name = testDatabase(`csv_preflight_test_cold_${Date.now()}`);
  await mongo.stop({ doCleanup: false });
  const port = await freePort();
  let child: ChildProcess | undefined;
  try {
    child = spawn(process.execPath, [entry], { env: { ...baseEnv, PORT: String(port), MONGO_URI: uri, MONGO_DB: name }, stdio: "pipe" });
    let output = "";
    child.stdout?.on("data", (b) => (output += b));
    child.stderr?.on("data", (b) => (output += b));
    await waitFor(() => output, "listening");
    const url = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(url + "/health")).status, 200);
    assert.equal((await fetch(url + "/ready")).status, 503);
    await mongo.start(true);
    assert.equal(mongo.getUri(), uri);
    const post = (path: string, body: unknown, token?: string) => fetch(url + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: url, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    let signup: Response | undefined;
    for (let i = 0; i < 50 && signup?.status !== 202; i++) {
      signup = await post("/api/v1/auth/signup", { email: "cold@example.test", password: "correct horse battery" });
      if (signup.status !== 202) await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(signup!.status, 202);
    const login = await (await post("/api/v1/auth/login", { email: "cold@example.test", password: "correct horse battery" })).json();
    const form = new FormData();
    form.append("file", new Blob(["name,email,department\nFiction,f@x.test,D"]), "synthetic.csv");
    const response = await fetch(url + "/api/v1/checks", {
      method: "POST", body: form, headers: { Origin: url, Authorization: `Bearer ${login.data.accessToken}`, "Idempotency-Key": randomUUID() },
    });
    assert.equal(response.status, 201);
    const connection = await mongoose.createConnection(uri, { dbName: name }).asPromise();
    try {
      const indexes = await connection.db!.collection("checks").indexes();
      assert.ok(indexes.some((i) => JSON.stringify(i.key) === JSON.stringify({ userId: 1, createdAt: -1, _id: -1 })));
      assert.ok(await connection.db!.collection("migrations").findOne({ _id: "001_create_indexes" as never }));
    } finally {
      await connection.close();
    }
  } finally {
    if (child && child.exitCode === null) {
      const p = child;
      await new Promise<void>((r) => {
        p.once("exit", () => r());
        p.kill();
      });
    }
    await mongo.stop();
  }
});
