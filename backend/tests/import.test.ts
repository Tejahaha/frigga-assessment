// Google Sheets import through the real Express app, with Google replaced by a
// recording stub fetch. Proves the request path, not a live Google account.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync } from "node:fs";
import path from "node:path";
import request from "supertest";
import { parse } from "csv-parse/sync";
import { createApp } from "../src/app.js";
import { Repository } from "../src/repository.js";
import { SCOPE, type GoogleConfig } from "../src/google.js";
import { contract } from "./contract.js";
import { gmailConfigFromEnv, type GmailConfig } from "../src/gmail.js";

const demo = readFileSync("backend/fixtures/demo.csv");
const demoRecords: string[][] = parse(demo, { relax_column_count: true });
// Never connected: import routes do not touch Mongo.
const repo = new Repository("mongodb://127.0.0.1:1", "csv_preflight_test_import");

test("Gmail uses separate consent, protects the stored grant, sends once and disconnects", async () => {
  const origin = "http://127.0.0.1:3000";
  const logs: unknown[] = [];
  const directory = mkdtempSync(path.resolve(".runtime/gmail-test-"));
  const config: GmailConfig = {
    origin, clientId: "gmail-test-client", clientSecret: "fake-client-secret",
    key: Buffer.alloc(32, 17), tokenDirectory: directory,
    authorizeUrl: "https://stub.test/auth", tokenUrl: "https://stub.test/token",
    profileUrl: "https://stub.test/profile", sendUrl: "https://stub.test/send", revokeUrl: "https://stub.test/revoke",
    fetch: async (url, init) => {
      if (url === config.tokenUrl) {
        return Response.json({ access_token: "fake-access", refresh_token: "fake-refresh", scope: "openid email https://www.googleapis.com/auth/gmail.send" });
      }
      if (url === config.profileUrl) return Response.json({ email: "sender@example.test", email_verified: true });
      if (url === config.revokeUrl) {
        assert.match(String(init?.body), /fake-refresh/);
        revoked++;
        return new Response(null, { status: 200 });
      }
      assert.equal(url, config.sendUrl);
      sends++;
      const raw = JSON.parse(String(init?.body)).raw;
      lastMessage = Buffer.from(raw, "base64url").toString();
      if (plan === "network") throw new Error("socket closed");
      if (plan === "refused") return Response.json({}, { status: 400 });
      return Response.json({ id: "fake-id" });
    },
  };
  let sends = 0, revoked = 0, lastMessage = "";
  let plan: "network" | "refused" | "success" = "success";
  const app = createApp(repo, (entry) => logs.push(entry), null, config);
  const agent = request.agent(app);
  const begin = async () => {
    const started = await agent.get("/api/gmail/start");
    assert.equal(started.status, 302);
    assert.match(started.headers["set-cookie"][0], /HttpOnly/);
    const params = new URL(started.headers.location).searchParams;
    assert.equal(params.get("access_type"), "offline");
    assert.equal(params.get("scope"), "openid email https://www.googleapis.com/auth/gmail.send");
    return params.get("state");
  };
  const canceled = await begin();
  assert.match((await agent.get(`/api/gmail/callback?state=${canceled}&error=access_denied`)).text, /postMessage\("canceled"\)/);
  const state = await begin();
  assert.match((await agent.get(`/api/gmail/callback?state=${state}&code=stub`)).text, /postMessage\("connected"\)/);
  const status = await agent.get("/api/gmail/status");
  contract("GmailStatus", status.body);
  assert.deepEqual(status.body, { enabled: true, sender: "sender@example.test" });
  assert.equal(readdirSync(directory).length, 1);
  const [stored] = readdirSync(directory);
  assert.match(stored, /^[0-9a-f]{64}\.json$/);
  assert.doesNotMatch(readFileSync(path.join(directory, stored), "utf8"), /fake-refresh|sender@example/);
  const draft = { sender: "sender@example.test", to: "recipient@example.test", subject: "Edited subject", body: "Edited private message", requestKey: "test-send-01" };
  const send = (patch: object = {}, requestOrigin = origin) => agent.post("/api/gmail/send").set("Origin", requestOrigin).send({ ...draft, ...patch });
  assert.equal((await send({}, "http://evil.test")).status, 403);
  assert.equal((await send({ to: "recipient@example.test\r\nBcc: evil@example.test" })).status, 400);
  assert.equal((await send({ subject: "subject\nBcc: evil@example.test" })).status, 400);
  assert.equal((await send({ bcc: "evil@example.test" })).status, 400);
  assert.equal((await send({ body: "x".repeat(8001) })).status, 400);
  assert.equal(sends, 0);
  const sent = await send();
  contract("GmailReceipt", sent.body);
  assert.equal(sent.body.messageId, "fake-id");
  assert.match(lastMessage, /To: <recipient@example.test>/);
  assert.ok(lastMessage.includes(Buffer.from(draft.body).toString("base64")));
  assert.ok(lastMessage.includes(Buffer.from(draft.subject).toString("base64")));
  assert.equal((await send()).status, 200);
  assert.equal(sends, 1);
  assert.equal((await send({ body: "different" })).status, 409);
  plan = "refused";
  assert.equal((await send({ requestKey: "test-declined" })).body.error.code, "NOT_SENT");
  plan = "network";
  assert.equal((await send({ requestKey: "test-unknown" })).body.error.code, "DELIVERY_UNKNOWN");
  assert.equal((await send({ requestKey: "test-unknown" })).body.error.code, "DELIVERY_UNKNOWN");
  assert.equal(sends, 3);
  plan = "success";
  for (let i = 0; i < 7; i++)
    assert.equal((await send({ requestKey: `test-batch-${i}` })).status, 200);
  assert.equal((await send({ requestKey: "test-limited" })).status, 429);
  assert.equal(sends, 10);
  const closed = await agent.post("/api/gmail/disconnect").set("Origin", origin);
  contract("GmailDisconnect", closed.body);
  assert.deepEqual(closed.body, { disconnected: true, revoked: true });
  assert.equal(revoked, 1);
  assert.deepEqual(readdirSync(directory), []);
  assert.equal((await agent.get("/api/gmail/status")).body.sender, null);
  assert.equal((await send()).status, 401);
  assert.doesNotMatch(JSON.stringify(logs), /fake-access|fake-refresh|Edited private message|recipient@example/);
});

test("Gmail sending is disabled until credentials are explicitly configured", async () => {
  assert.equal(gmailConfigFromEnv({}, "127.0.0.1", 3000), null);
  assert.equal(gmailConfigFromEnv({ GMAIL_SEND_ENABLED: "true", GMAIL_TOKEN_KEY: "bad" }, "127.0.0.1", 3000), null);
  const app = createApp(repo);
  const status = await request(app).get("/api/gmail/status");
  assert.deepEqual(status.body, { enabled: false, sender: null });
  assert.equal((await request(app).post("/api/gmail/send")).status, 503);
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
    const reply = (status: number, value: object) =>
      new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    if (plan.delayMs) await new Promise((r) => setTimeout(r, plan.delayMs));
    if (url === "https://stub.test/token")
      return reply(200, { access_token: "secret-token-123", expires_in: 3600, scope: SCOPE, token_type: "Bearer" });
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
  const config: GoogleConfig = {
    clientId: "client-id",
    clientSecret: "client-secret-xyz",
    redirectUri: "http://127.0.0.1:3000/api/google/callback",
    authUrl: "https://stub.test/auth",
    tokenUrl: "https://stub.test/token",
    sheetsUrl: "https://stub.test/sheets",
    fetch: fetchStub,
  };
  return { calls, plan, config };
}

const creates = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.url.endsWith("/v4/spreadsheets"));
const writes = (calls: Call[]) => calls.filter((c) => c.method === "PUT");

async function connect(agent: ReturnType<typeof request.agent>) {
  const start = await agent.get("/api/google/start");
  assert.equal(start.status, 302);
  const location = new URL(start.headers.location);
  const state = location.searchParams.get("state")!;
  return { location, state, callback: (query: string) => agent.get(`/api/google/callback?state=${state}&${query}`) };
}

function importRequest(agent: ReturnType<typeof request.agent>, file: Buffer, source: string, expectedRows: number, requestKey: string) {
  return agent
    .post("/api/imports")
    .field("source", source)
    .field("expectedRows", String(expectedRows))
    .field("requestKey", requestKey)
    .attach("file", file, "synthetic.csv");
}

test("missing Google configuration: import refused, nothing else affected", async () => {
  const app = createApp(repo, () => {}, null);
  const status = await request(app).get("/api/google/status");
  assert.deepEqual(status.body, { configured: false, connected: false });
  const r = await importRequest(request.agent(app), demo, "cleaned", 97, "key-00000001");
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, "GOOGLE_NOT_CONFIGURED");
  assert.equal((await request(app).get("/api/google/start")).status, 503);
});

test("OAuth: drive.file scope, state check, cancel, token kept server-side", async () => {
  const { calls, config } = stubGoogle();
  const logs: object[] = [];
  const app = createApp(repo, (e) => logs.push(e), config);
  const agent = request.agent(app);

  assert.equal((await importRequest(agent, demo, "cleaned", 97, "key-00000001")).status, 401);

  const first = await connect(agent);
  assert.equal(first.location.origin + first.location.pathname, "https://stub.test/auth");
  assert.equal(first.location.searchParams.get("scope"), SCOPE);
  assert.equal(first.location.searchParams.get("client_id"), "client-id");
  assert.equal(first.location.searchParams.has("client_secret"), false);

  // Wrong state: rejected without calling the token endpoint.
  const forged = await agent.get("/api/google/callback?state=forged&code=abc");
  assert.match(forged.text, /postMessage\("failed"\)/);
  // Consent canceled.
  const canceled = await first.callback("error=access_denied");
  assert.match(canceled.text, /postMessage\("canceled"\)/);
  assert.equal(calls.length, 0);
  assert.equal((await agent.get("/api/google/status")).body.connected, false);

  const second = await connect(agent);
  const ok = await second.callback("code=auth-code-1");
  assert.match(ok.text, /postMessage\("connected"\)/);
  assert.equal(calls.length, 1);
  assert.match(calls[0].body, /client_secret=client-secret-xyz/);
  assert.match(calls[0].body, /code=auth-code-1/);
  // State is single-use.
  assert.match((await second.callback("code=auth-code-1")).text, /postMessage\("failed"\)/);
  const status = await agent.get("/api/google/status");
  assert.deepEqual(status.body, { configured: true, connected: true });
  for (const r of [ok, status]) assert.equal(JSON.stringify(r.headers).includes("secret-token-123") || r.text.includes("secret-token-123"), false);
  assert.equal(JSON.stringify(logs).includes("secret-token-123"), false);
  assert.equal(JSON.stringify(logs).includes("auth-code-1"), false);
});

test("session cookie is httpOnly and scoped to the API", async () => {
  const { config } = stubGoogle();
  const start = await request(createApp(repo, () => {}, config)).get("/api/google/start");
  const cookie = String(start.headers["set-cookie"]);
  assert.match(cookie, /preflight_sid=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\/api/);
});

test("cleaned import writes number-like cells as raw strings", async () => {
  const { calls, config } = stubGoogle();
  const agent = request.agent(createApp(repo, () => {}, config));
  await (await connect(agent)).callback("code=c1");
  const file = Buffer.from("name,email,department\n00123,a@b.test,1e5\n12.50,b@b.test,TRUE\n");
  assert.equal((await importRequest(agent, file, "cleaned", 2, "key-raw-00001")).status, 201);
  const [write] = writes(calls);
  assert.match(write.url, /valueInputOption=RAW$/);
  assert.deepEqual(JSON.parse(write.body).values, [
    ["name", "email", "department"],
    ["00123", "a@b.test", "1e5"],
    ["12.50", "b@b.test", "TRUE"],
  ]);
});

test("column settings travel with the import and are bound to its key", async () => {
  const { calls, config } = stubGoogle();
  const agent = request.agent(createApp(repo, () => {}, config));
  await (await connect(agent)).callback("code=c1");
  const file = Buffer.from("id,email\n1,a@b.test\n2,a@b.test\n");
  const send = (rows: number, key: string, overrides?: string) => {
    const r = importRequest(agent, file, "cleaned", rows, key);
    return overrides ? r.field("overrides", overrides) : r;
  };
  const unique = '[{"position":2,"unique":true}]';
  assert.equal((await send(1, "key-unique-001", unique)).status, 201);
  assert.equal(JSON.parse(writes(calls)[0].body).values.length, 2);
  // Without the setting the same file yields two rows, so the confirmed count no longer matches.
  assert.equal((await send(1, "key-unique-002")).body.error.code, "ROWS_CHANGED");
  // Same key, other settings but the same row count: refused rather than reported as done.
  assert.equal((await send(1, "key-unique-001", '[{"position":1,"unique":true},{"position":2,"unique":true}]')).body.error.code, "IMPORT_KEY_REUSED");
});

test("Sheets validates the hash before provider calls and binds retries to exact values", async () => {
  const { calls, config } = stubGoogle();
  const agent = request.agent(createApp(repo, () => {}, config));
  await (await connect(agent)).callback("code=c1");
  const file = Buffer.from("id,price,quantity\n001,0.1,3\n");
  const operations = '[{"kind":"multiply","left":2,"right":3,"name":"total"}]';
  const values = [["id", "price", "quantity", "total"], ["001", "0.1", "3", "0.3"]];
  const hash = createHash("sha256").update(JSON.stringify(values)).digest("hex");
  const send = (input: Buffer, datasetHash?: string) => {
    const req = importRequest(agent, input, "cleaned", 1, "key-hash-0001").field("operations", operations);
    return datasetHash ? req.field("datasetHash", datasetHash) : req;
  };
  const mismatch = await send(file, "0".repeat(64));
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.body.error.code, "DATASET_CHANGED");
  assert.equal(creates(calls).length, 0);
  assert.equal((await send(file, hash)).status, 201);
  assert.deepEqual(JSON.parse(writes(calls)[0].body).values, values);
  assert.equal((await send(file, hash)).status, 200);
  const changed = await send(Buffer.from("id,price,quantity\n001,0.2,3\n"));
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error.code, "IMPORT_KEY_REUSED");
  assert.equal(creates(calls).length, 1);
});

test("imports: exact rows, RAW values, no partial success, no duplicate spreadsheets", async () => {
  const { calls, plan, config } = stubGoogle();
  const logs: object[] = [];
  const app = createApp(repo, (e) => logs.push(e), config);
  const agent = request.agent(app);
  await (await connect(agent)).callback("code=c1");
  calls.length = 0;

  // Cleaned: header + the 97 passing rows, same order as the clean download.
  const cleaned = await importRequest(agent, demo, "cleaned", 97, "key-cleaned-1");
  assert.equal(cleaned.status, 201, JSON.stringify(cleaned.body));
  assert.deepEqual(cleaned.body, { spreadsheetUrl: "https://docs.google.com/spreadsheets/d/sheet1/edit", rows: 97, source: "cleaned" });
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
  const original = await importRequest(agent, demo, "original", 100, "key-original-1");
  assert.equal(original.status, 201);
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
  const raw = await importRequest(agent, tricky, "original", 2, "key-tricky-01");
  assert.equal(raw.status, 201);
  assert.deepEqual(JSON.parse(writes(calls)[0].body).values, [
    ["name", "email", "department"],
    ["00123", "=1+1", "'@x"],
    ['a, "b"', "+1", "  -2 "],
  ]);

  // Mismatched count, unparseable original, zero passing rows: refused before any Google call.
  calls.length = 0;
  for (const [file, source, rows, status, code] of [
    [demo, "cleaned", 100, 409, "ROWS_CHANGED"],
    [demo, "original", 97, 409, "ROWS_CHANGED"],
    [readFileSync("backend/fixtures/malformed.csv"), "original", 1, 422, "ORIGINAL_UNAVAILABLE"],
    [Buffer.from([0xff, 0xfe]), "original", 1, 422, "ORIGINAL_UNAVAILABLE"],
    [Buffer.from("name,email,department\n,bad,D\n"), "cleaned", 0, 422, "CLEANED_UNAVAILABLE"],
    [readFileSync("backend/fixtures/export-blocked.csv"), "cleaned", 1, 422, "CLEANED_UNAVAILABLE"],
    [demo, "everything", 100, 400, "IMPORT_REQUEST"],
  ] as const) {
    const r = await importRequest(agent, file, source, rows, "key-refused-" + code.toLowerCase().slice(0, 8));
    assert.equal(r.status, status, code);
    assert.equal(r.body.error.code, code);
  }
  assert.equal(calls.length, 0);

  // Write fails twice (one automatic retry) -> 502, no success; retry writes into the SAME spreadsheet.
  calls.length = 0;
  plan.failWrites = 2;
  const failed = await importRequest(agent, demo, "cleaned", 97, "key-retry-0001");
  assert.equal(failed.status, 502);
  assert.equal(failed.body.error.code, "GOOGLE_WRITE_FAILED");
  assert.deepEqual(failed.body.error.details, { spreadsheetCreated: true });
  contract("Error", failed.body);
  assert.equal("spreadsheetUrl" in failed.body, false);
  assert.equal(creates(calls).length, 1);
  assert.equal(writes(calls).length, 2);
  const retried = await importRequest(agent, demo, "cleaned", 97, "key-retry-0001");
  assert.equal(retried.status, 201);
  assert.equal(creates(calls).length, 1);
  assert.deepEqual(new Set(writes(calls).map((c) => c.url.split("/values")[0])).size, 1);
  // Repeating a finished import returns it; nothing new is created or written.
  const before = calls.length;
  const repeat = await importRequest(agent, demo, "cleaned", 97, "key-retry-0001");
  assert.equal(repeat.status, 200);
  assert.equal(repeat.body.spreadsheetUrl, retried.body.spreadsheetUrl);
  assert.equal(calls.length, before);
  // Same key, different source: refused.
  assert.equal((await importRequest(agent, demo, "original", 100, "key-retry-0001")).status, 409);

  // Google acknowledges fewer rows than sent: no success.
  calls.length = 0;
  plan.shortWrite = true;
  const short = await importRequest(agent, demo, "cleaned", 97, "key-short-0001");
  assert.equal(short.status, 502);
  assert.equal(short.body.error.code, "GOOGLE_WRITE_FAILED");
  plan.shortWrite = false;

  // Double click: two simultaneous requests with one key create one spreadsheet.
  calls.length = 0;
  plan.delayMs = 150;
  const [a, b] = await Promise.all([
    importRequest(agent, demo, "cleaned", 97, "key-double-001"),
    importRequest(agent, demo, "cleaned", 97, "key-double-001"),
  ]);
  plan.delayMs = 0;
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal(creates(calls).length, 1);

  // Token rejected by Google mid-import: sign-in required again, spreadsheet ID kept for the retry.
  calls.length = 0;
  plan.failWrites = 1;
  plan.writeStatus = 401;
  const expired = await importRequest(agent, demo, "cleaned", 97, "key-expired-01");
  assert.equal(expired.status, 401);
  assert.equal(expired.body.error.code, "GOOGLE_AUTH_REQUIRED");
  assert.deepEqual(expired.body.error.details, { spreadsheetCreated: true });
  assert.equal((await agent.get("/api/google/status")).body.connected, false);
  await (await connect(agent)).callback("code=c2");
  const resumed = await importRequest(agent, demo, "cleaned", 97, "key-expired-01");
  assert.equal(resumed.status, 201);
  assert.equal(creates(calls).length, 1);

  const logged = JSON.stringify(logs);
  assert.equal(logged.includes("secret-token-123"), false);
  for (const cell of demoRecords.flat()) if (cell.trim().length > 3) assert.equal(logged.includes(cell), false);
});
