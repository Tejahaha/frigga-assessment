/**
 * Background job HTTP routes.
 *
 * Takes: Feature services/settings and incoming HTTP requests.
 * Returns: An Express router with its validation, guards and responses.
 * Expected: Run authentication and validation before the feature action.
 */
import { idParamSchema } from "../../middleware/schemas.js";
// GET /api/v1/jobs/:id (poll) and POST /api/v1/jobs/:id/retry. Owner-scoped: another user's job is 404.
import express from "express";
import { currentUser, requireAuth } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { ok } from "../../middleware/errors.js";
import { ConflictError, NotFoundError } from "../../lib/errors.js";
import type { JobRepository } from "./repository.js";

export function jobRoutes(repo: JobRepository) {
  const router = express.Router();
  const view = async (job: NonNullable<Awaited<ReturnType<JobRepository["findForUser"]>>>) => {
    const sealed =
      job.resultRef || (job.status === "failed" && job.type === "evaluate")
        ? await repo.output(String(job._id))
        : null;
    return {
      id: String(job._id),
      type: job.type,
      status: job.status,
      attempts: job.attempts,
      result: sealed?.result ?? job.result ?? null,
      error: job.status === "failed" ? (sealed?.error ?? job.error) : null,
    };
  };
  router.get("/:id", requireAuth, validate({ params: idParamSchema }), async (_req, res) => {
    const job = await repo.findForUser(res.locals.input.params.id, currentUser(res).id);
    if (!job) {
      throw new NotFoundError("Job not found.");
    }
    ok(res, await view(job));
  });
  router.post("/:id/retry", requireAuth, validate({ params: idParamSchema }), async (_req, res) => {
    const { id } = res.locals.input.params,
      userId = currentUser(res).id;
    const job = await repo.retry(id, userId);
    if (!job) {
      if (!(await repo.findForUser(id, userId))) {
        throw new NotFoundError("Job not found.");
      }
      throw new ConflictError("Only a failed job can be retried.", "JOB_NOT_RETRYABLE");
    }
    ok(res, await view(job), 202);
  });
  return router;
}
