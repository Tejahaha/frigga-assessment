/**
 * Build MIME messages and send through an account’s Gmail grant.
 *
 * Takes: Settings/grant store, then sender, recipient, subject and message text.
 * Returns: Connection status, disconnect result or a send receipt/error.
 * Expected: Remember uncertain sends at the HTTP boundary; do not blindly resend.
 */
import { gmailPolicy } from "./policy.js";
// Direct Gmail sending (gmail.send scope, its own OAuth client). The refresh token is sealed per user.
// Outcomes are final: a refused or unknown delivery is remembered under the Idempotency-Key and never resent.
import type { Settings } from "../../config.js";
import { isContactEmail } from "../../../core/src/contact.js";
import { AppError, AuthError, ConflictError, UnavailableError } from "../../lib/errors.js";
import type { Connections, GmailGrant } from "../../lib/connections.js";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/** RFC 2047 subject chunks, with ASCII-only headers and folded base64 MIME text. */
export function message(sender: string, to: string, subject: string, body: string): string {
  const parts: string[] = [];
  let chunk = "";
  for (const char of subject) {
    if (Buffer.byteLength(chunk + char) > 42) {
      parts.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) {
    parts.push(chunk);
  }
  const header = parts
    .map((part) => `=?UTF-8?B?${Buffer.from(part).toString("base64")}?=`)
    .join("\r\n ");
  const encoded =
    Buffer.from(body.replace(/\r?\n/g, "\r\n"))
      .toString("base64")
      .match(/.{1,76}/g)
      ?.join("\r\n") ?? "";
  return Buffer.from(
    [
      `From: <${sender}>`,
      `To: <${to}>`,
      `Subject: ${header}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      encoded,
    ].join("\r\n"),
  ).toString("base64url");
}

export class FinalError extends AppError {}

const refused = () => new FinalError(422, "NOT_SENT", "Not sent. Gmail declined this message.");
const uncertain = () =>
  new FinalError(
    502,
    "DELIVERY_UNKNOWN",
    "Delivery status unknown. Check Gmail Sent before sending again.",
  );
const connectRequired = () =>
  new AuthError("Not sent. Connect Gmail to continue.", "GMAIL_AUTH_REQUIRED");

export function gmailService(settings: Settings, grants: Connections) {
  // Design note: per-process "one send at a time" guard; a Mongo lock if this ever runs on several instances.
  const active = new Set<string>();
  const provider = (url: string, options: RequestInit) =>
    settings.fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(gmailPolicy.timeoutMs),
    });
  const token = (form: Record<string, string>) =>
    provider(settings.google.tokenUrl, {
      method: "POST",
      body: new URLSearchParams({
        client_id: settings.gmail!.clientId,
        client_secret: settings.gmail!.clientSecret,
        ...form,
      }),
    });
  return {
    notEnabled: () => new UnavailableError("Direct Gmail sending is turned off.", "GMAIL_DISABLED"),
    async status(userId: string) {
      const grant = settings.gmail ? await grants.load<GmailGrant>(userId, "gmail") : null;
      return { enabled: !!settings.gmail, sender: grant?.sender ?? null };
    },
    async saveGrant(userId: string, tokens: Record<string, unknown>) {
      if (
        typeof tokens.access_token !== "string" ||
        typeof tokens.refresh_token !== "string" ||
        !String(tokens.scope ?? "")
          .split(" ")
          .includes(GMAIL_SCOPE)
      ) {
        throw new Error("Token exchange failed");
      }
      const profile = await provider(settings.google.userinfoUrl, {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      if (!profile.ok) {
        throw new Error("Profile failed");
      }
      const { email, email_verified } = await profile.json();
      if (typeof email !== "string" || !isContactEmail(email) || email_verified !== true) {
        throw new Error("Profile failed");
      }
      await grants.save(userId, "gmail", {
        sender: email.toLowerCase(),
        refreshToken: tokens.refresh_token,
      } satisfies GmailGrant);
    },
    async disconnect(userId: string) {
      const grant = await grants.load<GmailGrant>(userId, "gmail");
      if (!grant) {
        return { disconnected: true, revoked: false };
      }
      if (active.has(userId)) {
        throw new ConflictError("Wait for the current send to finish.", "GMAIL_BUSY");
      }
      const revoked = await provider(settings.google.revokeUrl, {
        method: "POST",
        body: new URLSearchParams({ token: grant.refreshToken }),
      }).catch(() => null);
      await grants.remove(userId, "gmail");
      return { disconnected: true, revoked: revoked?.ok === true };
    },
    async send(
      userId: string,
      draft: {
        sender: string;
        to: string;
        subject: string;
        body: string;
      },
    ) {
      const grant = await grants.load<GmailGrant>(userId, "gmail");
      if (!grant || draft.sender !== grant.sender) {
        throw connectRequired();
      }
      if (active.has(userId)) {
        throw new ConflictError("Wait for the current Gmail action to finish.", "GMAIL_BUSY");
      }
      active.add(userId);
      try {
        let access: unknown;
        const response = await token({
          grant_type: "refresh_token",
          refresh_token: grant.refreshToken,
        }).catch(() => null);
        if (response?.ok) {
          access = (await response.json()).access_token;
        } else if (response && (response.status === 400 || response.status === 401)) {
          await grants.remove(userId, "gmail");
          throw connectRequired();
        }
        if (typeof access !== "string" || !access) {
          throw new AppError(502, "GMAIL_TOKEN", "Not sent. Gmail access could not be refreshed.");
        }
        let sent: Response;
        try {
          sent = await provider(settings.google.gmailSendUrl, {
            method: "POST",
            headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              raw: message(draft.sender, draft.to, draft.subject, draft.body),
            }),
          });
        } catch {
          throw uncertain();
        }
        if (sent.status >= 400 && sent.status < 500) {
          throw refused();
        }
        const id = sent.ok ? (await sent.json().catch(() => ({}))).id : null;
        if (typeof id !== "string" || !id) {
          throw uncertain();
        }
        return { messageId: id };
      } finally {
        active.delete(userId);
      }
    },
  };
}

export type GmailService = ReturnType<typeof gmailService>;
