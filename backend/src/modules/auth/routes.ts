// /api/v1/auth: limits, validation and guards per route, then the controller.
import express from "express";
import type { Settings } from "../../config.js";
import type { Models } from "../../db/models.js";
import { requireAuth } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { bucketLimit, windowLimit, type TokenBucket } from "../../middleware/rateLimit.js";
import { NotFoundError } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { appConfig } from "../../../../shared/app.config.js";
import {
  changePasswordSchema, deleteAccountSchema, emailOnlySchema, emptySchema, loginSchema, resetPasswordSchema, signupSchema, tokenSchema,
} from "../../../../shared/schemas.js";
import { authController } from "./controller.js";
import type { RateLimits } from "../../app.js";
import type { AuthService } from "./service.js";

const path = (route: string) => route.replace(/^\/api\/v1\/auth/, "");

export function authRoutes(settings: Settings, models: Models, service: AuthService, logger: Logger, emailBucket: TokenBucket, rateLimits: RateLimits) {
  const router = express.Router();
  const c = authController(settings, models, service, logger);
  const { apiRoutes: r } = appConfig;
  // Counts failed attempts only, per IP: signing up and signing in successfully never use it up.
  // On one machine every browser shares the IP, so the limit is generous enough for a panicked user.
  const credentials = windowLimit("auth", rateLimits.auth, logger, (wait) => `Too many failed attempts from this network. Try again in ${wait}.`, { skipSuccessfulRequests: true });
  // Every page load refreshes silently, so only what guessing looks like counts: failed refreshes
  // that present a refresh cookie. Successful rotations and cookie-less probes are free.
  const refresh = windowLimit("refresh", rateLimits.refresh, logger, undefined, {
    skipSuccessfulRequests: true,
    skip: (req) => !/(?:^|;\s*)preflight_refresh=/.test(req.headers.cookie ?? ""),
  });
  const mail = bucketLimit("email", emailBucket, logger, "Too many emails requested. Wait and try again.");
  const json = express.json({ limit: "4kb" });

  router.post(path(r.signup), credentials, json, validate({ body: signupSchema }), mail, c.signup);
  router.post(path(r.login), credentials, json, validate({ body: loginSchema }), c.login);
  router.post(path(r.refresh), refresh, c.refresh);
  router.post(path(r.logout), c.logout);
  router.post(path(r.logoutAll), requireAuth, c.logoutAll);
  router.get(path(r.me), requireAuth, c.me);
  router.post(path(r.verifyEmail), credentials, json, validate({ body: tokenSchema }), c.verifyEmail);
  router.post(path(r.resendVerification), requireAuth, json, validate({ body: emptySchema }), mail, c.resendVerification);
  router.post(path(r.forgotPassword), credentials, json, validate({ body: emailOnlySchema }), mail, c.forgotPassword);
  router.post(path(r.resetPassword), credentials, json, validate({ body: resetPasswordSchema }), c.resetPassword);
  router.post(path(r.changePassword), requireAuth, credentials, json, validate({ body: changePasswordSchema }), c.changePassword);
  router.post(path(r.deleteAccount), requireAuth, credentials, json, validate({ body: deleteAccountSchema }), c.deleteAccount);
  const googleEnabled: express.RequestHandler = (_req, _res, next) => next(settings.googleLogin ? undefined : new NotFoundError("Google sign-in is not set up."));
  router.post(path(r.googleLogin), googleEnabled, credentials, c.googleStart);
  router.get(path(r.googleLoginCallback), googleEnabled, c.googleCallback);
  return router;
}
