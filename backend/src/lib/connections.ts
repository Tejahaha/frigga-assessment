// Google grants per user and purpose, sealed with AES-256-GCM. The browser only ever learns yes/no.
import type { Settings } from "../config.js";
import type { Models } from "../db/models.js";
import { decrypt, encrypt } from "./crypto.js";

export type SheetsGrant = { accessToken: string; expiresAt: number };
export type GmailGrant = { sender: string; refreshToken: string };

export function connections(settings: Settings, models: Models) {
  const context = (userId: string, purpose: string) => `google:${purpose}:${userId}`;
  return {
    async load<T>(userId: string, purpose: "sheets" | "gmail"): Promise<T | null> {
      const doc = await models.GoogleConnection.findOne({ userId, purpose }).lean();
      if (!doc) return null;
      try {
        return JSON.parse(decrypt(settings.encryptionKey, doc.sealed, context(userId, purpose)).toString("utf8")) as T;
      } catch {
        return null; // key rotated or record damaged: treat as not connected
      }
    },
    save: (userId: string, purpose: "sheets" | "gmail", grant: object) => models.GoogleConnection.updateOne(
      { userId, purpose },
      { $set: { sealed: encrypt(settings.encryptionKey, JSON.stringify(grant), context(userId, purpose)) } },
      { upsert: true },
    ),
    remove: (userId: string, purpose: "sheets" | "gmail") => models.GoogleConnection.deleteOne({ userId, purpose }),
  };
}
export type Connections = ReturnType<typeof connections>;
