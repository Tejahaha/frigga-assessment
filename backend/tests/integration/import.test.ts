// Ported from import.test.ts (node:test). Google Sheets import and Gmail sending through the real app,
// with Google replaced by a recording stub fetch. Imports now run as jobs; retries use Idempotency-Key.
import { test, afterAll } from "vitest";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import request from "supertest";
import { parse } from "csv-parse/sync";
import { SHEETS_SCOPE } from "../../src/modules/sheets/service.js";
import { contract } from "../contract.js";
import { testApp, waitForJob, type TestApp } from "./helpers.js";

const demo = readFileSync("backend/fixtures/demo.csv");
const demoRecords: string[][] = parse(demo, { relax_column_count: true });
const stubEndpoints = {
  authUrl: "https://stub.test/auth", tokenUrl: "https://stub.test/token", userinfoUrl: "https://stub.test/profile",
  revokeUrl: "https://stub.test/revoke", sheetsUrl: "https://stub.test/sheets", gmailSendUrl: "https://stub.test/send",
};
const opened: TestApp[] = [];
afterAll(async () => {
  for (const app of opened) await app.close();
});
async function open(options: Parameters<typeof testApp>[0]) {
  const app = await testApp(options);
  opened.push(app);
  return app;
}

/** Runs one OAuth popup round trip for the signed-in user. */
async function connect(t: TestApp, token: string, kind: "google" | "gmail", query = "code=stub") {
  const started = await t.api.post(`/api/v1/${kind}/authorize`, token);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const cookie = String(started.headers["set-cookie"]).split(";")[0];
  assert.match(String(started.headers["set-cookie"]), /HttpOnly/);
  const params = new URL(started.body.data.url).searchParams;
  const state = params.get("state");
  const callback = await request(t.app).get(`/api/v1/${kind}/callback?state=${state}&${query}`).set("Cookie", cookie);
  return { params, state, cookie, callback, text: callback.text };
}

test("Gmail uses separate consent, protects the stored grant, sends once and disconnects", async () => {
  let sends = 0, revoked = 0, lastMessage = "";
  let plan: "network" | "refused" | "success" = "success";
  const t = await open({
    env: { GMAIL_SEND_ENABLED: "true", GMAIL_CLIENT_ID: "gmail-test-client", GMAIL_CLIENT_SECRET: "fake-client-secret" },
    settings: { google: stubEndpoints },
    rateLimits: { email: { burst: 10, refillMs: 600_000 } },
    fetch: (async (url: string, init?: RequestInit) => {
      if (url === stubEndpoints.tokenUrl) return Response.json({ access_token: "fake-access", refresh_token: "fake-refresh", scope: "openid email https://www.googleapis.com/auth/gmail.send" });
      if (url === stubEndpoints.userinfoUrl) return Response.json({ email: "sender@example.test", email_verified: true });
      if (url === stubEndpoints.revokeUrl) {
        assert.match(String(init?.body), /fake-refresh/);
        revoked++;
        return new Response(null, { status: 200 });
      }
      assert.equal(url, stubEndpoints.gmailSendUrl);
      sends++;
      lastMessage = Buffer.from(JSON.parse(String(init?.body)).raw, "base64url").toString();
      if (plan === "network") throw new Error("socket closed");
      if (plan === "refused") return Response.json({}, { status: 400 });
      return Response.json({ id: "fake-id" });
    }) as typeof fetch,
  });
  const u = await t.user();
  const canceled = await connect(t, u.token, "gmail", "error=access_denied");
  assert.equal(canceled.params.get("access_type"), "offline");
  assert.equal(canceled.params.get("scope"), "openid email https://www.googleapis.com/auth/gmail.send");
  assert.match(canceled.text, /postMessage\("canceled"\)/);
  assert.match((await connect(t, u.token, "gmail")).text, /postMessage\("connected"\)/);
  const status = await t.api.get("/api/v1/gmail/status", u.token);
  contract("GmailStatus", status.body.data);
  assert.deepEqual(status.body.data, { enabled: true, sender: "sender@example.test" });
  const [stored] = await t.db.models.GoogleConnection.find({ userId: u.id, purpose: "gmail" }).lean();
  assert.doesNotMatch(JSON.stringify(stored), /fake-refresh|sender@example/);
  const draft = { sender: "sender@example.test", to: "recipient@example.test", subject: "Edited subject", body: "Edited private message" };
  const send = (patch: object = {}, key = "00000000-0000-4000-8000-000000000001", origin = "http://127.0.0.1:3000") =>
    request(t.app).post("/api/v1/gmail/send").set("Authorization", `Bearer ${u.token}`).set("Origin", origin).set("Idempotency-Key", key).send({ ...draft, ...patch });
  assert.equal((await send({}, undefined, "http://evil.test")).status, 403);
  assert.equal((await send({ to: "recipient@example.test\r\nBcc: evil@example.test" })).status, 400);
  assert.equal((await send({ subject: "subject\nBcc: evil@example.test" })).status, 400);
  assert.equal((await send({ bcc: "evil@example.test" })).status, 400);
  assert.equal((await send({ body: "x".repeat(8001) })).status, 400);
  assert.equal(sends, 0);
  const sent = await send();
  contract("GmailReceipt", sent.body.data);
  assert.equal(sent.body.data.messageId, "fake-id");
  assert.match(lastMessage, /To: <recipient@example.test>/);
  assert.ok(lastMessage.includes(Buffer.from(draft.body).toString("base64")));
  assert.ok(lastMessage.includes(Buffer.from(draft.subject).toString("base64")));
  assert.equal((await send()).status, 200);
  assert.equal(sends, 1);
  assert.equal((await send({ body: "different" })).status, 409);
  plan = "refused";
  assert.equal((await send({}, randomUUID())).body.error.code, "NOT_SENT");
  plan = "network";
  const unknownKey = randomUUID();
  assert.equal((await send({}, unknownKey)).body.error.code, "DELIVERY_UNKNOWN");
  assert.equal((await send({}, unknownKey)).body.error.code, "DELIVERY_UNKNOWN");
  assert.equal(sends, 3);
  plan = "success";
  for (let i = 0; i < 7; i++) assert.equal((await send({}, randomUUID())).status, 200);
  const limited = await send({}, randomUUID());
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers["retry-after"]) > 0);
  assert.equal(sends, 10);
  const closed = await t.api.post("/api/v1/gmail/disconnect", u.token);
  contract("GmailDisconnect", closed.body.data);
  assert.deepEqual(closed.body.data, { disconnected: true, revoked: true });
  assert.equal(revoked, 1);
  assert.equal(await t.db.models.GoogleConnection.countDocuments({ userId: u.id }), 0);
  assert.equal((await t.api.get("/api/v1/gmail/status", u.token)).body.data.sender, null);
  assert.equal((await send({}, randomUUID())).status, 401);
  assert.doesNotMatch(t.logs(), /fake-access|fake-refresh|Edited private message|recipient@example/);
});

test("Gmail sending is disabled until credentials are explicitly configured", async () => {
  const t = await open({});
  const u = await t.user();
  const status = await t.api.get("/api/v1/gmail/status", u.token);
  assert.deepEqual(status.body.data, { enabled: false, sender: null });
  assert.equal((await t.api.post("/api/v1/gmail/send", u.token).send({})).status, 503);
});

type Call = { url: string; method: string; body: string; auth?: string };
function stubGoogle() {
  const calls: Call[] = [];
  const plan = { failWrites: 0, writeStatus: 500, shortWrite: false, delayMs: 0 };
  const fetchStub = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const body = typeof init.body === "string" ? init.body : String(init.body ?? "");
    const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
    calls.push({ url, method: init.method ?? "GET", body, auth });
    const reply = (status: number, value: object) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    if (plan.delayMs) await new Promise((r) => setTimeout(r, plan.delayMs));
    if (url === stubEndpoints.tokenUrl) return reply(200, { access_token: "secret-token-123", expires_in: 3600, scope: SHEETS_SCOPE, token_type: "Bearer" });
    if (url === "https://stub.test/sheets/v4/spreadsheets") {
      const id = `sheet${calls.filter((c) => c.url.endsWith("/v4/spreadsheets")).length}`;
      return reply(200, { spreadsheetId: id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit` });
    }
    if (url.startsWith("https://stub.test/sheets/v4/spreadsheets/")) {
      if (plan.failWrites > 0) {
        plan.failWrites--;
        return reply(plan.writeStatus, { error: { message: "synthetic" } });
      }
      const rows = JSON.parse(body).values.length;
      return reply(200, { updatedRows: plan.shortWrite ? rows - 1 : rows, updatedRange: `Data!A1:C${rows}` });
    }
    return reply(404, {});
  }) as typeof fetch;
  return { calls, plan, fetchStub };
}
const creates = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.url.endsWith("/v4/spreadsheets"));
const writes = (calls: Call[]) => calls.filter((c) => c.method === "PUT");
const sheetsEnv = { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret-xyz" };

async function sheetsApp() {
  const stub = stubGoogle();
  const t = await open({ env: sheetsEnv, settings: { google: stubEndpoints }, fetch: stub.fetchStub });
  const u = await t.user();
  return { ...stub, t, u };
}
function importRequest(t: TestApp, token: string, file: Buffer, source: string, expectedRows: number, key: string = randomUUID()) {
  return t.api.post("/api/v1/imports", token).set("Idempotency-Key", key)
    .field("source", source).field("expectedRows", String(expectedRows)).attach("file", file, "synthetic.csv");
}
/** Queues an import and waits for the job; returns the HTTP answer and the finished job. */
async function runImport(t: TestApp, token: string, ...args: [Buffer, string, number, string?]) {
  const queued = await importRequest(t, token, ...args);
  if (queued.status !== 202) return { queued, job: null };
  return { queued, job: await waitForJob(t, queued.body.data.jobId, token) };
}

test("missing Google configuration: import refused, nothing else affected", async () => {
  const t = await open({});
  const u = await t.user();
  assert.deepEqual((await t.api.get("/api/v1/google/status", u.token)).body.data, { configured: false, connected: false });
  const r = await importRequest(t, u.token, demo, "cleaned", 97);
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, "GOOGLE_NOT_CONFIGURED");
  assert.equal((await t.api.post("/api/v1/google/authorize", u.token)).status, 503);
});

test("OAuth: drive.file scope, PKCE, state check, cancel, token kept server-side", async () => {
  const { calls, t, u } = await sheetsApp();
  assert.equal((await importRequest(t, u.token, demo, "cleaned", 97)).status, 401);
  const started = await t.api.post("/api/v1/google/authorize", u.token);
  const location = new URL(started.body.data.url);
  assert.equal(location.origin + location.pathname, "https://stub.test/auth");
  assert.equal(location.searchParams.get("scope"), SHEETS_SCOPE);
  assert.equal(location.searchParams.get("client_id"), "client-id");
  assert.equal(location.searchParams.get("code_challenge_method"), "S256");
  assert.equal(location.searchParams.has("client_secret"), false);
  const cookie = String(started.headers["set-cookie"]).split(";")[0];
  const callback = (query: string, withCookie = cookie) => request(t.app).get(`/api/v1/google/callback?${query}`).set("Cookie", withCookie);
  // Wrong state, or the right state from another browser: rejected without calling the token endpoint.
  assert.match((await callback("state=forged&code=abc")).text, /postMessage\("failed"\)/);
  const second = await connect(t, u.token, "google", "error=access_denied");
  assert.match(second.text, /postMessage\("canceled"\)/);
  assert.equal(calls.length, 0);
  assert.equal((await t.api.get("/api/v1/google/status", u.token)).body.data.connected, false);
  const unbound = await t.api.post("/api/v1/google/authorize", u.token);
  const unboundState = new URL(unbound.body.data.url).searchParams.get("state");
  assert.match((await callback(`state=${unboundState}&code=abc`, "preflight_oauth=someone-else")).text, /postMessage\("failed"\)/);
  assert.equal(calls.length, 0);
  const ok = await connect(t, u.token, "google", "code=auth-code-1");
  assert.match(ok.text, /postMessage\("connected"\)/);
  assert.match(String(ok.callback.headers["content-security-policy"]), /nonce-/);
  assert.equal(calls.length, 1);
  assert.match(calls[0].body, /client_secret=client-secret-xyz/);
  assert.match(calls[0].body, /code=auth-code-1/);
  assert.match(calls[0].body, /code_verifier=/);
  // State is single-use.
  assert.match((await request(t.app).get(`/api/v1/google/callback?state=${ok.state}&code=auth-code-1`).set("Cookie", ok.cookie)).text, /postMessage\("failed"\)/);
  const status = await t.api.get("/api/v1/google/status", u.token);
  assert.deepEqual(status.body.data, { configured: true, connected: true });
  for (const r of [ok.callback, status]) assert.equal(JSON.stringify(r.headers).includes("secret-token-123") || r.text.includes("secret-token-123"), false);
  assert.equal(t.logs().includes("secret-token-123"), false);
  assert.equal(t.logs().includes("auth-code-1"), false);
  assert.doesNotMatch(JSON.stringify(await t.db.models.GoogleConnection.find().lean()), /secret-token-123/);
});

test("OAuth binding cookie is httpOnly, Lax (it must survive the Google redirect) and scoped to the API", async () => {
  const { t, u } = await sheetsApp();
  const cookie = String((await t.api.post("/api/v1/google/authorize", u.token)).headers["set-cookie"]);
  assert.match(cookie, /preflight_oauth=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\/api\/v1/);
});

test("cleaned import writes number-like cells as raw strings", async () => {
  const { calls, t, u } = await sheetsApp();
  await connect(t, u.token, "google");
  const file = Buffer.from("name,email,department\n00123,a@b.test,1e5\n12.50,b@b.test,TRUE\n");
  const { job } = await runImport(t, u.token, file, "cleaned", 2);
  assert.equal(job.status, "succeeded");
  const [write] = writes(calls);
  assert.match(write.url, /valueInputOption=RAW$/);
  assert.deepEqual(JSON.parse(write.body).values, [["name", "email", "department"], ["00123", "a@b.test", "1e5"], ["12.50", "b@b.test", "TRUE"]]);
});

test("column settings travel with the import and are bound to its key", async () => {
  const { calls, t, u } = await sheetsApp();
  await connect(t, u.token, "google");
  const file = Buffer.from("id,email\n1,a@b.test\n2,a@b.test\n");
  const send = (rows: number, key: string, overrides?: string) => {
    const r = importRequest(t, u.token, file, "cleaned", rows, key);
    return overrides ? r.field("overrides", overrides) : r;
  };
  const unique = '[{"position":2,"unique":true}]';
  const key = randomUUID();
  const first = await send(1, key, unique);
  assert.equal(first.status, 202);
  await waitForJob(t, first.body.data.jobId, u.token);
  assert.equal(JSON.parse(writes(calls)[0].body).values.length, 2);
  // Without the setting the same file yields two rows, so the confirmed count no longer matches.
  assert.equal((await send(1, randomUUID())).body.error.code, "ROWS_CHANGED");
  // Same key, other settings: refused rather than reported as done.
  assert.equal((await send(1, key, '[{"position":1,"unique":true},{"position":2,"unique":true}]')).body.error.code, "IDEMPOTENCY_KEY_REUSED");
});

test("Sheets validates the hash before provider calls and binds retries to exact values", async () => {
  const { calls, t, u } = await sheetsApp();
  await connect(t, u.token, "google");
  calls.length = 0;
  const file = Buffer.from("id,price,quantity\n001,0.1,3\n");
  const operations = '[{"kind":"multiply","left":2,"right":3,"name":"total"}]';
  const values = [["id", "price", "quantity", "total"], ["001", "0.1", "3", "0.3"]];
  const hash = createHash("sha256").update(JSON.stringify(values)).digest("hex");
  const key = randomUUID();
  const send = (input: Buffer, datasetHash?: string, k = key) => {
    const req = importRequest(t, u.token, input, "cleaned", 1, k).field("operations", operations);
    return datasetHash ? req.field("datasetHash", datasetHash) : req;
  };
  const mismatch = await send(file, "0".repeat(64), randomUUID());
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.body.error.code, "DATASET_CHANGED");
  assert.equal(creates(calls).length, 0);
  const queued = await send(file, hash);
  assert.equal(queued.status, 202);
  assert.equal((await waitForJob(t, queued.body.data.jobId, u.token)).status, "succeeded");
  assert.deepEqual(JSON.parse(writes(calls)[0].body).values, values);
  const replay = await send(file, hash);
  assert.equal(replay.status, 202);
  assert.equal(replay.body.data.jobId, queued.body.data.jobId);
  const changed = await send(Buffer.from("id,price,quantity\n001,0.2,3\n"), hash);
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(creates(calls).length, 1);
});

test("imports: exact rows, RAW values, no partial success, no duplicate spreadsheets", async () => {
  const { calls, plan, t, u } = await sheetsApp();
  await connect(t, u.token, "google");
  calls.length = 0;
  // Cleaned: header + the 97 passing rows, same order as the clean download.
  const cleaned = await runImport(t, u.token, demo, "cleaned", 97);
  assert.equal(cleaned.queued.status, 202, JSON.stringify(cleaned.queued.body));
  assert.deepEqual(cleaned.job.result, { spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet1/edit", rows: 97, source: "cleaned" });
  assert.equal(creates(calls).length, 1);
  const create = JSON.parse(creates(calls)[0].body);
  assert.deepEqual(create.sheets[0].properties.gridProperties, { rowCount: 98, columnCount: 6 });
  assert.equal(writes(calls).length, 1);
  const [write] = writes(calls);
  assert.match(write.url, /\/v4\/spreadsheets\/sheet1\/values\/Data!A1\?valueInputOption=RAW$/);
  assert.equal(write.auth, "Bearer secret-token-123");
  const sentCleaned = JSON.parse(write.body).values;
  assert.equal(sentCleaned.length, 98);
  assert.deepEqual(sentCleaned, demoRecords.slice(0, 98));

  // Original: every record, including the three flagged ones, as parsed.
  calls.length = 0;
  const original = await runImport(t, u.token, demo, "original", 100);
  assert.equal(original.job.status, "succeeded");
  const sentOriginal = JSON.parse(writes(calls)[0].body).values;
  assert.equal(sentOriginal.length, 101);
  assert.deepEqual(sentOriginal, demoRecords);
  assert.deepEqual(sentOriginal.slice(98), [
    ["000098", "Notebook", "buyer18@example.test", "3", "3.20"],
    ["000099", "Cable", "missing-at", "4", "7.00", "2026-11-15"],
    demoRecords[1],
  ]);

  // Cell text is sent as-is: leading zeros, formulas, whitespace and quoting survive as strings.
  calls.length = 0;
  const tricky = Buffer.from('name,email,department\n00123,"=1+1",\'@x\n"a, ""b""",+1,  -2 \n');
  assert.equal((await runImport(t, u.token, tricky, "original", 2)).job.status, "succeeded");
  assert.deepEqual(JSON.parse(writes(calls)[0].body).values, [["name", "email", "department"], ["00123", "=1+1", "'@x"], ['a, "b"', "+1", "  -2 "]]);

  // Mismatched count, unparseable original, zero passing rows: refused before any Google call.
  calls.length = 0;
  for (const [file, source, rows, status, code] of [
    [demo, "cleaned", 100, 409, "ROWS_CHANGED"],
    [demo, "original", 97, 409, "ROWS_CHANGED"],
    [readFileSync("backend/fixtures/malformed.csv"), "original", 1, 422, "ORIGINAL_UNAVAILABLE"],
    [Buffer.from([0xff, 0xfe]), "original", 1, 422, "ORIGINAL_UNAVAILABLE"],
    [Buffer.from("name,email,department\n,bad,D\n"), "cleaned", 0, 422, "CLEANED_UNAVAILABLE"],
    [readFileSync("backend/fixtures/export-blocked.csv"), "cleaned", 1, 422, "CLEANED_UNAVAILABLE"],
    [demo, "everything", 100, 400, "VALIDATION"],
  ] as const) {
    const r = await importRequest(t, u.token, file, source, rows);
    assert.equal(r.status, status, code);
    assert.equal(r.body.error.code, code);
  }
  assert.equal(calls.length, 0);

  // A write fails once; the job's backoff retry writes into the SAME spreadsheet.
  calls.length = 0;
  plan.failWrites = 1;
  const retried = await runImport(t, u.token, demo, "cleaned", 97);
  assert.equal(retried.job.status, "succeeded");
  assert.equal(retried.job.attempts, 2);
  assert.equal(creates(calls).length, 1);
  assert.equal(new Set(writes(calls).map((c) => c.url.split("/values")[0])).size, 1);

  // Writes keep failing: the job fails after 3 attempts with spreadsheetCreated; a user retry reuses the spreadsheet.
  calls.length = 0;
  plan.failWrites = 3;
  const failed = await runImport(t, u.token, demo, "cleaned", 97);
  assert.equal(failed.job.status, "failed");
  assert.equal(failed.job.attempts, 3);
  assert.equal(failed.job.error.code, "GOOGLE_WRITE_FAILED");
  assert.deepEqual(failed.job.error.details, { spreadsheetCreated: true });
  const again = await t.api.post(`/api/v1/jobs/${failed.job.id}/retry`, u.token);
  assert.equal(again.status, 202);
  assert.equal((await waitForJob(t, failed.job.id, u.token)).status, "succeeded");
  assert.equal(creates(calls).length, 1);
  // Repeating a finished import returns it; nothing new is created or written.
  const before = calls.length;
  const key = randomUUID();
  const done = await runImport(t, u.token, demo, "cleaned", 97, key);
  const repeat = await importRequest(t, u.token, demo, "cleaned", 97, key);
  assert.equal(repeat.body.data.jobId, done.queued.body.data.jobId);
  assert.equal(calls.length, before + 2);
  // Same key, different source: refused.
  assert.equal((await importRequest(t, u.token, demo, "original", 100, key)).status, 409);

  // Google acknowledges fewer rows than sent: no success.
  calls.length = 0;
  plan.shortWrite = true;
  const short = await runImport(t, u.token, demo, "cleaned", 97);
  assert.equal(short.job.status, "failed");
  assert.equal(short.job.error.code, "GOOGLE_WRITE_FAILED");
  plan.shortWrite = false;

  // Double click: two simultaneous requests with one key queue one job and create one spreadsheet.
  calls.length = 0;
  const doubleKey = randomUUID();
  const [a, b] = await Promise.all([
    importRequest(t, u.token, demo, "cleaned", 97, doubleKey),
    importRequest(t, u.token, demo, "cleaned", 97, doubleKey),
  ]);
  assert.ok([a.status, b.status].includes(202));
  assert.ok([a.status, b.status].every((s) => s === 202 || s === 409));
  await waitForJob(t, (a.status === 202 ? a : b).body.data.jobId, u.token);
  assert.equal(creates(calls).length, 1);

  // Token rejected by Google mid-import: sign-in required again, spreadsheet ID kept for the retry.
  calls.length = 0;
  plan.failWrites = 1;
  plan.writeStatus = 401;
  const expired = await runImport(t, u.token, demo, "cleaned", 97);
  assert.equal(expired.job.status, "failed");
  assert.equal(expired.job.attempts, 1);
  assert.equal(expired.job.error.code, "GOOGLE_AUTH_REQUIRED");
  assert.deepEqual(expired.job.error.details, { spreadsheetCreated: true });
  assert.equal((await t.api.get("/api/v1/google/status", u.token)).body.data.connected, false);
  await connect(t, u.token, "google", "code=c2");
  await t.api.post(`/api/v1/jobs/${expired.job.id}/retry`, u.token).expect(202);
  assert.equal((await waitForJob(t, expired.job.id, u.token)).status, "succeeded");
  assert.equal(creates(calls).length, 1);

  // Ids and timestamps are random hex and digits; drop them so short numeric cells cannot match by chance.
  const logged = t.logs().replace(/"(requestId|reqId|jobId|userId|time|durationMs)":"?[^",}]*"?/g, "");
  assert.equal(logged.includes("secret-token-123"), false);
  for (const cell of demoRecords.flat()) if (cell.trim().length > 3) assert.equal(logged.includes(cell), false, `${cell} in ${logged.split("\n").find((l) => l.includes(cell))}`);
  // No row values in Mongo either: payloads live in sealed temp files that are removed after success.
  const jobs = JSON.stringify(await t.db.models.Job.find().lean());
  for (const cell of demoRecords.flat()) if (cell.trim().length > 5) assert.equal(jobs.includes(cell), false, cell);
});
