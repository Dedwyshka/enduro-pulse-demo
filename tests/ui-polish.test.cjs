"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

test("п. 1 Главная: колонки «Ближайшие выезды» и «Новости» равны по ширине/высоте и без нижней линии", () => {
  const homeJs = read("assets/app/home.js");
  const frontCss = read("assets/styles/08b-roadbook-frontpage.css");
  const respCss = read("assets/styles/09a-editorial-news-responsive.css");

  assert.match(homeJs, /class="home-editorial-col home-events-col"/);
  assert.match(homeJs, /class="home-events-slot"/);
  assert.match(homeJs, /class="home-editorial-col home-news-col"/);
  assert.match(homeJs, /class="home-news-body"/);

  assert.match(frontCss, /\.home-editorial-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(frontCss, /\.home-editorial-grid\s*\{[^}]*align-items:\s*stretch/);
  assert.match(frontCss, /\.home-events-list\s*\{[^}]*border-bottom:\s*0/);
  assert.doesNotMatch(frontCss, /\.home-events-list\s*\{[^}]*border-bottom:\s*1px/);
  assert.match(respCss, /\.home-events-list\s*\{\s*position:\s*static;/);
});

test("п. 4 Единые выноски: токены светлой/тёмной темы, фикс-позиционирование, комбобокс гаража и отказ от data-ride-native", () => {
  const tokens = read("assets/styles/01-tokens-topbar.css");
  const cselectCss = read("assets/styles/10b-cselect-price-stepper.css");
  const rideHome = read("assets/ride-planner-home.js");
  const ridePlanner = read("assets/ride-planner.js");

  assert.match(tokens, /\[data-theme="dark"\][\s\S]*--ep-popover-shadow:/);
  assert.match(tokens, /\[data-theme="light"\][\s\S]*--ep-popover-shadow:/);
  assert.match(cselectCss, /\.cselect-menu\s*\{[^}]*position:\s*fixed/);
  assert.match(cselectCss, /\.ep-combobox-wrap\s*\{/);
  assert.match(cselectCss, /\.cselect-wrap\.cselect-status\.is-published/);
  assert.doesNotMatch(rideHome, /data-ride-native/);
  assert.doesNotMatch(ridePlanner, /data-ride-native/);
});

test("п. 7 Реестр EP_ICONS рендерит минималистичные SVG-иконки без эмодзи", () => {
  const env = vm.createContext({ globalThis: {} });
  env.globalThis = env;
  vm.runInContext(read("assets/app/icons.js"), env, { filename: "assets/app/icons.js" });

  assert.equal(typeof env.EP_ICONS?.render, "function");
  assert.equal(typeof env.EnduroModules?.icons, "function");
  const required = [
    "edit", "settings", "flag", "eye", "eye-off", "ban", "check", "close",
    "trash", "star", "star-filled", "pin", "moto", "fire", "comment",
    "bell", "camera", "video", "target", "trophy", "alert"
  ];
  for (const name of required) {
    const svg = env.EP_ICONS.render(name);
    assert.match(svg, /^<svg class="ep-icon" width="15" height="15" viewBox="0 0 24 24"/, name);
    assert.match(svg, /stroke="currentColor"/, name);
    assert.match(svg, /aria-hidden="true"/, name);
  }
  const labeled = env.EP_ICONS.render("edit", { size: 18, className: "custom", label: "Править" });
  assert.match(labeled, /class="ep-icon custom"/);
  assert.match(labeled, /width="18" height="18"/);
  assert.match(labeled, /role="img" aria-label="Править"/);
});

test("п. 7 В модулях ui-polish нет цветных эмодзи-стикеров", () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{270F}\u{2728}\u{274C}\u{2705}\u{FE0F}]/u;
  const ownedFiles = [
    "index.html",
    "assets/app/icons.js",
    "assets/app/controls.js",
    "assets/app/controls-combobox.js",
    "assets/app/home.js",
    "assets/app/ui.js",
    "assets/app/dialogs-rental.js",
    "assets/app/shop-detail.js",
    "assets/app/shop-wishlist.js",
    "assets/ride-planner.js",
    "assets/ride-planner-home.js"
  ];
  for (const rel of ownedFiles) {
    const text = read(rel);
    const match = text.match(emojiRe);
    assert.equal(match, null, `Найден эмодзи-стикер в ${rel}: ${match?.[0]}`);
  }
});

test("п. 4 Поведение controls.js и controls-combobox.js: апгрейд select, синхронизация disabled/options и комбобокс гаража", () => {
  const esc = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const makeNode = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      disabled: false,
      value: "",
      textContent: "",
      _innerHTML: "",
      get innerHTML() { return this._innerHTML; },
      set innerHTML(v) { this._innerHTML = String(v); if (!v) this.children = []; },
      get childElementCount() { return this.children.length; },
      get className() { return [...classes].join(" "); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      classList: {
        add(...c) { c.forEach((x) => classes.add(x)); },
        remove(...c) { c.forEach((x) => classes.delete(x)); },
        toggle(c, f) { const on = f === undefined ? !classes.has(c) : Boolean(f); if (on) classes.add(c); else classes.delete(c); return on; },
        contains(c) { return classes.has(c); }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(n) { n.parentNode = el; el.children.push(n); return n; },
      insertBefore(n, ref) { n.parentNode = el; const i = el.children.indexOf(ref); if (i >= 0) el.children.splice(i, 0, n); else el.children.push(n); return n; },
      addEventListener(t, fn) { listeners.set(t, fn); },
      dispatchEvent(ev) { if (ev?.type) listeners.get(ev.type)?.(ev); },
      focus() { listeners.get("focus")?.({}); },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (sel === ".cselect-wrap" && cur.classList.contains("cselect-wrap")) return cur;
          if (sel === ".ep-combobox-wrap" && cur.classList.contains("ep-combobox-wrap")) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (
              (sel.includes("select:not(.cselect-native)") && c.tagName === "SELECT" && !c.classList.contains("cselect-native")) ||
              (sel.includes("input[list]") && c.tagName === "INPUT" && c.getAttribute("list") && !c.dataset.epCombobox) ||
              (sel === ".cselect-trigger" && c.classList.contains("cselect-trigger")) ||
              (sel === ".cselect-value" && c.classList.contains("cselect-value")) ||
              (sel === ".cselect-menu" && c.classList.contains("cselect-menu")) ||
              (sel === ".ep-combobox-menu" && c.classList.contains("ep-combobox-menu")) ||
              (sel === ".ep-combobox-wrap" && c.classList.contains("ep-combobox-wrap")) ||
              (sel === "input[data-ep-combobox]" && c.tagName === "INPUT" && c.dataset.epCombobox) ||
              (sel === "option" && c.tagName === "OPTION")
            ) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      _trigger(t, ev = {}) { listeners.get(t)?.(ev); }
    };
    return el;
  };

  const datalist = makeNode("datalist");
  for (const name of ["KTM 300 EXC", "Husqvarna TE 300", "Beta RR 300"]) {
    const opt = makeNode("option");
    opt.value = name;
    datalist.appendChild(opt);
  }

  const container = makeNode("div");
  const fakeDoc = {
    createElement: makeNode,
    getElementById: (id) => (id === "clubModels" ? datalist : null),
    querySelectorAll: (sel) => {
      if (sel === ".ep-combobox-wrap.is-open") return container.querySelectorAll(".ep-combobox-wrap").filter((w) => w.classList.contains("is-open"));
      return [];
    },
    addEventListener() {}
  };
  const env = vm.createContext({ document: fakeDoc, window: {}, globalThis: {}, Event });
  env.globalThis = env;
  env.EnduroModules = {};
  vm.runInContext(read("assets/app/controls-combobox.js"), env);
  vm.runInContext(read("assets/app/controls.js"), env);

  const comboApi = env.EnduroModules.controlsCombobox({ esc });
  const ctrlApi = env.EnduroModules.controls({ esc, ...comboApi });

  const sel = makeNode("select");
  sel.className = "ep-adm-status-select is-published";
  sel.options = [
    { value: "published", textContent: "Опубликовано", selected: true, disabled: false },
    { value: "draft", textContent: "Черновик", selected: false, disabled: false }
  ];
  sel.selectedIndex = 0;
  const input = makeNode("input");
  input.setAttribute("list", "clubModels");
  input.setAttribute("aria-label", "Марка и модель");
  container.appendChild(sel);
  container.appendChild(input);

  ctrlApi.enhanceCustomSelects(container);
  const wrap = sel.parentNode;
  assert.ok(wrap.classList.contains("cselect-wrap"));
  assert.ok(wrap.classList.contains("cselect-status"));
  assert.ok(wrap.classList.contains("is-published"));
  assert.ok(sel.classList.contains("cselect-native"));

  const menu = wrap.querySelector(".cselect-menu");
  ctrlApi.populateSelectMenu(sel, menu);
  assert.equal(menu.children.length, 2);

  sel.disabled = true;
  ctrlApi.syncSelect(sel);
  assert.ok(wrap.classList.contains("is-disabled"));
  assert.equal(wrap.querySelector(".cselect-trigger").disabled, true);

  assert.equal(input.getAttribute("list"), null);
  assert.equal(input.dataset.epCombobox, "clubModels");
  const comboWrap = input.parentNode;
  assert.ok(comboWrap.classList.contains("ep-combobox-wrap"));
  input.value = "ktm";
  input._trigger("focus");
  const comboMenu = comboWrap.querySelector(".ep-combobox-menu");
  assert.match(comboMenu.innerHTML, /KTM 300 EXC/);
  assert.doesNotMatch(comboMenu.innerHTML, /Beta RR 300/);

  assert.ok(comboWrap.classList.contains("is-open"));
  comboMenu._trigger("click", {
    target: { closest: (s) => (s === ".ep-combobox-opt" ? { dataset: { comboValue: "KTM 300 EXC" } } : null) }
  });
  assert.equal(input.value, "KTM 300 EXC");
  assert.equal(comboWrap.classList.contains("is-open"), false);
});
