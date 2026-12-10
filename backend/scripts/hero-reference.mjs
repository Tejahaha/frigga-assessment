import assert from "node:assert/strict";

export const heroTitle = "Check your CSV before import";

// Compare the animated heading to a separate real browser rendering with motion
// disabled, so the new type is intentional while SplitText must preserve layout.
export async function measurePlainHero(browser, url, widths) {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  const reference = [];
  try {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 1000 });
      if (!reference.length) await page.goto(url);
      await page.locator("#landing-title").waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.equal(
        (await page.locator("#landing-title .scrambled-text-visual").innerText())
          .replace(/\s+/g, " ")
          .trim(),
        heroTitle,
      );
      assert.equal(await page.locator(".scrambled-text-glyph").count(), 0);
      const data = await page.locator("#landing-title").evaluate((el) => {
        const rect = el.getBoundingClientRect(),
          style = getComputedStyle(el);
        return {
          viewport: innerWidth,
          width: rect.width,
          height: rect.height,
          font: style.fontFamily,
          fontSize: style.fontSize,
          color: style.color,
          secondary: getComputedStyle(el.querySelector(".hero-title-secondary"))
            .color,
          serifLoaded: [...document.fonts].some(
            (font) =>
              font.family.replaceAll('"', "") === "Instrument Serif" &&
              font.status === "loaded",
          ),
          sansLoaded: [...document.fonts].some(
            (font) =>
              font.family.replaceAll('"', "") === "Instrument Sans" &&
              font.status === "loaded",
          ),
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      assert.match(data.font, /Instrument Serif/);
      assert.equal(data.serifLoaded, true);
      assert.equal(data.sansLoaded, true);
      assert.equal(data.overflow, false);
      reference.push(data);
    }
    return reference;
  } finally {
    await context.close();
  }
}
