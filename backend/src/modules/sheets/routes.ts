/**
 * Google Sheets import HTTP routes.
 *
 * Takes: Feature services/settings and incoming HTTP requests.
 * Returns: An Express router with its validation, guards and responses.
 * Expected: Run authentication and validation before the feature action.
 */
import { apiRoutes } from "../../routes.js";
import { importFieldsSchema } from "./schemas.js";
// /api/v1/google/* (Sheets permission) and /api/v1/imports.
import express from "express";
import type { Settings } from "../../config.js";
import type { Models } from "../../db/models.js";
import { currentUser, requireAuth, requireVerified } from "../../middleware/auth.js";
import { idempotent } from "../../middleware/idempotency.js";
import { bucketLimit, type TokenBucket } from "../../middleware/rateLimit.js";
import { upload } from "../../middleware/upload.js";
import { validate } from "../../middleware/validate.js";
import { ok } from "../../middleware/errors.js";
import { beginOAuth, exchangeCode, finishOAuth, popupResult } from "../../lib/oauth.js";
import type { Logger } from "../../lib/logger.js";
import { SHEETS_SCOPE, type SheetsService } from "./service.js";

const routes = apiRoutes;
const apiRoutePath = (route: string) => route.replace(/^\/api\/v1/, "");

export function sheetsRoutes(
  settings: Settings,
  models: Models,
  service: SheetsService,
  logger: Logger,
  uploads: TokenBucket,
) {
  const router = express.Router();
  router.get(apiRoutePath(routes.googleStatus), requireAuth, async (_req, res) =>
    ok(res, await service.status(currentUser(res).id)),
  );
  router.post(
    apiRoutePath(routes.googleAuthorize),
    requireAuth,
    requireVerified,
    async (_req, res) => {
      if (!settings.sheets) {
        throw service.notConfigured();
      }
      ok(res, {
        url: await beginOAuth(settings, models, res, {
          purpose: "sheets",
          client: settings.sheets,
          scope: SHEETS_SCOPE,
          redirectPath: routes.googleCallback,
          userId: currentUser(res).id,
        }),
      });
    },
  );
  router.get(apiRoutePath(routes.googleCallback), async (req, res) => {
    const flow = settings.sheets ? await finishOAuth(settings, models, req, res, "sheets") : null;
    if (!flow?.userId) {
      return popupResult(
        res,
        "preflight-google",
        req.query.error === "access_denied" ? "canceled" : "failed",
      );
    }
    if (req.query.error === "access_denied" || typeof req.query.code !== "string") {
      return popupResult(res, "preflight-google", "canceled");
    }
    try {
      await service.saveToken(
        flow.userId,
        await exchangeCode(
          settings,
          settings.sheets!,
          req.query.code,
          flow.verifier,
          routes.googleCallback,
        ),
      );
      popupResult(
        res,
        "preflight-google",
        "connected",
        "Connected. Creating your Google Sheet: it opens in this tab.",
      );
    } catch (error) {
      logger.warn(
        { err: error, event: "sheets_connect_failed", userId: flow.userId },
        "sheets connection failed",
      );
      popupResult(res, "preflight-google", "failed");
    }
  });
  router.post(apiRoutePath(routes.googleDisconnect), requireAuth, async (_req, res) => {
    await service.disconnect(currentUser(res).id);
    ok(res, { disconnected: true });
  });
  router.post(
    apiRoutePath(routes.imports),
    requireAuth,
    requireVerified,
    bucketLimit("uploads", uploads, logger),
    upload(5),
    validate({ body: importFieldsSchema }),
    idempotent(models, logger),
    async (req, res) => {
      const job = await service.queue(
        currentUser(res).id,
        req.file!.buffer,
        res.locals.input.body,
        res.locals.resourceId,
      );
      ok(res, { jobId: String(job._id), status: job.status }, 202);
    },
  );
  return router;
}
