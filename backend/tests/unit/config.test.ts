// Ported from env.test.ts (characterization of env parsing), updated for the spec's settings:
// HOST may now be any IP (containers bind 0.0.0.0) and secrets are required in production.
import { test } from "vitest";
import assert from "node:assert/strict";
import { readSettings } from "../../src/config.js";

const KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY";
const ok = (over: Record<string, string> = {}) => readSettings({ ...over });
const throws = (over: Record<string, string>, field?: RegExp) => assert.throws(() => readSettings({ ...over }), field ?? /Invalid environment/);

test("defaults when nothing is set", () => {
  const env = ok();
  assert.equal(env.host, "127.0.0.1");
  assert.equal(env.port, 3000);
  assert.equal(env.mongoDb, "csv_preflight");
  assert.equal(env.mongoUri, "mongodb://127.0.0.1:27017/?replicaSet=rs0");
  assert.equal(env.env, "development");
  assert.equal(env.appOrigin, "http://127.0.0.1:3000");
  assert.equal(env.frontendOrigin, env.appOrigin);
});

test("the result is frozen and independent of the input object", () => {
  const input: Record<string, string> = { PORT: "4000" };
  const env = readSettings(input);
  assert.ok(Object.isFrozen(env));
  input.PORT = "9999";
  assert.equal(env.port, 4000);
});

test("port: integer 1..65535 only", () => {
  assert.equal(ok({ PORT: "1" }).port, 1);
  assert.equal(ok({ PORT: "65535" }).port, 65535);
  throws({ PORT: "0" });
  throws({ PORT: "65536" });
  throws({ PORT: "1.5" });
  throws({ PORT: "bad" });
});

test("host: an IP address or localhost", () => {
  assert.equal(ok({ HOST: "::1" }).host, "::1");
  assert.equal(ok({ HOST: "0.0.0.0" }).host, "0.0.0.0");
  assert.equal(ok({ HOST: "0.0.0.0" }).appOrigin, "http://127.0.0.1:3000");
  throws({ HOST: "example.com" });
  throws({ HOST: "not a host" });
});

test("mongoDb: csv_preflight with an optional suffix", () => {
  assert.equal(ok({ MONGO_DB: "csv_preflight_test_1" }).mongoDb, "csv_preflight_test_1");
  throws({ MONGO_DB: "personal" });
  throws({ MONGO_DB: "csv_preflight-x" });
});

test("mongoUri: mongodb:// or mongodb+srv:// with a host", () => {
  assert.equal(ok({ MONGO_URI: "mongodb+srv://cluster.example.net" }).mongoUri, "mongodb+srv://cluster.example.net");
  throws({ MONGO_URI: "invalid-synthetic" });
  throws({ MONGO_URI: "mongodb://" });
  throws({ MONGO_URI: "http://127.0.0.1" });
});

test("Google values are capped at 4096 characters and need both id and secret", () => {
  throws({ GOOGLE_CLIENT_ID: "x".repeat(4097) });
  assert.equal(ok({ GOOGLE_CLIENT_ID: "id" }).sheets, null);
  assert.deepEqual(ok({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" }).sheets, { clientId: "id", clientSecret: "s" });
  throws({ GOOGLE_LOGIN_ENABLED: "true" }, /GOOGLE_CLIENT_ID/);
  throws({ GMAIL_SEND_ENABLED: "true" }, /GMAIL_CLIENT_ID/);
});

test("unrelated keys are ignored and never echoed in errors", () => {
  assert.equal(ok({ SOMETHING_ELSE: "x" }).port, 3000);
  assert.throws(() => readSettings({ PORT: "secret-looking-value" }), (error: Error) => !error.message.includes("secret-looking-value") && /PORT/.test(error.message));
});

test("production requires secrets, an origin and SMTP; development generates temporary secrets with a warning", () => {
  throws({ NODE_ENV: "production" }, /JWT_SECRET, TOKEN_ENCRYPTION_KEY, APP_ORIGIN, SMTP_URL/);
  throws({ NODE_ENV: "production", SMTP_URL: "" }, /SMTP_URL/);
  const warnings: string[] = [];
  const dev = readSettings({ SMTP_URL: "" }, (message) => warnings.push(message));
  assert.equal(dev.email.smtpUrl, undefined);
  assert.equal(dev.jwtSecret.length, 32);
  assert.equal(dev.encryptionKey.length, 32);
  assert.equal(warnings.length, 2);
  const prod = ok({ NODE_ENV: "production", JWT_SECRET: "x".repeat(32), TOKEN_ENCRYPTION_KEY: KEY, APP_ORIGIN: "https://app.example.com", SMTP_URL: "smtps://u:p@smtp.example.com", LOG_LEVEL: "debug" });
  assert.equal(prod.logLevel, "info"); // debug is off in production
  assert.equal(prod.jwtIssuer, "https://app.example.com");
  throws({ JWT_SECRET: "short" });
  throws({ TOKEN_ENCRYPTION_KEY: "short" });
  throws({ GOOGLE_TEST_STUB_ORIGIN: "http://127.0.0.1:9" }, /GOOGLE_TEST_STUB_ORIGIN/);
});
