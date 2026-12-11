import express from "express";
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { AppError } from "../core/src/errors.js";
import { isContactEmail } from "../core/src/contact.js";
import { appConfig } from "../../shared/app.config.js";
import { rateLimit } from "./rateLimit.js";

const SCOPE = "https://www.googleapis.com/auth/gmail.send";
const COOKIE = "preflight_gmail";
const CHANNEL = "preflight-gmail";
const { gmail, apiRoutes } = appConfig;

export type GmailConfig = {
  origin: string;
  clientId: string;
  clientSecret: string;
  key: Buffer;
  tokenDirectory: string;
  authorizeUrl: string;
  tokenUrl: string;
  profileUrl: string;
  revokeUrl: string;
  sendUrl: string;
  fetch?: typeof fetch;
};

export function gmailConfigFromEnv(env: NodeJS.ProcessEnv, host: string, port: number): GmailConfig | null {
  if (env.GMAIL_SEND_ENABLED !== "true") return null;
  const { GMAIL_CLIENT_ID: clientId, GMAIL_CLIENT_SECRET: clientSecret, GMAIL_TOKEN_KEY: encoded } = env;
  const key = encoded && /^(?:[A-Za-z0-9+/]{43}=|[A-Za-z0-9_-]{43})$/.test(encoded)
    ? Buffer.from(encoded, "base64url") : null;
  if (!clientId || !clientSecret || key?.length !== 32) {
    console.error(JSON.stringify({ event: "gmail_disabled", message: "Configure Gmail OAuth credentials and a 32-byte base64 GMAIL_TOKEN_KEY." }));
    return null;
  }
  const origin = `http://${host === "::1" ? "[::1]" : host}:${port}`;
  // Only tests may replace provider endpoints, and only with a loopback stub.
  const stub = env.GMAIL_TEST_STUB_ORIGIN;
  if (stub && (env.NODE_ENV !== "test" || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(stub)))
    throw new Error("Invalid Gmail test stub configuration.");
  return {
    origin, clientId, clientSecret, key,
    tokenDirectory: path.resolve(".runtime", stub ? `gmail-test-${port}` : "gmail"),
    authorizeUrl: stub ? `${stub}/gmail/auth` : "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: stub ? `${stub}/gmail/token` : "https://oauth2.googleapis.com/token",
    profileUrl: stub ? `${stub}/gmail/profile` : "https://openidconnect.googleapis.com/v1/userinfo",
    revokeUrl: stub ? `${stub}/gmail/revoke` : "https://oauth2.googleapis.com/revoke",
    sendUrl: stub ? `${stub}/gmail/send` : "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
  };
}

type Grant = { sender: string; refreshToken: string };
type Job = {
  fingerprint: string;
  until: number;
  status: "pending" | "sent" | "refused" | "unknown";
  messageId?: string;
};
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function grantFile(config: GmailConfig, session: string) {
  return path.join(config.tokenDirectory, `${session}.json`);
}

async function saveGrant(config: GmailConfig, session: string, grant: Grant) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", config.key, iv);
  cipher.setAAD(Buffer.from(session));
  const contents = Buffer.concat([cipher.update(JSON.stringify(grant), "utf8"), cipher.final()]);
  const serialized = [iv, cipher.getAuthTag(), contents].map((part) => part.toString("base64url")).join(".");
  const file = grantFile(config, session);
  const temp = `${file}.${randomUUID()}.tmp`;
  await mkdir(config.tokenDirectory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(temp, serialized, { mode: 0o600, flag: "wx" });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

async function loadGrant(config: GmailConfig, session: string | undefined): Promise<Grant | null> {
  if (!session) return null;
  try {
    const parts = (await readFile(grantFile(config, session), "utf8")).split(".").map((part) => Buffer.from(part, "base64url"));
    if (parts.length !== 3) return null;
    const decipher = createDecipheriv("aes-256-gcm", config.key, parts[0]);
    decipher.setAuthTag(parts[1]);
    decipher.setAAD(Buffer.from(session));
    const grant = JSON.parse(Buffer.concat([decipher.update(parts[2]), decipher.final()]).toString("utf8")) as Grant;
    return isContactEmail(grant.sender) && typeof grant.refreshToken === "string" && grant.refreshToken ? grant : null;
  } catch {
    return null;
  }
}

function getSession(req: express.Request) {
  const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9-]{36})(?:;|$)`).exec(req.headers.cookie ?? "")?.[1];
  return token && sha256(token);
}

/** RFC 2047 subject chunks, with ASCII-only headers and folded base64 MIME text. */
function message(sender: string, to: string, subject: string, body: string): string {
  const parts: string[] = [];
  let chunk = "";
  for (const char of subject) {
    if (Buffer.byteLength(chunk + char) > 42) {
      parts.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) parts.push(chunk);
  const header = parts.map((part) => `=?UTF-8?B?${Buffer.from(part).toString("base64")}?=`).join("\r\n ");
  const encoded = Buffer.from(body.replace(/\r?\n/g, "\r\n")).toString("base64").match(/.{1,76}/g)?.join("\r\n") ?? "";
  return Buffer.from([
    `From: <${sender}>`, `To: <${to}>`, `Subject: ${header}`, "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", encoded,
  ].join("\r\n")).toString("base64url");
}

const notEnabled = () => new AppError(503, "GMAIL_DISABLED", "Direct Gmail sending is turned off.");
const refused = () => new AppError(422, "NOT_SENT", "Not sent. Gmail declined this message.");
const uncertain = () => new AppError(502, "DELIVERY_UNKNOWN", "Delivery status unknown. Check Gmail Sent before sending again.");
const connectRequired = () => new AppError(401, "GMAIL_AUTH_REQUIRED", "Not sent. Connect Gmail to continue.");
const route = (url: string) => url.replace(/^\/api/, "");
const cookie = { httpOnly: true, sameSite: "lax", path: "/api/gmail" } as const;

export function gmailRoutes(config: GmailConfig | null) {
  const router = express.Router();
  const pending = new Map<string, { state: string; until: number }>();
  const jobs = new Map<string, Job>();
  const active = new Set<string>();
  const allow = rateLimit(appConfig.rateLimits.send);
  const call = config?.fetch ?? fetch;
  const authorized = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    if (!config) return next(notEnabled());
    if (req.get("origin") !== config.origin)
      return next(new AppError(403, "ORIGIN", "This action must start in CSV Preflight."));
    next();
  };
  const redirectUri = config ? config.origin + apiRoutes.gmailCallback : "";

  function provider(url: string, options: RequestInit) {
    return call(url, { ...options, redirect: "error", signal: AbortSignal.timeout(gmail.timeoutMs) });
  }
  function token(form: Record<string, string>) {
    return provider(config!.tokenUrl, {
      method: "POST",
      body: new URLSearchParams({ client_id: config!.clientId, client_secret: config!.clientSecret, ...form }),
    });
  }

  router.get(route(apiRoutes.gmailStatus), async (req, res) => {
    const grant = config ? await loadGrant(config, getSession(req)) : null;
    res.json({ enabled: !!config, sender: grant?.sender ?? null });
  });
  router.get(route(apiRoutes.gmailStart), (_req, res) => {
    if (!config) throw notEnabled();
    const now = Date.now();
    for (const [id, request] of pending) if (request.until <= now) pending.delete(id);
    const session = randomUUID(), state = randomUUID();
    pending.set(sha256(session), { state, until: now + appConfig.googleSession.idleRetentionMs });
    res.cookie(COOKIE, session, { ...cookie, maxAge: gmail.cookieRetentionMs });
    const url = new URL(config.authorizeUrl);
    url.search = new URLSearchParams({
      client_id: config.clientId, redirect_uri: redirectUri, response_type: "code",
      scope: `openid email ${SCOPE}`, state, access_type: "offline", prompt: "consent",
    }).toString();
    res.redirect(url.toString());
  });
  router.get(route(apiRoutes.gmailCallback), async (req, res) => {
    const session = getSession(req);
    const request = session && pending.get(session);
    let outcome: "connected" | "canceled" | "failed" = "failed";
    if (config && session && request && request.until > Date.now() && req.query.state === request.state) {
      pending.delete(session);
      if (req.query.error === "access_denied") outcome = "canceled";
      else if (typeof req.query.code === "string") {
        try {
          const exchanged = await token({ grant_type: "authorization_code", code: req.query.code, redirect_uri: redirectUri });
          if (!exchanged.ok) throw new Error();
          const data = await exchanged.json();
          if (typeof data.access_token !== "string" || typeof data.refresh_token !== "string" ||
              !String(data.scope ?? "").split(" ").includes(SCOPE)) throw new Error();
          const profile = await provider(config.profileUrl, { headers: { Authorization: `Bearer ${data.access_token}` } });
          if (!profile.ok) throw new Error();
          const { email, email_verified } = await profile.json();
          if (typeof email !== "string" || !isContactEmail(email) || email_verified !== true) throw new Error();
          await saveGrant(config, session, { sender: email, refreshToken: data.refresh_token });
          outcome = "connected";
        } catch {
          // OAuth errors must not echo credentials or provider response bodies.
        }
      }
    }
    res.type("html").send(
      "<!doctype html><meta charset=utf-8><title>Gmail sign-in</title><p>You can close this window.</p>" +
      `<script>new BroadcastChannel("${CHANNEL}").postMessage("${outcome}");window.close();</script>`,
    );
  });
  router.post(route(apiRoutes.gmailDisconnect), authorized, async (req, res) => {
    const session = getSession(req), grant = await loadGrant(config!, session);
    if (session && grant) {
      if (active.has(session)) throw new AppError(409, "GMAIL_BUSY", "Wait for the current send to finish.");
      active.add(session);
      try {
        const revoked = await provider(config!.revokeUrl, {
          method: "POST", body: new URLSearchParams({ token: grant.refreshToken }),
        }).catch(() => null);
        await rm(grantFile(config!, session), { force: true });
        res.clearCookie(COOKIE, cookie);
        return res.json({ disconnected: true, revoked: revoked?.ok === true });
      } finally {
        active.delete(session);
      }
    }
    res.clearCookie(COOKIE, cookie).json({ disconnected: true, revoked: false });
  });
  router.post(route(apiRoutes.gmailSend), authorized, express.json({ limit: gmail.bodyLength * 6 + 4096 }), async (req, res) => {
    const { sender, to, subject, body, requestKey } = req.body ?? {};
    if (Object.keys(req.body ?? {}).some((field) => !["sender", "to", "subject", "body", "requestKey"].includes(field)) ||
      typeof sender !== "string" || !isContactEmail(sender) || typeof to !== "string" || !isContactEmail(to) ||
      typeof subject !== "string" || /[\r\n]/.test(subject) || subject.includes("\0") || subject.length > gmail.subjectLength ||
      typeof body !== "string" || !body.trim() || body.length > gmail.bodyLength ||
      typeof requestKey !== "string" || !/^[\w-]{8,64}$/.test(requestKey))
      throw new AppError(400, "GMAIL_DRAFT", "Not sent. Check the recipient, subject and message length.");
    const session = getSession(req), grant = await loadGrant(config!, session);
    if (!session || !grant || sender !== grant.sender) throw connectRequired();
    const now = Date.now();
    for (const [key, job] of jobs) if (job.until <= now && job.status !== "pending") jobs.delete(key);
    const key = `${session}:${requestKey}`, fingerprint = sha256(JSON.stringify([sender, to, subject, body]));
    const previous = jobs.get(key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new AppError(409, "GMAIL_KEY_REUSED", "Not sent. This request key belongs to another draft.");
      if (previous.status === "sent") return res.json({ messageId: previous.messageId });
      if (previous.status === "unknown") throw uncertain();
      if (previous.status === "refused") throw refused();
      throw new AppError(409, "GMAIL_BUSY", "This message is already being sent.");
    }
    if (active.has(session)) throw new AppError(409, "GMAIL_BUSY", "Wait for the current Gmail action to finish.");
    if (!allow(sha256(sender.toLowerCase()))) throw new AppError(429, "RATE_LIMIT", "Not sent. Too many sends. Try again later.");
    const job: Job = { fingerprint, until: now + gmail.jobRetentionMs, status: "pending" };
    jobs.set(key, job);
    active.add(session);
    try {
      let access: unknown;
      try {
        const response = await token({ grant_type: "refresh_token", refresh_token: grant.refreshToken });
        if (response.ok) access = (await response.json()).access_token;
        else if (response.status === 400 || response.status === 401) {
          await rm(grantFile(config!, session), { force: true });
          throw connectRequired();
        }
      } catch (error) {
        jobs.delete(key);
        if (error instanceof AppError) throw error;
      }
      if (typeof access !== "string" || !access) {
        jobs.delete(key);
        throw new AppError(502, "GMAIL_TOKEN", "Not sent. Gmail access could not be refreshed.");
      }
      try {
        const sent = await provider(config!.sendUrl, {
          method: "POST",
          headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
          body: JSON.stringify({ raw: message(sender, to, subject, body) }),
        });
        if (sent.status >= 400 && sent.status < 500) {
          job.status = "refused";
          throw refused();
        }
        if (!sent.ok) throw new Error();
        const { id } = await sent.json();
        if (typeof id !== "string" || !id) throw new Error();
        job.status = "sent";
        job.messageId = id;
        return res.json({ messageId: id });
      } catch {
        if (job.status === "refused") throw refused();
        job.status = "unknown";
        throw uncertain();
      }
    } finally {
      active.delete(session);
    }
  });
  return router;
}
