// Запуск из корня проекта. Можно передать путь к готовой сборке первым аргументом.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { fixture, origin } = require("./visual.cjs");

async function check(browser, root) {
  const { page, errors } = await fixture(browser, 320, { root });
  try {
    await page.goto(origin + "/#/search?q=KTM");
    for (const section of ["products", "rentals"]) {
      await page.locator(`[data-search-section="${section}"] .search-feed-title`).first().waitFor({ state: "attached" });
    }
    for (const width of [320, 360, 390, 412, 430, 600, 768]) {
      await page.setViewportSize({ width, height: 844 });
      const widths = await page.locator(".search-feed-title").evaluateAll(nodes => nodes.map(n => n.clientWidth));
      assert.ok(widths.length && Math.min(...widths) >= 120, `Названия в поиске сжаты при ширине ${width}`);
    }
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(origin + "/#/admin");
    await page.locator('[data-studio-nav="settings"]').click();
    for (const section of ["settings", "shops", "reports"]) {
      await page.goto(origin + "/#/admin/" + section);
      const active = page.locator(`[data-studio-nav="${section}"][aria-current="page"]`);
      await active.waitFor();
      assert.ok(await active.evaluate(tab => {
        const t = tab.getBoundingClientRect(), n = tab.parentElement.getBoundingClientRect();
        return t.left >= n.left - 1 && t.right <= n.right + 1 && t.right <= innerWidth;
      }), `Активная вкладка за пределами меню: ${section}`);
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function run() {
  const browser = await chromium.launch();
  try { await check(browser, process.argv[2]); }
  finally { await browser.close(); }
}

module.exports = { check };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
