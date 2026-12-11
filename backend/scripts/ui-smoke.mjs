import { spawn } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve(".cache/playwright");
process.env.TEMP = path.resolve(".runtime");
process.env.TMP = process.env.TEMP;
const { chromium, expect } = await import("@playwright/test");
const { isolatedReplSet, signInBrowser } = await import("../../.runtime/compiled/backend/scripts/mongo.js");
const { inspect } = await import("../../.runtime/compiled/backend/core/src/index.js");
const round = process.argv[2] ?? "02";
const out = `evidence/ui/${round}-pass`;
mkdirSync(out, { recursive: true });
const mongo = await isolatedReplSet();
const dbName = "csv_preflight_test_ui_" + round;
const child = spawn(process.execPath, ["dist/backend/src/main.js"], {
  env: {
    ...process.env,
    NODE_ENV: "development",
    MONGO_URI: mongo.getUri(),
    MONGO_DB: dbName,
    PORT: "3193",
    APP_ORIGIN: "http://127.0.0.1:3193",
    JWT_SECRET: "ui-smoke-jwt-secret-that-is-long-enough",
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64url"), UPLOAD_BURST: "200",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
child.stdout.on("data", (b) => (logs += b));
child.stderr.on("data", (b) => (logs += b));
let browser;
let context;
let page;
const evidence = [];
let success = false;
try {
  for (let i = 0; i < 60 && !logs.includes("listening"); i++)
    await new Promise((r) => setTimeout(r, 100));
  if (!logs.includes("listening")) throw new Error("Owned UI server failed");
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext();
  await context.tracing.start({ screenshots: true, snapshots: true });
  page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const url = "http://127.0.0.1:3193";
  // The landing sample shows what a check of the demo file returns; the core rules are that check.
  const expected = inspect(readFileSync("backend/fixtures/demo.csv"));
  await signInBrowser(page, url, mongo.getUri(), dbName);
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 });
    await page.goto(url);
    await page.locator(".record-sheet").waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const [name, code, record] of [
      ["Passing", "pass", 2],
      ["Invalid email", "invalid", 100],
      ["Duplicate", "duplicate", 101],
    ]) {
      await page.getByRole("button", { name, exact: true }).click();
      await page.waitForTimeout(550);
      await expect(page.locator(".record-heading")).toContainText(
        "Record " + record,
      );
      if (record !== 2) {
        const issue = expected.rejected.find((r) => r.record === record)
          .issues[0].message;
        await expect(page.locator(".decision-title")).toHaveText(issue);
      }
      const sourceRow =
        record === 2
          ? expected.passing.find((r) => r.record === record)
          : expected.rejected.find((r) => r.record === record);
      const fieldValues = await page
        .locator(".record-field dd")
        .allTextContents();
      expect(fieldValues).toEqual(
        sourceRow.cells.slice(0, 3).map((value) =>
          value.trim() ? value : "Missing value",
        ),
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `${out}/landing-${width}-${code}.png`,
        fullPage: true,
      });
    }
    await page.goto(url + "/check");
    await page.locator("#file").waitFor();
    await page.screenshot({
      path: `${out}/checker-${width}-empty.png`,
      fullPage: true,
    });
    await page.locator("#file").setInputFiles("backend/fixtures/demo.csv");
    await page.getByRole("button", { name: "Run check", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Download CSV", exact: true }),
    ).toBeEnabled();
    await expect(page.locator(".rejection-table tbody")).toContainText(
      "Same as record 2 in every cell.",
    );
    await expect(page.locator("#result-title")).toBeFocused();
    await expect(page.locator(".file-controls")).not.toHaveAttribute(
      "open",
      "",
    );
    const countsTop = (await page.locator(".counts").boundingBox()).y;
    if (width === 390) expect(countsTop).toBeLessThan(844);
    const countText = await page.locator(".counts").innerText();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `${out}/checker-${width}-results.png`,
      fullPage: true,
    });
    evidence.push({ width, countText, countsTop, overflow: false });
    await page.locator(".file-controls summary").click();
    await page.locator("#filter").selectOption("DUPLICATE_ROW");
    await expect(page.locator(".file-controls")).toHaveAttribute("open", "");
    await page.locator("#filter").selectOption("");
    await page.locator("#file").setInputFiles("backend/fixtures/malformed.csv");
    await page.getByRole("button", { name: "Run check", exact: true }).click();
    await expect(
      page
        .getByRole("alert")
        .filter({
          hasText: "Line 2 opens a quote (\") that is never closed, so every line after it would merge into one value. Remove that quote or add the closing one, then upload again.",
        }),
    ).toBeVisible();
    await expect(page.locator("#check-status")).toHaveCount(1);
    await expect(page.locator("#check-status")).toHaveCSS(
      "clip-path",
      "inset(50%)",
    );
    // The picker alert announces file errors once. The results status is for row outcomes.
    await expect(page.locator(".upload").getByRole("alert")).toHaveText(
      "Line 2 opens a quote (\") that is never closed, so every line after it would merge into one value. Remove that quote or add the closing one, then upload again.",
    );
    await expect(page.locator("#check-status")).toBeEmpty();
    await page.screenshot({
      path: `${out}/checker-${width}-error.png`,
      fullPage: true,
    });
    await page.locator("#file").setInputFiles("backend/fixtures/export-blocked.csv");
    await page.getByRole("button", { name: "Run check", exact: true }).click();
    await expect(
      page.getByText("Export blocked: possible spreadsheet formulas", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator("#check-status")).toHaveCount(1);
    await expect(page.locator("#check-status")).toContainText(
      "Export blocked",
    );
    await page.screenshot({
      path: `${out}/checker-${width}-export-blocked.png`,
      fullPage: true,
    });
  }
  await page.goto(url);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({
    path: `${out}/landing-390-dark.png`,
    fullPage: true,
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Invalid email", exact: true }).click();
  await expect(page.locator(".decision-title")).toHaveText("\"missing-at\" is not a valid email: it needs a name, @ and a dotted domain.");
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const reducedState = await page.locator(".record-fields").evaluate((el) => ({
    opacity: Number(getComputedStyle(el).opacity),
    y: new DOMMatrixReadOnly(getComputedStyle(el).transform).m42,
  }));
  expect(reducedState).toEqual({ opacity: 1, y: 0 });
  await page.screenshot({
    path: `${out}/landing-390-reduced.png`,
    fullPage: true,
  });

  // Check global sorting is preserved across the container-query representation.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url + "/check");
  const many =
    "name,email,department\n" +
    Array.from({ length: 45 }, (_, i) =>
      i === 44 ? "Last,bad,D" : "Person " + i + ",short",
    ).join("\n");
  await page.locator("#file").setInputFiles({
    name: "many-issues.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(many),
  });
  await page.getByRole("button", { name: "Run check", exact: true }).click();
  await expect(page.locator(".counts")).toContainText("45");
  await expect(page.locator(".pagination>span")).toContainText("page 1 of 5");
  await page.getByRole("button", { name: /Sort by Record/ }).click();
  const desktopOrder = await page
    .locator(".rejection-table tbody tr td:first-child")
    .allTextContents();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".mobile-issues")).toBeVisible();
  const mobileOrder = (
    await page.locator(".mobile-issues strong").allTextContents()
  ).map((t) => t.replace("Record ", ""));
  expect(mobileOrder).toEqual(desktopOrder);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator(".pagination>span")).toContainText("page 2 of 5");
  await page.locator("#filter").selectOption("TYPE_CONFLICT");
  await expect(page.locator(".pagination>span")).toContainText("page 1 of 1");
  await expect(page.locator(".mobile-issues")).toContainText("Record 46");
  // Landing links and demo are real, not inert preview controls.
  await page.goto(url);
  const demoEvent = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download 100-row demo CSV", exact: true })
    .click();
  await (await demoEvent).saveAs(out + "/served-demo.csv");
  expect(readFileSync(out + "/served-demo.csv")).toEqual(
    readFileSync("backend/fixtures/demo.csv"),
  );
  await page.locator(".hero .action-link").click();
  await expect(page).toHaveURL(url + "/check");
  await page.goto(url);
  await page.getByRole("button", { name: "Passing", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("button", { name: "Invalid email", exact: true }),
  ).toBeFocused();
  await expect(page.locator(".case-note")).toHaveText("Record 100: \"missing-at\" is not a valid email: it needs a name, @ and a dotted domain.");
  await page.evaluate(() => {
    window.uiAnnouncements = [];
    new MutationObserver(() =>
      window.uiAnnouncements.push(
        document.querySelector(".case-note").textContent,
      ),
    ).observe(document.querySelector(".case-note"), {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  const beforeBox = await page.locator(".record-sheet").boundingBox();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(550);
  const afterBox = await page.locator(".record-sheet").boundingBox();
  expect(Math.abs(beforeBox.height - afterBox.height)).toBeLessThan(1);
  expect(await page.evaluate(() => window.uiAnnouncements)).toEqual([
    "Record 101: Same as record 2 in every cell.",
  ]);
  expect(await page.locator('[role="status"]').count()).toBe(1);
  writeFileSync(
    out + "/accessibility.txt",
    await page.locator(".record-scene").ariaSnapshot(),
  );
  const contrast = [];
  for (const theme of ["dark"])
    for (const accent of ["neutral", "blue"]) {
      await page.evaluate(
        ({ theme, accent }) => {
          document.documentElement.dataset.theme = theme;
          document.documentElement.dataset.accent = accent;
        },
        { theme, accent },
      );
      const rows = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d");
        function luminance(rgb) {
          return rgb
            .slice(0, 3)
            .map((v) => v / 255)
            .map((v) =>
              v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            )
            .reduce((v, c, i) => v + c * [0.2126, 0.7152, 0.0722][i], 0);
        }
        const surface = getComputedStyle(
          document.querySelector(".record-sheet"),
        ).backgroundColor;
        return [
          ...document.querySelectorAll(
            ".record-field dt,.record-field dd,.status-tag,.case-note,.hero-actions .action-link",
          ),
        ].map((el) => {
          const style = getComputedStyle(el);
          ctx.fillStyle = el.matches(".action-link") ? style.backgroundColor : surface;
          ctx.fillRect(0, 0, 1, 1);
          const field = el.closest(".record-field");
          if (field) {
            ctx.fillStyle = getComputedStyle(field).backgroundColor;
            ctx.fillRect(0, 0, 1, 1);
          }
          const bg = luminance([...ctx.getImageData(0, 0, 1, 1).data]);
          ctx.fillStyle = style.color;
          ctx.fillRect(0, 0, 1, 1);
          const fg = luminance([...ctx.getImageData(0, 0, 1, 1).data]);
          return {
            role: el.tagName,
            ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
          };
        });
      });
      for (const row of rows) expect(row.ratio).toBeGreaterThanOrEqual(4.5);
      contrast.push({
        theme,
        accent,
        minimum: Math.min(...rows.map((r) => r.ratio)),
      });
    }
  writeFileSync(
    out + "/quality-checks.json",
    JSON.stringify(
      {
        desktopOrder,
        mobileOrder,
        recordHeightBefore: beforeBox.height,
        recordHeightAfter: afterBox.height,
        contrast,
        oneLiveRegion: true,
        oneMutationBatch: true,
        paginationReset: true,
        servedDemoByteIdentical: true,
        reducedState,
        focusAfterSuccess: "result-title",
        screenReaderAudio: "not exercised",
      },
      null,
      2,
    ),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url + "/check");
  await mongo.stop({ doCleanup: false });
  await page.locator("#file").setInputFiles("backend/fixtures/demo.csv");
  await page.getByRole("button", { name: "Run check", exact: true }).click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /Could not record or load runs|The database is unavailable/ }),
  ).toBeVisible();
  await expect(page.locator(".file-controls")).toHaveAttribute("open", "");
  await page.screenshot({
    path: out + "/checker-390-db-down.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: out + "/checker-1440-db-down.png",
    fullPage: true,
  });
  await mongo.start();
  await expect
    .poll(async () => (await fetch(url + "/ready")).status)
    .toBe(200);
  await page.getByRole("button", { name: "Run check", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Download CSV", exact: true }),
  ).toBeEnabled();
  await page.goto(url);
  const footer = page.locator(".site-footer");
  const coveredBeforeScroll = await footer.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(innerWidth / 2, rect.top + rect.height / 2);
    return !hit?.closest(".site-footer");
  });
  expect(coveredBeforeScroll).toBe(true);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => footer.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(innerWidth / 2, rect.top + rect.height / 2);
    return hit?.closest(".site-footer") === element;
  })).toBe(true);
  expect(await footer.getByText("CSV Preflight").isVisible()).toBe(true);
  expect(errors).toEqual([]);
  writeFileSync(
    `${out}/browser-observations.json`,
    JSON.stringify(
      {
        assertions: evidence,
        pageErrors: errors,
        exactFixtureIssueCopy: true,
        reducedMotion: true,
        isolatedDBOutageAndRecovery: true,
        footerDrawerRevealed: true,
      },
      null,
      2,
    ),
  );
  success = true;
  console.log(
    "PASS UI " +
      round +
      " all widths, three exact fixture cases, real checker results/errors/export block, dark and reduced-motion",
  );
} finally {
  if (!success)
    await page
      ?.screenshot({ path: `${out}/failure.png`, fullPage: true })
      .catch(() => {});
  await context?.tracing.stop({ path: `${out}/trace.zip` }).catch(() => {});
  await browser?.close();
  child.kill();
  await mongo.stop();
  writeFileSync(`${out}/server.log`, logs);
}
