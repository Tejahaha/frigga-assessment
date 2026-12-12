/**
 * Account and session HTTP routes.
 *
 * Takes: Feature services/settings and incoming HTTP requests.
 * Returns: An Express router with its validation, guards and responses.
 * Expected: Run authentication and validation before the feature action.
 */
import { apiRoutes } from "../../routes.js";
import {
  changePasswordSchema,
  deleteAccountSchema,
  emailOnlySchema,
  emptySchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
  tokenSchema,
} from "./schemas.js";
// /api/v1/auth: limits, validation and guards per route, then the controller.
import express from "express";
import type { Settings } from "../../config.js";
import type { Models } from "../../db/models.js";
import { requireAuth } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { bucketLimit, windowLimit, type TokenBucket } from "../../middleware/rateLimit.js";
import { NotFoundError } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { authController } from "./controller.js";
import type { RateLimits } from "../../app.js";
import type { AuthService } from "./service.js";

const authRoutePath = (route: string) => route.replace(/^\/api\/v1\/auth/, "");

export function authRoutes(
  settings: Settings,
  models: Models,
  service: AuthService,
  logger: Logger,
  emailBucket: TokenBucket,
  rateLimits: RateLimits,
) {
  const router = express.Router();
  const controller = authController(settings, models, service, logger);
  const routes = apiRoutes;
  // Counts failed attempts only, per IP: signing up and signing in successfully never use it up.
  // On one machine every browser shares the IP, so the limit is generous enough for a panicked user.
  const credentialLimit = windowLimit(
    "auth",
    rateLimits.auth,
    logger,
    (wait) => `Too many failed attempts from this network. Try again in ${wait}.`,
    { skipSuccessfulRequests: true },
  );
  // Every page load refreshes silently, so only what guessing looks like counts: failed refreshes
  // that present a refresh cookie. Successful rotations and cookie-less probes are free.
  const refresh = windowLimit("refresh", rateLimits.refresh, logger, undefined, {
    skipSuccessfulRequests: true,
    skip: (req) => !/(?:^|;\s*)preflight_refresh=/.test(req.headers.cookie ?? ""),
  });
  const emailLimit = bucketLimit(
    "email",
    emailBucket,
    logger,
    "Too many emails requested. Wait and try again.",
  );
  const parseJsonBody = express.json({ limit: "4kb" });
  router.post(
    authRoutePath(routes.signup),
    credentialLimit,
    parseJsonBody,
    validate({ body: signupSchema }),
    emailLimit,
    controller.signup,
  );
  router.post(
    authRoutePath(routes.login),
    credentialLimit,
    parseJsonBody,
    validate({ body: loginSchema }),
    controller.login,
  );
  router.post(authRoutePath(routes.refresh), refresh, controller.refresh);
  router.post(authRoutePath(routes.logout), controller.logout);
  router.post(authRoutePath(routes.logoutAll), requireAuth, controller.logoutAll);
  router.get(authRoutePath(routes.me), requireAuth, controller.me);
  router.post(
    authRoutePath(routes.verifyEmail),
    credentialLimit,
    parseJsonBody,
    validate({ body: tokenSchema }),
    controller.verifyEmail,
  );
  router.post(
    authRoutePath(routes.resendVerification),
    requireAuth,
    parseJsonBody,
    validate({ body: emptySchema }),
    emailLimit,
    controller.resendVerification,
  );
  router.post(
    authRoutePath(routes.forgotPassword),
    credentialLimit,
    parseJsonBody,
    validate({ body: emailOnlySchema }),
    emailLimit,
    controller.forgotPassword,
  );
  router.post(
    authRoutePath(routes.resetPassword),
    credentialLimit,
    parseJsonBody,
    validate({ body: resetPasswordSchema }),
    controller.resetPassword,
  );
  router.post(
    authRoutePath(routes.changePassword),
    requireAuth,
    credentialLimit,
    parseJsonBody,
    validate({ body: changePasswordSchema }),
    controller.changePassword,
  );
  router.post(
    authRoutePath(routes.deleteAccount),
    requireAuth,
    credentialLimit,
    parseJsonBody,
    validate({ body: deleteAccountSchema }),
    controller.deleteAccount,
  );
  const googleEnabled: express.RequestHandler = (_req, _res, next) =>
    next(settings.googleLogin ? undefined : new NotFoundError("Google sign-in is not set up."));
  router.post(
    authRoutePath(routes.googleLogin),
    googleEnabled,
    credentialLimit,
    controller.googleStart,
  );
  router.get(authRoutePath(routes.googleLoginCallback), googleEnabled, controller.googleCallback);
  return router;
}
