/**
 * Apply account, password and session rules.
 *
 * Takes: Repositories, settings, email sender and account action arguments.
 * Returns: Public accounts/sessions or a completed account change; invalid actions throw.
 * Expected: Hash passwords, rotate refresh tokens and scope account changes to the caller.
 */
import { authPolicy } from "./policy.js";
// Account rules. Controllers translate HTTP; this file decides.
import { randomUUID } from "node:crypto";
import type { Connection } from "mongoose";
import type { Settings } from "../../config.js";
import {
  dummyHash,
  hashPassword,
  randomToken,
  sha256,
  signJwt,
  verifyPassword,
} from "../../lib/crypto.js";
import { AuthError, RateLimitError, waitText, ValidationError } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import type { SendEmail } from "../../services/email.js";
import type { AuthRepository } from "./repository.js";

const auth = authPolicy;
const INVALID = () => new AuthError("Invalid email or password.", "INVALID_CREDENTIALS");
const BAD_LINK = () =>
  new ValidationError(
    "This link is invalid or has expired. Request a new one.",
    undefined,
    "INVALID_TOKEN",
  );

type UserRecord = NonNullable<Awaited<ReturnType<AuthRepository["findUserById"]>>>;

export type Session = {
  accessToken: string;
  refreshToken: string;
  user: PublicUser;
};

export type PublicUser = {
  id: string;
  email: string;
  emailVerified: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
};

export const publicUser = (user: UserRecord): PublicUser => ({
  id: String(user._id),
  email: user.email,
  emailVerified: user.emailVerified,
  hasPassword: !!user.passwordHash,
  googleLinked: !!user.googleSub,
});

export function authService(deps: {
  settings: Settings;
  repo: AuthRepository;
  connection: Connection;
  sendEmail: SendEmail;
  logger: Logger;
  /** Called after an account is deleted, e.g. to remove job payload files and revoke Google grants. */
  onAccountDeleted?: (userId: string) => Promise<void>;
}) {
  const { settings, repo, logger } = deps;
  const dummy = dummyHash(settings.scryptCost);
  const link = (path: string, token: string) =>
    `${settings.frontendOrigin}${path}?token=${encodeURIComponent(token)}`;
  async function issueSession(user: UserRecord, family: string = randomUUID()): Promise<Session> {
    const refreshToken = randomToken();
    await repo.saveRefreshToken(
      String(user._id),
      sha256(refreshToken),
      family,
      new Date(Date.now() + auth.refreshTokenMs),
    );
    const accessToken = signJwt(
      settings.jwtSecret,
      { sub: String(user._id), ver: user.tokenVersion, iss: settings.jwtIssuer },
      auth.accessTokenMs,
    );
    return { accessToken, refreshToken, user: publicUser(user) };
  }
  async function sendVerification(user: UserRecord) {
    const token = randomToken();
    await repo.saveAccountToken(
      String(user._id),
      "verify",
      sha256(token),
      new Date(Date.now() + auth.verifyTokenMs),
    );
    await deps.sendEmail({
      to: user.email,
      subject: "Verify your AnyCSV email",
      text: `Confirm this address to import to Google Sheets and send email from AnyCSV:\n\n${link("/verify-email", token)}\n\nThe link works once and expires in 24 hours. If you did not sign up, ignore this message.`,
    });
  }
  /** Ends every session: refresh tokens are deleted and older access tokens stop matching tokenVersion. */
  async function endAllSessions(userId: string, extra: object = {}) {
    await repo.updateUser(userId, { $inc: { tokenVersion: 1 }, ...extra });
    await repo.revokeAllRefreshTokens(userId);
  }
  return {
    issueSession,
    /** Same answer whether or not the address is registered, so signup cannot list accounts. */
    async signup(email: string, password: string) {
      const passwordHash = await hashPassword(password, settings.scryptCost);
      const existing = await repo.findUserByEmail(email);
      if (!existing) {
        try {
          const user = await repo.createUser({ email, passwordHash, emailVerified: false });
          await sendVerification(user);
        } catch (error) {
          if (
            (
              error as {
                code?: number;
              }
            ).code !== 11000
          ) {
            throw error;
          } // a simultaneous signup won
        }
      } else if (!existing.emailVerified) {
        await sendVerification(existing);
      } else {
        await deps.sendEmail({
          to: existing.email,
          subject: "Someone tried to sign up with your email",
          text: `An account already exists for this address. If this was you, sign in or reset your password:\n\n${settings.frontendOrigin}/forgot-password`,
        });
      }
    },
    async login(email: string, password: string): Promise<Session> {
      const user = await repo.findUserByEmail(email);
      const now = Date.now();
      if (user?.lockedUntil && user.lockedUntil.getTime() > now) {
        logger.warn(
          { event: "login_locked", userId: String(user._id) },
          "login refused: account locked",
        );
        const seconds = Math.ceil((user.lockedUntil.getTime() - now) / 1000);
        throw new RateLimitError(
          seconds,
          `Too many wrong passwords for this account. Try again in ${waitText(seconds)}, or reset your password.`,
        );
      }
      const valid = user?.passwordHash
        ? await verifyPassword(password, user.passwordHash)
        : (await verifyPassword(password, await dummy), false);
      if (!user || !valid) {
        logger.warn(
          { event: "login_failed", userId: user ? String(user._id) : undefined },
          "failed login",
        );
        if (user) {
          const windowOpen =
            user.failedLoginsSince &&
            now - user.failedLoginsSince.getTime() < auth.lockout.windowMs;
          const failures = (windowOpen ? user.failedLogins : 0) + 1;
          const lock = failures >= auth.lockout.failures;
          await repo.updateUser(String(user._id), {
            $set: {
              failedLogins: lock ? 0 : failures,
              failedLoginsSince: windowOpen ? user.failedLoginsSince : new Date(now),
              lockedUntil: lock ? new Date(now + auth.lockout.waitMs) : null,
            },
          });
          if (lock) {
            logger.warn(
              { event: "account_locked", userId: String(user._id) },
              "account locked after failed logins",
            );
          }
        }
        throw INVALID();
      }
      if (user.failedLogins || user.lockedUntil) {
        await repo.updateUser(String(user._id), {
          $set: { failedLogins: 0, failedLoginsSince: null, lockedUntil: null },
        });
      }
      return issueSession(user);
    },
    /** Rotates the refresh token. A retired token coming back means theft: every session of the user ends. */
    async refresh(presented: string | undefined): Promise<
      Session & {
        family: string;
      }
    > {
      if (!presented) {
        throw new AuthError("Sign in to continue.", "REFRESH_REQUIRED");
      }
      const hash = sha256(presented);
      const stored = await repo.findRefreshToken(hash);
      if (!stored || stored.expiresAt.getTime() <= Date.now()) {
        throw new AuthError("Your session ended. Sign in again.", "REFRESH_INVALID");
      }
      const retired = stored.revokedAt ? null : await repo.retireRefreshToken(hash);
      if (!retired) {
        await endAllSessions(String(stored.userId));
        logger.warn(
          { event: "refresh_token_reuse", userId: String(stored.userId) },
          "refresh token reuse: all sessions revoked",
        );
        throw new AuthError("Your session ended. Sign in again.", "REFRESH_REUSED");
      }
      const user = await repo.findUserById(String(stored.userId));
      if (!user) {
        throw new AuthError("Your session ended. Sign in again.", "REFRESH_INVALID");
      }
      return { ...(await issueSession(user, stored.family)), family: stored.family };
    },
    async logout(presented: string | undefined) {
      if (!presented) {
        return;
      }
      const stored = await repo.findRefreshToken(sha256(presented));
      if (stored) {
        await repo.revokeFamily(String(stored.userId), stored.family);
      }
    },
    logoutEverywhere: (userId: string) => endAllSessions(userId),
    async me(userId: string) {
      const user = await repo.findUserById(userId);
      if (!user) {
        throw new AuthError();
      }
      return publicUser(user);
    },
    async verifyEmail(token: string) {
      const record = await repo.consumeAccountToken("verify", sha256(token));
      if (!record || record.expiresAt.getTime() <= Date.now()) {
        throw BAD_LINK();
      }
      await repo.updateUser(String(record.userId), { $set: { emailVerified: true } });
    },
    async resendVerification(userId: string) {
      const user = await repo.findUserById(userId);
      if (user && !user.emailVerified) {
        await sendVerification(user);
      }
    },
    /** Generic outcome: the caller always says "if the address exists, we sent a link". */
    async forgotPassword(email: string) {
      const user = await repo.findUserByEmail(email);
      if (!user) {
        return;
      }
      const token = randomToken();
      await repo.saveAccountToken(
        String(user._id),
        "reset",
        sha256(token),
        new Date(Date.now() + auth.resetTokenMs),
      );
      await deps.sendEmail({
        to: user.email,
        subject: "Reset your AnyCSV password",
        text: `Choose a new password:\n\n${link("/reset-password", token)}\n\nThe link works once and expires in 30 minutes. If you did not ask for this, ignore this message.`,
      });
    },
    async resetPassword(token: string, password: string) {
      const record = await repo.consumeAccountToken("reset", sha256(token));
      if (!record || record.expiresAt.getTime() <= Date.now()) {
        throw BAD_LINK();
      }
      const passwordHash = await hashPassword(password, settings.scryptCost);
      // The link proves control of the inbox, so the address counts as verified.
      await endAllSessions(String(record.userId), {
        $set: {
          passwordHash,
          emailVerified: true,
          failedLogins: 0,
          failedLoginsSince: null,
          lockedUntil: null,
        },
      });
      logger.info({ event: "password_reset", userId: String(record.userId) }, "password reset");
    },
    /** Keeps the calling session, ends every other one. */
    async changePassword(
      userId: string,
      current: string,
      next: string,
      family: string | undefined,
    ): Promise<Session> {
      const user = await repo.findUserById(userId);
      if (!user) {
        throw new AuthError();
      }
      if (!user.passwordHash) {
        throw new ValidationError(
          "This account signs in with Google. Use Forgot password to add a password.",
          undefined,
          "NO_PASSWORD",
        );
      }
      if (!(await verifyPassword(current, user.passwordHash))) {
        throw new ValidationError(
          "Your current password is wrong.",
          {
            fields: [{ path: "body.currentPassword", message: "Your current password is wrong." }],
          },
          "WRONG_PASSWORD",
        );
      }
      const passwordHash = await hashPassword(next, settings.scryptCost);
      await repo.updateUser(userId, { $set: { passwordHash }, $inc: { tokenVersion: 1 } });
      await repo.revokeAllRefreshTokens(userId, family);
      if (family) {
        await repo.revokeFamily(userId, family);
      }
      logger.info({ event: "password_changed", userId }, "password changed");
      return issueSession((await repo.findUserById(userId))!, family);
    },
    async deleteAccount(userId: string, password: string | undefined) {
      const user = await repo.findUserById(userId);
      if (!user) {
        throw new AuthError();
      }
      if (user.passwordHash && !(password && (await verifyPassword(password, user.passwordHash)))) {
        throw new ValidationError(
          "Your password is wrong.",
          { fields: [{ path: "body.password", message: "Your password is wrong." }] },
          "WRONG_PASSWORD",
        );
      }
      await deps
        .onAccountDeleted?.(userId)
        .catch((error) =>
          logger.warn(
            { err: error, event: "account_cleanup_failed", userId },
            "cleanup before deletion failed",
          ),
        );
      await deps.connection.transaction((session) => repo.deleteAccount(userId, session));
      logger.info({ event: "account_deleted", userId }, "account deleted");
    },
    /** Google sign-in after the id_token checks. Links by verified email; an unverified password account loses its password. */
    async googleSignIn(profile: { sub: string; email: string }): Promise<Session> {
      const bySub = await repo.findUserByGoogleSub(profile.sub);
      if (bySub) {
        return issueSession(bySub);
      }
      const byEmail = await repo.findUserByEmail(profile.email);
      if (byEmail) {
        const id = String(byEmail._id);
        if (!byEmail.emailVerified) {
          // Pre-hijack defence: someone may have registered this address before its owner. Their password goes.
          await endAllSessions(id, {
            $set: { googleSub: profile.sub, emailVerified: true, passwordHash: null },
          });
          logger.warn(
            { event: "google_link_cleared_password", userId: id },
            "unverified account claimed through Google",
          );
        } else {
          await repo.updateUser(id, { $set: { googleSub: profile.sub } });
        }
        return issueSession((await repo.findUserById(id))!);
      }
      try {
        return issueSession(
          await repo.createUser({
            email: profile.email,
            passwordHash: null,
            emailVerified: true,
            googleSub: profile.sub,
          }),
        );
      } catch (error) {
        if (
          (
            error as {
              code?: number;
            }
          ).code !== 11000
        ) {
          throw error;
        }
        return issueSession((await repo.findUserByEmail(profile.email))!);
      }
    },
  };
}

export type AuthService = ReturnType<typeof authService>;
