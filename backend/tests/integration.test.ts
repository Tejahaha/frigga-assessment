import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import request from "supertest";
import { ObjectId } from "mongodb";
import { isolatedMongo, testDatabase } from "../scripts/mongo.js";
import { Repository } from "../src/repository.js";
import { createApp } from "../src/app.js";
import { contract } from "./contract.js";
import { LIMITS } from "../core/src/index.js";
test("real Mongo + HTTP contract, summary privacy and outage", async () => {
  const mongo = await isolatedMongo();
  const name = testDatabase("csv_preflight_test_integration_" + Date.now());
  const repo = new Repository(mongo.getUri(), name);
  const logs: object[] = [];
  try {
    await repo.initialize();
    const app = createApp(repo, (e) => logs.push(e));
    const upload = (b: Buffer) =>
      request(app).post("/api/checks").attach("file", b, "synthetic.csv");
    const r = await upload(readFileSync("backend/fixtures/demo.csv"));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    contract("CheckResponse", r.body);
    assert.deepEqual(r.body.counts, { total: 100, passed: 97, rejected: 3 });
    assert.equal(r.body.passing.length, 97);
    assert.equal(r.headers["cache-control"], "no-store");
    const saved = await repo
      .collection()
      .findOne({ _id: new ObjectId(r.body.saved.id) });
    assert.ok(saved);
    assert.deepEqual(Object.keys(saved).sort(), [
      "_id",
      "counts",
      "createdAt",
      "errorCounts",
      "templateVersion",
    ]);
    assert.deepEqual(saved.counts, r.body.counts);
    assert.equal(JSON.stringify(saved).includes("person"), false);
    writeFileSync(
      "evidence/mongo-summary.json",
      JSON.stringify(saved, null, 2),
    );
    let h = await request(app).get("/api/checks");
    contract("Summary", h.body.runs[0]);
    assert.equal(h.body.runs[0].id, r.body.saved.id);
    assert.deepEqual(Object.keys(h.body.runs[0]).sort(), [
      "counts",
      "createdAt",
      "errorCounts",
      "id",
      "templateVersion",
    ]);
    for (const [bytes, status, code] of [
      [Buffer.from("bad"), 422, "EMPTY_CSV"],
      [Buffer.alloc(0), 422, "EMPTY_CSV"],
      [Buffer.from([0xff]), 422, "INVALID_UTF8"],
      [Buffer.alloc(LIMITS.bytes + 1), 413, "LIMIT_FILE_SIZE"],
      [Buffer.from("123,456\n1,2"), 422, "NO_HEADER"],
      [Buffer.from("a;b\n1;2"), 422, "WRONG_DELIMITER"],
      [Buffer.from([0x50, 0x4b, 0x03, 0x04]), 422, "EXCEL_FILE"],
      [Buffer.from("value\n" + "a\n".repeat(LIMITS.records + 1)), 413, "RECORD_LIMIT"],
      [Buffer.from("col,".repeat(LIMITS.columns) + "col\na"), 413, "COLUMN_LIMIT"],
      [Buffer.from("value\n" + "a".repeat(LIMITS.field + 1)), 413, "FIELD_LIMIT"],
      [readFileSync("backend/fixtures/malformed.csv"), 422, "CSV_SYNTAX"],
    ] as const) {
      const response = await upload(bytes);
      contract("Error", response.body);
      assert.equal(response.status, status);
      assert.equal(response.body.error.code, code);
      if (code === "LIMIT_FILE_SIZE") assert.match(response.body.error.message, /File exceeds .* MiB/);
      assert.equal(await repo.collection().countDocuments(), 1);
    }
    for (const [contentType, body] of [
      [
        "multipart/form-data; boundary=x",
        '--x\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n\r\nabc',
      ],
      ["multipart/form-data", "abc"],
    ]) {
      const response = await request(app)
        .post("/api/checks")
        .set("Content-Type", contentType)
        .send(body);
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, "MALFORMED_MULTIPART");
      assert.equal(await repo.collection().countDocuments(), 1);
    }
    assert.equal((await request(app).post("/api/checks")).status, 400);
    assert.equal(
      (
        await request(app)
          .post("/api/checks")
          .attach("wrong", Buffer.from("x"), "x.csv")
      ).status,
      400,
    );
    assert.equal(
      (
        await request(app)
          .post("/api/checks")
          .attach("file", Buffer.from("x"), "x.csv")
          .attach("file", Buffer.from("x"), "y.csv")
      ).status,
      400,
    );
    assert.equal(
      (
        await request(app)
          .post("/api/checks")
          .field("extra", "x")
          .attach("file", Buffer.from("x"), "x.csv")
      ).status,
      400,
    );
    // Rechecks with column settings are previews: same rules, nothing saved.
    const demoBytes = readFileSync("backend/fixtures/demo.csv");
    const preview = (overrides: string) =>
      request(app).post("/api/checks/preview").field("overrides", overrides).attach("file", demoBytes, "synthetic.csv");
    const strict = await preview('[{"position":3,"unique":true}]');
    assert.equal(strict.status, 200, JSON.stringify(strict.body));
    contract("PreviewResult", strict.body);
    assert.deepEqual(strict.body.counts, { total: 100, passed: 20, rejected: 80 });
    const fixed = await request(app).post("/api/checks/preview")
      .field("operations", '[{"kind":"remove_duplicates","position":null}]')
      .attach("file", demoBytes, "synthetic.csv");
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    contract("PreviewResult", fixed.body);
    assert.deepEqual(fixed.body.removed, [101]);
    assert.equal(fixed.body.effects[0].affectedRows, 1);
    const sample = Buffer.from("x,y,target\n" + Array.from({ length: 100 }, (_, i) => {
      const x = i % 10 - 5, y = Math.floor(i / 10) - 5;
      return `${x},${y},${x * y}`;
    }).join("\n"));
    const choices = { candidate: 4, target: 3, task: "regression", excluded: [], independent: false };
    const evaluateRequest = () => request(app).post("/api/checks/evaluate")
      .field("operations", '[{"kind":"multiply","left":1,"right":2,"name":"product"}]')
      .field("choices", JSON.stringify(choices))
      .attach("file", sample, "model.csv");
    const evaluated = await evaluateRequest();
    assert.equal(evaluated.status, 200, JSON.stringify(evaluated.body));
    contract("Evaluation", evaluated.body);
    assert.equal(evaluated.body.verdict, "improved");
    assert.deepEqual((await evaluateRequest()).body, evaluated.body);
    for (let i = 0; i < 8; i++) {
      assert.equal((await request(app).post("/api/checks/evaluate")).status, 400);
    }
    assert.equal((await evaluateRequest()).status, 429);
    assert.equal(await repo.collection().countDocuments(), 1);
    for (const bad of ["nope", "{}", '[{"position":0}]', '[{"position":99}]', '[{"position":1,"type":"zip"}]']) {
      const refused = await preview(bad);
      assert.equal(refused.status, 400, bad);
      assert.equal(refused.body.error.code, "OVERRIDES");
    }
    assert.equal(await repo.collection().countDocuments(), 1);
    const allRejected = await upload(
      Buffer.from("name,email,department\n,bad,D\n"),
    );
    assert.equal(allRejected.status, 200);
    contract("CheckResponse", allRejected.body);
    assert.equal(allRejected.body.saved, null);
    assert.deepEqual(allRejected.body.counts, { total: 1, passed: 0, rejected: 1 });
    assert.equal(allRejected.body.exportStatus.allowed, false);
    assert.equal(await repo.collection().countDocuments(), 1);
    const perfect = await upload(Buffer.from("item,quantity\nWidget,2\n"));
    assert.equal(perfect.status, 201);
    contract("CheckResponse", perfect.body);
    assert.deepEqual(perfect.body.saved.counts, { total: 1, passed: 1, rejected: 0 });
    assert.equal(await repo.collection().countDocuments(), 2);
    const now = new Date();
    await repo.collection().insertMany(
      Array.from({ length: 60 }, () => ({
        _id: new ObjectId(),
        createdAt: now,
        templateVersion: "1",
        counts: { total: 1, passed: 1, rejected: 0 },
        errorCounts: {},
      })),
    );
    h = await request(app).get("/api/checks?limit=500");
    assert.equal(h.body.runs.length, 50);
    assert.deepEqual(
      h.body,
      (await request(app).get("/api/checks?limit=500")).body,
    );
    const ids = h.body.runs.map((v: { id: string }) => v.id);
    assert.deepEqual(ids, [...ids].sort().reverse());
    assert.equal((await request(app).get("/api/checks")).body.runs.length, 20);
    assert.equal((await request(app).get("/api/checks?limit=no")).status, 400);
    assert.equal((await request(app).get("/api/nope")).status, 404);
    assert.equal((await request(app).get("/api/health")).status, 200);
    assert.equal((await request(app).get("/api/ready")).status, 200);
    assert.ok(logs.every((e) => !JSON.stringify(e).includes("person")));
    // A real write followed by a client-side error proves why failure copy must be ambiguous.
    const originalInsert = repo.insert.bind(repo);
    repo.insert = async (summary) => {
      await originalInsert(summary);
      throw new Error("synthetic acknowledgement lost");
    };
    const before = await repo.collection().countDocuments();
    const ambiguous = await upload(readFileSync("backend/fixtures/demo.csv"));
    assert.equal(ambiguous.status, 503);
    assert.match(ambiguous.body.error.message, /outcome may be unknown/);
    assert.equal(await repo.collection().countDocuments(), before + 1);
    assert.equal(ambiguous.body.passing, undefined);
    repo.insert = originalInsert;
    const originalHistory = repo.history.bind(repo);
    // Supplemental deliberate serialization defect to prove the unexpected-500 boundary.
    repo.history = async () => [
      { id: 1n } as unknown as Awaited<
        ReturnType<typeof originalHistory>
      >[number],
    ];
    const defect = await request(app).get("/api/checks");
    assert.equal(defect.status, 500);
    contract("Error", defect.body);
    assert.equal(defect.body.error.code, "INTERNAL");
    assert.equal(JSON.stringify(defect.body).includes("BigInt"), false);
    repo.history = originalHistory;
    await mongo.stop();
    assert.equal((await request(app).get("/api/ready")).status, 503);
    assert.equal((await request(app).get("/api/health")).status, 200);
    const fail = await upload(readFileSync("backend/fixtures/demo.csv"));
    assert.equal(fail.status, 503);
    assert.equal(fail.body.passing, undefined);
    assert.ok(fail.body.error.requestId);
    assert.equal(JSON.stringify(fail.body).includes("mongodb://"), false);
  } finally {
    await repo.client.close();
    await mongo.stop();
  }
});
test("real Mongo HTTP inclusive processing boundaries", async () => {
  const mongo = await isolatedMongo(),
    repo = new Repository(
      mongo.getUri(),
      testDatabase("csv_preflight_test_limits_" + Date.now()),
    );
  const server = createApp(repo, () => {}).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    await repo.initialize();
    const upload = async (s: string) => {
      const form = new FormData();
      form.append("file", new Blob([s]), "synthetic.csv");
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/checks`,
        { method: "POST", body: form },
      );
      return { status: response.status, body: await response.json() };
    };
    const header = "name,email,department\n";
    const rows = Array.from({ length: 300 }, (_, i) => [
      "x".repeat(3400),
      `p${i}@x.test`,
      "D",
    ]);
    const serialize = () =>
      header + rows.map((c) => c.join(",") + "\n").join("");
    let remaining = 1048576 - Buffer.byteLength(serialize());
    for (let i = 0; remaining > 0; i++) {
      const add = Math.min(600, remaining);
      rows[i][0] += "x".repeat(add);
      remaining -= add;
    }
    const exact = serialize();
    assert.equal(Buffer.byteLength(exact), 1048576);
    for (const [good, bad, code] of [
      [exact, exact + "x", "LIMIT_FILE_SIZE"],
      [
        header + "A,a@b.test,D\n".repeat(5000),
        header + "A,a@b.test,D\n".repeat(5001),
        "RECORD_LIMIT",
      ],
      [
        header + "😀".repeat(4096) + ",a@b.test,D",
        header + "😀".repeat(4097) + ",a@b.test,D",
        "FIELD_LIMIT",
      ],
    ]) {
      console.log("Boundary:", code, "at limit", Buffer.byteLength(good));
      const before = await repo.collection().countDocuments();
      const at = await upload(good);
      assert.equal(at.status, 201, JSON.stringify(at.body));
      assert.equal(await repo.collection().countDocuments(), before + 1);
      console.log("Boundary:", code, "over limit", Buffer.byteLength(bad));
      const over = await upload(bad);
      assert.equal(over.status, 413);
      assert.equal(over.body.error.code, code);
      assert.equal(await repo.collection().countDocuments(), before + 1);
    }
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    await repo.client.close();
    await mongo.stop();
  }
});

test("preview rate limit applies before parsing and creates no history", async () => {
  // No Mongo connection is needed: this endpoint never uses the repository.
  const repo = new Repository("mongodb://127.0.0.1:1", "csv_preflight_test_preview_limit");
  const app = createApp(repo, () => {});
  try {
    for (let i = 0; i < 30; i++) {
      const response = await request(app).post("/api/checks/preview").attach("file", Buffer.from("item\nA\n"), "test.csv");
      assert.equal(response.status, 200);
    }
    const refused = await request(app).post("/api/checks/preview");
    assert.equal(refused.status, 429);
    assert.equal(refused.body.error.code, "RATE_LIMIT");
  } finally {
    await repo.client.close();
  }
});
