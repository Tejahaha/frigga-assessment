/**
 * Read and write accounts and their tokens.
 *
 * Takes: Models and explicit account/token arguments.
 * Returns: Documents, write results or an account-deletion transaction.
 * Expected: Consume links once; retire refresh tokens atomically.
 */
// Data access for accounts and their tokens. Every function takes the user id it is scoped to.
import mongoose, { Types, type ClientSession } from "mongoose";
import type { Models } from "../../db/models.js";

export function authRepository(models: Models) {
  const { User, RefreshToken, AccountToken } = models;
  return {
    findUserByEmail: (email: string) => User.findOne({ email }).lean(),
    findUserById: (id: string) => User.findById(id).lean(),
    findUserByGoogleSub: (sub: string) => User.findOne({ googleSub: sub }).lean(),
    createUser: (data: {
      email: string;
      passwordHash: string | null;
      emailVerified: boolean;
      googleSub?: string;
    }) => User.create(data).then((user) => user.toObject()),
    updateUser: (id: string, update: object) => User.updateOne({ _id: id }, update),
    saveRefreshToken: (userId: string, tokenHash: string, family: string, expiresAt: Date) =>
      RefreshToken.create({ userId, tokenHash, family, expiresAt }),
    findRefreshToken: (tokenHash: string) => RefreshToken.findOne({ tokenHash }).lean(),
    /** Atomic: only one caller can retire a live token. */
    retireRefreshToken: (tokenHash: string) =>
      RefreshToken.findOneAndUpdate(
        { tokenHash, revokedAt: null },
        { $set: { revokedAt: new Date() } },
        { returnDocument: "after" },
      ).lean(),
    revokeFamily: (userId: string, family: string) => RefreshToken.deleteMany({ userId, family }),
    revokeAllRefreshTokens: (userId: string, exceptFamily?: string) =>
      RefreshToken.deleteMany(
        exceptFamily ? { userId, family: mongoose.trusted({ $ne: exceptFamily }) } : { userId },
      ),
    saveAccountToken: async (
      userId: string,
      purpose: "verify" | "reset",
      tokenHash: string,
      expiresAt: Date,
    ) => {
      await AccountToken.deleteMany({ userId, purpose });
      await AccountToken.create({ userId, purpose, tokenHash, expiresAt });
    },
    /** Single use: the token is removed as it is read. */
    consumeAccountToken: (purpose: "verify" | "reset", tokenHash: string) =>
      AccountToken.findOneAndDelete({ purpose, tokenHash }).lean(),
    /** Removes the account and everything owned by it, in one transaction. */
    deleteAccount: async (userId: string, session: ClientSession) => {
      const id = new Types.ObjectId(userId);
      // Sequential: operations inside one transaction must not run concurrently on its session.
      await User.deleteOne({ _id: id }, { session });
      for (const model of [
        RefreshToken,
        AccountToken,
        models.Check,
        models.IdempotencyKey,
        models.Job,
        models.GoogleConnection,
        models.OAuthState,
      ]) {
        await (model as typeof RefreshToken).deleteMany({ userId: id }, { session });
      }
    },
  };
}

export type AuthRepository = ReturnType<typeof authRepository>;
