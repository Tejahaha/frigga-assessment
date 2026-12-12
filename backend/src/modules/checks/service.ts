/**
 * Check CSVs and coordinate summary storage or evaluation jobs.
 *
 * Takes: Account id, CSV bytes, request fields and repositories.
 * Returns: Checked rows, a preview, account history or a queued evaluation.
 * Expected: Store only summary counts; preview does not write check history.
 */
// The CSV rules stay in backend/core; this service stores counts and queues evaluations.
import { inspect, type CheckResponse } from "../../../core/src/index.js";
import { parseOverrides } from "../../../core/src/columns.js";
import { parseOperations, replay } from "../../../core/src/operations.js";
import { evaluate, parseEvaluation } from "../../../core/src/evaluate.js";
import { UnavailableError, ValidationError } from "../../lib/errors.js";
import type { JobRepository } from "../jobs/repository.js";
import type { JobHandler } from "../jobs/worker.js";
import type { CheckRepository } from "./repository.js";

const AMBIGUOUS =
  "Could not record or load runs. The outcome may be unknown; check history before deliberately retrying.";

type EvaluatePayload = {
  file: string;
  overrides: unknown;
  operations: unknown;
  choices: unknown;
};

export function checkService(repo: CheckRepository, jobs: JobRepository) {
  return {
    /** Runs the rules; saves a summary when at least one record passed. `summaryId` comes from the idempotency record. */
    async check(
      userId: string,
      bytes: Buffer,
      summaryId: string,
      replayed: boolean,
    ): Promise<CheckResponse> {
      const result = inspect(bytes);
      let saved = null;
      if (result.counts.passed > 0) {
        try {
          saved = replayed
            ? await repo.find(userId, summaryId)
            : await repo.insert(userId, summaryId, {
                templateVersion: result.templateVersion,
                counts: result.counts,
                errorCounts: result.errorCounts,
              });
        } catch {
          throw new UnavailableError(AMBIGUOUS, "DB_UNAVAILABLE");
        }
      }
      return { ...result, saved };
    },
    preview(bytes: Buffer, fields: Record<string, unknown>) {
      if (Object.keys(fields).some((key) => key !== "overrides" && key !== "operations")) {
        throw new ValidationError(
          "Send only column settings and fixes with the file.",
          undefined,
          "PREVIEW_FIELDS",
        );
      }
      return replay(bytes, parseOverrides(fields.overrides), parseOperations(fields.operations));
    },
    history: (userId: string, limit: number, cursor?: string) => repo.page(userId, limit, cursor),
    /** Validates now (fast 400s), computes in a job. */
    async queueEvaluation(
      userId: string,
      bytes: Buffer,
      fields: Record<string, unknown>,
      jobId?: string,
    ) {
      if (
        Object.keys(fields).some((key) => !["overrides", "operations", "choices"].includes(key))
      ) {
        throw new ValidationError(
          "Send the file, column settings, fixes, and evaluation choices.",
          undefined,
          "EVALUATION_SETTINGS",
        );
      }
      parseEvaluation(fields.choices);
      parseOperations(fields.operations);
      parseOverrides(fields.overrides);
      const payload: EvaluatePayload = {
        file: bytes.toString("base64"),
        overrides: fields.overrides,
        operations: fields.operations,
        choices: fields.choices,
      };
      return jobs.create(userId, "evaluate", payload, jobId as never);
    },
  };
}

export const evaluateHandler: JobHandler = {
  sealedOutput: true,
  async run({ payload }) {
    const { file, overrides, operations, choices } = payload as EvaluatePayload;
    const parsedOperations = parseOperations(operations);
    const workingCopy = replay(
      Buffer.from(file, "base64"),
      parseOverrides(overrides),
      parsedOperations,
    );
    return evaluate(workingCopy, parsedOperations, parseEvaluation(choices));
  },
};
