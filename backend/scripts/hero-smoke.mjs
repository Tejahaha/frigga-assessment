import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { heroTitle, measurePlainHero } from "./hero-reference.mjs";
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve(".cache/playwright");
process.env.TEMP = path.resolve(".runtime");
process.env.TMP = process.env.TEMP;
const { chromium, expect } = await import("@playwright/test");
const { isolatedMongo } = await import("../../.runtime/compiled/backend/scripts/mongo.js");
const out = "evidence/stroke-text";
mkdirSync(out, { recursive: true });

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
const widths = [1440, 1024, 768, 390, 320];

try {
  for (let i = 0; i < 60 && !logs.includes("listening"); i++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  if (!logs.includes("listening")) throw new Error("Owned hero server failed to start");
  browser = await chromium.launch();
  const baseline = await measurePlainHero(browser, url, widths);
  writeFileSync(`${out}/hero-plain-reference.json`, JSON.stringify(baseline, null, 2));

  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.tracing.start({ screenshots: true, snapshots: true });
  await context.addInitScript(() => {
    window.strokePhases = new Set();
    window.strokeColors = [];
    const sample = () => {
      const root = document.querySelector(".stroke-text");
      if (root?.dataset.phase) window.strokePhases.add(root.dataset.phase);
      if (root?.dataset.phase === "fill") {
        const ink = root.querySelector("linearGradient");
        const wipe = root.querySelector("clipPath rect");
        window.strokeColors.push([Number(ink.getAttribute("x1")), Number(wipe.getAttribute("width"))]);
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  page = await context.newPage();
  page.on("pageerror", (error) => results.errors.push(error.message));
  const root = page.locator(".stroke-text");
  const heading = page.getByRole("heading", { level: 1, name: heroTitle, exact: true });
  const stops = root.locator("linearGradient stop");
  const waitForPhase = (phase) => expect(root).toHaveAttribute("data-phase", phase);
  const waitForOpening = async () => {
    await expect.poll(() => page.evaluate(() => window.strokePhases.has("draw"))).toBe(true);
    await expect.poll(() => page.evaluate(() => window.strokePhases.has("fill"))).toBe(true);
    await waitForPhase("settled");
    const frames = await page.evaluate(() => window.strokeColors);
    expect(new Set(frames.map(([edge]) => edge)).size).toBeGreaterThan(3);
    expect(new Set(frames.map(([, width]) => width)).size).toBeGreaterThan(3);
    expect(frames.at(-1)[0]).toBeGreaterThan(frames[0][0]);
    expect(frames.at(-1)[1]).toBeGreaterThan(frames[0][1]);
  };

  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(heading).toHaveCount(1);
  await expect(page.locator(".hero .action-link")).toBeVisible();
  await waitForOpening();
  await expect(stops).toHaveCount(4);
  expect(await stops.evaluateAll((items) => items.map((item) => item.getAttribute("stop-color"))))
    .toEqual(["#1e3fd8", "#38bdf8", "#a5d8ff", "#f6f8ff"]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForOpening();
  results.reloadReveal = true;

  for (const before of baseline) {
    await page.setViewportSize({ width: before.viewport, height: 1000 });
    await waitForPhase("settled");
    await expect.poll(() => root.locator(".stroke-text-outline > tspan").count())
      .toBe(before.viewport <= 800 ? 2 : 1);
    const after = await heading.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const text = el.querySelector(".stroke-text-outline");
      const bounds = text.getBBox();
      const matrix = text.getScreenCTM();
      const left = new DOMPoint(bounds.x, bounds.y).matrixTransform(matrix);
      const right = new DOMPoint(bounds.x + bounds.width, bounds.y + bounds.height).matrixTransform(matrix);
      const style = getComputedStyle(el);
      return {
        width: rect.width, height: rect.height, font: style.fontFamily,
        fontSize: style.fontSize, weight: style.fontWeight, color: style.color,
        overflow: document.documentElement.scrollWidth > innerWidth,
        inside: left.x >= rect.left - 1 && right.x <= rect.right + 1,
      };
    });
    expect(Math.abs(after.height - before.height)).toBeLessThan(1);
    expect(Math.abs(after.width - before.width)).toBeLessThan(1);
    for (const key of ["font", "fontSize", "weight", "color"]) expect(after[key]).toBe(before[key]);
    expect(after.overflow).toBe(false);
    expect(after.inside).toBe(true);
    await page.screenshot({ path: `${out}/after-${before.viewport}.png` });
    results.widths.push({ viewport: before.viewport, ...after });
  }

  await page.mouse.move(1, 1);
  await root.hover();
  await waitForPhase("redraw");
  const fillBefore = await root.locator("clipPath rect").getAttribute("width");
  await waitForPhase("settled");
  await expect(root.locator("clipPath rect")).toHaveAttribute("width", fillBefore);
  results.outlineRedraw = true;

  await page.mouse.move(1, 1);
  await root.hover();
  await waitForPhase("redraw");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await waitForPhase("settled");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForPhase("settled");
  await root.hover();
  expect(await page.evaluate(() => ["draw", "fill", "redraw"].some((phase) => window.strokePhases.has(phase)))).toBe(false);
  results.reducedMotion = true;
  await page.locator(".hero .action-link").click();
  await expect(page).toHaveURL(/\/login\?next=%2Fcheck$/);
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  results.ctaNavigated = true;
  expect(results.errors).toEqual([]);
  writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
  console.log("PASS stroke draw, traveling fill, reload, outline redraw, five responsive layouts, reduced motion and CTA");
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
