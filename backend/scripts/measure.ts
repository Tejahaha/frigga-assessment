import { writeFileSync } from "node:fs";
import os from "node:os";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { synthetic } from "./fixtures.js";
import { isolatedReplSet, testDatabase } from "./mongo.js";
import { readSettings } from "../src/config.js";
import { createLogger } from "../src/lib/logger.js";
import { openDatabase } from "../src/db/connection.js";
import { createApp } from "../src/app.js";

const mongo = await isolatedReplSet();
const settings = readSettings({ NODE_ENV: "test", MONGO_URI: mongo.getUri(), MONGO_DB: testDatabase("csv_preflight_test_measure_" + Date.now()) });
const logger = createLogger(settings);
const db = openDatabase(settings.mongoUri, settings.mongoDb, logger);
await db.started;
const emails: string[] = [];
const { app, worker } = createApp({ settings, db, logger, emailSink: (e) => emails.push(e.text) });
try {
  const origin = settings.frontendOrigin, email = "measure@example.test", password = "correct horse battery staple";
  await request(app).post("/api/v1/auth/signup").set("Origin", origin).send({ email, password }).expect(202);
  const token = (await request(app).post("/api/v1/auth/login").set("Origin", origin).send({ email, password })).body.data.accessToken;
  const observations = [];
  for (const n of [100, 1000, 5000]) {
    const csv = synthetic(n);
    const begin = performance.now();
    const response = await request(app).post("/api/v1/checks").set("Origin", origin).set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", randomUUID()).attach("file", Buffer.from(csv), "synthetic.csv");
    observations.push({
      records: n,
      bytes: Buffer.byteLength(csv),
      wallMs: Math.round(performance.now() - begin),
      status: response.status,
      counts: response.body.data?.counts,
      failureRate: response.ok ? 0 : 1,
      samples: 1,
    });
  }
  const result = {
    runtime: process.version,
    os: os.platform(),
    cpu: os.cpus()[0].model,
    memoryGB: Math.round(os.totalmem() / 1024 ** 3),
    observations,
    note: "Local baseline, one in-process HTTP sample per size, includes auth, idempotency and the summary write; no capacity/SLA claim.",
  };
  writeFileSync("evidence/performance.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await worker.stop();
  await db.close();
  await mongo.stop();
}
