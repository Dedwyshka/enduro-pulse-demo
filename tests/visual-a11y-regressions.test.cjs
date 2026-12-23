const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { readCombinedCss } = require("../scripts/css-manifest.cjs");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("P1 A11y: .lk-tab-btn.is-active использует var(--accent-ink) вместо #FFFFFF, а #clubMap стилизует кнопки зума Leaflet", () => {
  const css = readCombinedCss(root);
  const tabRule = css.match(/\.lk-tab-btn\.is-active\s*\{([^}]+)\}/);
  assert.ok(tabRule, "Правило .lk-tab-btn.is-active должно существовать");
  assert.match(tabRule[1], /color:\s*var\(--accent-ink\)/);
  assert.doesNotMatch(tabRule[1], /#fff|#ffffff/i);

  assert.match(css, /#clubMap\s+\.leaflet-bar\s+a\s*\{[^}]*background:\s*var\(--bg-surface\)/);
  assert.match(css, /\[data-theme="dark"\]\s+#clubMap\s+\.leaflet-control-attribution/);
});

test("P1 UX: hover-тултип байка в modalBody не открывается до первого pointermove после openModal", () => {
  const listeners = new Map();
  const makeContainer = (name) => ({
    name,
    addEventListener(type, fn) {
      const key = `${name}:${type}`;
      listeners.set(key, fn);
    },
  });
  const viewRoot = makeContainer("viewRoot");
  const modalBody = makeContainer("modalBody");
  const shown = [];
  const state = { modalWaitPointerMove: true };

  const env = vm.createContext({ EnduroModules: {} });
  vm.runInContext(read("assets/app/forms.js"), env);
  env.EnduroModules.forms({
    DATA: {},
    state,
    viewRoot,
    modalBody,
    saveChange() {},
    getCurrentUser() {},
    showToast() {},
    requireAuth() {},
    getProfileLikedVisibleKeys: () => [],
    acceptReview() {},
    restoreFilterFocus() {},
    showBikeTooltip: (el) => shown.push(el),
    hideBikeTooltip() {},
    getProductMinInStock() {},
    openWishlistPopover() {},
    renderActiveView() {},
    publishEntry() {},
  });

  const chip = { id: "chip-1" };
  const evt = { target: { closest: (sel) => (sel === "[data-bike-hover]" ? chip : null) } };

  // Синтетический mouseover сразу после открытия модалки игнорируется
  listeners.get("modalBody:mouseover")(evt);
  assert.equal(shown.length, 0);

  // После реального движения указателя ховер снова работает
  listeners.get("modalBody:pointermove")({});
  assert.equal(state.modalWaitPointerMove, false);
  listeners.get("modalBody:mouseover")(evt);
  assert.deepEqual(shown, [chip]);

  // А dialogs.js при openModal прячет старый тултип и включает блокировку
  const dialogsSrc = read("assets/app/dialogs.js");
  assert.match(dialogsSrc, /function openModal[\s\S]{0,200}hideBikeTooltip\(\);\s*\r?\n\s*state\.modalWaitPointerMove = true;/);
});

test("P1 A11y: aria-label маркеров карты включает точное слово видимого пина (Запрос vs по запросу)", () => {
  const mapsSrc = read("assets/app/maps.js");
  const match = mapsSrc.match(/const visible = [\s\S]*?el\.setAttribute\("aria-label",[\s\S]*?\);/);
  assert.ok(match, "Должен быть блок расчёта aria-label маркера");

  function computeAriaLabel(pinText, title) {
    let result = "";
    const el = {
      querySelector: () => ({ textContent: pinText }),
      setAttribute(attr, val) { if (attr === "aria-label") result = val; },
    };
    const marker = { options: { title } };
    vm.runInNewContext(match[0], { el, marker });
    return result;
  }

  assert.equal(
    computeAriaLabel("Запрос", "Питбайк Гараж · по запросу"),
    "Запрос · Питбайк Гараж · по запросу"
  );
  assert.equal(
    computeAriaLabel("Сезон", "Клуб · летом"),
    "Сезон · Клуб · летом"
  );
  assert.equal(
    computeAriaLabel("4 500 ₽", "Мотобаза · от 4\u00A0500\u00A0₽"),
    "Мотобаза · от 4\u00A0500\u00A0₽"
  );
});

test("P2 Home: неактивные слайды карусели локаций скрыты через hidden до выбора", () => {
  const homeSrc = read("assets/app/home.js");
  assert.match(homeSrc, /selected\?'src':'hidden data-src'/);
  const interactionSrc = read("assets/app/interaction.js");
  assert.match(interactionSrc, /photo\.hidden = false;/);
});
