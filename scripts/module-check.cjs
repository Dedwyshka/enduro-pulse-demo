const { fixture, origin } = require("./visual.cjs");
const { CSS_MODULES } = require("./css-manifest.cjs");
const pw = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");

async function check(browser, root, width) {
  const { page, errors } = await fixture(browser, width, { root });
  page.setDefaultTimeout(15000);
  const loadedApp = [];
  const loadedRiders = [];
  const loadedAdmin = [];
  const loadedCss = [];
  page.on("request", request => {
    const reqPath = new URL(request.url()).pathname;
    if (reqPath === "/app.js" || reqPath.startsWith("/assets/app/")) loadedApp.push(reqPath);
    if (reqPath === "/assets/riders.js" || /^\/assets\/riders-[\w-]+\.js$/.test(reqPath)) loadedRiders.push(reqPath);
    if (reqPath === "/assets/editor.js" || reqPath === "/assets/admin-store.js" || reqPath.startsWith("/assets/admin/")) loadedAdmin.push(reqPath);
    if (reqPath === "/styles.css" || reqPath.startsWith("/assets/styles/")) loadedCss.push(reqPath);
  });
  await page.addInitScript(() => {
    const on = EventTarget.prototype.addEventListener;
    const off = EventTarget.prototype.removeEventListener;
    const counts = window.listenerCounts = {};
    const active = new WeakMap();
    const targetName = t => (t === window ? "window" : t === document ? "document" : t?.id);
    const captureFlag = opts => (typeof opts === "boolean" ? opts : Boolean(opts && opts.capture));
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      const name = targetName(this);
      if (listener && ["window", "document", "viewRoot", "globalSearch", "modalBody"].includes(name)) {
        const key = name + "." + type;
        const cap = captureFlag(options);
        let map = active.get(this);
        if (!map) { map = new Map(); active.set(this, map); }
        let set = map.get(type + ":" + cap);
        if (!set) { set = new Set(); map.set(type + ":" + cap, set); }
        if (!set.has(listener)) {
          set.add(listener);
          counts[key] = (counts[key] || 0) + 1;
        }
      }
      return on.call(this, type, listener, options);
    };
    EventTarget.prototype.removeEventListener = function (type, listener, options) {
      const name = targetName(this);
      if (listener && ["window", "document", "viewRoot", "globalSearch", "modalBody"].includes(name)) {
        const key = name + "." + type;
        const cap = captureFlag(options);
        const set = active.get(this)?.get(type + ":" + cap);
        if (set?.delete(listener)) {
          if ((counts[key] || 0) <= 1) delete counts[key];
          else counts[key] -= 1;
        }
      }
      return off.call(this, type, listener, options);
    };
  });
  try {
    await page.goto(origin + "/#/home");
    await page.locator("#homeRidePlanner").waitFor();
    assert.equal(new Set(loadedApp).size, loadedApp.length);
    assert.ok(loadedApp.includes("/app.js"));
    const expectedApp = root === "." ? fs.readdirSync("assets/app").filter(n => n.endsWith(".js")).length : 0;
    assert.equal(loadedApp.length, expectedApp + 1);

    const expectedRiders = root === "." ? fs.readdirSync("assets").filter(n => /^riders-[\w-]+\.js$/.test(n)).length + 1 : 1;
    assert.equal(new Set(loadedRiders).size, loadedRiders.length);
    assert.equal(loadedRiders.length, expectedRiders);
    assert.ok(loadedRiders.includes("/assets/riders.js"));

    const expectedAdmin = root === "." ? fs.readdirSync("assets/admin").filter(n => n.endsWith(".js")).length + 2 : 1;
    assert.equal(new Set(loadedAdmin).size, loadedAdmin.length);
    assert.equal(loadedAdmin.length, expectedAdmin);
    assert.ok(loadedAdmin.includes("/assets/editor.js"));

    if (root === ".") {
      assert.deepEqual(loadedCss, CSS_MODULES.map(f => "/" + f));
    } else {
      assert.deepEqual(loadedCss, ["/styles.css"]);
    }

    const cycle = async () => {
      for (const [route, selector] of [
        ["shops", "[data-shop-card]"], ["events", ".club-panel"], ["rentals", "[data-rental-card=r1]"],
        ["ride", ".ep-ride"], ["home", "#homeRidePlanner"]
      ]) {
        await page.goto(origin + "/#/" + route);
        await page.locator("#viewRoot " + selector).first().waitFor({ state: "attached" });
      }
      return page.evaluate(() => window.listenerCounts);
    };
    const before = await cycle();
    assert.equal(before["window.hashchange"], 1);
    assert.equal(before["modalBody.submit"], 1);
    assert.deepEqual(await cycle(), before);
    assert.equal(loadedApp.length, expectedApp + 1);
    assert.deepEqual(errors, []);
    console.log(root, width, "два прохода без повторной регистрации", {
      app: loadedApp.length, riders: loadedRiders.length, admin: loadedAdmin.length, css: loadedCss.length
    });
  } finally { await page.close(); }
}

async function run() {
  const engine = process.argv[2] || "chromium";
  const browser = await pw[engine].launch();
  console.log(engine, browser.version());
  try {
    for (const root of [".", "output/public"]) for (const width of [390, 1366]) await check(browser, root, width);
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
