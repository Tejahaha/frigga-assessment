// Characterization tests for server environment parsing. Written before the Zod
// swap so the new implementation must reproduce exactly these behaviours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readServerEnv } from "../src/lib/env.js";

const ok = (over: Record<string, string> = {}) => readServerEnv({ ...over });
const throws = (over: Record<string, string>) => assert.throws(() => readServerEnv({ ...over }), /Invalid environment/);

test("defaults when nothing is set", () => {
  const env = ok();
  assert.equal(env.host, "127.0.0.1");
  assert.equal(env.port, 3000);
  assert.equal(env.mongoDb, "csv_preflight");
  assert.equal(env.mongoUri, "mongodb://127.0.0.1:27017");
});

test("the result is frozen and values is an independent copy of the input", () => {
  const input: Record<string, string> = { PORT: "4000" };
  const env = readServerEnv(input);
  assert.ok(Object.isFrozen(env));
  input.PORT = "9999"; // mutating the caller's object must not change the parsed result
  assert.equal(env.port, 4000);
  assert.equal(env.values.PORT, "4000");
});

test("port: integer 1..65535 only", () => {
  assert.equal(ok({ PORT: "1" }).port, 1);
  assert.equal(ok({ PORT: "65535" }).port, 65535);
  throws({ PORT: "0" });
  throws({ PORT: "65536" });
  throws({ PORT: "-1" });
  throws({ PORT: "3000.5" });
  throws({ PORT: "abc" });
  throws({ PORT: "" });
});

test("host: only loopback 127.0.0.1 or ::1", () => {
  assert.equal(ok({ HOST: "::1" }).host, "::1");
  throws({ HOST: "0.0.0.0" });
  throws({ HOST: "localhost" });
  throws({ HOST: "192.168.0.1" });
});

test("mongoDb: csv_preflight optionally suffixed with [A-Za-z0-9_]", () => {
  assert.equal(ok({ MONGO_DB: "csv_preflight" }).mongoDb, "csv_preflight");
  assert.equal(ok({ MONGO_DB: "csv_preflight_test" }).mongoDb, "csv_preflight_test");
  assert.equal(ok({ MONGO_DB: "csv_preflight_ci_42" }).mongoDb, "csv_preflight_ci_42");
  throws({ MONGO_DB: "other" });
  throws({ MONGO_DB: "csv_preflight-test" });
  throws({ MONGO_DB: "csv_preflightX" });
});

test("mongoUri: must start with mongodb:// or mongodb+srv://", () => {
  assert.equal(ok({ MONGO_URI: "mongodb+srv://host" }).mongoUri, "mongodb+srv://host");
  throws({ MONGO_URI: "http://host" });
  throws({ MONGO_URI: "mongo://host" });
});

test("GOOGLE_* secrets over 4096 chars are rejected", () => {
  assert.doesNotThrow(() => ok({ GOOGLE_CLIENT_ID: "x".repeat(4096) }));
  throws({ GOOGLE_CLIENT_ID: "x".repeat(4097) });
  throws({ GOOGLE_CLIENT_SECRET: "x".repeat(4097) });
  throws({ GOOGLE_REDIRECT_URI: "x".repeat(4097) });
});

test("extra env keys are preserved in values for downstream readers", () => {
  const env = ok({ GMAIL_SEND_ENABLED: "true", GOOGLE_CLIENT_ID: "abc" });
  assert.equal(env.values.GMAIL_SEND_ENABLED, "true");
  assert.equal(env.values.GOOGLE_CLIENT_ID, "abc");
});
