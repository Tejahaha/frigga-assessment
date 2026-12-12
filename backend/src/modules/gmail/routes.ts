/**
 * Gmail send HTTP routes.
 *
 * Takes: Feature services/settings and incoming HTTP requests.
 * Returns: An Express router with its validation, guards and responses.
 * Expected: Run authentication and validation before the feature action.
 */
import { gmailPolicy } from "./policy.js";
import { apiRoutes } from "../../routes.js";
import { gmailSendSchema } from "./schemas.js";
// /api/v1/gmail/*: status, authorize (popup), callback, send, disconnect.
import express from "express";
import type { Settings } from "../../config.js";
import type { Models } from "../../db/models.js";
import { currentUser, requireAuth, requireVerified } from "../../middleware/auth.js";
import { idempotent } from "../../middleware/idempotency.js";
import { bucketLimit, type TokenBucket } from "../../middleware/rateLimit.js";
import { validate } from "../../middleware/validate.js";
import { ok } from "../../middleware/errors.js";
import { AuthError } from "../../lib/errors.js";
import { beginOAuth, exchangeCode, finishOAuth, popupResult } from "../../lib/oauth.js";
import type { Logger } from "../../lib/logger.js";
import { FinalError, GMAIL_SCOPE, type GmailService } from "./service.js";

const routes = apiRoutes;
const gmail = gmailPolicy;
const apiRoutePath = (route: string) => route.replace(/^\/api\/v1/, "");

export function gmailRoutes(
  settings: Settings,
  models: Models,
  service: GmailService,
  logger: Logger,
  emailBucket: TokenBucket,
) {
  const router = express.Router();
  const enabled: express.RequestHandler = (_req, _res, next) =>
    next(settings.gmail ? undefined : service.notEnabled());
  const connected: express.RequestHandler = async (_req, res, next) => {
    try {
      next(
        (await service.status(currentUser(res).id)).sender
          ? undefined
          : new AuthError("Not sent. Connect Gmail to continue.", "GMAIL_AUTH_REQUIRED"),
      );
    } catch (error) {
      next(error);
    }
  };
  router.get(apiRoutePath(routes.gmailStatus), requireAuth, async (_req, res) =>
    ok(res, await service.status(currentUser(res).id)),
  );
  router.post(
    apiRoutePath(routes.gmailAuthorize),
    requireAuth,
    requireVerified,
    enabled,
    async (_req, res) => {
      ok(res, {
        url: await beginOAuth(settings, models, res, {
          purpose: "gmail",
          client: settings.gmail!,
          scope: `openid email ${GMAIL_SCOPE}`,
          redirectPath: routes.gmailCallback,
          userId: currentUser(res).id,
          offline: true,
        }),
      });
    },
  );
  router.get(apiRoutePath(routes.gmailCallback), async (req, res) => {
    const flow = settings.gmail ? await finishOAuth(settings, models, req, res, "gmail") : null;
    if (!flow?.userId) {
      return popupResult(
        res,
        "preflight-gmail",
        req.query.error === "access_denied" ? "canceled" : "failed",
      );
    }
    if (req.query.error === "access_denied" || typeof req.query.code !== "string") {
      return popupResult(res, "preflight-gmail", "canceled");
    }
    try {
      await service.saveGrant(
        flow.userId,
        await exchangeCode(
          settings,
          settings.gmail!,
          req.query.code,
          flow.verifier,
          routes.gmailCallback,
        ),
      );
      popupResult(res, "preflight-gmail", "connected");
    } catch (error) {
      logger.warn(
        { err: error, event: "gmail_connect_failed", userId: flow.userId },
        "gmail connection failed",
      );
      popupResult(res, "preflight-gmail", "failed");
    }
  });
  router.post(apiRoutePath(routes.gmailDisconnect), requireAuth, async (_req, res) =>
    ok(res, await service.disconnect(currentUser(res).id)),
  );
  router.post(
    apiRoutePath(routes.gmailSend),
    requireAuth,
    requireVerified,
    enabled,
    express.json({ limit: gmail.bodyLength * 6 + 4096 }),
    // Replays and key conflicts answer before the bucket, so only real send attempts spend a token.
    validate({ body: gmailSendSchema }),
    idempotent(models, logger),
    connected,
    bucketLimit("email", emailBucket, logger, "Not sent. Too many sends. Try again later."),
    async (_req, res) => {
      try {
        ok(res, await service.send(currentUser(res).id, res.locals.input.body));
      } catch (error) {
        // Refused or unknown deliveries are answers too: a retry with this key must not send again.
        if (error instanceof FinalError) {
          res.locals.idempotencyFinal = true;
        }
        throw error;
      }
    },
  );
  return router;
}
