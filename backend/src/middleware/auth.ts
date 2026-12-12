/**
 * Identify a bearer-token account and guard protected actions.
 *
 * Takes: Settings/models, then the request token and current account record.
 * Returns: The current user in response locals, or an authentication/verification error.
 * Expected: Check token version against Mongo; never trust a decoded token by itself.
 */
// Bearer access tokens. `identify` runs on every API request so rate limits can key by user;
// `requireAuth` and `requireVerified` guard the routes that need them.
import type express from "express";
import { Types } from "mongoose";
import type { Settings } from "../config.js";
import type { Models } from "../db/models.js";
import { verifyJwt } from "../lib/crypto.js";
import { AuthError, ForbiddenError } from "../lib/errors.js";

export type CurrentUser = {
  id: string;
  emailVerified: boolean;
};

export function identify(settings: Settings, models: Models): express.RequestHandler {
  return async (req, res, next) => {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer ")) {
      return next();
    }
    const claims = verifyJwt(settings.jwtSecret, header.slice(7).trim(), settings.jwtIssuer);
    if (!claims || !Types.ObjectId.isValid(claims.sub)) {
      return next();
    }
    try {
      const user = await models.User.findById(claims.sub, {
        tokenVersion: 1,
        emailVerified: 1,
      }).lean();
      // A bumped tokenVersion ("log out everywhere", reset, reuse) invalidates every older access token.
      if (user && user.tokenVersion === claims.ver) {
        res.locals.user = {
          id: String(user._id),
          emailVerified: user.emailVerified,
        } satisfies CurrentUser;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const requireAuth: express.RequestHandler = (_req, res, next) =>
  next(res.locals.user ? undefined : new AuthError("Sign in to continue.", "UNAUTHORIZED"));
export const requireVerified: express.RequestHandler = (_req, res, next) =>
  next(
    !res.locals.user
      ? new AuthError()
      : res.locals.user.emailVerified
        ? undefined
        : new ForbiddenError(
            "Verify your email address to use this feature.",
            "EMAIL_NOT_VERIFIED",
          ),
  );
export const currentUser = (res: express.Response): CurrentUser => res.locals.user as CurrentUser;
