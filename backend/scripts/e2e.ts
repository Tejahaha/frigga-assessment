import { chromium, expect } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { isolatedMongo, testDatabase } from "./mongo.js";
import { Repository } from "../src/repository.js";
import { appConfig } from "../../shared/app.config.js";
mkdirSync("evidence", { recursive: true });
const mongo = await isolatedMongo(),
  name = testDatabase("csv_preflight_test_browser_" + Date.now()),
  uri = mongo.getUri();
const repo = new Repository(uri, name);
await repo.initialize();
let processHandle: ChildProcess | undefined;
let transcript = "";
const port = 3187,
  url = `http://127.0.0.1:${port}`;
async function start() {
  processHandle = spawn(process.execPath, ["dist/backend/src/main.js"], {
    cwd: process.cwd(),
    env: { ...process.env, MONGO_URI: uri, MONGO_DB: name, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  processHandle.stdout?.on("data", (b) => {
    transcript += b.toString();
  });
  processHandle.stderr?.on("data", (b) => {
    transcript += b.toString();
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(url + "/api/health")).ok) return;
    } catch {
      /* wait for startup */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Built server did not start");
}
async function stop() {
  if (processHandle && !processHandle.killed) {
    const p = processHandle;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error("Owned API process did not terminate within 3 seconds"),
          ),
        3000,
      );
      p.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      p.kill();
    });
    processHandle = undefined;
  }
}
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let context:
  Awaited<ReturnType<NonNullable<typeof browser>["newContext"]>> | undefined;
let currentPage:
  Awaited<ReturnType<NonNullable<typeof context>["newPage"]>> | undefined;
let completed = false;
try {
  await start();
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    acceptDownloads: true,
  });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  currentPage = page;
  const errors: string[] = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error("PAGE ERROR:", e.message);
  });
  await page.goto(url + "/check");
  await expect(
    page.getByRole("heading", { name: "Check your CSV", exact: true }),
  ).toBeVisible();
  const demoEvent = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download demo CSV", exact: true })
    .click();
  const demo = await demoEvent;
  await demo.saveAs("evidence/demo-download.csv");
  expect(readFileSync("evidence/demo-download.csv")).toEqual(
    readFileSync("backend/fixtures/demo.csv"),
  );
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST") posts++;
  });
  await page.locator("#file").focus();
  await expect(page.locator("#file")).toBeFocused();
  await page.locator("#file").setInputFiles("evidence/demo-download.csv");
  await expect(page.getByRole("button", { name: "Run check" })).toBeEnabled();
  expect(posts).toBe(0);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Run check" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: /Cleaned CSV/ })).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Download CSV" }),
  ).toBeEnabled();
  expect(posts).toBe(1);
  await expect(page.locator(".counts")).toHaveText("100Total97Passed3Rejected");
  const observed = await page.locator(".counts strong").allTextContents();
  const counts = {
    total: Number(observed[0]),
    passed: Number(observed[1]),
    rejected: Number(observed[2]),
  };
  const widths = [page.viewportSize()!.width];
  await expect(page.locator(".rejection-table tbody tr")).toHaveCount(3);
  await expect(page.locator(".rejection-table tbody")).toContainText(
    "Same as record 2 in every cell.",
  );
  expect(
    await page.locator(".rejection-table tbody tr td:first-child").allTextContents(),
  ).toEqual(["99", "100", "101"]);
  await page.locator("#filter").selectOption("DUPLICATE_ROW");
  await expect(page.locator(".rejection-table tbody tr")).toHaveCount(1);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const dl = await downloadEvent;
  const downloadPath = path.resolve("evidence/passing.csv");
  await dl.saveAs(downloadPath);
  const actual = parse(readFileSync(downloadPath));
  const source = parse(readFileSync("backend/fixtures/demo.csv"), { relax_column_count: true });
  expect(actual).toEqual(source.slice(0, 98));
  await page.getByRole("button", { name: "Download CSV" }).hover();
  expect(
    await page
      .getByRole("button", { name: "Download CSV" })
      .evaluate((b) => {
        const style = getComputedStyle(b);
        return style.color !== style.backgroundColor;
      }),
  ).toBe(true);
  // Screenshots contain only synthetic summary/error messages, never uploaded cell contents.
  await page.screenshot({ path: "evidence/desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  widths.push(page.viewportSize()!.width);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "evidence/mobile.png", fullPage: true });
  // Column settings: recheck changes the rows and the download, and saves no new history.
  await page.getByText("Columns (6)").click();
  await page.getByRole("checkbox", { name: "contact_email unique" }).check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "evidence/columns-390.png", fullPage: true });
  await page.getByRole("button", { name: "Recheck" }).click();
  await expect(page.locator(".counts")).toHaveText("100Total20Passed80Rejected");
  const rechecked = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  await (await rechecked).saveAs("evidence/passing-unique.csv");
  expect(parse(readFileSync("evidence/passing-unique.csv"))).toEqual(source.slice(0, 21));
  expect(await repo.collection().countDocuments()).toBe(1);
  await page.reload();
  await expect(page.locator(".history tbody tr")).toHaveCount(1);
  await expect(page.locator(".import-step")).toHaveCount(0);
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({});
  const doc = await repo.collection().findOne();
  expect(Object.keys(doc!).sort()).toEqual([
    "_id",
    "counts",
    "createdAt",
    "errorCounts",
    "templateVersion",
  ]);
  await stop();
  await start();
  await page.reload();
  await expect(page.locator(".history tbody tr")).toHaveCount(1);
  const limits = appConfig.csv;
  const messages = appConfig.messages;
  const fileAlert = page.locator(".upload").getByRole("alert");
  const runCheck = () => page.getByRole("button", { name: "Run check" }).click();
  for (const [buffer, message] of [
    [readFileSync("backend/fixtures/malformed.csv"), messages.csvSyntax],
    [Buffer.from("123,456\n1,2"), messages.noHeader],
    [Buffer.from("a;b\n1;2"), messages.otherDelimiter],
    [Buffer.from([0x50, 0x4b, 0x03, 0x04]), messages.excelFile],
    [Buffer.from([0xff]), messages.invalidUtf8],
    [Buffer.alloc(0), messages.emptyCsv],
    [Buffer.from("value\n" + "a\n".repeat(limits.maxDataRecords + 1)), messages.tooManyRecords(limits.maxDataRecords)],
    [Buffer.from("col,".repeat(limits.maxColumns) + "col\na"), messages.tooManyColumns(limits.maxColumns)],
    [Buffer.from("value\n" + "a".repeat(limits.maxFieldCodePoints + 1)), messages.fieldTooLong(limits.maxFieldCodePoints)],
  ] as const) {
    await page.locator("#file").setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer });
    await expect(fileAlert).toHaveCount(0);
    await runCheck();
    await expect(fileAlert).toHaveText(message);
    await expect(page.locator(".file-controls")).toHaveAttribute("open", "");
    await expect(page.locator(".counts")).toHaveCount(0);
    expect(await repo.collection().countDocuments()).toBe(1);
  }
  // Both size-error responses remain actionable if the upload hits a server with different limits.
  for (const [code, message] of [
    ["LIMIT_FILE_SIZE", messages.fileSize(limits.maxFileBytes / 1_048_576)],
    ["FILE_LIMIT", messages.fileTooLarge(limits.maxFileBytes / 1_048_576)],
  ] as const) {
    await page.route("**/api/checks", async (route) => {
      if (route.request().method() === "POST")
        await route.fulfill({ status: 413, json: { error: { code, message, requestId: "test" } } });
      else await route.continue();
    });
    await page.locator("#file").setInputFiles("backend/fixtures/demo.csv");
    await runCheck();
    await expect(fileAlert).toHaveText(message);
    await page.unroute("**/api/checks");
  }
  const ambiguousDate = Buffer.from("order_date,order_id\n03/04/2026,00001\n");
  await page.locator("#file").setInputFiles({ name: "dates.csv", mimeType: "text/csv", buffer: ambiguousDate });
  await runCheck();
  await expect(page.getByRole("heading", { name: "Check results" })).toBeFocused();
  await expect(page.locator(".file-controls")).not.toHaveAttribute("open", "");
  await expect(page.getByText("Choose a date order before exporting the cleaned CSV")).toBeVisible();
  await expect(page.getByText("Export blocked: possible spreadsheet formulas", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: /Cleaned CSV/ })).toBeDisabled();
  await page.getByRole("radio", { name: /Original CSV/ }).check();
  const dateOriginal = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  expect(readFileSync((await (await dateOriginal).path())!)).toEqual(ambiguousDate);
  await page.getByRole("combobox", { name: "Date order for order_date" }).selectOption("DMY");
  await page.getByRole("button", { name: "Recheck" }).click();
  await expect(page.getByRole("radio", { name: /Cleaned CSV/ })).toBeChecked();
  expect(await repo.collection().countDocuments()).toBe(2);
  await page.locator("#file").setInputFiles("backend/fixtures/export-blocked.csv");
  await page.getByRole("button", { name: "Run check" }).click();
  await expect(
    page.getByText("Export blocked: possible spreadsheet formulas", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: /Cleaned CSV/ })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Download CSV" }),
  ).toBeDisabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  // Replacing the file while a delayed response is in flight cannot restore old rows.
  await page.route("**/api/checks", async (route) => {
    if (route.request().method() === "POST") {
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, 500));
      await route.fulfill({ response });
    } else await route.continue();
  });
  await page.locator("#file").setInputFiles("backend/fixtures/demo.csv");
  await page.getByRole("button", { name: "Run check" }).click();
  await page.locator("#file").setInputFiles("backend/fixtures/export-blocked.csv");
  await expect(page.getByRole("button", { name: "Run check" })).toBeEnabled();
  await expect(page.locator(".counts")).toHaveCount(0);
  await page.unroute("**/api/checks");
  // These are supplemental browser network faults; real DB failure is exercised below.
  await page.route("**/api/checks", async (route) => {
    if (route.request().method() === "GET")
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "DB_UNAVAILABLE",
            message: "Synthetic history outage",
            requestId: "test",
          },
        }),
      });
    else await route.continue();
  });
  await page.getByRole("button", { name: "Refresh history" }).click();
  await expect(
    page.getByText(
      "History is unavailable. You can still choose a file and try a check.",
    ),
  ).toBeVisible();
  const safeCSV = Buffer.from(
    "name,email,department\nFiction,fiction@example.test,Research\n",
  );
  await page
    .locator("#file")
    .setInputFiles({ name: "one.csv", mimeType: "text/csv", buffer: safeCSV });
  await page.getByRole("button", { name: "Run check" }).click();
  await expect(page.getByText("All records passed our checks.")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Cleaned CSV/ })).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Download CSV" }),
  ).toBeEnabled();
  await page.unroute("**/api/checks");
  const beforeZeroPass = await repo.collection().countDocuments();
  await page.locator("#file").setInputFiles({
    name: "all-rejected.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,email,department\n,bad,D\n"),
  });
  await page.getByRole("button", { name: "Run check" }).click();
  await expect(
    page.getByText(
      "All records were rejected. Correct the source file and run a new check.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check results" })).toBeFocused();
  await expect(page.locator(".file-controls")).not.toHaveAttribute("open", "");
  expect(await repo.collection().countDocuments()).toBe(beforeZeroPass);
  await expect(
    page.getByRole("button", { name: "Download CSV" }),
  ).toBeDisabled();
  const beforeOversize = posts;
  await page.locator("#file").setInputFiles({
    name: "oversize.csv",
    mimeType: "text/csv",
    buffer: Buffer.alloc(limits.maxFileBytes + 1),
  });
  await expect(fileAlert).toHaveCount(0);
  await expect(page.locator(".upload")).not.toContainText(/UTF-8|MiB|bytes/);
  await runCheck();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: messages.fileSize(limits.maxFileBytes / 1_048_576) }),
  ).toBeVisible();
  expect(posts).toBe(beforeOversize);
  const beforeNetworkError = posts;
  await page.route("**/api/checks", async (route) => {
    if (route.request().method() === "POST")
      await route.abort("connectionfailed");
    else await route.continue();
  });
  await page.locator("#file").setInputFiles("backend/fixtures/demo.csv");
  await page.getByRole("button", { name: "Run check" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({
        hasText:
          "Connection failed. The outcome is unknown; check history before deliberately retrying.",
      }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Run check" })).toBeEnabled();
  expect(posts).toBe(beforeNetworkError + 1);
  await page.unroute("**/api/checks");
  await mongo.stop({ doCleanup: false });
  expect((await fetch(url + "/api/ready")).status).toBe(503);
  await page.locator("#file").setInputFiles("backend/fixtures/demo.csv");
  await page.getByRole("button", { name: "Run check" }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /Could not record or load runs/ }),
  ).toBeVisible();
  await expect(page.locator(".counts")).toHaveCount(0);
  await mongo.start(true);
  expect(mongo.getUri()).toBe(uri);
  await expect
    .poll(async () => (await fetch(url + "/api/ready")).status)
    .toBe(200);
  await page.getByRole("button", { name: "Run check" }).click();
  await expect(page.getByRole("radio", { name: /Cleaned CSV/ })).toBeChecked();
  await expect(page.locator(".counts")).toHaveText("100Total97Passed3Rejected");
  expect(errors).toEqual([]);
  for (const cells of source.slice(1))
    for (const cell of cells)
      if (cell.trim() && cell.trim().length > 3)
        expect(transcript).not.toContain(cell);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await context.tracing.stop({ path: "evidence/browser-trace.zip" });
  completed = true;
  writeFileSync(
    "evidence/browser-results.json",
    JSON.stringify(
      {
        builtApp: true,
        mongo: name,
        counts,
        downloadRecords: actual.length - 1,
        servedDemoByteIdentity: true,
        serverLogsExcludeFixtureValues: true,
        summaryKeys: Object.keys(doc!),
        reload: true,
        restart: true,
        malformed: true,
        exportBlocked: true,
        staleResponse: true,
        outage: true,
        recovery: true,
        allPass: true,
        allRejected: true,
        oversize: true,
        remove: true,
        networkError: true,
        independentHistory: true,
        keyboardFocusAndSubmit: true,
        widths,
        pageErrors: errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS built app: demo 100/97/3; 97 unchanged download rows; fresh Mongo summary; reload/restart; bad CSV; export block; stale response; DB outage; desktop/mobile.",
  );
} finally {
  if (!completed) {
    await currentPage
      ?.screenshot({ path: "evidence/browser-failure.png", fullPage: true })
      .catch(() => {});
    await context?.tracing
      .stop({ path: "evidence/browser-failure.zip" })
      .catch(() => {});
  }
  writeFileSync("evidence/built-server.log", transcript);
  await browser?.close();
  await stop();
  await repo.client.close();
  await mongo.stop();
}
