// /api/v1/checks. The upload bucket runs before multer, so refused requests are never parsed.
import express from "express";
import type { Models } from "../../db/models.js";
import { requireAuth } from "../../middleware/auth.js";
import { idempotent } from "../../middleware/idempotency.js";
import { bucketLimit, type TokenBucket } from "../../middleware/rateLimit.js";
import { upload } from "../../middleware/upload.js";
import { validate } from "../../middleware/validate.js";
import type { Logger } from "../../lib/logger.js";
import { historyQuerySchema } from "../../../../shared/schemas.js";
import { checkController } from "./controller.js";
import type { checkService } from "./service.js";

export function checkRoutes(service: ReturnType<typeof checkService>, models: Models, logger: Logger, uploads: TokenBucket) {
  const router = express.Router();
  const c = checkController(service);
  const limited = bucketLimit("uploads", uploads, logger, "Too many uploads. Wait a moment and try again.");
  router.get("/", requireAuth, validate({ query: historyQuerySchema }), c.history);
  router.post("/", requireAuth, limited, upload(0), idempotent(models, logger), c.create);
  // Recheck and "Preview fix" run on every edit: only the general API limit applies to them.
  router.post("/preview", requireAuth, upload(2), c.preview);
  router.post("/evaluate", requireAuth, limited, upload(3), c.evaluate);
  return router;
}
