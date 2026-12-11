import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { heroTitle, measurePlainHero } from "./hero-reference.mjs";
process.env.PLAYWRIGHT_BROWSERS_PATH = path.resolve(".cache/playwright");
process.env.TEMP = path.resolve(".runtime");
process.env.TMP = process.env.TEMP;
const { chromium, expect } = await import("@playwright/test");
const { isolatedMongo } = await import("../../.runtime/compiled/backend/scripts/mongo.js");
const out = "evidence/ghost";
mkdirSync(out, { recursive: true });
const mongo = await isolatedMongo();
const child = spawn(process.execPath, ["dist/backend/src/main.js"], {
  env: {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: "3195",
    MONGO_URI: mongo.getUri(),
    MONGO_DB: "csv_preflight_test_ghost",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let logs = "";
child.stdout.on("data", (chunk) => {
  logs += chunk;
});
child.stderr.on("data", (chunk) => {
  logs += chunk;
});
let browser, context, fallback, page;
const results = { widths: [], errors: [] };
const url = "http://127.0.0.1:3195";
try {
  for (let i = 0; i < 60 && !logs.includes("listening"); i++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  if (!logs.includes("listening"))
    throw new Error("Owned Ghost server failed to start");
  browser = await chromium.launch();
  const baseline = await measurePlainHero(
    browser,
    url,
    [1440, 1024, 768, 390, 320, 1920],
  );
  context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await context.tracing.start({ screenshots: true, snapshots: true });
  await context.addInitScript(() => {
    window.__ghost = { frames: 0, sampleRequested: false, sample: null };
    const original = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      const result = original.apply(this, args);
      if (
        this.canvas.classList.contains("ghost-fibers-canvas") &&
        !this.getParameter(this.FRAMEBUFFER_BINDING)
      ) {
        window.__ghost.frames++;
        if (window.__ghost.sampleRequested) {
          const pixels = new Uint8Array(
            this.drawingBufferWidth * this.drawingBufferHeight * 4,
          );
          this.readPixels(
            0,
            0,
            this.drawingBufferWidth,
            this.drawingBufferHeight,
            this.RGBA,
            this.UNSIGNED_BYTE,
            pixels,
          );
          let colored = 0,
            alphaMax = 0,
            checksum = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i + 3] > 0) colored++;
            alphaMax = Math.max(alphaMax, pixels[i + 3]);
            checksum =
              (checksum +
                pixels[i] * 3 +
                pixels[i + 1] * 5 +
                pixels[i + 2] * 7 +
                pixels[i + 3]) %
              2147483647;
          }
          window.__ghost.sample = {
            colored,
            alphaMax,
            checksum,
            error: this.getError(),
          };
          window.__ghost.sampleRequested = false;
        }
      }
      return result;
    };
  });
  page = await context.newPage();
  page.on("pageerror", (error) => results.errors.push(error.message));
  await page.goto(url);
  const canvas = page.locator(".hero-fibers canvas");
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  results.renderer = await canvas.evaluate((el) => {
    const gl = el.getContext("webgl2");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return info
      ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
  });
  await expect
    .poll(() => page.evaluate(() => window.__ghost.frames))
    .toBeGreaterThan(2);
  // Wait only for the intentional source intro to draw in, then read actual GPU output.
  await page.waitForTimeout(2800);
  const sample = async () => {
    await page.evaluate(() => {
      window.__ghost.sampleRequested = true;
    });
    await expect
      .poll(() => page.evaluate(() => window.__ghost.sampleRequested))
      .toBe(false);
    return page.evaluate(() => window.__ghost.sample);
  };
  results.darkFirstPixels = await sample();
  expect(results.darkFirstPixels.colored).toBeGreaterThan(100);
  expect(results.darkFirstPixels.alphaMax).toBeGreaterThan(0);
  expect(results.darkFirstPixels.error).toBe(0);
  const nextSample = await sample();
  expect(nextSample.checksum).not.toBe(results.darkFirstPixels.checksum);
  results.actualAnimation = true;
  // Freeze time for responsive visual comparisons; motion itself is proved above
  // and resumed below. This also avoids racing moving pixels between screenshots.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const before of baseline) {
    await page.setViewportSize({ width: before.viewport, height: 1000 });
    await page.evaluate(() => document.fonts.ready);
    const geometry = await page.locator(".hero-viewport").evaluate((hero) => {
      const h = hero.getBoundingClientRect();
      const content = hero.querySelector(".hero").getBoundingClientRect();
      const layer = hero.querySelector(".hero-fibers");
      const c = layer.querySelector("canvas").getBoundingClientRect();
      const title = hero.querySelector("h1").getBoundingClientRect();
      const example = hero.querySelector(".record-scene").getBoundingClientRect();
      return {
        hero: { x: h.x, y: h.y, width: h.width, height: h.height },
        content: { x: content.x, width: content.width },
        canvas: { x: c.x, y: c.y, width: c.width, height: c.height },
        titleWidth: title.width,
        titleHeight: title.height,
        exampleCenter: example.x + example.width / 2,
        viewportWidth: document.documentElement.clientWidth,
        pointerEvents: getComputedStyle(layer).pointerEvents,
        overflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    expect(geometry.canvas).toEqual(geometry.hero);
    // Background must reach both viewport edges, even beyond the content cap.
    expect(geometry.canvas.x).toBe(0);
    expect(geometry.canvas.width).toBe(geometry.viewportWidth);
    expect(geometry.content.width).toBe(Math.min(geometry.viewportWidth, 1280));
    expect(geometry.content.x).toBe(
      (geometry.viewportWidth - geometry.content.width) / 2,
    );
    expect(geometry.pointerEvents).toBe("none");
    expect(geometry.overflow).toBe(false);
    expect(Math.abs(geometry.exampleCenter - geometry.viewportWidth / 2)).toBeLessThan(1);
    expect(Math.abs(geometry.titleWidth - before.width)).toBeLessThan(1);
    expect(Math.abs(geometry.titleHeight - before.height)).toBeLessThan(1);
    await page.getByRole("button", { name: "Duplicate", exact: true }).click();
    const clipped = await page.locator(".record-sheet").evaluate((sheet) => {
      return [".record-fields", ".record-decision"].some((selector) => {
        const element = sheet.querySelector(selector);
        return element.scrollHeight > element.clientHeight;
      });
    });
    expect(clipped).toBe(false);
    await page
      .getByRole("button", { name: "Invalid email", exact: true })
      .click();
    await expect(page.locator(".decision-title")).toHaveText("\"missing-at\" is not a valid email: it needs a name, @ and a dotted domain.");
    await page.getByRole("button", { name: "Passing", exact: true }).click();
    await page.screenshot({
      path: `${out}/landing-${before.viewport}-dark.png`,
      fullPage: true,
    });
    results.widths.push({ viewport: before.viewport, ...geometry });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => scrollTo(0, 0));
  const mobileFrames = await page.evaluate(() => window.__ghost.frames);
  await expect
    .poll(() => page.evaluate(() => window.__ghost.frames))
    .toBeGreaterThan(mobileFrames + 4);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Dark theme only: no toggle, and the page loads dark.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: /Switch to (dark|light) theme/ })).toHaveCount(0);
  results.darkPixels = await sample();
  expect(results.darkPixels.colored).toBeGreaterThan(100);
  expect(results.darkPixels.error).toBe(0);
  await page.screenshot({
    path: `${out}/landing-1440-dark-after-samples.png`,
    fullPage: true,
  });
  // Offscreen animation must stop without removing the canvas or losing layout.
  // At1000px height the short desktop page cannot scroll the entire hero out.
  // Establish and assert a genuinely offscreen hero before testing its pause.
  await page.setViewportSize({ width: 1440, height: 600 });
  await page.evaluate(() =>
    scrollTo({
      top: document.documentElement.scrollHeight,
      behavior: "instant",
    }),
  );
  await expect
    .poll(() =>
      page.locator(".hero").evaluate((el) => el.getBoundingClientRect().bottom),
    )
    .toBeLessThan(0);
  await page.waitForTimeout(200);
  const offscreenFrames = await page.evaluate(() => window.__ghost.frames);
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__ghost.frames)).toBe(
    offscreenFrames,
  );
  results.offscreenPaused = true;
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await expect
    .poll(() => page.evaluate(() => window.__ghost.frames))
    .toBeGreaterThan(offscreenFrames);
  // The live preference must stop both ongoing animation and pointer-triggered renders.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(200);
  const reducedFrames = await page.evaluate(() => window.__ghost.frames);
  await page.mouse.move(500, 300);
  await page.mouse.click(500, 300);
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__ghost.frames)).toBe(reducedFrames);
  results.liveReducedMotion = true;
  await page.screenshot({ path: `${out}/landing-reduced.png`, fullPage: true });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect
    .poll(() => page.evaluate(() => window.__ghost.frames))
    .toBeGreaterThan(reducedFrames);
  // Exercise the browser's actual context-loss extension and React recovery.
  const canLose = await canvas.evaluate((el) => {
    window.__ghostLoss = el
      .getContext("webgl2")
      .getExtension("WEBGL_lose_context");
    if (!window.__ghostLoss) return false;
    window.__ghostLoss.loseContext();
    return true;
  });
  expect(canLose).toBe(true);
  await expect(canvas).toHaveAttribute("data-renderer", "lost");
  await expect(page.locator(".hero .action-link")).toBeVisible();
  await page.evaluate(() => window.__ghostLoss.restoreContext());
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  results.contextRecovered = true;
  await page.waitForTimeout(2800);
  const recovered = await sample();
  expect(recovered.colored).toBeGreaterThan(100);
  expect(recovered.error).toBe(0);
  results.recoveredPixels = recovered;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(canvas).toHaveAttribute("data-renderer", "ready");
  await page.waitForTimeout(200);
  const initialStatic = await page.evaluate(() => window.__ghost.frames);
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.__ghost.frames)).toBe(initialStatic);
  results.initialReducedMotion = true;
  await page.locator(".hero .action-link").click();
  // Signed out, the checker sends visitors to sign in first and back afterwards.
  await expect(page).toHaveURL(/\/login\?next=%2Fcheck$/);
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  // Sign-in reuses the hero's fibers for continuity; the hero layer itself is gone.
  await expect(page.locator(".hero-fibers")).toHaveCount(0);
  await expect(page.locator(".auth-fibers canvas")).toHaveAttribute("data-renderer", "ready");
  results.signInSharesHeroFibers = true;
  // Missing WebGL is an optional decorative fallback, never a blank landing page.
  fallback = await browser.newContext({ reducedMotion: "reduce" });
  await fallback.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      if (kind === "webgl2") return null;
      return original.call(this, kind, ...args);
    };
  });
  const noWebGL = await fallback.newPage();
  noWebGL.on("pageerror", (error) => results.errors.push(error.message));
  await noWebGL.goto(url);
  await expect(noWebGL.locator(".hero-fibers canvas")).toHaveAttribute(
    "data-renderer",
    "unavailable",
  );
  await expect(
    noWebGL.getByRole("heading", {
      name: heroTitle,
      exact: true,
    }),
  ).toBeVisible();
  await noWebGL.locator(".hero .action-link").click();
  await expect(noWebGL.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  results.noWebGLFallback = true;
  expect(results.errors).toEqual([]);
  writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
  console.log(
    "PASS GhostFibers actual WebGL pixels, dark only, viewport-wide hero at six widths, centered content, interactions, offscreen/reduced pause, context recovery and no-WebGL fallback",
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
  if (fallback) await fallback.close();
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
