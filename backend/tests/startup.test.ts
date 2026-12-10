import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { isolatedMongo, testDatabase } from "../scripts/mongo.js";
const entry = ".runtime/compiled/backend/src/main.js";
test(
  "POSIX graceful idle shutdown",
  {
    skip:
      process.platform === "win32"
        ? "Windows process termination does not deliver SIGTERM; handler unverified locally"
        : false,
  },
  async () => {
    const mongo = await isolatedMongo(),
      name = testDatabase("csv_preflight_test_shutdown_" + Date.now());
    const probe = createServer();
    probe.listen(0, "127.0.0.1");
    await new Promise<void>((r) => probe.once("listening", r));
    const address = probe.address();
    assert.ok(address && typeof address !== "string");
    await new Promise<void>((r) => probe.close(() => r()));
    const child = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        PORT: String(address.port),
        MONGO_URI: mongo.getUri(),
        MONGO_DB: name,
      },
      stdio: "pipe",
    });
    try {
      let output = "";
      child.stdout?.on("data", (b) => (output += b));
      for (let i = 0; i < 40 && !output.includes("listening"); i++)
        await new Promise((r) => setTimeout(r, 100));
      assert.match(output, /listening/);
      const outcome = await new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
      }>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Shutdown exceeded3s")),
          3000,
        );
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
  },
);
test("startup rejects invalid environment without revealing values", () => {
  for (const env of [
    { PORT: "bad" },
    { HOST: "0.0.0.0" },
    { MONGO_DB: "personal" },
    { MONGO_URI: "invalid-synthetic" },
    { MONGO_URI: "mongodb://" },
  ]) {
    const r = spawnSync(process.execPath, [entry], {
      env: { ...process.env, ...env },
      encoding: "utf8",
    });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Invalid environment/);
  }
});
test("cold start with absent Mongo, then connection recovery creates history index", async () => {
  const mongo = await isolatedMongo(),
    uri = mongo.getUri(),
    name = testDatabase("csv_preflight_test_cold_" + Date.now());
  await mongo.stop({ doCleanup: false });
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await new Promise<void>((r) => probe.once("listening", r));
  const address = probe.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>((r) => probe.close(() => r()));
  let child: ChildProcess | undefined;
  try {
    child = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        PORT: String(port),
        MONGO_URI: uri,
        MONGO_DB: name,
      },
      stdio: "pipe",
    });
    let output = "";
    child.stdout?.on("data", (b) => (output += b));
    child.stderr?.on("data", (b) => (output += b));
    for (let i = 0; i < 40 && !output.includes("listening"); i++)
      await new Promise((r) => setTimeout(r, 100));
    assert.match(output, /listening/);
    const url = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(url + "/api/health")).status, 200);
    assert.equal((await fetch(url + "/api/ready")).status, 503);
    await mongo.start(true);
    assert.equal(mongo.getUri(), uri);
    const form = new FormData();
    form.append(
      "file",
      new Blob(["name,email,department\nFiction,f@x.test,D"]),
      "synthetic.csv",
    );
    const response = await fetch(url + "/api/checks", {
      method: "POST",
      body: form,
    });
    assert.equal(response.status, 201);
    const { MongoClient } = await import("mongodb");
    const client = new MongoClient(uri);
    try {
      const indexes = await client.db(name).collection("check_runs").indexes();
      assert.ok(
        indexes.some(
          (i) =>
            JSON.stringify(i.key) ===
            JSON.stringify({ createdAt: -1, _id: -1 }),
        ),
      );
    } finally {
      await client.close();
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
