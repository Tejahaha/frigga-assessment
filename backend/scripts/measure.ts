import { writeFileSync } from "node:fs";
import os from "node:os";
import { synthetic } from "./fixtures.js";
import { isolatedMongo, testDatabase } from "./mongo.js";
import { Repository } from "../src/repository.js";
import { createApp } from "../src/app.js";
const mongo = await isolatedMongo(),
  repo = new Repository(
    mongo.getUri(),
    testDatabase("csv_preflight_test_measure_" + Date.now()),
  );
await repo.initialize();
const server = createApp(repo, () => {}).listen(0, "127.0.0.1");
await new Promise<void>((r) => server.once("listening", r));
const address = server.address();
if (!address || typeof address === "string") throw new Error();
try {
  const observations = [];
  for (const n of [100, 1000, 5000]) {
    const csv = synthetic(n),
      form = new FormData();
    form.append("file", new Blob([csv]), "synthetic.csv");
    const begin = performance.now();
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/checks`,
      { method: "POST", body: form },
    );
    const body = await response.json();
    observations.push({
      records: n,
      bytes: Buffer.byteLength(csv),
      wallMs: Math.round(performance.now() - begin),
      status: response.status,
      counts: body.counts,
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
    note: "Local baseline, one HTTP sample per size, includes real summary write; no capacity/SLA claim.",
  };
  writeFileSync("evidence/performance.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  await new Promise<void>((r) => server.close(() => r()));
  await repo.client.close();
  await mongo.stop();
}
