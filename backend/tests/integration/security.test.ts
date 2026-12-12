// Error shape, request ids, headers, CORS, the Origin check, every rate limit, and log redaction.
import { test, afterAll, beforeAll } from "vitest";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { contract } from "../contract.js";
import { ORIGIN, testApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t.close());

test("every error has one shape with a requestId that is also in the logs; no stack traces leave", async () => {
  const responses = [
    await t.api.get("/api/v1/nope"),
    await t.api.get("/api/v1/checks"),
    await t.api.post("/api/v1/auth/login").send({ email: "bad" }),
    await t.api.post("/api/v1/auth/login").set("Content-Type", "application/json").send("{not json"),
  ];
  for (const r of responses) {
    contract("Error", r.body);
    assert.equal(r.body.success, false);
    assert.equal(r.body.error.requestId, r.headers["x-request-id"]);
    assert.ok(t.logs().includes(r.body.error.requestId));
    assert.doesNotMatch(JSON.stringify(r.body), /at .*\.ts|node_modules|stack/i);
  }
  assert.deepEqual(responses.map((r) => r.status), [404, 401, 400, 400]);
  assert.ok(Array.isArray(responses[2].body.error.details.fields));
});

test("security headers: CSP, no x-powered-by, nosniff, frame-ancestors none", async () => {
  const r = await t.api.get("/health");
  assert.equal(r.headers["x-powered-by"], undefined);
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  const csp = String(r.headers["content-security-policy"]);
  for (const part of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'"]) assert.ok(csp.includes(part), part);
  assert.match(csp, /script-src 'self' 'nonce-/);
});

test("CORS allows only the configured origin, with credentials", async () => {
  const allowed = await request(t.app).options("/api/v1/auth/login").set("Origin", ORIGIN).set("Access-Control-Request-Method", "POST");
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers["access-control-allow-origin"], ORIGIN);
  assert.equal(allowed.headers["access-control-allow-credentials"], "true");
  const denied = await request(t.app).get("/api/v1/client-config").set("Origin", "https://evil.test");
  assert.equal(denied.headers["access-control-allow-origin"], undefined);
});

test("development page navigation uses the configured local OAuth origin", async () => {
  const local = await testApp({ settings: { env: "development" } });
  try {
    const redirect = await request(local.app).get("/login?next=%2Fcheck")
      .set("Host", "localhost:3000").set("Accept", "text/html");
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.location, ORIGIN + "/login?next=%2Fcheck");
    const rejected = await request(local.app).post("/api/v1/auth/google")
      .set("Host", "localhost:3000").set("Origin", "http://localhost:3000");
    assert.equal(rejected.status, 403);
  } finally {
    await local.close();
  }
});

test("state-changing requests need the frontend Origin (or Referer)", async () => {
  const u = await t.user();
  const body = { email: u.email, password: u.password };
  assert.equal((await request(t.app).post("/api/v1/auth/login").send(body)).body.error.code, "ORIGIN");
  assert.equal((await request(t.app).post("/api/v1/auth/login").set("Origin", "https://evil.test").send(body)).status, 403);
  assert.equal((await request(t.app).post("/api/v1/auth/login").set("Referer", `${ORIGIN}/login`).send(body)).status, 200);
  assert.equal((await request(t.app).post("/api/v1/auth/refresh").set("Origin", "null").set("Cookie", u.cookie)).status, 403);
  assert.match(t.logs(), /origin_rejected/);
});

test("logs carry route, status, duration, userId and never secrets, emails or CSV values", async () => {
  const u = await t.user("redact-me@example.test", { password: "secret password 123" });
  await t.api.post("/api/v1/checks", u.token).set("Idempotency-Key", randomUUID())
    .attach("file", Buffer.from("name,email,phone\nZebediah,zeb@example.test,+15551234567\n"), "private-name.csv");
  const lines = t.lines.map((line) => JSON.parse(line));
  const upload = lines.find((l) => l.route === "/api/v1/checks/" && l.req?.method === "POST");
  assert.ok(upload, "request line");
  assert.equal(upload.userId, u.id);
  assert.equal(upload.res.statusCode, 201);
  assert.equal(typeof upload.durationMs, "number");
  const all = t.logs();
  for (const secret of ["redact-me@example.test", "secret password 123", u.token, u.cookie.split("=")[1], "Zebediah", "zeb@example.test", "+15551234567", "private-name"])
    assert.equal(all.includes(secret), false, secret);
});

test("every rate limit answers 429 with Retry-After", async () => {
  const limited = await testApp({
    rateLimits: {
      auth: { limit: 5, windowMs: 900_000 }, refresh: { limit: 30, windowMs: 900_000 }, api: { limit: 100, windowMs: 60_000 },
      uploads: { burst: 5, refillMs: 30_000 }, email: { burst: 5, refillMs: 30_000 },
    },
  });
  try {
    const expect429 = (r: request.Response, label: string) => {
      assert.equal(r.status, 429, label);
      assert.ok(Number(r.headers["retry-after"]) > 0, label);
      assert.equal(r.body.error.code, "RATE_LIMIT");
    };
    // auth: failed attempts only, 5 per window per IP in this test. Successful signup/verify/login are free.
    const u = await limited.user();
    for (let i = 0; i < 3; i++) await limited.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password }).expect(200);
    for (let i = 0; i < 5; i++) await limited.api.post("/api/v1/auth/login").send({ email: "nobody@example.test", password: "wrong password 1" }).expect(401);
    const blocked = await limited.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password });
    expect429(blocked, "auth");
    assert.match(blocked.body.error.message, /Try again in \d+ (seconds|minutes)\./);
    // refresh: 30 failed attempts with a cookie per 15 minutes; successes and cookie-less calls are free.
    let cookie = u.cookie;
    for (let i = 0; i < 31; i++) {
      const r = await limited.api.post("/api/v1/auth/refresh").set("Cookie", cookie);
      assert.equal(r.status, 200, `refresh ${i}`);
      cookie = String(r.headers["set-cookie"]).split(";")[0];
    }
    for (let i = 0; i < 20; i++) assert.equal((await limited.api.post("/api/v1/auth/refresh")).status, 401);
    for (let i = 0; i < 30; i++) assert.equal((await limited.api.post("/api/v1/auth/refresh").set("Cookie", "preflight_refresh=guess" + i)).status, 401);
    expect429(await limited.api.post("/api/v1/auth/refresh").set("Cookie", cookie), "refresh");
    // uploads: burst 5 new-file checks, refused before the file is parsed. Previews do not count.
    for (let i = 0; i < 5; i++) assert.equal((await limited.api.post("/api/v1/checks", u.token).set("Idempotency-Key", randomUUID()).attach("file", Buffer.from("item\nA\n"), "t.csv")).status, 201);
    assert.equal((await limited.api.post("/api/v1/checks/preview", u.token).attach("file", Buffer.from("item\nA\n"), "t.csv")).status, 200);
    expect429(await limited.api.post("/api/v1/checks", u.token).set("Idempotency-Key", randomUUID()), "uploads");
    // email: burst 5 (resend verification).
    const fresh = (await limited.db.models.User.findById(u.id))!;
    fresh.emailVerified = false;
    await fresh.save();
    for (let i = 0; i < 5; i++) assert.equal((await limited.api.post("/api/v1/auth/resend-verification", u.token).send({})).status, 202);
    expect429(await limited.api.post("/api/v1/auth/resend-verification", u.token).send({}), "email");
    // api: 100 per minute per user.
    let last: request.Response | undefined;
    for (let i = 0; i < 100 && last?.status !== 429; i++) last = await limited.api.get("/api/v1/auth/me", u.token);
    expect429(last!, "api");
    assert.match(limited.logs(), /rate_limited/);
  } finally {
    await limited.close();
  }
});
