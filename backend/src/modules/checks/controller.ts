/**
 * Translate CSV requests into check, preview and history responses.
 *
 * Takes: Authenticated requests with uploaded bytes or validated history query.
 * Returns: Check/preview JSON, a queued job id or summary history.
 * Expected: Return row data only in the response; idempotency remembers summary identity.
 */
import type express from "express";
import { ok } from "../../middleware/errors.js";
import { currentUser } from "../../middleware/auth.js";
import type { checkService } from "./service.js";

export function checkController(service: ReturnType<typeof checkService>) {
  return {
    async create(req: express.Request, res: express.Response) {
      const replayed = res.locals.replay !== undefined;
      const response = await service.check(
        currentUser(res).id,
        req.file!.buffer,
        res.locals.resourceId,
        replayed,
      );
      // Only the summary id is remembered for a retry; the rows are recomputed from the resent file.
      res.locals.idempotencyRecord = { saved: !!response.saved };
      ok(res, response, response.saved ? 201 : 200);
    },
    preview(req: express.Request, res: express.Response) {
      ok(res, service.preview(req.file!.buffer, req.body ?? {}));
    },
    async evaluate(req: express.Request, res: express.Response) {
      const job = await service.queueEvaluation(
        currentUser(res).id,
        req.file!.buffer,
        req.body ?? {},
      );
      ok(res, { jobId: String(job._id), status: job.status }, 202);
    },
    async history(_req: express.Request, res: express.Response) {
      const { limit, cursor } = res.locals.input.query;
      ok(res, await service.history(currentUser(res).id, limit, cursor));
    },
  };
}
