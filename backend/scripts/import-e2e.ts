// Browser test of the final import step on the built app, real Mongo, and a
// local stub standing in for Google (OAuth consent, token, Sheets API).
// Proves the browser -> server -> Google request path; not a live Google account.
import { chromium, expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { parse } from "csv-parse/sync";
import { isolatedMongo, testDatabase } from "./mongo.js";

mkdirSync("evidence/import", { recursive: true });
const demo = readFileSync("backend/fixtures/demo.csv");
const demoRecords: string[][] = parse(demo, { relax_column_count: true });

// ---- Google stub ----
type Call = { method: string; url: string; body: string; auth?: string };
const calls: Call[] = [];
const plan = { consent: "allow" as "allow" | "deny" | "hold", failWrites: 0 };
const stub = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const url = new URL(req.url!, "http://stub");
    calls.push({ method: req.method!, url: url.pathname + url.search, body, auth: req.headers.authorization });
    const json = (status: number, value: object) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (url.pathname === "/auth") {
      if (plan.consent === "hold") return void res.end("<p>Consent screen (held)</p>");
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("state", url.searchParams.get("state")!);
      if (plan.consent === "deny") back.searchParams.set("error", "access_denied");
      else back.searchParams.set("code", "stub-code");
      res.writeHead(302, { Location: back.toString() });
      return void res.end();
    }
    if (url.pathname === "/token")
      return json(200, { access_token: "stub-token", expires_in: 3600, scope: "https://www.googleapis.com/auth/drive.file" });
    if (url.pathname === "/sheets/v4/spreadsheets") {
      const id = `stub-sheet-${creates().length}`;
      return json(200, { spreadsheetId: id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit` });
    }
    if (req.method === "PUT") {
      if (plan.failWrites > 0) {
        plan.failWrites--;
        return json(500, { error: { message: "synthetic write failure" } });
      }
      const rows = JSON.parse(body).values.length;
      return json(200, { updatedRows: rows });
    }
    json(404, {});
  });
});
await new Promise<void>((r) => stub.listen(0, "127.0.0.1", r));
const stubOrigin = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
const creates = () => calls.filter((c) => c.method === "POST" && c.url === "/sheets/v4/spreadsheets");
const writes = () => calls.filter((c) => c.method === "PUT");
const lastValues = () => JSON.parse(writes().at(-1)!.body).values as string[][];

// ---- App servers: one with Google configured (stubbed), one without ----
const mongo = await isolatedMongo();
const db = testDatabase("csv_preflight_test_import_" + Date.now());
const servers: ChildProcess[] = [];
let transcript = "";
async function startApp(port: number, google: boolean) {
  const env: NodeJS.ProcessEnv = { ...process.env, MONGO_URI: mongo.getUri(), MONGO_DB: db, PORT: String(port) };
  delete env.GOOGLE_CLIENT_ID;
  delete env.GOOGLE_CLIENT_SECRET;
  if (google)
    Object.assign(env, { GOOGLE_CLIENT_ID: "stub-client", GOOGLE_CLIENT_SECRET: "stub-secret", GOOGLE_TEST_STUB_ORIGIN: stubOrigin });
  const child = spawn(process.execPath, ["dist/backend/src/main.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (b) => (transcript += b));
  child.stderr?.on("data", (b) => (transcript += b));
  servers.push(child);
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(url + "/api/health")).ok) return url;
    } catch {
      /* starting */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("App did not start");
}

const browser = await chromium.launch({ headless: true });
let page: Page | undefined;
let completed = false;
const results: Record<string, unknown> = {};
try {
  const app = await startApp(3191, true);
  const plain = await startApp(3192, false);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page = await context.newPage();
  const p = page;
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  let importPosts = 0;
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/imports")) importPosts++;
  });

  const cleaned = () => p.getByRole("radio", { name: /Cleaned CSV/ });
  const original = () => p.getByRole("radio", { name: /Original CSV/ });
  const importButton = () => p.getByRole("button", { name: "Import to Google Sheets" });
  const downloadButton = () => p.getByRole("button", { name: "Download selected CSV" });
  const openSheet = () => p.getByRole("link", { name: "Open Google Sheet" });
  async function check(file: string | { name: string; mimeType: string; buffer: Buffer }) {
    await p.locator("#file").setInputFiles(file);
    await p.getByRole("button", { name: "Run check" }).click();
  }
  async function downloaded(click: () => Promise<void>) {
    const event = p.waitForEvent("download");
    await click();
    const d = await event;
    return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) };
  }
  async function confirmImport(expectText: RegExp[]) {
    await importButton().click();
    const dialog = p.getByRole("dialog");
    for (const text of expectText) await expect(dialog).toContainText(text);
    await dialog.getByRole("button", { name: "Create new Google Sheet" }).click();
  }

  // 1. Demo: Cleaned is selected by default with exact counts.
  await p.goto(app + "/check");
  await check("backend/fixtures/demo.csv");
  await expect(cleaned()).toBeChecked();
  await expect(original()).not.toBeChecked();
  await expect(p.locator(".import-step")).toContainText("97 passing rows · 3 excluded.");
  await expect(p.locator(".import-step")).toContainText("Includes all 100 rows, including 3 flagged rows.");
  await expect(p.locator(".import-step")).toContainText("Data → From Text/CSV");
  await expect(p.getByRole("button", { name: /Download \d+ passing records/ })).toHaveCount(0); // one set of actions
  await expect(importButton()).toHaveCount(1);
  await expect(downloadButton()).toHaveCount(1);

  // Cleaned download = existing clean export.
  const cleanFile = await downloaded(() => downloadButton().click());
  expect(parse(cleanFile.bytes)).toEqual(demoRecords.slice(0, 98));

  // 2. Consent canceled: nothing imported, no fallback to Original, download still works.
  plan.consent = "deny";
  await confirmImport([/Cleaned CSV \(recommended\)/, /97 data rows plus 1 header row/, /NEW spreadsheet in your Google Drive/]);
  await expect(p.getByText("Google sign-in was canceled. Nothing was imported.")).toBeVisible();
  expect(creates()).toHaveLength(0);
  expect(importPosts).toBe(0);
  await expect(cleaned()).toBeChecked();
  await expect(openSheet()).toHaveCount(0);
  expect(parse((await downloaded(() => downloadButton().click())).bytes)).toEqual(demoRecords.slice(0, 98));

  // 3. Consent granted in the pop-up -> Cleaned import: exactly header + 97 rows, RAW.
  plan.consent = "allow";
  await confirmImport([/97 data rows/]);
  await expect(openSheet()).toBeVisible();
  await expect(openSheet()).toHaveAttribute("href", "https://docs.google.com/spreadsheets/d/stub-sheet-1/edit");
  expect(creates()).toHaveLength(1);
  expect(writes().at(-1)!.url).toContain("valueInputOption=RAW");
  expect(writes().at(-1)!.auth).toBe("Bearer stub-token");
  expect(lastValues()).toHaveLength(98);
  expect(lastValues()).toEqual(demoRecords.slice(0, 98));
  await expect(importButton()).toBeDisabled(); // done: a second click cannot create another sheet
  results.cleanedRowsSent = lastValues().length - 1;

  // 4. Original by explicit choice: flagged warning, write failure, retry into the same spreadsheet.
  await original().check();
  await expect(openSheet()).toHaveCount(0);
  plan.failWrites = 2;
  await importButton().click();
  const dialog = p.getByRole("dialog");
  await expect(dialog).toContainText("Original CSV");
  await expect(dialog).toContainText("100 data rows plus 1 header row");
  await expect(dialog).toContainText("Includes 3 flagged rows that failed the checks.");
  // Double click on confirm: one request, one spreadsheet.
  const postsBefore = importPosts;
  await dialog.getByRole("button", { name: "Create new Google Sheet" }).evaluate((b: HTMLElement) => {
    b.click();
    b.click();
  });
  await expect(p.getByRole("alert").filter({ hasText: "rows were not written" })).toBeVisible();
  expect(importPosts - postsBefore).toBe(1);
  expect(creates()).toHaveLength(2);
  await expect(openSheet()).toHaveCount(0); // no success for a partial write
  await expect(p.getByText(/written to a new Google Sheet/)).toHaveCount(0);
  await p.getByRole("button", { name: "Retry import" }).click();
  await expect(openSheet()).toBeVisible();
  expect(creates()).toHaveLength(2); // retry reused the known spreadsheet ID
  expect(new Set(writes().slice(-3).map((w) => w.url.split("/values")[0])).size).toBe(1);
  expect(lastValues()).toHaveLength(101);
  expect(lastValues()).toEqual(demoRecords);
  results.originalRowsSent = lastValues().length - 1;

  // Original download = exact uploaded bytes.
  const originalFile = await downloaded(() => downloadButton().click());
  expect(originalFile.bytes.equals(demo)).toBe(true);
  expect(originalFile.name).toBe("demo.csv");
  await p.screenshot({ path: "evidence/import/results-1440.png", fullPage: true });

  // BOM, CRLF, quoting and a missing final newline must survive: any re-serialization changes these bytes.
  const exact = Buffer.from('﻿name,email,department\r\n"Zoë, ""Z""\r\nline",z@example.test, R \r\n00123,y@example.test,"D"');
  await check({ name: "exact.csv", mimeType: "text/csv", buffer: exact });
  await expect(p.locator(".import-step")).toContainText("Includes all 2 rows");
  await original().check();
  expect((await downloaded(() => downloadButton().click())).bytes.equals(exact)).toBe(true);

  // 5. A second upload resets the choice to Cleaned.
  await check({ name: "second.csv", mimeType: "text/csv", buffer: Buffer.from("name,email,department\nAda,ada@example.test,R\n") });
  await expect(cleaned()).toBeChecked();
  await expect(p.locator(".import-step")).toContainText("1 passing row · 0 excluded.");

  // 6. Export-blocked file: Cleaned unavailable, nothing preselected, Original needs an explicit choice + unsafe warning.
  await check("backend/fixtures/export-blocked.csv");
  await expect(cleaned()).toBeDisabled();
  await expect(cleaned()).not.toBeChecked();
  await expect(original()).not.toBeChecked();
  await expect(importButton()).toBeDisabled();
  await expect(downloadButton()).toBeDisabled();
  await expect(p.getByText("To continue with every row, select Original CSV yourself.")).toBeVisible();
  await original().check();
  await expect(p.locator(".import-step .notice")).toContainText("1 cell could run as spreadsheet formulas");
  await downloadButton().click();
  await expect(p.getByRole("dialog")).toContainText("has not been sanitized");
  const blockedOriginal = await downloaded(() => p.getByRole("button", { name: "Download original" }).click());
  expect(blockedOriginal.bytes.equals(readFileSync("backend/fixtures/export-blocked.csv"))).toBe(true);

  // 7. Zero passing rows: Cleaned unavailable, no automatic Original.
  await check({ name: "none.csv", mimeType: "text/csv", buffer: Buffer.from("name,email,department\n,bad,D\n") });
  await expect(cleaned()).toBeDisabled();
  await expect(original()).not.toBeChecked();
  await expect(p.locator(".import-step")).toContainText("No rows passed the checks");
  await expect(importButton()).toBeDisabled();

  // 8. Unparseable original: direct import unavailable, original download kept with a warning.
  const postsBeforeMalformed = importPosts;
  await check("backend/fixtures/malformed.csv");
  await expect(p.getByRole("alert").filter({ hasText: "CSV quotes or record structure could not be read." })).toBeVisible();
  await expect(cleaned()).toBeDisabled();
  await expect(original()).not.toBeChecked();
  await original().check();
  await expect(importButton()).toBeDisabled();
  await expect(p.locator(".import-step")).toContainText("Direct import is unavailable: CSV quotes or record structure could not be read.");
  await downloadButton().click();
  await expect(p.getByRole("dialog")).toContainText("could not be checked");
  const malformedOriginal = await downloaded(() => p.getByRole("button", { name: "Download original" }).click());
  expect(malformedOriginal.bytes.equals(readFileSync("backend/fixtures/malformed.csv"))).toBe(true);
  expect(importPosts).toBe(postsBeforeMalformed);

  // 9. Mobile width: controls fit without page-wide horizontal scroll.
  await check("backend/fixtures/demo.csv");
  await expect(cleaned()).toBeChecked();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator(".import-step").scrollIntoViewIfNeeded();
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const b of [importButton(), downloadButton()]) {
    const box = (await b.boundingBox())!;
    expect(box.x >= 0 && box.x + box.width <= 390).toBe(true);
  }
  await p.locator(".import-step").screenshot({ path: "evidence/import/controls-390.png" });
  await importButton().click();
  const dialogBox = (await p.getByRole("dialog").boundingBox())!;
  expect(dialogBox.x >= 0 && dialogBox.x + dialogBox.width <= 390).toBe(true);
  await p.screenshot({ path: "evidence/import/confirm-390.png" });
  await p.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await p.setViewportSize({ width: 1440, height: 1000 });
  await p.locator(".import-step").screenshot({ path: "evidence/import/controls-1440.png" });

  // 10. Reload during consent: the upload is gone, so the user is asked to re-upload.
  const fresh = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const q = await fresh.newPage();
  q.on("pageerror", (e) => errors.push(e.message));
  await q.goto(app + "/check");
  await q.locator("#file").setInputFiles("backend/fixtures/demo.csv");
  await q.getByRole("button", { name: "Run check" }).click();
  plan.consent = "hold";
  await q.getByRole("button", { name: "Import to Google Sheets" }).click();
  const popupEvent = q.waitForEvent("popup");
  await q.getByRole("dialog").getByRole("button", { name: "Create new Google Sheet" }).click();
  const popup = await popupEvent;
  await expect(q.getByText("Waiting for Google sign-in")).toBeVisible();
  // A recheck would replace the rows being imported, so it waits.
  await q.getByText("Columns (6)").click();
  await expect(q.getByRole("button", { name: "Recheck" })).toBeDisabled();
  await q.reload();
  await expect(q.getByRole("alert").filter({ hasText: "upload is no longer available. Re-upload the file" })).toBeVisible();
  await popup.close();
  // Cancel button while waiting also ends cleanly.
  await q.locator("#file").setInputFiles("backend/fixtures/demo.csv");
  await q.getByRole("button", { name: "Run check" }).click();
  await q.getByRole("button", { name: "Import to Google Sheets" }).click();
  await q.getByRole("dialog").getByRole("button", { name: "Create new Google Sheet" }).click();
  await q.getByRole("button", { name: "Cancel sign-in" }).click();
  await expect(q.getByText("Google sign-in was canceled.")).toBeVisible();
  await expect(q.getByRole("radio", { name: /Cleaned CSV/ })).toBeChecked();
  expect(await q.evaluate(() => ({ ...localStorage, ...sessionStorage }))).toEqual({});
  await fresh.close();

  // 11. Google not configured: import disabled with a reason, download still works.
  await p.goto(plain + "/check");
  await check("backend/fixtures/demo.csv");
  await expect(cleaned()).toBeChecked();
  await expect(importButton()).toBeDisabled();
  await expect(p.locator(".import-step")).toContainText("Google Sheets import is not set up on this server.");
  expect(parse((await downloaded(() => downloadButton().click())).bytes)).toEqual(demoRecords.slice(0, 98));

  expect(errors).toEqual([]);
  // Tokens and secrets never reach the server log.
  for (const secret of ["stub-token", "stub-secret", "stub-code"]) expect(transcript).not.toContain(secret);
  completed = true;
  Object.assign(results, {
    googleCalls: calls.map((c) => `${c.method} ${c.url.split("?")[0]}`),
    spreadsheetsCreated: creates().length,
    pageErrors: errors,
    note: "Google was a local stub; live Google import is unverified.",
  });
  writeFileSync("evidence/import/import-e2e.json", JSON.stringify(results, null, 2));
  console.log("PASS import step: cleaned 97 rows, original 100 rows, byte-identical original download, reset, cancel, retry, double click, no config, mobile.");
} finally {
  if (!completed) await page?.screenshot({ path: "evidence/import/failure.png", fullPage: true }).catch(() => {});
  writeFileSync("evidence/import/server.log", transcript);
  await browser.close();
  for (const s of servers) s.kill();
  stub.close();
  await mongo.stop();
}
