const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const vm = require("node:vm");

const root = path.join(__dirname, "..");

test("index.html и applyTheme поддерживают favicon и meta[name=theme-color]", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href="data:image\/svg\+xml,/);
  assert.match(html, /<meta\s+name="theme-color"\s+content="#0d1016">/);

  let themeAttr = "dark";
  let themeColor = "#101010";
  const fakeClassList = () => ({ add() {}, remove() {} });
  const env = vm.createContext({
    EnduroModules: {},
    document: {
      documentElement: { setAttribute(name, val) { if (name === "data-theme") themeAttr = val; } },
      querySelector(sel) {
        if (sel === 'meta[name="theme-color"]') {
          return { setAttribute(name, val) { if (name === "content") themeColor = val; } };
        }
        return null;
      },
    },
    window: { localStorage: { setItem() {} } },
  });
  vm.runInContext(fs.readFileSync(path.join(root, "assets/app/ui.js"), "utf8"), env);
  const state = { theme: "dark", reportedKeys: [] };
  const ui = env.EnduroModules.ui({
    THEME_STORAGE_KEY: "ep-theme",
    state,
    themeIconSun: { classList: fakeClassList() },
    themeIconMoon: { classList: fakeClassList() },
    modalOverlay: {},
    toastEl: { classList: fakeClassList() },
    getUserProfile: () => ({}),
    renderAvatarInner: () => "",
  });
  ui.applyTheme("light");
  assert.equal(themeAttr, "light");
  assert.equal(themeColor, "#f7f5f4");
  ui.applyTheme("dark");
  assert.equal(themeAttr, "dark");
  assert.equal(themeColor, "#101010");
});

test("public-pages.cjs добавляет favicon/theme-color на статические страницы и удаляет склеенные исходники", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ep-public-build-"));
  try {
    for (const item of ["index.html", "styles.css", "app.js", "data.js", "manifest.webmanifest", "sw.js", "assets"]) {
      fs.cpSync(path.join(root, item), path.join(tmp, item), { recursive: true });
    }
    // Монитор мог обновить только JS после копирования assets в public.
    const catalogPath = path.join(tmp, "assets/shop-catalog.json");
    fs.writeFileSync(catalogPath, '{"products":[{"id":"stale"}]}');
    cp.execFileSync(process.execPath, [path.join(root, "scripts/public-pages.cjs"), tmp], {
      cwd: root,
      stdio: "pipe",
    });

    const expected = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(tmp, "assets/shop-catalog.js"), "utf8"), expected);
    assert.ok(JSON.stringify(JSON.parse(fs.readFileSync(catalogPath, "utf8"))) === JSON.stringify(expected.window.ENDURO_SHOP_CATALOG),
      "JSON для переходов внутри сайта должен совпадать с JS для прямого входа");
    assert.equal(fs.existsSync(path.join(tmp, "assets/styles")), false, "assets/styles должен быть удалён после склейки");
    assert.equal(fs.existsSync(path.join(tmp, "assets/app")), false, "assets/app должен быть удалён после склейки");
    assert.equal(fs.existsSync(path.join(tmp, "assets/admin")), false, "assets/admin должен быть удалён после склейки");
    assert.equal(fs.existsSync(path.join(tmp, "assets/admin-store.js")), false, "assets/admin-store.js должен быть удалён после склейки");
    assert.equal(fs.existsSync(path.join(tmp, "assets/riders-garage.js")), false, "assets/riders-garage.js должен быть удалён");
    assert.equal(fs.existsSync(path.join(tmp, "assets/riders-map.js")), false, "assets/riders-map.js должен быть удалён");
    assert.equal(fs.existsSync(path.join(tmp, "assets/market.js")), false, "assets/market.js должен быть удалён после инлайна");
    assert.equal(fs.existsSync(path.join(tmp, "assets/riders.js")), true);
    assert.equal(fs.existsSync(path.join(tmp, "assets/editor.js")), true);
    assert.equal(fs.existsSync(path.join(tmp, "styles.css")), true);
    assert.equal(fs.existsSync(path.join(tmp, "app.js")), true);

    const builtIndex = fs.readFileSync(path.join(tmp, "index.html"), "utf8");
    assert.match(builtIndex, /<link\s+rel="stylesheet"\s+href="\.\/styles\.css\?v=[a-f0-9]{16}">/);
    assert.match(builtIndex, /<script\s+defer\s+src="\.\/app\.js\?v=[a-f0-9]{16}"><\/script>/);
    assert.match(builtIndex, /<script\s+defer\s+src="\.\/assets\/riders\.js\?v=[a-f0-9]{16}"><\/script>/);
    assert.match(builtIndex, /<script\s+defer\s+src="\.\/assets\/editor\.js\?v=[a-f0-9]{16}"><\/script>/);
    assert.doesNotMatch(builtIndex, /assets\/(?:styles|app|admin)\//);
    assert.doesNotMatch(builtIndex, /assets\/admin-store\.js/);
    assert.doesNotMatch(builtIndex, /assets\/riders-[\w-]+\.js/);
    assert.match(builtIndex, /<meta\s+property="og:image"\s+content="https:\/\/[^"]+\/assets\/profile\/banner-forest\.webp">/);

    const bundledEditorEnv = vm.createContext({ window: {}, URL, Date });
    vm.runInContext(fs.readFileSync(path.join(tmp, "assets/editor.js"), "utf8"), bundledEditorEnv, { filename: "public/assets/editor.js" });
    assert.equal(typeof bundledEditorEnv.window.EnduroAdminStore, "object");
    assert.equal(typeof bundledEditorEnv.window.EnduroEditor, "object");

    for (const rel of ["404.html", "rentals/index.html", "rentals/r1/index.html"]) {
      const pageHtml = fs.readFileSync(path.join(tmp, rel), "utf8");
      assert.match(pageHtml, /<link\s+rel="icon"\s+type="image\/svg\+xml"/, rel);
      assert.match(pageHtml, /<meta\s+name="theme-color"\s+content="#0d1016">/, rel);
      assert.match(pageHtml, /styles\.css\?v=[a-f0-9]{16}/, rel);
    }

    // Проверка PWA-файлов, динамической версии sw.js и компактного JSON-спутника каталога
    assert.equal(fs.existsSync(path.join(tmp, "manifest.webmanifest")), true);
    assert.equal(fs.existsSync(path.join(tmp, "sw.js")), true);
    assert.equal(fs.existsSync(path.join(tmp, "assets/icons/icon-192.png")), true);
    assert.equal(fs.existsSync(path.join(tmp, "assets/shop-catalog.json")), true);

    const builtSw = fs.readFileSync(path.join(tmp, "sw.js"), "utf8");
    const rootSw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
    assert.match(rootSw, /const CACHE_VERSION = "v1";/, "Исходный sw.js должен сохранять fallback-версию v1");
    const swVerMatch = builtSw.match(/const CACHE_VERSION = "(v-[a-f0-9]{12})";/);
    assert.ok(swVerMatch, "public/sw.js должен получать хэш-версию вида v-<hash>");
    assert.notEqual(swVerMatch[1], "v1");
    assert.doesNotThrow(() => new vm.Script(builtSw, { filename: "public/sw.js" }));

    // Проверка sitemap.xml (> 700 URL)
    const sitemap = fs.readFileSync(path.join(tmp, "sitemap.xml"), "utf8");
    const urlCount = [...sitemap.matchAll(/<url>/g)].length;
    assert.ok(urlCount > 700, `Ожидалось > 700 URL в sitemap.xml, получено ${urlCount}`);

    // Проверка SEO-страниц (rentals, events, shops, news), OG-метатегов и валидности Schema.org JSON-LD
    const firstEventDir = fs.readdirSync(path.join(tmp, "events"), { withFileTypes: true }).find((d) => d.isDirectory())?.name;
    const firstShopDir = fs.readdirSync(path.join(tmp, "shops"), { withFileTypes: true }).find((d) => d.isDirectory())?.name;
    const firstNewsDir = fs.readdirSync(path.join(tmp, "news"), { withFileTypes: true }).find((d) => d.isDirectory())?.name;
    assert.ok(firstEventDir, "Должна быть сгенерирована хотя бы одна карточка events/<id>/index.html");
    assert.ok(firstShopDir, "Должна быть сгенерирована хотя бы одна карточка shops/<id>/index.html");
    assert.ok(firstNewsDir, "Должна быть сгенерирована хотя бы одна карточка news/<id>/index.html");
    for (const [rel, expectedType, expectedOgType] of [
      ["rentals/r1/index.html", "SportsActivityLocation", "place"],
      [`events/${firstEventDir}/index.html`, "SportsEvent", "article"],
      [`shops/${firstShopDir}/index.html`, "Product", "product"],
      [`news/${firstNewsDir}/index.html`, "NewsArticle", "article"],
    ]) {
      const html = fs.readFileSync(path.join(tmp, rel), "utf8");
      assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\//, rel);
      assert.match(html, /<meta\s+property="og:title"\s+content="[^"]+">/, rel);
      assert.match(html, /<meta\s+property="og:description"\s+content="[^"]+">/, rel);
      assert.match(html, /<meta\s+property="og:image"\s+content="https:\/\/[^"]+">/, rel);
      assert.match(html, /<meta\s+property="og:url"\s+content="https:\/\/[^"]+">/, rel);
      assert.match(html, new RegExp(`<meta\\s+property="og:type"\\s+content="${expectedOgType}">`), rel);
      assert.match(html, /<meta\s+name="twitter:card"\s+content="summary_large_image">/, rel);
      const ldMatches = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
      assert.ok(ldMatches.length >= 1, `Нет JSON-LD в ${rel}`);
      const parsed = ldMatches.map((m) => JSON.parse(m[1]));
      const types = parsed.flatMap((obj) => (Array.isArray(obj["@graph"]) ? obj["@graph"].map((g) => g["@type"]) : [obj["@type"]]));
      assert.ok(types.includes(expectedType), `В ${rel} ожидался @type=${expectedType}, найдено: ${types.join(",")}`);
    }

    const rentalHtml = fs.readFileSync(path.join(tmp, "rentals/r1/index.html"), "utf8");
    assert.match(rentalHtml, /<meta\s+property="og:image"\s+content="https:\/\/[^"]+\/assets\/rentals\/r1\.jpg">/);
    assert.match(rentalHtml, /<meta\s+property="og:description"\s+content="[^"]*₽[^"]*">/);
    const shopHtml = fs.readFileSync(path.join(tmp, `shops/${firstShopDir}/index.html`), "utf8");
    assert.doesNotMatch(shopHtml, /<meta\s+property="og:image"\s+content="[^"]*banner-forest\.webp">/, "Товар с фото должен использовать реальное og:image");
    const newsHtml = fs.readFileSync(path.join(tmp, `news/${firstNewsDir}/index.html`), "utf8");
    assert.match(newsHtml, /<meta\s+property="og:image"\s+content="https:\/\/[^"]+\/assets\/news\/[^"]+">/);

    for (const [, asset] of builtIndex.matchAll(/(?:src|href)="\.\/([^"?#]+)/g)) {
      assert.equal(fs.existsSync(path.join(tmp, asset)), true, "Битая ссылка в собранном index.html: " + asset);
    }

    // Проверка, что CACHE_VERSION в sw.js меняется при изменении содержимого сборки
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "ep-public-sw-hash-"));
    try {
      for (const item of ["index.html", "styles.css", "app.js", "data.js", "manifest.webmanifest", "sw.js", "assets"]) {
        fs.cpSync(path.join(root, item), path.join(tmp2, item), { recursive: true });
      }
      fs.appendFileSync(path.join(tmp2, "app.js"), "\n// cache-bust-test-marker\n");
      cp.execFileSync(process.execPath, [path.join(root, "scripts/public-pages.cjs"), tmp2], {
        cwd: root,
        stdio: "pipe",
      });
      const builtSw2 = fs.readFileSync(path.join(tmp2, "sw.js"), "utf8");
      const swVerMatch2 = builtSw2.match(/const CACHE_VERSION = "(v-[a-f0-9]{12})";/);
      assert.ok(swVerMatch2);
      assert.notEqual(swVerMatch2[1], swVerMatch[1], "CACHE_VERSION в sw.js должен меняться при изменении сборки");
    } finally {
      fs.rmSync(tmp2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
