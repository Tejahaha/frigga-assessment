/**
 * Start and finish browser-bound Google consent flows.
 *
 * Takes: Settings, models, browser request/response and a consent purpose.
 * Returns: Consent URLs, consumed flow details, token responses or a popup result.
 * Expected: Use single-use state and PKCE; keep Google credentials on the server.
 */
import { gmailPolicy } from "../modules/gmail/policy.js";
import { authPolicy } from "../modules/auth/policy.js";
// Google OAuth round trips shared by sign-in, Sheets and Gmail: state + PKCE (+ nonce for sign-in),
// stored single-use in Mongo and bound to the starting browser by an HttpOnly cookie.
// Binding stops "login CSRF" style attacks that would attach someone's Google grant to another account.
import { createHash } from "node:crypto";
import type express from "express";
import type { Settings, OAuthClient } from "../config.js";
import type { Models } from "../db/models.js";
import { decrypt, encrypt, randomToken, sha256 } from "./crypto.js";

export type Purpose = "login" | "sheets" | "gmail";

const BIND_COOKIE = "preflight_oauth";

export async function beginOAuth(
  settings: Settings,
  models: Models,
  res: express.Response,
  options: {
    purpose: Purpose;
    client: OAuthClient;
    scope: string;
    redirectPath: string;
    userId?: string;
    offline?: boolean;
  },
): Promise<string> {
  const state = randomToken(),
    bind = randomToken(),
    verifier = randomToken(48),
    nonce = randomToken();
  await models.OAuthState.create({
    stateHash: sha256(state),
    purpose: options.purpose,
    userId: options.userId ?? null,
    bindHash: sha256(bind),
    sealed: encrypt(
      settings.encryptionKey,
      JSON.stringify({ verifier, nonce }),
      `oauth:${options.purpose}`,
    ),
    expiresAt: new Date(Date.now() + authPolicy.oauthStateMs),
  });
  res.cookie(BIND_COOKIE, bind, {
    httpOnly: true,
    sameSite: "lax",
    secure: settings.appOrigin.startsWith("https:"),
    path: "/api/v1",
    maxAge: authPolicy.oauthStateMs,
  });
  const url = new URL(settings.google.authUrl);
  url.search = new URLSearchParams({
    client_id: options.client.clientId,
    redirect_uri: settings.appOrigin + options.redirectPath,
    response_type: "code",
    scope: options.scope,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    ...(options.purpose === "login" ? { nonce, prompt: "select_account" } : { prompt: "consent" }),
    access_type: options.offline ? "offline" : "online",
  }).toString();
  return url.toString();
}

/** Consumes the state once. Returns null for unknown, expired, reused or wrongly bound states. */
export async function finishOAuth(
  settings: Settings,
  models: Models,
  req: express.Request,
  res: express.Response,
  purpose: Purpose,
) {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const bind = new RegExp(`(?:^|;\\s*)${BIND_COOKIE}=([\\w-]+)`).exec(
    req.headers.cookie ?? "",
  )?.[1];
  res.clearCookie(BIND_COOKIE, { path: "/api/v1" });
  if (!state || !bind) {
    return null;
  }
  const record = await models.OAuthState.findOneAndDelete({
    stateHash: sha256(state),
    purpose,
  }).lean();
  if (!record || record.expiresAt.getTime() <= Date.now() || record.bindHash !== sha256(bind)) {
    return null;
  }
  const { verifier, nonce } = JSON.parse(
    decrypt(settings.encryptionKey, record.sealed, `oauth:${purpose}`).toString("utf8"),
  );
  return {
    userId: record.userId ? String(record.userId) : null,
    verifier: verifier as string,
    nonce: nonce as string,
  };
}

export async function exchangeCode(
  settings: Settings,
  client: OAuthClient,
  code: string,
  verifier: string,
  redirectPath: string,
) {
  const response = await settings.fetch(settings.google.tokenUrl, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(gmailPolicy.timeoutMs),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      code_verifier: verifier,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: settings.appOrigin + redirectPath,
      grant_type: "authorization_code",
    }),
  });
  if (!response.ok) {
    throw new Error("Token exchange failed");
  }
  return (await response.json()) as Record<string, unknown>;
}

/**
 * Consent landing page: tells the app one fixed word, echoes nothing from the request.
 * With `waitFor` set and a successful sign-in, the tab stays open with that text and goes where
 * the app sends it next (only to a Google Sheets URL), or closes when told "close".
 */
export function popupResult(
  res: express.Response,
  channel: string,
  outcome: "connected" | "canceled" | "failed",
  waitFor?: string,
) {
  const stay = waitFor !== undefined && outcome === "connected";
  const text = stay ? waitFor : "You can close this window.";
  const next = stay
    ? `c.onmessage=(e)=>{const d=e.data;if(d==="close")window.close();else if(typeof d?.open==="string"&&d.open.startsWith("https://docs.google.com/"))location.replace(d.open);};`
    : "window.close();";
  res
    .type("html")
    .send(
      `<!doctype html><meta charset="utf-8"><title>Google sign-in</title>` +
        `<p style="font:16px system-ui;margin:3rem;text-align:center">${text}</p>` +
        `<script nonce="${res.locals.cspNonce}">const c=new BroadcastChannel(${JSON.stringify(channel)});c.postMessage(${JSON.stringify(outcome)});${next}</script>`,
    );
}
