/**
 * Translate account requests into service calls and cookies.
 *
 * Takes: Validated account input, browser cookies and OAuth callbacks.
 * Returns: Session JSON, account responses, cookie changes or redirects.
 * Expected: Keep password/session decisions in the service; never return refresh tokens in JSON.
 */
import { apiRoutes } from "../../routes.js";
import { authPolicy } from "./policy.js";
// HTTP for accounts: reads validated input, calls the service, sets or clears the refresh cookie.
import type express from "express";
import type { Settings } from "../../config.js";
import type { Models } from "../../db/models.js";
import { ok } from "../../middleware/errors.js";
import { currentUser } from "../../middleware/auth.js";
import { beginOAuth, exchangeCode, finishOAuth } from "../../lib/oauth.js";
import { sha256 } from "../../lib/crypto.js";
import type { Logger } from "../../lib/logger.js";
import type { AuthService, Session } from "./service.js";

const COOKIE = "preflight_refresh";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export function authController(
  settings: Settings,
  models: Models,
  service: AuthService,
  logger: Logger,
) {
  const cookieOptions = {
    httpOnly: true,
    sameSite: "strict",
    secure: settings.appOrigin.startsWith("https:"),
    path: "/api/v1/auth",
  } as const;
  const readCookie = (req: express.Request) =>
    new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? "")?.[1];
  const startSession = (res: express.Response, session: Session) => {
    res.cookie(COOKIE, session.refreshToken, {
      ...cookieOptions,
      maxAge: authPolicy.refreshTokenMs,
    });
    return { accessToken: session.accessToken, user: session.user };
  };
  const input = (res: express.Response) =>
    res.locals.input as {
      body: Record<string, string>;
    };
  const checkEmail = { message: "Check your email to continue." };
  return {
    async signup(_req: express.Request, res: express.Response) {
      await service.signup(input(res).body.email, input(res).body.password);
      ok(res, checkEmail, 202);
    },
    async login(_req: express.Request, res: express.Response) {
      ok(
        res,
        startSession(res, await service.login(input(res).body.email, input(res).body.password)),
      );
    },
    async refresh(req: express.Request, res: express.Response) {
      try {
        ok(res, startSession(res, await service.refresh(readCookie(req))));
      } catch (error) {
        res.clearCookie(COOKIE, cookieOptions);
        throw error;
      }
    },
    async logout(req: express.Request, res: express.Response) {
      await service.logout(readCookie(req));
      res.clearCookie(COOKIE, cookieOptions);
      ok(res, { loggedOut: true });
    },
    async logoutAll(_req: express.Request, res: express.Response) {
      await service.logoutEverywhere(currentUser(res).id);
      res.clearCookie(COOKIE, cookieOptions);
      ok(res, { loggedOut: true });
    },
    async me(_req: express.Request, res: express.Response) {
      ok(res, await service.me(currentUser(res).id));
    },
    async verifyEmail(_req: express.Request, res: express.Response) {
      await service.verifyEmail(input(res).body.token);
      ok(res, { verified: true });
    },
    async resendVerification(_req: express.Request, res: express.Response) {
      await service.resendVerification(currentUser(res).id);
      ok(res, checkEmail, 202);
    },
    async forgotPassword(_req: express.Request, res: express.Response) {
      await service.forgotPassword(input(res).body.email);
      ok(res, { message: "If an account uses that address, we sent a reset link." }, 202);
    },
    async resetPassword(_req: express.Request, res: express.Response) {
      await service.resetPassword(input(res).body.token, input(res).body.password);
      res.clearCookie(COOKIE, cookieOptions);
      ok(res, { reset: true });
    },
    async changePassword(req: express.Request, res: express.Response) {
      const presented = readCookie(req);
      const family = presented
        ? (
            await models.RefreshToken.findOne(
              { tokenHash: sha256(presented), userId: currentUser(res).id },
              { family: 1 },
            ).lean()
          )?.family
        : undefined;
      const { currentPassword, newPassword } = input(res).body;
      ok(
        res,
        startSession(
          res,
          await service.changePassword(currentUser(res).id, currentPassword, newPassword, family),
        ),
      );
    },
    async deleteAccount(_req: express.Request, res: express.Response) {
      await service.deleteAccount(currentUser(res).id, input(res).body.password);
      res.clearCookie(COOKIE, cookieOptions);
      ok(res, { deleted: true });
    },
    /** Starts Google sign-in; the browser navigates to the returned URL. */
    async googleStart(_req: express.Request, res: express.Response) {
      const url = await beginOAuth(settings, models, res, {
        purpose: "login",
        client: settings.googleLogin!,
        scope: "openid email",
        redirectPath: apiRoutes.googleLoginCallback,
      });
      ok(res, { url });
    },
    async googleCallback(req: express.Request, res: express.Response) {
      const fail = () => res.redirect(302, `${settings.frontendOrigin}/login?error=google`);
      const flow = await finishOAuth(settings, models, req, res, "login");
      if (!flow || typeof req.query.code !== "string") {
        return fail();
      }
      try {
        const tokens = await exchangeCode(
          settings,
          settings.googleLogin!,
          req.query.code,
          flow.verifier,
          apiRoutes.googleLoginCallback,
        );
        // The id_token came straight from Google's token endpoint over TLS, so its claims are checked, not its signature
        // (OpenID Connect Core 3.1.3.7).
        const claims = JSON.parse(
          Buffer.from(String(tokens.id_token ?? "").split(".")[1] ?? "", "base64url").toString(
            "utf8",
          ),
        );
        const valid =
          GOOGLE_ISSUERS.has(claims.iss) &&
          claims.aud === settings.googleLogin!.clientId &&
          claims.exp * 1000 > Date.now() &&
          claims.nonce === flow.nonce &&
          claims.email_verified === true &&
          typeof claims.sub === "string" &&
          typeof claims.email === "string";
        if (!valid) {
          return fail();
        }
        startSession(
          res,
          await service.googleSignIn({
            sub: claims.sub,
            email: String(claims.email).toLowerCase(),
          }),
        );
        res.redirect(302, `${settings.frontendOrigin}/check`);
      } catch (error) {
        logger.warn({ err: error, event: "google_login_failed" }, "google sign-in failed");
        fail();
      }
    },
  };
}
