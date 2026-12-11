// Ported from integration.test.ts (node:test): same assertions on the /api/v1 envelope, now per signed-in user.
import { test, afterAll, beforeAll } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.js";
import { LIMITS } from "../../core/src/index.js";
import { testApp, waitForJob, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t.close());

const demo = readFileSync("backend/fixtures/demo.csv");

test("real Mongo + HTTP contract, summary privacy and outage", async () => {
  const { token, id: userId } = await t.user();
  const Check = t.db.models.Check;
  const upload = (b: Buffer) => t.api.post("/api/v1/checks", token).set("Idempotency-Key", randomUUID()).attach("file", b, "synthetic.csv");
  const r = await upload(demo);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.success, true);
  contract("CheckResponse", r.body.data);
  assert.deepEqual(r.body.data.counts, { total: 100, passed: 97, rejected: 3 });
  assert.equal(r.body.data.passing.length, 97);
  assert.equal(r.headers["cache-control"], "no-store");
  const saved = await Check.collection.findOne({ _id: new (await import("mongoose")).Types.ObjectId(r.body.data.saved.id) });
  assert.ok(saved);
  assert.deepEqual(Object.keys(saved).sort(), ["_id", "counts", "createdAt", "errorCounts", "templateVersion", "userId"]);
  assert.equal(String(saved.userId), userId);
  assert.deepEqual(saved.counts, r.body.data.counts);
  assert.equal(JSON.stringify(saved).includes("person"), false);
  mkdirSync("evidence", { recursive: true });
  writeFileSync("evidence/mongo-summary.json", JSON.stringify(saved, null, 2));
  let h = await t.api.get("/api/v1/checks", token);
  contract("Summary", h.body.data.items[0]);
  assert.equal(h.body.data.items[0].id, r.body.data.saved.id);
  assert.deepEqual(Object.keys(h.body.data.items[0]).sort(), ["counts", "createdAt", "errorCounts", "id", "templateVersion"]);
  for (const [bytes, status, code] of [
    [Buffer.from("bad"), 422, "EMPTY_CSV"],
    [Buffer.alloc(0), 422, "EMPTY_CSV"],
    [Buffer.from([0xff]), 422, "INVALID_UTF8"],
    [Buffer.alloc(LIMITS.bytes + 1), 413, "LIMIT_FILE_SIZE"],
    [Buffer.from("123,456\n1,2"), 422, "NO_HEADER"],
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
    assert.equal(await Check.countDocuments(), 1);
  }
  for (const [contentType, body] of [
    ["multipart/form-data; boundary=x", '--x\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n\r\nabc'],
    ["multipart/form-data", "abc"],
  ]) {
    const response = await t.api.post("/api/v1/checks", token).set("Content-Type", contentType).send(body);
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, "MALFORMED_MULTIPART");
    assert.equal(await Check.countDocuments(), 1);
  }
  assert.equal((await t.api.post("/api/v1/checks", token)).status, 400);
  assert.equal((await t.api.post("/api/v1/checks", token).attach("wrong", Buffer.from("x"), "x.csv")).status, 400);
  assert.equal((await t.api.post("/api/v1/checks", token).attach("file", Buffer.from("x"), "x.csv").attach("file", Buffer.from("x"), "y.csv")).status, 400);
  assert.equal((await t.api.post("/api/v1/checks", token).field("extra", "x").attach("file", Buffer.from("x"), "x.csv")).status, 400);
  // Rechecks with column settings are previews: same rules, nothing saved.
  const preview = (overrides: string) => t.api.post("/api/v1/checks/preview", token).field("overrides", overrides).attach("file", demo, "synthetic.csv");
  const strict = await preview('[{"position":3,"unique":true}]');
  assert.equal(strict.status, 200, JSON.stringify(strict.body));
  contract("PreviewResult", strict.body.data);
  assert.deepEqual(strict.body.data.counts, { total: 100, passed: 20, rejected: 80 });
  const fixed = await t.api.post("/api/v1/checks/preview", token)
    .field("operations", '[{"kind":"remove_duplicates","position":null}]').attach("file", demo, "synthetic.csv");
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  contract("PreviewResult", fixed.body.data);
  assert.deepEqual(fixed.body.data.removed, [101]);
  assert.equal(fixed.body.data.effects[0].affectedRows, 1);
  // Evaluation runs as a job; the result is the same on every run.
  const sample = Buffer.from("x,y,target\n" + Array.from({ length: 100 }, (_, i) => {
    const x = i % 10 - 5, y = Math.floor(i / 10) - 5;
    return `${x},${y},${x * y}`;
  }).join("\n"));
  const choices = { candidate: 4, target: 3, task: "regression", excluded: [], independent: false };
  const evaluateRequest = async () => {
    const queued = await t.api.post("/api/v1/checks/evaluate", token)
      .field("operations", '[{"kind":"multiply","left":1,"right":2,"name":"product"}]')
      .field("choices", JSON.stringify(choices)).attach("file", sample, "model.csv");
    assert.equal(queued.status, 202, JSON.stringify(queued.body));
    return waitForJob(t, queued.body.data.jobId, token);
  };
  const evaluated = await evaluateRequest();
  assert.equal(evaluated.status, "succeeded", JSON.stringify(evaluated));
  contract("Evaluation", evaluated.result);
  assert.equal(evaluated.result.verdict, "improved");
  assert.deepEqual((await evaluateRequest()).result, evaluated.result);
  assert.equal((await t.api.post("/api/v1/checks/evaluate", token)).status, 400);
  // The evaluation result (it names columns) is not stored in Mongo.
  assert.equal(JSON.stringify(await t.db.models.Job.find().lean()).includes("product"), false);
  assert.equal(await Check.countDocuments(), 1);
  for (const bad of ["nope", "{}", '[{"position":0}]', '[{"position":99}]', '[{"position":1,"type":"zip"}]']) {
    const refused = await preview(bad);
    assert.equal(refused.status, 400, bad);
    assert.equal(refused.body.error.code, "OVERRIDES");
  }
  assert.equal(await Check.countDocuments(), 1);
  const allRejected = await upload(Buffer.from("name,email,department\n,bad,D\n"));
  assert.equal(allRejected.status, 200);
  contract("CheckResponse", allRejected.body.data);
  assert.equal(allRejected.body.data.saved, null);
  assert.deepEqual(allRejected.body.data.counts, { total: 1, passed: 0, rejected: 1 });
  assert.equal(allRejected.body.data.exportStatus.allowed, false);
  assert.equal(await Check.countDocuments(), 1);
  const perfect = await upload(Buffer.from("item,quantity\nWidget,2\n"));
  assert.equal(perfect.status, 201);
  contract("CheckResponse", perfect.body.data);
  assert.deepEqual(perfect.body.data.saved.counts, { total: 1, passed: 1, rejected: 0 });
  assert.equal(await Check.countDocuments(), 2);
  await Check.insertMany(Array.from({ length: 60 }, () => ({
    userId, templateVersion: "1", counts: { total: 1, passed: 1, rejected: 0 }, errorCounts: {},
  })));
  h = await t.api.get("/api/v1/checks?limit=50", token);
  assert.equal(h.body.data.items.length, 50);
  assert.deepEqual(h.body, (await t.api.get("/api/v1/checks?limit=50", token)).body);
  const ids = h.body.data.items.map((v: { id: string }) => v.id);
  assert.deepEqual(ids, [...ids].sort().reverse());
  // Cursor pagination: the next page continues without overlap.
  const next = await t.api.get(`/api/v1/checks?limit=50&cursor=${h.body.data.nextCursor}`, token);
  assert.equal(next.body.data.items.length, 12);
  assert.equal(next.body.data.nextCursor, null);
  assert.equal(new Set([...ids, ...next.body.data.items.map((v: { id: string }) => v.id)]).size, 62);
  assert.equal((await t.api.get("/api/v1/checks", token)).body.data.items.length, 20);
  assert.equal((await t.api.get("/api/v1/checks?limit=500", token)).status, 400);
  assert.equal((await t.api.get("/api/v1/checks?limit=no", token)).status, 400);
  assert.equal((await t.api.get("/api/v1/checks?unknown=1", token)).status, 400);
  assert.equal((await t.api.get("/api/v1/nope", token)).status, 404);
  assert.equal((await t.api.get("/api/nope")).status, 404);
  assert.equal((await t.api.get("/health")).status, 200);
  assert.equal((await t.api.get("/ready")).status, 200);
  assert.ok(!t.logs().includes("person"));
  // A real write followed by a lost acknowledgement: the 503 says the outcome is unknown,
  // and a retry with the same key does not save a second summary.
  const key = randomUUID();
  const realCreate = Check.create.bind(Check);
  Check.create = (async (...args: Parameters<typeof realCreate>) => {
    await realCreate(...args);
    throw new Error("synthetic acknowledgement lost");
  }) as typeof Check.create;
  const before = await Check.countDocuments();
  const ambiguous = await t.api.post("/api/v1/checks", token).set("Idempotency-Key", key).attach("file", demo, "synthetic.csv");
  Check.create = realCreate;
  assert.equal(ambiguous.status, 503);
  assert.match(ambiguous.body.error.message, /outcome may be unknown/);
  assert.equal(await Check.countDocuments(), before + 1);
  assert.equal(ambiguous.body.data, undefined);
  const retried = await t.api.post("/api/v1/checks", token).set("Idempotency-Key", key).attach("file", demo, "synthetic.csv");
  assert.equal(retried.status, 201);
  assert.equal(await Check.countDocuments(), before + 1);
  // Deliberate serialization defect proves the unexpected-500 boundary.
  const realPage = t.services.checks.history;
  t.services.checks.history = async () => ({ items: [{ id: 1n }], nextCursor: null }) as never;
  const defect = await t.api.get("/api/v1/checks", token);
  t.services.checks.history = realPage;
  assert.equal(defect.status, 500);
  contract("Error", defect.body);
  assert.equal(defect.body.error.code, "INTERNAL");
  assert.equal(JSON.stringify(defect.body).includes("BigInt"), false);
});

test("real Mongo HTTP inclusive processing boundaries", async () => {
  const { token } = await t.user();
  const upload = (s: string) => t.upload("/api/v1/checks", token, Buffer.from(s));
  const header = "name,email,department\n";
  const rows = Array.from({ length: 300 }, (_, i) => ["x".repeat(3400), `p${i}@x.test`, "D"]);
  const serialize = () => header + rows.map((c) => c.join(",") + "\n").join("");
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
    [header + "A,a@b.test,D\n".repeat(5000), header + "A,a@b.test,D\n".repeat(5001), "RECORD_LIMIT"],
    [header + "😀".repeat(4096) + ",a@b.test,D", header + "😀".repeat(4097) + ",a@b.test,D", "FIELD_LIMIT"],
  ]) {
    const before = await t.db.models.Check.countDocuments();
    const at = await upload(good);
    assert.equal(at.status, 201, JSON.stringify(at.body).slice(0, 300));
    assert.equal(await t.db.models.Check.countDocuments(), before + 1);
    const over = await upload(bad);
    assert.equal(over.status, 413);
    assert.equal(over.body.error.code, code);
    assert.equal(await t.db.models.Check.countDocuments(), before + 1);
  }
});

test("idempotent upload: same key replays, different body conflicts", async () => {
  const { token } = await t.user();
  const key = randomUUID();
  const send = (bytes: Buffer) => t.api.post("/api/v1/checks", token).set("Idempotency-Key", key).attach("file", bytes, "synthetic.csv");
  const first = await send(demo);
  const again = await send(demo);
  assert.equal(first.status, 201);
  assert.equal(again.status, 201);
  assert.equal(again.headers["idempotent-replayed"], "true");
  assert.equal(again.body.data.saved.id, first.body.data.saved.id);
  assert.equal(await t.db.models.Check.countDocuments({ userId: first.body.data.saved && (await t.api.get("/api/v1/auth/me", token)).body.data.id }), 1);
  const reused = await send(Buffer.from("item,quantity\nWidget,2\n"));
  assert.equal(reused.status, 409);
  assert.equal(reused.body.error.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal((await t.api.post("/api/v1/checks", token).attach("file", demo, "a.csv")).body.error.code, "IDEMPOTENCY_KEY");
  assert.equal((await t.api.post("/api/v1/checks", token).set("Idempotency-Key", "not-a-uuid").attach("file", demo, "a.csv")).status, 400);
  // The idempotency record keeps no rows.
  assert.equal(JSON.stringify(await t.db.models.IdempotencyKey.find().lean()).includes("person"), false);
});

test("database outage: health stays up, ready and writes return 503 without driver details", async () => {
  const outage = await testApp();
  const { token } = await outage.user();
  await outage.db.connection.close();
  assert.equal((await outage.api.get("/ready")).status, 503);
  assert.equal((await outage.api.get("/health")).status, 200);
  const fail = await outage.api.post("/api/v1/checks", token).set("Idempotency-Key", randomUUID()).attach("file", demo, "synthetic.csv");
  assert.equal(fail.status, 503);
  assert.equal(fail.body.data, undefined);
  assert.ok(fail.body.error.requestId);
  assert.equal(JSON.stringify(fail.body).includes("mongodb://"), false);
  await outage.worker.stop(100);
});
