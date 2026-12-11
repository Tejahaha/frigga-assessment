// Worker behaviour: claim, backoff retry up to 3 attempts, and recovery of jobs whose worker died.
import { test, afterAll, beforeAll, vi } from "vitest";
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";
import { AppError } from "../../src/lib/errors.js";
import { jobRepository } from "../../src/modules/jobs/repository.js";
import { createWorker } from "../../src/modules/jobs/worker.js";
import { testApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await testApp();
  await t.worker.stop(100); // these tests drive their own workers
});
afterAll(() => t.close());

const options = { concurrency: 2, maxAttempts: 3, backoffMs: 10, lockMs: 60_000, pollMs: 10, retentionMs: 60_000 };
const until = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 300 && !(await check()); i++) await new Promise((r) => setTimeout(r, 20));
};

test("stopping an idle worker leaves no drain deadline scheduled", async () => {
  const worker = createWorker(jobRepository(t.settings, t.db.models), {}, t.logger, options);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await worker.stop();
    assert.equal(vi.getTimerCount(), 0);
  } finally {
    vi.useRealTimers();
  }
});

test("transient failures retry with backoff; permanent failures stop; at most 2 run at once", async () => {
  const repo = jobRepository(t.settings, t.db.models);
  let running = 0, peak = 0, calls = 0;
  const worker = createWorker(repo, {
    evaluate: {
      async run({ payload }) {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 30));
        running--;
        const kind = (payload as { kind: string }).kind;
        if (kind === "flaky" && ++calls < 3) throw new AppError(502, "UPSTREAM", "try again");
        if (kind === "broken") throw new AppError(422, "BAD_INPUT", "never works");
        if (kind === "down") throw new Error("network");
        return { ok: kind };
      },
    },
  }, t.logger, options);
  const userId = new Types.ObjectId().toString();
  const jobs = await Promise.all(["flaky", "broken", "down", "fine", "fine"].map((kind) => repo.create(userId, "evaluate", { kind })));
  worker.start();
  await until(async () => (await t.db.models.Job.countDocuments({ status: mongoose.trusted({ $in: ["succeeded", "failed"] }) })) === 5);
  await worker.stop();
  const byId = async (i: number) => (await t.db.models.Job.findById(jobs[i]._id).lean())!;
  assert.deepEqual([(await byId(0)).status, (await byId(0)).attempts], ["succeeded", 3]);
  assert.deepEqual([(await byId(1)).status, (await byId(1)).attempts, (await byId(1)).error.code], ["failed", 1, "BAD_INPUT"]);
  assert.deepEqual([(await byId(2)).status, (await byId(2)).attempts, (await byId(2)).error.code], ["failed", 3, "JOB_FAILED"]);
  assert.equal((await byId(3)).status, "succeeded");
  assert.ok(peak <= 2, `peak ${peak}`);
  // Finished jobs expire; a succeeded job's payload file is gone.
  assert.ok((await byId(3)).expiresAt);
  assert.equal(await repo.payload(String(jobs[3]._id)).catch(() => "gone"), "gone");
});

test("a job whose worker died mid-run is requeued on startup and completes", async () => {
  const repo = jobRepository(t.settings, t.db.models);
  const userId = new Types.ObjectId().toString();
  const job = await repo.create(userId, "evaluate", { kind: "fine" });
  // Simulate a crash: claimed and locked, then the process vanished.
  await t.db.models.Job.updateOne({ _id: job._id }, { $set: { status: "running", attempts: 1, lockedUntil: new Date(Date.now() - 1_000) } });
  const worker = createWorker(repo, { evaluate: { run: async () => ({ recovered: true }) } }, t.logger, options);
  worker.start();
  await until(async () => (await t.db.models.Job.findById(job._id).lean())!.status === "succeeded");
  await worker.stop();
  const done = (await t.db.models.Job.findById(job._id).lean())!;
  assert.equal(done.status, "succeeded");
  assert.equal(done.attempts, 2);
  assert.deepEqual(done.result, { recovered: true });
});

test("a live lock is not stolen by a second worker", async () => {
  const repo = jobRepository(t.settings, t.db.models);
  const job = await repo.create(new Types.ObjectId().toString(), "evaluate", {});
  await t.db.models.Job.updateOne({ _id: job._id }, { $set: { status: "running", lockedUntil: new Date(Date.now() + 60_000) } });
  await repo.recoverExpiredLocks();
  assert.equal(await repo.claim(1_000), null);
  assert.equal((await t.db.models.Job.findById(job._id).lean())!.status, "running");
});

test("a worker only claims job types it has a handler for", async () => {
  const repo = jobRepository(t.settings, t.db.models);
  const job = await repo.create(new Types.ObjectId().toString(), "sheets_import", {});
  const worker = createWorker(repo, { evaluate: { run: async () => ({}) } }, t.logger, options);
  worker.start();
  await new Promise((r) => setTimeout(r, 100));
  await worker.stop();
  assert.equal((await t.db.models.Job.findById(job._id).lean())!.status, "queued");
  await t.db.models.Job.deleteOne({ _id: job._id });
});
