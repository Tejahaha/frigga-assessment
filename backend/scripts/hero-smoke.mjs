import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { heroTitle, measurePlainHero } from "./hero-reference.mjs";
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve(".cache/playwright");
process.env.TEMP = path.resolve(".runtime");
process.env.TMP = process.env.TEMP;
const { chromium, expect } = await import("@playwright/test");
const { isolatedMongo } = await import("../../.runtime/compiled/backend/scripts/mongo.js");
const out = "evidence/scrambled";
mkdirSync(out, { recursive: true });
const expected = heroTitle.replace(/\s/g, "");
const url = "http://127.0.0.1:3194";
const mongo = await isolatedMongo();
const child = spawn(process.execPath, ["dist/backend/src/main.js"], {
  env: {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: "3194",
    MONGO_URI: mongo.getUri(),
    MONGO_DB: "csv_preflight_test_hero",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
child.stdout.on("data", (b) => {
  logs += b;
});
child.stderr.on("data", (b) => {
  logs += b;
});
let browser, context, page;
const results = { widths: [], errors: [] };
const glyphText = async () =>
  (await page.locator(".scrambled-text-glyph").allTextContents())
    .join("")
    .replace(/\s/g, "");
const restored = async () => {
  await expect.poll(glyphText).toBe(expected);
};
try {
  for (let i = 0; i < 60 && !logs.includes("listening"); i++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  if (!logs.includes("listening"))
    throw new Error("Owned hero server failed to start");
  browser = await chromium.launch();
  const baseline = await measurePlainHero(
    browser,
    url,
    [1440, 1024, 768, 390, 320],
  );
  writeFileSync(
    `${out}/hero-plain-reference.json`,
    JSON.stringify(baseline, null, 2),
  );
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await context.tracing.start({ screenshots: true, snapshots: true });
  await context.addInitScript(() => {
    window.__heroMutations = 0;
    window.__heroScrambledFrame = false;
    window.__heroScrambledFrames = 0;
    const observeFrame = () => {
      const glyphs = [...document.querySelectorAll(".scrambled-text-glyph")];
      if (
        glyphs.some(
          (el) => el.textContent !== el.previousElementSibling?.textContent,
        )
      ) {
        window.__heroScrambledFrame = true;
        window.__heroScrambledFrames++;
      }
      requestAnimationFrame(observeFrame);
    };
    requestAnimationFrame(observeFrame);
    new MutationObserver((records) => {
      for (const record of records) {
        const el =
          record.target.nodeType === Node.ELEMENT_NODE
            ? record.target
            : record.target.parentElement;
        if (el?.closest?.(".scrambled-text-glyph")) window.__heroMutations++;
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  page = await context.newPage();
  page.on("pageerror", (error) => results.errors.push(error.message));
  await page.goto(url);
  await page.locator(".scrambled-text-glyph").first().waitFor();
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: heroTitle,
      exact: true,
    }),
  ).toHaveCount(1);
  await expect(page.locator(".hero .action-link")).toBeVisible();
  // Observe an actual animation frame during startup, even if automation
  // reaches the page after the brief intro has finished.
  await expect
    .poll(() => page.evaluate(() => window.__heroScrambledFrame))
    .toBe(true);
  await page.screenshot({ path: `${out}/intro-observed.png` });
  await restored();
  const alignment = await page
    .locator(".scrambled-text-glyph")
    .evaluateAll((els) =>
      els.map((el) => {
        // Compare text baselines, not an absolute span's line box to an inline
        // span's font box (their top coordinates differ by half the leading).
        const range = document.createRange();
        range.selectNodeContents(el);
        const glyph = range.getBoundingClientRect();
        range.selectNodeContents(el.previousElementSibling);
        const original = range.getBoundingClientRect();
        return {
          centerError: Math.abs(
            glyph.x + glyph.width / 2 - (original.x + original.width / 2),
          ),
          topError: Math.abs(glyph.y - original.y),
        };
      }),
    );
  expect(Math.max(...alignment.map((char) => char.centerError))).toBeLessThan(
    1,
  );
  expect(Math.max(...alignment.map((char) => char.topError))).toBeLessThan(1);
  results.glyphsAlignedWithOriginals = true;
  results.introMutationCount = await page.evaluate(
    () => window.__heroMutations,
  );
  expect(results.introMutationCount).toBeGreaterThan(0);
  results.introRestored = true;
  // A real pointer move and click must each change visible glyphs and settle.
  const glyph = await page
    .locator(".scrambled-text-glyph")
    .first()
    .boundingBox();
  let previousFrames = await page.evaluate(() => window.__heroScrambledFrames);
  await page.mouse.move(glyph.x + glyph.width / 2, glyph.y + glyph.height / 2);
  await expect
    .poll(() => page.evaluate(() => window.__heroScrambledFrames))
    .toBeGreaterThan(previousFrames);
  await page.mouse.move(1, 1);
  await restored();
  results.pointerRestored = true;
  const bounds = await page.locator(".scrambled-text").boundingBox();
  previousFrames = await page.evaluate(() => window.__heroScrambledFrames);
  await page.mouse.click(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await expect
    .poll(() => page.evaluate(() => window.__heroScrambledFrames))
    .toBeGreaterThan(previousFrames);
  await page.mouse.move(1, 1);
  await restored();
  results.clickRestored = true;
  for (const before of baseline) {
    await page.setViewportSize({ width: before.viewport, height: 1000 });
    await page.evaluate(() => document.fonts.ready);
    await restored();
    const after = await page.locator("#landing-title").evaluate((el) => {
      const rect = el.getBoundingClientRect(),
        style = getComputedStyle(el);
      return {
        width: rect.width,
        height: rect.height,
        font: style.fontFamily,
        fontSize: style.fontSize,
        color: style.color,
        secondary: getComputedStyle(
          el.querySelector(".scrambled-text-visual .hero-title-secondary"),
        ).color,
        overflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    expect(Math.abs(after.height - before.height)).toBeLessThan(1);
    expect(Math.abs(after.width - before.width)).toBeLessThan(1);
    for (const key of ["font", "fontSize", "color", "secondary"])
      expect(after[key]).toBe(before[key]);
    expect(after.overflow).toBe(false);
    await page.screenshot({
      path: `${out}/after-${before.viewport}.png`,
      fullPage: true,
    });
    results.widths.push({ viewport: before.viewport, ...after });
  }
  // Resizing the existing split must also update pointer geometry.
  const resizedGlyph = await page
    .locator(".scrambled-text-glyph")
    .first()
    .boundingBox();
  previousFrames = await page.evaluate(() => window.__heroScrambledFrames);
  await page.mouse.move(
    resizedGlyph.x + resizedGlyph.width / 2,
    resizedGlyph.y + resizedGlyph.height / 2,
  );
  await expect
    .poll(() => page.evaluate(() => window.__heroScrambledFrames))
    .toBeGreaterThan(previousFrames);
  await page.mouse.move(1, 1);
  await restored();
  results.resizedPointerRestored = true;
  // Change reduced motion while a click effect is active; all split DOM should revert.
  await page.locator(".scrambled-text").click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".scrambled-text-glyph")).toHaveCount(0);
  await expect(page.locator(".scrambled-text-visual")).toHaveText(
    "Check your CSVbefore import",
  );
  let beforeMutations = await page.evaluate(() => window.__heroMutations);
  await page.locator(".scrambled-text").hover();
  await page.locator(".scrambled-text").click();
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__heroMutations)).toBe(
    beforeMutations,
  );
  results.dynamicReducedMotion = true;
  // Turning motion back on rebuilds just one set, without duplicate StrictMode spans.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(page.locator(".scrambled-text-glyph")).toHaveCount(
    expected.length,
  );
  await page.mouse.move(1, 1);
  await restored();
  results.motionReenabled = true;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".scrambled-text-glyph")).toHaveCount(0);
  beforeMutations = await page.evaluate(() => window.__heroMutations);
  await page.locator(".scrambled-text").hover();
  await page.locator(".scrambled-text").click();
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__heroMutations)).toBe(
    beforeMutations,
  );
  results.initialReducedMotion = true;
  await page.screenshot({ path: `${out}/reduced-320.png`, fullPage: true });
  await page.locator(".hero .action-link").click();
  await expect(page.locator("#file")).toBeVisible();
  results.ctaNavigated = true;
  expect(results.errors).toEqual([]);
  writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
  console.log(
    "PASS hero intro, hover/click restore, five baseline layouts, semantic h1, initial/live reduced motion, resize and CTA",
  );
} catch (error) {
  if (page)
    await page
      .screenshot({ path: `${out}/failure.png`, fullPage: true })
      .catch(() => {});
  throw error;
} finally {
  writeFileSync(`${out}/server.log`, logs);
  if (context) await context.tracing.stop({ path: `${out}/trace.zip` });
  if (browser) await browser.close();
  child.kill();
  await new Promise((resolve) => {
    if (child.exitCode !== null) resolve();
    else {
      const timer = setTimeout(resolve, 5000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    }
  });
  await mongo.stop();
}
