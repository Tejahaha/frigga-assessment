/**
 * Health/readiness HTTP routes.
 *
 * Takes: Feature services/settings and incoming HTTP requests.
 * Returns: An Express router with its validation, guards and responses.
 * Expected: Allow public health checks; readiness requires migrations and a replica set.
 */
import { apiRoutes } from "../../routes.js";
// /health: the process answers. /ready: Mongo answers, migrations ran, transactions are possible.
import express from "express";
import type { Database } from "../../db/connection.js";
import { ok } from "../../middleware/errors.js";
import { UnavailableError } from "../../lib/errors.js";

export function healthRoutes(db: Database) {
  const router = express.Router();
  router.get(apiRoutes.health, (_req, res) => ok(res, { status: "ok" }));
  router.get(apiRoutes.ready, async (_req, res) => {
    if (!(await db.ready())) {
      throw new UnavailableError("The database is not ready.", "NOT_READY");
    }
    ok(res, { status: "ready" });
  });
  return router;
}
