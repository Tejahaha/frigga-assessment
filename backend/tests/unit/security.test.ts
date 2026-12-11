// Password hashing, tokens, sealing, JWTs, the token bucket, shared schemas, log redaction and export safety.
import { test } from "vitest";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { decrypt, encrypt, hashPassword, signJwt, verifyJwt, verifyPassword } from "../../src/lib/crypto.js";
import { TokenBucket } from "../../src/middleware/rateLimit.js";
import { createLogger } from "../../src/lib/logger.js";
import { loginSchema, passwordSchema, signupSchema } from "../../../shared/schemas.js";
import { exportCSV, inspect } from "../../core/src/index.js";
import { isFormulaRisk } from "../../core/src/export.js";

test("scrypt hashes are salted, carry their cost and verify only the right password", async () => {
  const a = await hashPassword("correct horse battery", 1024);
  const b = await hashPassword("correct horse battery", 1024);
  assert.notEqual(a, b);
  assert.match(a, /^scrypt\$1024\$8\$1\$/);
  assert.equal(await verifyPassword("correct horse battery", a), true);
  assert.equal(await verifyPassword("correct horse batterY", a), false);
  assert.equal(await verifyPassword("anything", "not-a-hash"), false);
});

test("sealed values need the same key and context", () => {
  const key = Buffer.alloc(32, 7);
  const sealed = encrypt(key, "refresh-token", "google:gmail:u1");
  assert.equal(decrypt(key, sealed, "google:gmail:u1").toString(), "refresh-token");
  assert.throws(() => decrypt(key, sealed, "google:gmail:u2"));
  assert.throws(() => decrypt(Buffer.alloc(32, 8), sealed, "google:gmail:u1"));
});

test("JWT: HS256 only, issuer and expiry checked", () => {
  const secret = Buffer.alloc(32, 1), now = Date.now();
  const token = signJwt(secret, { sub: "u", ver: 2, iss: "https://a" }, 60_000, now);
  assert.equal(verifyJwt(secret, token, "https://a", now)?.ver, 2);
  assert.equal(verifyJwt(secret, token, "https://b", now), null);
  assert.equal(verifyJwt(secret, token, "https://a", now + 61_000), null);
  assert.equal(verifyJwt(Buffer.alloc(32, 2), token, "https://a", now), null);
  const [, payload, signature] = token.split(".");
  const hs512 = Buffer.from(JSON.stringify({ alg: "HS512", typ: "JWT" })).toString("base64url");
  assert.equal(verifyJwt(secret, `${hs512}.${payload}.${signature}`, "https://a", now), null);
});

test("token bucket: burst, then one per refill interval, with seconds to wait", () => {
  let now = 0;
  const bucket = new TokenBucket(5, 30_000, () => now);
  for (let i = 0; i < 5; i++) assert.equal(bucket.take("u"), 0);
  assert.equal(bucket.take("u"), 30);
  assert.equal(bucket.take("other"), 0);
  now += 15_000;
  assert.equal(bucket.take("u"), 15);
  now += 15_000;
  assert.equal(bucket.take("u"), 0);
  now += 10 * 30_000;
  for (let i = 0; i < 5; i++) assert.equal(bucket.take("u"), 0);
  assert.ok(bucket.take("u") > 0);
});

test("shared schemas: strict objects, normalised email, password rules", () => {
  assert.equal(signupSchema.parse({ email: " A@Example.TEST ", password: "correct horse battery" }).email, "a@example.test");
  assert.equal(signupSchema.safeParse({ email: "a@example.test", password: "correct horse battery", role: "admin" }).success, false);
  assert.equal(loginSchema.safeParse({ email: { $gt: "" }, password: "x" }).success, false);
  for (const weak of ["short", "1234567890", "Password123", "qwertyuiop"]) assert.equal(passwordSchema.safeParse(weak).success, false, weak);
  assert.equal(passwordSchema.safeParse("a perfectly fine passphrase").success, true);
});

test("log redaction removes credentials, contact details and CSV values by path", () => {
  const lines: string[] = [];
  const logger = createLogger({ env: "production", logLevel: "info" }, new Writable({ write(c, _e, done) { lines.push(String(c)); done(); } }));
  logger.info({
    req: { headers: { authorization: "Bearer abc.def.ghi", cookie: "preflight_refresh=xyz" } },
    body: { password: "hunter2hunter2", email: "a@b.test", cells: ["Zebediah"], rows: [["x"]] },
    grant: { refreshToken: "r-token", accessToken: "a-token" },
    profile: { phone: "+15551234567" },
  }, "test");
  const out = lines.join("");
  for (const secret of ["abc.def.ghi", "xyz", "hunter2hunter2", "a@b.test", "Zebediah", "r-token", "a-token", "+15551234567"])
    assert.equal(out.includes(secret), false, secret);
  assert.match(out, /\[redacted\]/);
});

test("formula-injection guard: the cleaned export never emits a cell that a spreadsheet would run", () => {
  const prefixes = ["=", "+", "-", "@", "\t", "\r", "=cmd|' /C calc'!A0", "+SUM(1)", "-1+1", "@SUM(A1)"];
  for (const prefix of prefixes) {
    const result = inspect(Buffer.from(`name,note\nAda,"${prefix.replace(/"/g, '""')}x"\nBob,plain\n`));
    if (result.exportStatus.allowed) {
      for (const line of exportCSV(result).split(/\r?\n/).slice(1))
        for (const cell of line.split(",")) assert.equal(isFormulaRisk(cell.replace(/^"|"$/g, "")), false, `${prefix} -> ${cell}`);
    } else {
      assert.ok(result.exportStatus.reasons.some((r) => r.code === "FORMULA_PREFIX"), prefix);
    }
  }
  assert.equal(isFormulaRisk("-12.5"), false);
  assert.equal(isFormulaRisk("+44 20 7946 0958"), false);
});
