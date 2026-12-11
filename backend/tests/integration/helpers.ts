import { randomUUID } from "node:crypto";
// Builds the real app against the dedicated test replica set, with captured logs and emails.
import { Writable } from "node:stream";
import { inject } from "vitest";
import request from "supertest";
import { readSettings, type Settings } from "../../src/config.js";
import { createLogger } from "../../src/lib/logger.js";
import { openDatabase, type Database } from "../../src/db/connection.js";
import { createApp, type RateLimits } from "../../src/app.js";
import type { Email } from "../../src/services/email.js";

export const ORIGIN = "http://127.0.0.1:3000";
export const KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY";

/** Refuses anything but a csv_preflight_test_* database. */
export function testDatabase(name: string) {
  if (!/^csv_preflight_test_[a-z0-9_]+$/.test(name)) throw new Error("Refusing non-test database");
  return name;
}

export type TestApp = Awaited<ReturnType<typeof testApp>>;

const OPEN_LIMITS = {
  auth: { limit: 10_000, windowMs: 60_000 }, refresh: { limit: 10_000, windowMs: 60_000 }, api: { limit: 10_000, windowMs: 60_000 },
  uploads: { burst: 10_000, refillMs: 1 }, email: { burst: 10_000, refillMs: 1 },
};

export async function testApp(options: { env?: Record<string, string>; fetch?: typeof fetch; settings?: Partial<Settings>; now?: () => number; rateLimits?: Partial<RateLimits> } = {}) {
  const mongoUri = inject("mongoUri");
  const name = testDatabase(`csv_preflight_test_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  const settings: Settings = {
    ...readSettings({
      NODE_ENV: "test", MONGO_URI: mongoUri, MONGO_DB: name, APP_ORIGIN: ORIGIN,
      JWT_SECRET: "test-secret-test-secret-test-secret-0001", TOKEN_ENCRYPTION_KEY: KEY, ...options.env,
    }),
    scryptCost: 1024,
    uploadDir: `.runtime/test-uploads/${name}`,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...options.settings,
  };
  const lines: string[] = [];
  const logger = createLogger(settings, new Writable({ write(chunk, _enc, done) { lines.push(String(chunk)); done(); } }));
  const db: Database = openDatabase(settings.mongoUri, settings.mongoDb, logger, 200);
  await db.started;
  const emails: Email[] = [];
  const built = createApp({ settings, db, logger, emailSink: (email) => emails.push(email), jobs: { pollMs: 20, backoffMs: 20 }, now: options.now, rateLimits: { ...OPEN_LIMITS, ...options.rateLimits } });
  built.worker.start();
  const app = built.app;
  // One listening server for the whole suite. supertest's default (a fresh server per request) drops
  // some connections on Windows before Express sees them, which showed up as random ECONNRESETs.
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));

  const api = {
    get: (path: string, token?: string) => auth(request(server).get(path), token),
    post: (path: string, token?: string) => auth(request(server).post(path).set("Origin", ORIGIN), token),
  };
  /**
   * Large multipart uploads go through fetch, as a browser would: superagent's multipart stream
   * occasionally resets on Windows for bodies near 1 MiB. Returns { status, body } like supertest.
   */
  async function upload(path: string, token: string, bytes: Buffer, key = randomUUID()) {
    const { port } = server.address() as { port: number };
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(bytes)]), "synthetic.csv");
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST", body: form, headers: { Origin: ORIGIN, Authorization: `Bearer ${token}`, "Idempotency-Key": key },
    });
    return { status: response.status, body: await response.json() };
  }
  function auth(test: request.Test, token?: string) {
    return token ? test.set("Authorization", `Bearer ${token}`) : test;
  }
  const lastLink = (to: string) => {
    const email = [...emails].reverse().find((e) => e.to === to);
    return /token=([\w-]+)/.exec(email?.text ?? "")?.[1] ?? "";
  };
  /** Signs up, verifies (unless told not to) and signs in. Returns the access token and refresh cookie. */
  async function user(email = `u${Math.random().toString(36).slice(2, 10)}@example.test`, { verified = true, password = "correct horse battery" } = {}) {
    await api.post("/api/v1/auth/signup").send({ email, password }).expect(202);
    if (verified) await api.post("/api/v1/auth/verify-email").send({ token: lastLink(email) }).expect(200);
    const login = await api.post("/api/v1/auth/login").send({ email, password }).expect(200);
    const cookie = String(login.headers["set-cookie"]).split(";")[0];
    return { email, password, token: login.body.data.accessToken as string, cookie, id: login.body.data.user.id as string };
  }
  return {
    ...built, app, api, upload, db, settings, emails, lines, lastLink, user, logger,
    logs: () => lines.join(""),
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await built.worker.stop(2_000);
      await db.connection.dropDatabase().catch(() => {});
      await db.close();
    },
  };
}

/** Polls a job until it finishes. */
export async function waitForJob(t: TestApp, id: string, token: string, timeoutMs = 15_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const response = await t.api.get(`/api/v1/jobs/${id}`, token);
    if (["succeeded", "failed"].includes(response.body.data?.status) || Date.now() > until) return response.body.data;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}
