/**
 * Store and page account-owned check summaries.
 *
 * Takes: Models, owner id, counts and optional history cursor.
 * Returns: A summary, a page of summaries or no matching record.
 * Expected: Filter reads by owner; never persist filenames, cell values or row errors.
 */
// Check summaries: counts only, always scoped by userId. Newest first with an opaque id cursor.
import mongoose, { Types } from "mongoose";
import type { Models } from "../../db/models.js";
import type { Summary } from "../../../core/src/index.js";

type NewSummary = Omit<Summary, "id" | "createdAt">;

const toSummary = (d: {
  _id: Types.ObjectId;
  createdAt: Date;
  templateVersion: string;
  counts: Summary["counts"];
  errorCounts: unknown;
}): Summary => ({
  id: String(d._id),
  createdAt: d.createdAt.toISOString(),
  templateVersion: d.templateVersion,
  counts: { total: d.counts.total, passed: d.counts.passed, rejected: d.counts.rejected },
  errorCounts: Object.fromEntries(
    d.errorCounts instanceof Map ? d.errorCounts : Object.entries(d.errorCounts ?? {}),
  ) as Summary["errorCounts"],
});

export function checkRepository(models: Models) {
  const { Check } = models;
  return {
    /** Inserts with a caller-chosen id; the same id twice means the first insert already happened. */
    async insert(userId: string, id: string, summary: NewSummary): Promise<Summary> {
      const { total, passed, rejected } = summary.counts;
      const counts = [total, passed, rejected, ...Object.values(summary.errorCounts)];
      if (counts.some((n) => !Number.isSafeInteger(n) || n < 0) || total !== passed + rejected) {
        throw new Error("Invalid summary invariant");
      }
      try {
        // Copy only known fields so nothing else (e.g. row values) can be stored.
        const doc = await Check.create({
          _id: id,
          userId,
          templateVersion: summary.templateVersion,
          counts: { total, passed, rejected },
          errorCounts: { ...summary.errorCounts },
        });
        return toSummary(doc.toObject());
      } catch (error) {
        if (
          (
            error as {
              code?: number;
            }
          ).code !== 11000
        ) {
          throw error;
        }
        const saved = await this.find(userId, id);
        if (!saved) {
          throw error;
        }
        return saved;
      }
    },
    async find(userId: string, id: string): Promise<Summary | null> {
      const doc = await Check.findOne({ _id: id, userId }).lean();
      return doc ? toSummary(doc) : null;
    },
    async page(userId: string, limit: number, cursor?: string) {
      const filter = cursor
        ? { userId, _id: mongoose.trusted({ $lt: new Types.ObjectId(cursor) }) }
        : { userId };
      const docs = await Check.find(filter)
        .sort({ _id: -1 })
        .limit(limit + 1)
        .lean();
      const items = docs.slice(0, limit).map(toSummary);
      return { items, nextCursor: docs.length > limit ? items.at(-1)!.id : null };
    },
  };
}

export type CheckRepository = ReturnType<typeof checkRepository>;
