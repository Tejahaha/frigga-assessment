import { chromium, expect } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { isolatedReplSet, openDb, signInBrowser, testDatabase } from "./mongo.js";
import { appConfig } from "../../shared/app.config.js";
mkdirSync("evidence", { recursive: true });
const mongo = await isolatedReplSet(),
  name = testDatabase("csv_preflight_test_browser_" + Date.now()),
  uri = mongo.getUri();
const db = await openDb(uri, name);
// Summaries live in "checks"; the browser's account owns them all.
const repo = { collection: () => db.db!.collection("checks") };
let processHandle: ChildProcess | undefined;
let transcript = "";
const port = 3187,
  url = `http://127.0.0.1:${port}`;
async function start() {
  processHandle = spawn(process.execPath, ["dist/backend/src/main.js"], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "development", MONGO_URI: uri, MONGO_DB: name, PORT: String(port), APP_ORIGIN: url,
      JWT_SECRET: "e2e-jwt-secret-that-is-long-enough-123", TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64url"), UPLOAD_BURST: "200" },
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
      if ((await fetch(url + "/health")).ok) return;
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
  await signInBrowser(page, url, uri, name);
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
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/v1/checks") posts++;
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
    page.getByRole("button", { name: "Download CSV", exact: true }),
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
  await page.getByRole("button", { name: "Download CSV", exact: true }).click();
  const dl = await downloadEvent;
  const downloadPath = path.resolve("evidence/passing.csv");
  await dl.saveAs(downloadPath);
  const actual = parse(readFileSync(downloadPath));
  const source = parse(readFileSync("backend/fixtures/demo.csv"), { relax_column_count: true });
  expect(actual).toEqual(source.slice(0, 98));
  await page.getByRole("button", { name: "Download CSV", exact: true }).hover();
  expect(
    await page
      .getByRole("button", { name: "Download CSV", exact: true })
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
  const uniqueRule = page.getByRole("checkbox", { name: "contact_email unique" });
  await uniqueRule.click();
  await expect(uniqueRule).toBeChecked();
  await expect(uniqueRule).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "evidence/columns-390.png", fullPage: true });
  await expect(page.locator(".counts")).toHaveText("100Total20Passed80Rejected");
  const rechecked = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV", exact: true }).click();
  await (await rechecked).saveAs("evidence/passing-unique.csv");
  expect(parse(readFileSync("evidence/passing-unique.csv"))).toEqual(source.slice(0, 21));
  expect(await repo.collection().countDocuments()).toBe(1);
  page.once("dialog", (dialog) => dialog.accept());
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
    "userId",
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
    [readFileSync("backend/fixtures/malformed.csv"), messages.unclosedQuote(2)],
    [Buffer.from("123,456\n1,2"), messages.noHeader],
    [Buffer.from([0x50, 0x4b, 0x03, 0x04]), messages.excelFile],
    [Buffer.from([0xff]), messages.invalidUtf8],
    [Buffer.alloc(0), messages.emptyFile],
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
    await page.route("**/api/v1/checks", async (route) => {
      if (route.request().method() === "POST")
        await route.fulfill({ status: 413, json: { success: false, error: { code, message, requestId: "test" } } });
      else await route.continue();
    });
    await page.locator("#file").setInputFiles("backend/fixtures/demo.csv");
    await runCheck();
    await expect(fileAlert).toHaveText(message);
    await page.unroute("**/api/v1/checks");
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
  await page.getByRole("button", { name: "Download CSV", exact: true }).click();
  expect(readFileSync((await (await dateOriginal).path())!)).toEqual(ambiguousDate);
  await page.getByRole("combobox", { name: "Date order for order_date" }).selectOption("DMY");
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
    page.getByRole("button", { name: "Download CSV", exact: true }),
  ).toBeDisabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  // Replacing the file while a delayed response is in flight cannot restore old rows.
  await page.route("**/api/v1/checks", async (route) => {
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
  await page.unroute("**/api/v1/checks");
  // These are supplemental browser network faults; real DB failure is exercised below.
  await page.route("**/api/v1/checks", async (route) => {
    if (route.request().method() === "GET")
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          success: false,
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
  await expect(page.getByText("Every row passed validation. 1 passing row is ready to export.")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Cleaned CSV/ })).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Download CSV", exact: true }),
  ).toBeEnabled();
  await page.unroute("**/api/v1/checks");
  const beforeZeroPass = await repo.collection().countDocuments();
  await page.locator("#file").setInputFiles({
    name: "all-rejected.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,email,department\n,bad,D\n"),
  });
  await page.getByRole("button", { name: "Run check" }).click();
  await expect(
    page.getByText(
      "No rows passed validation. Original CSV is available at export.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check results" })).toBeFocused();
  await expect(page.locator(".file-controls")).not.toHaveAttribute("open", "");
  expect(await repo.collection().countDocuments()).toBe(beforeZeroPass);
  await expect(
    page.getByRole("button", { name: "Download CSV", exact: true }),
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
  await page.route("**/api/v1/checks", async (route) => {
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
  await page.unroute("**/api/v1/checks");
  await mongo.stop({ doCleanup: false });
  expect((await fetch(url + "/ready")).status).toBe(503);
  await page.locator("#file").setInputFiles("backend/fixtures/demo.csv");
  await page.getByRole("button", { name: "Run check" }).click();
  await expect(
    page
      .getByRole("alert")
      // Signed-in requests load the account first, so an outage can surface there.
      .filter({ hasText: /Could not record or load runs|The database is unavailable/ }),
  ).toBeVisible();
  await expect(page.locator(".counts")).toHaveCount(0);
  await mongo.start();
  expect(mongo.getUri()).toBe(uri);
  await expect
    .poll(async () => (await fetch(url + "/ready")).status)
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

  // A failed recheck keeps the previous committed revision and the initiating control.
  const unique = page.getByRole("checkbox", { name: "contact_email unique" });
  await page.route("**/api/v1/checks/preview", (route) => route.abort());
  await unique.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("alert").filter({ hasText: "The working copy could not be checked" })).toBeVisible();
  await expect(unique).toBeFocused();
  await expect(unique).not.toBeChecked();
  await expect(page.locator(".counts")).toHaveText("100Total97Passed3Rejected");
  await page.unroute("**/api/v1/checks/preview");

  // File check failure restores the focused submit and reports the error at the picker.
  await page.locator("#file").setInputFiles("backend/fixtures/malformed.csv");
  const runAction = page.getByRole("button", { name: "Run check", exact: true });
  await runAction.focus();
  await page.keyboard.press("Enter");
  await expect(fileAlert).toHaveText(messages.unclosedQuote(2));
  await expect(runAction).toBeFocused();

  // A 200-column run exposes the final field through search and from its actual issue.
  const fields = [...Array.from({ length: 199 }, (_, index) => `field_${index + 1}`), "contact_email"];
  const row = Array.from({ length: 199 }, () => "word").join(",");
  await page.locator("#file").setInputFiles({ name: "wide.csv", mimeType: "text/csv",
    buffer: Buffer.from(`${fields.join(",")}\n${row},pass@example.test\n${row},not-an-email\n`) });
  await runAction.click();
  await expect(page.locator(".counts")).toHaveText("2Total1Passed1Rejected");
  await expect(page.locator(".upload")).toHaveAttribute("data-compact", "true");
  await expect(page.locator(".column-rows > li")).toHaveCount(6);
  const search = page.getByRole("searchbox", { name: "Find a column" });
  await search.fill("field_199");
  await expect(page.locator(".column-rows > li")).toHaveCount(1);
  await expect(page.getByRole("combobox", { name: "Type for field_199" })).toBeVisible();
  await expect(page.getByText(/199 hidden by filters/)).toBeVisible();
  await page.getByRole("button", { name: "Edit column rule for contact_email" }).click();
  await expect(page.getByRole("combobox", { name: "Type for contact_email" })).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(page.getByText("Columns 199–200 of 200")).toBeVisible();
  await page.getByRole("button", { name: "Go to export" }).click();
  await expect(page.getByRole("heading", { name: "Send or download" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Download CSV", exact: true })).toHaveAttribute("data-variant", "primary");

  for (const width of [320, 359, 375, 390, 520, 521, 767, 768, 799, 800, 801, 1024, 1100, 1101, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 700 });
    const table = page.locator(".rejection-table");
    if (await table.isVisible()) await expect(page.getByRole("button", { name: /Sort by Record/ })).toBeVisible();
    else await expect(page.getByRole("combobox", { name: "Sort by", exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Filter by reason" })).toBeVisible();
    await expect(search).toBeVisible();
    await expect(page.getByRole("button", { name: "Download CSV", exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByRole("button", { name: /Sort by Record/ }).focus();
  await page.setViewportSize({ width: 320, height: 560 });
  await expect(page.getByRole("combobox", { name: "Sort by", exact: true })).toBeFocused();

  await page.goto(url + "/account");
  const deleteTrigger = page.getByRole("button", { name: "Delete account…" });
  await deleteTrigger.click();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(deleteTrigger).toBeFocused();
  expect(errors).toEqual([]);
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
  await db.close();
  await mongo.stop();
}
