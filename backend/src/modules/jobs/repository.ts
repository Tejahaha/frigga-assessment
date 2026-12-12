/**
 * Store job metadata and encrypted temporary payloads.
 *
 * Takes: Settings/models, owner id, job id and payload/progress/outcome.
 * Returns: Job documents, decrypted payloads/results or write results.
 * Expected: Owner-scope user reads; bind encrypted files to job id and direction.
 */
// Jobs in Mongo plus their payload/output files. Files are AES-256-GCM sealed (the job id is the associated
// data) and live only until the job is finished or expires; cell values never reach Mongo.
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import mongoose, { Types } from "mongoose";
import type { Settings } from "../../config.js";
import type { Models } from "../../db/models.js";
import { decrypt, encrypt } from "../../lib/crypto.js";

export type JobError = {
  status: number;
  code: string;
  message: string;
  details?: object;
};

export function jobRepository(settings: Settings, models: Models) {
  const { Job } = models;
  const file = (id: string, kind: "in" | "out") =>
    path.resolve(settings.uploadDir, `${id}.${kind}`);
  const seal = async (id: string, kind: "in" | "out", value: unknown) => {
    await mkdir(path.resolve(settings.uploadDir), { recursive: true, mode: 0o700 });
    await writeFile(
      file(id, kind),
      encrypt(settings.encryptionKey, JSON.stringify(value), `job:${id}:${kind}`),
      { mode: 0o600 },
    );
  };
  const open = async (id: string, kind: "in" | "out") =>
    JSON.parse(
      decrypt(
        settings.encryptionKey,
        await readFile(file(id, kind), "utf8"),
        `job:${id}:${kind}`,
      ).toString("utf8"),
    );
  return {
    async create(
      userId: string,
      type: "evaluate" | "sheets_import",
      payload: unknown,
      id = new Types.ObjectId(),
    ) {
      const existing = await Job.findOne({ _id: id, userId }).lean();
      if (existing) {
        return existing;
      } // an idempotent retry of the same request
      await seal(String(id), "in", payload);
      return (await Job.create({ _id: id, userId, type, payloadRef: `${id}.in` })).toObject();
    },
    /** Owner-scoped read: another user's job is simply not found. */
    findForUser: (id: string, userId: string) => Job.findOne({ _id: id, userId }).lean(),
    payload: (id: string) => open(id, "in"),
    writeOutput: (id: string, value: unknown) => seal(id, "out", value),
    output: (id: string) => open(id, "out").catch(() => null),
    /** Atomically takes the oldest runnable job of a type this process can run, and locks it. */
    claim: (lockMs: number, types?: string[]) =>
      Job.findOneAndUpdate(
        {
          status: "queued",
          runAfter: mongoose.trusted({ $lte: new Date() }),
          ...(types ? { type: mongoose.trusted({ $in: types }) } : {}),
        },
        {
          $set: { status: "running", lockedUntil: new Date(Date.now() + lockMs) },
          $inc: { attempts: 1 },
        },
        { sort: { runAfter: 1 }, returnDocument: "after" },
      ).lean(),
    saveProgress: (id: string, progress: object) =>
      Job.updateOne({ _id: id }, { $set: { progress } }),
    succeed: async (id: string, result: unknown, resultRef: string | null, retentionMs: number) => {
      await Job.updateOne(
        { _id: id },
        {
          $set: {
            status: "succeeded",
            result,
            resultRef,
            error: null,
            lockedUntil: null,
            expiresAt: new Date(Date.now() + retentionMs),
          },
        },
      );
      await rm(file(id, "in"), { force: true });
    },
    requeue: (id: string, error: JobError, runAfter: Date) =>
      Job.updateOne(
        { _id: id },
        { $set: { status: "queued", error, lockedUntil: null, runAfter } },
      ),
    fail: (id: string, error: JobError, retentionMs: number) =>
      Job.updateOne(
        { _id: id },
        {
          $set: {
            status: "failed",
            error,
            lockedUntil: null,
            expiresAt: new Date(Date.now() + retentionMs),
          },
        },
      ),
    /** A user retry of a failed job: same id, same progress (e.g. the spreadsheet already created). */
    retry: (id: string, userId: string) =>
      Job.findOneAndUpdate(
        { _id: id, userId, status: "failed", payloadRef: mongoose.trusted({ $ne: null }) },
        {
          $set: {
            status: "queued",
            attempts: 0,
            runAfter: new Date(),
            error: null,
            expiresAt: null,
          },
        },
        { returnDocument: "after" },
      ).lean(),
    /** Jobs whose worker died mid-run go back to the queue. */
    recoverExpiredLocks: () =>
      Job.updateMany(
        { status: "running", lockedUntil: mongoose.trusted({ $lt: new Date() }) },
        { $set: { status: "queued", lockedUntil: null, runAfter: new Date() } },
      ),
    /** Removes payload/output files whose job is gone (expired by TTL or deleted with its account). */
    async sweepFiles() {
      const names = await readdir(path.resolve(settings.uploadDir)).catch(() => [] as string[]);
      const ids = [
        ...new Set(
          names.map((name) => name.split(".")[0]).filter((id) => Types.ObjectId.isValid(id)),
        ),
      ];
      const live = new Set(
        (await Job.find({ _id: mongoose.trusted({ $in: ids }) }, { _id: 1 }).lean()).map((job) =>
          String(job._id),
        ),
      );
      for (const name of names) {
        const full = path.resolve(settings.uploadDir, name);
        // Young files may belong to a job being created right now.
        if (
          !live.has(name.split(".")[0]) &&
          Date.now() - (await stat(full).catch(() => null))!.mtimeMs > 300000
        ) {
          await rm(full, { force: true });
        }
      }
    },
    deleteFilesForUser: async (userId: string) => {
      for (const job of await Job.find({ userId }, { _id: 1 }).lean()) {
        for (const kind of ["in", "out"] as const) {
          await rm(file(String(job._id), kind), { force: true });
        }
      }
    },
  };
}

export type JobRepository = ReturnType<typeof jobRepository>;
