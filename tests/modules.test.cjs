const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { CSS_MODULES } = require("../scripts/css-manifest.cjs");

const root = path.join(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const lineCount = file => read(file).replace(/\r\n/g, "\n").split("\n").length - (read(file).endsWith("\n") ? 1 : 0);
const index = read("index.html");
const files = [...index.matchAll(/<script defer src="\.\/(assets\/app\/[\w-]+\.js)\?v=[\w-]+"><\/script>/g)];
const riderFiles = [...index.matchAll(/<script defer src="\.\/(assets\/riders(?:-[\w-]+)?\.js)\?v=[\w-]+"><\/script>/g)];
const cssLinks = [...index.matchAll(/<link rel="stylesheet" href="\.\/(assets\/styles\/[\w-]+\.css)\?v=[\w-]+">/g)];

test("EP-19 модули загружаются один раз до входа, сами не запускают обработчики", () => {
  const env = vm.createContext({});
  const diskAppFiles = fs.readdirSync(path.join(root, "assets/app"))
    .filter(name => name.endsWith(".js"))
    .map(name => "assets/app/" + name)
    .sort();
  const linkedAppFiles = files.map(m => m[1]);
  assert.equal(new Set(linkedAppFiles).size, linkedAppFiles.length, "Дубли скриптов в index.html");
  assert.deepEqual([...linkedAppFiles].sort(), diskAppFiles, "Все файлы в assets/app/ должны быть подключены в index.html");

  for (const [tag, file] of files) {
    assert.ok(index.indexOf(tag) < index.indexOf('src="./app.js'), file);
    vm.runInContext(read(file), env, { filename: file });
  }
  for (const name of [
    "state", "routing", "storage", "shop", "shopWishlist", "shopDetail", "rentals", "rentalsFeed",
    "dialogs", "dialogsRental", "dialogsSettings", "art", "artProfile", "interaction",
    "interactionShop", "interactionClub", "modalEvents", "modalSubmit", "account", "accountBulk",
    "accountLk", "topbar", "topbarPanels", "events", "forum", "profile", "search", "searchIndex",
    "newsText", "newsTranslate", "newsFetch", "newsFeed", "newsView", "admin", "adminHistory", "api"
  ]) {
    assert.equal(typeof env.EnduroModules?.[name], "function", name);
  }
  assert.equal(Object.keys(env.EnduroModules).length, files.length);
  const entryCode = read("app.js");
  for (const name of Object.keys(env.EnduroModules)) {
    assert.equal(entryCode.split("modules." + name + "(").length, 2, name);
  }
});

test("EP-19 каждый JS-модуль в assets/app/ и assets/riders*.js компактен (<= 400 строк)", () => {
  for (const [, file] of files) {
    const count = lineCount(file);
    assert.ok(count <= 400, `${file} имеет ${count} строк (лимит 400)`);
  }
  const diskRiders = fs.readdirSync(path.join(root, "assets"))
    .filter(name => /^riders(?:-[\w-]+)?\.js$/.test(name))
    .map(name => "assets/" + name)
    .sort();
  const linkedRiders = riderFiles.map(m => m[1]);
  assert.deepEqual([...linkedRiders].sort(), diskRiders, "Все модули riders должны быть подключены в index.html");
  assert.equal(linkedRiders.at(-1), "assets/riders.js", "assets/riders.js должен загружаться после подмодулей riders-*.js");
  for (const file of linkedRiders) {
    const count = lineCount(file);
    assert.ok(count <= 400, `${file} имеет ${count} строк (лимит 400)`);
    assert.ok(index.indexOf(file) < index.indexOf('src="./app.js'), `${file} должен грузиться до app.js`);
  }
});

test("EP-19 все 15 CSS-модулей подключены в index.html в точном порядке каскада", () => {
  assert.deepEqual(cssLinks.map(m => m[1]), [...CSS_MODULES]);
  const leafletIdx = index.indexOf("./assets/vendor/leaflet.css");
  const plannerIdx = index.indexOf("./assets/ride-planner-home.css");
  for (const [tag] of cssLinks) {
    const pos = index.indexOf(tag);
    assert.ok(pos > leafletIdx && pos < plannerIdx, tag);
  }
});

test("EP-19 точка входа не определяет страницы и не устанавливает обработчики форм", () => {
  assert.doesNotMatch(read("app.js"), /function render(?:Home|Shops|Events|Rentals|News|Profile|Forum)View\(|modalBody\.addEventListener/);
});

test("EP-19 единые московские даты, цены и фильтр работают без DOM", () => {
  const env = vm.createContext({});
  for (const [, file] of files) vm.runInContext(read(file), env);
  const { moscowDay, formatMoscowTime, formatPrice, matchesQuery } = env.EnduroModules.format();
  const midnight = new Date("2026-12-31T21:00:00Z");
  assert.equal(moscowDay(midnight), "2027-01-01");
  assert.equal(moscowDay(new Date(midnight - 1)), "2026-12-31");
  assert.match(formatMoscowTime(midnight), /01\.01\.(20)?27.*00:00/);
  assert.equal(formatPrice(1455).replace(/\s/g, ""), "1455₽");
  assert.ok(matchesQuery(["Ёлки", "Эндуро"], " елки   ЭНДУРО "));
  assert.ok(!matchesQuery(["Ёлки", "Эндуро"], "елки москва"));
});

test("EP-20/21 кнопка наверх доступна с клавиатуры и скрыта при открытом мобильном меню", () => {
  assert.match(index, /<button id="backTop" class="icon-btn back-top" type="button" aria-label="Наверх"/);
  const css = require("../scripts/css-manifest.cjs").readCombinedCss(root);
  assert.match(css, /body:has\(\.menu-open[\s\S]*?#backTop\s*\{[^}]*display:\s*none/);
});
