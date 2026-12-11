// User A never reads, changes or deletes user B's checks, history, jobs or Google connection.
import { test, afterAll, beforeAll } from "vitest";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { testApp, waitForJob, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await testApp({ env: { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "secret" } });
});
afterAll(() => t.close());

test("checks, history, jobs and Google connections are scoped to their owner", async () => {
  const a = await t.user(), b = await t.user();
  const saved = await t.api.post("/api/v1/checks", a.token).set("Idempotency-Key", randomUUID()).attach("file", Buffer.from("item,quantity\nWidget,2\n"), "a.csv");
  assert.equal(saved.status, 201);
  // History: B sees none of A's summaries, even with A's id as the cursor.
  assert.deepEqual((await t.api.get("/api/v1/checks", b.token)).body.data.items, []);
  assert.deepEqual((await t.api.get(`/api/v1/checks?cursor=${"f".repeat(24)}`, b.token)).body.data.items, []);
  assert.equal((await t.api.get("/api/v1/checks", a.token)).body.data.items.length, 1);

  // Jobs: B gets 404 for A's job, both reading and retrying.
  const sample = Buffer.from("x,y,target\n" + Array.from({ length: 60 }, (_, i) => `${i % 7},${i % 5},${(i % 7) * (i % 5)}`).join("\n"));
  const queued = await t.api.post("/api/v1/checks/evaluate", a.token)
    .field("operations", '[{"kind":"multiply","left":1,"right":2,"name":"product"}]')
    .field("choices", JSON.stringify({ candidate: 4, target: 3, task: "regression", excluded: [], independent: false }))
    .attach("file", sample, "m.csv");
  const jobId = queued.body.data.jobId;
  await waitForJob(t, jobId, a.token);
  const peek = await t.api.get(`/api/v1/jobs/${jobId}`, b.token);
  assert.equal(peek.status, 404);
  assert.equal(peek.body.error.code, "NOT_FOUND");
  assert.equal((await t.api.post(`/api/v1/jobs/${jobId}/retry`, b.token)).status, 404);
  assert.equal((await t.api.get(`/api/v1/jobs/${jobId}`, a.token)).status, 200);

  // Idempotency keys are per user: B reusing A's key is a fresh request, not A's replay.
  const key = randomUUID();
  const first = await t.api.post("/api/v1/checks", a.token).set("Idempotency-Key", key).attach("file", Buffer.from("item\nA\n"), "a.csv");
  const other = await t.api.post("/api/v1/checks", b.token).set("Idempotency-Key", key).attach("file", Buffer.from("item\nA\n"), "a.csv");
  assert.equal(other.status, 201);
  assert.notEqual(other.body.data.saved.id, first.body.data.saved.id);

  // Google connection: A's grant is invisible to B, and B's disconnect leaves it alone.
  await t.db.models.GoogleConnection.create({ userId: a.id, purpose: "sheets", sealed: "sealed" });
  await t.api.post("/api/v1/google/disconnect", b.token).expect(200);
  assert.equal(await t.db.models.GoogleConnection.countDocuments({ userId: a.id }), 1);
  assert.equal((await t.api.get("/api/v1/google/status", b.token)).body.data.connected, false);

  // B deleting their account removes only B's data.
  await t.api.post("/api/v1/auth/delete-account", b.token).send({ password: b.password }).expect(200);
  assert.equal(await t.db.models.Check.countDocuments({ userId: a.id }), 2);
  assert.equal(await t.db.models.Job.countDocuments({ userId: a.id }), 1);
  assert.equal(await t.db.models.GoogleConnection.countDocuments({ userId: a.id }), 1);

  // Without a token nothing is readable.
  for (const path of ["/api/v1/checks", `/api/v1/jobs/${jobId}`, "/api/v1/google/status", "/api/v1/gmail/status", "/api/v1/auth/me"])
    assert.equal((await t.api.get(path)).status, 401, path);
});
