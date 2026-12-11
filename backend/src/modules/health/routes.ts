// /health: the process answers. /ready: Mongo answers, migrations ran, transactions are possible.
import express from "express";
import type { Database } from "../../db/connection.js";
import { ok } from "../../middleware/errors.js";
import { UnavailableError } from "../../lib/errors.js";
import { appConfig } from "../../../../shared/app.config.js";

export function healthRoutes(db: Database) {
  const router = express.Router();
  router.get(appConfig.apiRoutes.health, (_req, res) => ok(res, { status: "ok" }));
  router.get(appConfig.apiRoutes.ready, async (_req, res) => {
    if (!(await db.ready())) throw new UnavailableError("The database is not ready.", "NOT_READY");
    ok(res, { status: "ready" });
  });
  return router;
}
