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
  assert.match(html, /<meta\s+name="theme-color"\s+content="#101010">/);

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
    for (const item of ["index.html", "styles.css", "app.js", "data.js", "assets"]) {
      fs.cpSync(path.join(root, item), path.join(tmp, item), { recursive: true });
    }
    cp.execFileSync(process.execPath, [path.join(root, "scripts/public-pages.cjs"), tmp], {
      cwd: root,
      stdio: "pipe",
    });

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
      assert.match(pageHtml, /<meta\s+name="theme-color"\s+content="#101010">/, rel);
      assert.match(pageHtml, /styles\.css\?v=[a-f0-9]{16}/, rel);
    }

    for (const [, asset] of builtIndex.matchAll(/(?:src|href)="\.\/([^"?#]+)/g)) {
      assert.equal(fs.existsSync(path.join(tmp, asset)), true, "Битая ссылка в собранном index.html: " + asset);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
