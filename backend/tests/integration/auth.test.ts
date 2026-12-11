// Account journeys end to end: signup, verification, login, refresh rotation and reuse, logout,
// password reset and change, lockout, deletion and Google sign-in.
import { test, afterAll, beforeAll } from "vitest";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { signJwt } from "../../src/lib/crypto.js";
import { contract } from "../contract.js";
import { ORIGIN, testApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await testApp();
});
afterAll(() => t.close());

const cookieOf = (response: { headers: Record<string, unknown> }) => String(response.headers["set-cookie"] ?? "").split(";")[0];
const refresh = (cookie: string) => t.api.post("/api/v1/auth/refresh").set("Cookie", cookie);

test("signup never reveals existing accounts and enforces password rules", async () => {
  const email = `new${Date.now()}@example.test`;
  const first = await t.api.post("/api/v1/auth/signup").send({ email, password: "correct horse battery" });
  const again = await t.api.post("/api/v1/auth/signup").send({ email, password: "another long password" });
  assert.equal(first.status, 202);
  assert.deepEqual(first.body, again.body);
  assert.equal(t.emails.filter((e) => e.to === email).length, 2); // the second is a fresh verification link
  for (const [password, message] of [["short", /at least 10/], ["password123", /too common/], ["x".repeat(201), /at most/]] as const) {
    const refused = await t.api.post("/api/v1/auth/signup").send({ email: "p@example.test", password });
    assert.equal(refused.status, 400);
    contract("Error", refused.body);
    assert.match(refused.body.error.message, message);
  }
  const extra = await t.api.post("/api/v1/auth/signup").send({ email, password: "correct horse battery", admin: true });
  assert.equal(extra.status, 400);
  // NoSQL operator injection is refused by the strict schema.
  assert.equal((await t.api.post("/api/v1/auth/login").send({ email: { $ne: null }, password: { $ne: null } })).status, 400);
});

test("verification is single use, expires, and gates Sheets and Gmail", async () => {
  const u = await t.user(undefined, { verified: false });
  assert.equal((await t.api.get("/api/v1/auth/me", u.token)).body.data.emailVerified, false);
  const blocked = await t.api.post("/api/v1/google/authorize", u.token);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, "EMAIL_NOT_VERIFIED");
  assert.equal((await t.api.post("/api/v1/imports", u.token).set("Idempotency-Key", randomUUID())).body.error.code, "EMAIL_NOT_VERIFIED");
  assert.equal((await t.api.post("/api/v1/gmail/send", u.token).send({})).body.error.code, "EMAIL_NOT_VERIFIED");
  // Checking files still works while unverified.
  assert.equal((await t.api.get("/api/v1/checks", u.token)).status, 200);
  await t.api.post("/api/v1/auth/resend-verification", u.token).send({}).expect(202);
  const token = t.lastLink(u.email);
  // Expired link.
  await t.db.models.AccountToken.updateOne({ purpose: "verify" }, { $set: { expiresAt: new Date(Date.now() - 1000) } }).where({ userId: u.id });
  assert.equal((await t.api.post("/api/v1/auth/verify-email").send({ token })).body.error.code, "INVALID_TOKEN");
  await t.api.post("/api/v1/auth/resend-verification", u.token).send({}).expect(202);
  const fresh = t.lastLink(u.email);
  await t.api.post("/api/v1/auth/verify-email").send({ token: fresh }).expect(200);
  assert.equal((await t.api.post("/api/v1/auth/verify-email").send({ token: fresh })).status, 400);
  assert.equal((await t.api.get("/api/v1/auth/me", u.token)).body.data.emailVerified, true);
});

test("login is generic, refresh rotates, and reuse logs the user out everywhere", async () => {
  const u = await t.user();
  const wrong = await t.api.post("/api/v1/auth/login").send({ email: u.email, password: "not the password!" });
  const unknown = await t.api.post("/api/v1/auth/login").send({ email: "nobody@example.test", password: "not the password!" });
  assert.equal(wrong.status, 401);
  assert.deepEqual([wrong.body.error.code, wrong.body.error.message], [unknown.body.error.code, unknown.body.error.message]);
  assert.equal(wrong.body.error.message, "Invalid email or password.");

  const login = await t.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password });
  const setCookie = String(login.headers["set-cookie"]);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\/api\/v1\/auth/);
  const first = cookieOf(login);
  const rotated = await refresh(first);
  assert.equal(rotated.status, 200);
  const second = cookieOf(rotated);
  assert.notEqual(second, first);
  // Only hashes are stored.
  const raw = first.split("=")[1];
  assert.equal(await t.db.models.RefreshToken.countDocuments({ tokenHash: raw }), 0);
  assert.equal(await t.db.models.RefreshToken.countDocuments({ tokenHash: createHash("sha256").update(raw).digest("hex") }), 1);

  // The stolen old cookie comes back: every session of this user ends.
  const reuse = await refresh(first);
  assert.equal(reuse.status, 401);
  assert.equal(reuse.body.error.code, "REFRESH_REUSED");
  assert.equal((await refresh(second)).status, 401);
  assert.equal((await refresh(u.cookie)).status, 401);
  assert.equal((await t.api.get("/api/v1/auth/me", rotated.body.data.accessToken)).status, 401);
  assert.match(t.logs(), /refresh_token_reuse/);
  assert.equal((await refresh("")).status, 401);
});

test("access tokens: expiry, algorithm, issuer and signature are enforced", async () => {
  const u = await t.user();
  const { jwtSecret, jwtIssuer } = t.settings;
  const expired = signJwt(jwtSecret, { sub: u.id, ver: 0, iss: jwtIssuer }, 1_000, Date.now() - 60_000);
  const otherIssuer = signJwt(jwtSecret, { sub: u.id, ver: 0, iss: "https://evil.test" }, 60_000);
  const [, payload] = u.token.split(".");
  const none = `${Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url")}.${payload}.`;
  const tampered = u.token.slice(0, -2) + (u.token.endsWith("A") ? "BB" : "AA");
  for (const token of [expired, otherIssuer, none, tampered, "garbage"])
    assert.equal((await t.api.get("/api/v1/auth/me", token)).status, 401, token);
  assert.equal((await t.api.get("/api/v1/auth/me", u.token)).status, 200);
});

test("logout revokes the refresh token; logout everywhere bumps the token version", async () => {
  const u = await t.user();
  await t.api.post("/api/v1/auth/logout").set("Cookie", u.cookie).expect(200);
  assert.equal((await refresh(u.cookie)).status, 401);
  const second = await t.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password });
  const third = await t.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password });
  await t.api.post("/api/v1/auth/logout-all", second.body.data.accessToken).expect(200);
  assert.equal((await t.api.get("/api/v1/auth/me", third.body.data.accessToken)).status, 401);
  assert.equal((await refresh(cookieOf(third))).status, 401);
});

test("forgot and reset password: generic, single use, 30 minutes, ends sessions", async () => {
  const u = await t.user();
  const unknown = await t.api.post("/api/v1/auth/forgot-password").send({ email: "nobody@example.test" });
  const known = await t.api.post("/api/v1/auth/forgot-password").send({ email: u.email });
  assert.equal(unknown.status, 202);
  assert.deepEqual(unknown.body, known.body);
  const token = t.lastLink(u.email);
  await t.db.models.AccountToken.updateOne({ userId: u.id, purpose: "reset" }, { $set: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal((await t.api.post("/api/v1/auth/reset-password").send({ token, password: "brand new password" })).status, 400);
  await t.api.post("/api/v1/auth/forgot-password").send({ email: u.email }).expect(202);
  const fresh = t.lastLink(u.email);
  assert.equal((await t.api.post("/api/v1/auth/reset-password").send({ token: fresh, password: "short" })).status, 400);
  await t.api.post("/api/v1/auth/reset-password").send({ token: fresh, password: "brand new password" }).expect(200);
  assert.equal((await t.api.post("/api/v1/auth/reset-password").send({ token: fresh, password: "brand new password" })).status, 400);
  assert.equal((await refresh(u.cookie)).status, 401);
  assert.equal((await t.api.get("/api/v1/auth/me", u.token)).status, 401);
  assert.equal((await t.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password })).status, 401);
  await t.api.post("/api/v1/auth/login").send({ email: u.email, password: "brand new password" }).expect(200);
});

test("change password needs the current one and ends other sessions only", async () => {
  const u = await t.user();
  const other = await t.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password });
  const wrong = await t.api.post("/api/v1/auth/change-password", u.token).set("Cookie", u.cookie).send({ currentPassword: "nope nope nope", newPassword: "another fine password" });
  assert.equal(wrong.body.error.code, "WRONG_PASSWORD");
  const changed = await t.api.post("/api/v1/auth/change-password", u.token).set("Cookie", u.cookie).send({ currentPassword: u.password, newPassword: "another fine password" });
  assert.equal(changed.status, 200);
  assert.equal((await t.api.get("/api/v1/auth/me", changed.body.data.accessToken)).status, 200);
  assert.equal((await refresh(cookieOf(changed))).status, 200);
  assert.equal((await refresh(cookieOf(other))).status, 401);
  assert.equal((await t.api.get("/api/v1/auth/me", other.body.data.accessToken)).status, 401);
});

test("lockout after 10 failures in 15 minutes, logged, and lifted after the wait", async () => {
  const u = await t.user();
  for (let i = 0; i < 10; i++) assert.equal((await t.api.post("/api/v1/auth/login").send({ email: u.email, password: `wrong password ${i}` })).status, 401);
  const locked = await t.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password });
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers["retry-after"]) > 0);
  assert.match(t.logs(), /account_locked/);
  await t.db.models.User.updateOne({ _id: u.id }, { $set: { lockedUntil: new Date(Date.now() - 1) } });
  await t.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password }).expect(200);
  const after = await t.db.models.User.findById(u.id).lean();
  assert.equal(after!.failedLogins, 0);
  assert.equal(after!.lockedUntil, null);
});

test("delete account needs the password and removes everything in one transaction", async () => {
  const u = await t.user();
  await t.api.post("/api/v1/checks", u.token).set("Idempotency-Key", randomUUID()).attach("file", Buffer.from("item,quantity\nWidget,2\n"), "a.csv").expect(201);
  await t.db.models.GoogleConnection.create({ userId: u.id, purpose: "sheets", sealed: "x" });
  assert.equal((await t.api.post("/api/v1/auth/delete-account", u.token).send({ password: "wrong wrong wrong" })).status, 400);
  await t.api.post("/api/v1/auth/delete-account", u.token).send({ password: u.password }).expect(200);
  const { models } = t.db;
  for (const model of [models.Check, models.RefreshToken, models.AccountToken, models.IdempotencyKey, models.GoogleConnection, models.Job])
    assert.equal(await (model as typeof models.Check).countDocuments({ userId: u.id }), 0);
  assert.equal(await models.User.countDocuments({ _id: u.id }), 0);
  assert.equal((await t.api.post("/api/v1/auth/login").send({ email: u.email, password: u.password })).status, 401);
  assert.equal((await t.api.get("/api/v1/auth/me", u.token)).status, 401);
});

test("Google sign-in: state, PKCE, nonce, verified email; claims an unverified account by clearing its password", async () => {
  let nonce = "", verifierSeen = "", emailVerified = true;
  const fetchStub = (async (url: string | URL, init?: RequestInit) => {
    assert.equal(String(url), "https://stub.test/token");
    verifierSeen = new URLSearchParams(String(init?.body)).get("code_verifier") ?? "";
    const claims = { iss: "https://accounts.google.com", aud: "client-id", exp: Math.floor(Date.now() / 1000) + 300, nonce, sub: "google-sub-1", email: victim.email, email_verified: emailVerified };
    return Response.json({ access_token: "a", id_token: `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y` });
  }) as typeof fetch;
  const g = await testApp({
    env: { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "secret", GOOGLE_LOGIN_ENABLED: "true" },
    fetch: fetchStub,
    settings: { google: { ...t.settings.google, authUrl: "https://stub.test/auth", tokenUrl: "https://stub.test/token" } },
  });
  // Someone registered the victim's address first, with their own password, and never verified it.
  const victim = await g.user("victim@example.test", { verified: false, password: "attacker chosen pass" });
  const start = async () => {
    const res = await g.api.post("/api/v1/auth/google");
    const url = new URL(res.body.data.url);
    nonce = url.searchParams.get("nonce")!;
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    return { state: url.searchParams.get("state")!, cookie: cookieOf(res), challenge: url.searchParams.get("code_challenge")! };
  };
  // Wrong browser (no binding cookie): refused.
  const stolen = await start();
  const unbound = await (await import("supertest")).default(g.app).get(`/api/v1/auth/google/callback?state=${stolen.state}&code=c`);
  assert.match(unbound.headers.location, /\/login\?error=google/);
  // Unverified Google email: refused.
  emailVerified = false;
  const unverified = await start();
  const refused = await (await import("supertest")).default(g.app).get(`/api/v1/auth/google/callback?state=${unverified.state}&code=c`).set("Cookie", unverified.cookie);
  assert.match(refused.headers.location, /error=google/);
  emailVerified = true;
  const flow = await start();
  const done = await (await import("supertest")).default(g.app).get(`/api/v1/auth/google/callback?state=${flow.state}&code=c`).set("Cookie", flow.cookie);
  assert.equal(done.headers.location, `${ORIGIN}/check`);
  assert.equal(createHash("sha256").update(verifierSeen).digest("base64url"), flow.challenge);
  const session = await g.api.post("/api/v1/auth/refresh").set("Cookie", cookieOf({ headers: { "set-cookie": (done.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("preflight_refresh")) } }));
  assert.equal(session.status, 200);
  assert.deepEqual({ ...session.body.data.user, id: undefined }, { id: undefined, email: victim.email, emailVerified: true, hasPassword: false, googleLinked: true });
  // The squatter's password and sessions are gone.
  assert.equal((await g.api.post("/api/v1/auth/login").send({ email: victim.email, password: victim.password })).status, 401);
  assert.equal((await g.api.get("/api/v1/auth/me", victim.token)).status, 401);
  // State is single use.
  const replay = await (await import("supertest")).default(g.app).get(`/api/v1/auth/google/callback?state=${flow.state}&code=c`).set("Cookie", flow.cookie);
  assert.match(replay.headers.location, /error=google/);
  await g.close();
});
