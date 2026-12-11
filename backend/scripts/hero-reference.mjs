import assert from "node:assert/strict";

export const heroTitle = "Check your CSV before import";

// Compare the SVG animation with the same heading's reduced-motion geometry.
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
        (await page.locator("#landing-title .stroke-text-fallback").innerText())
          .replace(/\s+/g, " ")
          .trim(),
        heroTitle,
      );
      await page.locator(".stroke-text[data-phase='settled']").waitFor();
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
          secondary: style.color,
          weight: style.fontWeight,
          boldLoaded: [...document.fonts].some(
            (font) =>
              font.family.replaceAll('"', "") === "Instrument Sans" &&
              font.weight === "700" &&
              font.status === "loaded",
          ),
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      assert.match(data.font, /Instrument Sans/);
      assert.equal(data.weight, "700");
      assert.equal(data.boldLoaded, true);
      assert.equal(data.overflow, false);
      reference.push(data);
    }
    return reference;
  } finally {
    await context.close();
  }
}
