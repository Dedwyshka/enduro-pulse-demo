"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { readCombinedCss } = require("../scripts/css-manifest.cjs");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

function makeFakeDom() {
  const created = [];
  function createEl(tag) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      hidden: false,
      disabled: false,
      readOnly: false,
      checked: false,
      value: "",
      textContent: "",
      _innerHTML: "",
      get innerHTML() { return this._innerHTML; },
      set innerHTML(v) { this._innerHTML = String(v); },
      get className() { return [...classes].join(" "); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      classList: {
        add(...c) { c.forEach((x) => classes.add(x)); },
        remove(...c) { c.forEach((x) => classes.delete(x)); },
        toggle(c, force) { const on = force === undefined ? !classes.has(c) : Boolean(force); if (on) classes.add(c); else classes.delete(c); return on; },
        contains(c) { return classes.has(c); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (n && typeof n === "object") { n.parentNode = el; el.children.push(n); }
        }
      },
      prepend(n) { if (n && typeof n === "object") { n.parentNode = el; el.children.unshift(n); } },
      insertBefore(n, ref) {
        if (!n) return;
        n.parentNode = el;
        const idx = el.children.indexOf(ref);
        if (idx >= 0) el.children.splice(idx, 0, n);
        else el.children.unshift(n);
      },
      remove() {
        if (!el.parentNode) return;
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      },
      replaceChildren(...nodes) {
        el.children.forEach((c) => { c.parentNode = null; });
        el.children = [];
        el.append(...nodes);
      },
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type) { listeners.delete(type); },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const parts = sel.split(",").map((s) => s.trim());
        const match = (node, s) => {
          const clean = s.replace(/^:scope\s*>\s*/, "");
          if (clean.startsWith(".")) {
            const m = clean.match(/^\.([\w-]+)(?:\[([\w-]+)(?:="([^"]*)")?\])?$/);
            if (!m) return false;
            if (!node.classList.contains(m[1])) return false;
            if (!m[2]) return true;
            return m[3] === undefined ? node.hasAttribute(m[2]) || Object.hasOwn(node.dataset, m[2].replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase())) : node.getAttribute(m[2]) === m[3];
          }
          if (clean.startsWith("[")) {
            const m = clean.match(/^\[([\w-]+)\]$/);
            return m ? node.hasAttribute(m[1]) : false;
          }
          return false;
        };
        const walk = (rootNode) => {
          for (const child of rootNode.children) {
            if (parts.some((p) => (p.startsWith(":scope >") ? rootNode === el : true) && match(child, p))) res.push(child);
            walk(child);
          }
        };
        walk(el);
        return res;
      },
    };
    created.push(el);
    return el;
  }

  const body = createEl("body");
  const topbar = createEl("header");
  topbar.className = "topbar";
  const viewRoot = createEl("section");
  viewRoot.setAttribute("id", "viewRoot");
  body.append(topbar, viewRoot);

  const document = {
    body,
    createElement: createEl,
    addEventListener() {},
    removeEventListener() {},
    getElementById: (id) => (id === "viewRoot" ? viewRoot : null),
    querySelector: (sel) => {
      if (sel === "header.topbar") return topbar;
      if (sel === ".ep-owner-bar") return body.children.find((c) => c.classList.contains("ep-owner-bar")) || null;
      return body.querySelector(sel);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };
  return { document, body, topbar, viewRoot };
}

test("Variant 3 CSS: .forum-post > .ep-inline-mod-bar spans full grid width (1 / -1), mobile drawer 100vw", () => {
  const css = readCombinedCss(root);
  assert.match(css, /\.forum-post\s*>\s*\.ep-inline-mod-bar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
  assert.match(css, /\.ep-owner-bar\s*\{/);
  assert.match(css, /\.ep-admin-drawer\s*\{[^}]*width:\s*min\(420px,\s*100vw\)/);
  assert.match(css, /@media\s*\(max-width:\s*620px\)\s*\{[\s\S]*\.ep-admin-drawer\s*\{[^}]*width:\s*100vw/);
});

test("Variant 3 Isolation: non-owner never mounts owner bar, drawer or inline buttons", () => {
  const dom = makeFakeDom();
  let mountCalls = 0;
  let unmountCalls = 0;
  const env = vm.createContext({
    URL,
    Date,
    EnduroModules: {},
    EnduroDeployment: { api: "https://api.enduro.test" },
    window: {
      EnduroEditor: {
        mountOwner() { mountCalls += 1; },
        unmountOwner() { unmountCalls += 1; },
      },
    },
    document: {
      querySelector: () => null,
    },
    sessionStorage: { getItem: () => null, removeItem() {} },
    localStorage: { getItem: () => null, removeItem() {} },
  });
  vm.runInContext(read("assets/app/admin.js"), env);
  const admin = env.EnduroModules.admin({
    DATA: { rentals: [], products: [], news: [], events: [], forumPosts: [], users: {} },
    state: { session: { nick: "RegularRider" } },
    clearPrivateView() {},
    ownerLogoutPending: () => false,
    switchPrefs() {},
    isValidEmail: () => true,
    loadAccounts: () => [],
    saveAccounts() {},
    loadSession: () => null,
    saveSession() {},
    getCurrentUser: () => ({ nick: "RegularRider" }),
    getUserProfile: () => ({ nick: "RegularRider" }),
    showToast() {},
    navigateTo() {},
    syncFromHash() {},
    updateAuthTopbar() {},
    refreshNewsFeed() {},
    renderModalContent() {},
    renderActiveView() {},
    completeLogin() {},
    openNewsCoverHistory() {},
  });
  assert.equal(admin.dedicatedNewsAdmin, false);
  assert.equal(mountCalls, 0);
  assert.equal(dom.body.querySelector(".ep-owner-bar"), null);
  assert.equal(dom.body.querySelector(".ep-admin-drawer"), null);
  assert.equal(unmountCalls, 0);
});

test("Variant 3 Owner UI: mountOwner renders .ep-owner-bar, live report count, inline bars on forum/rentals/shops/news/events, and unmount cleans DOM", async () => {
  const dom = makeFakeDom();
  const requests = [];
  const env = vm.createContext({
    URL,
    Date,
    queueMicrotask: (fn) => fn(),
    setTimeout,
    clearTimeout,
    window: {},
    document: dom.document,
  });
  vm.runInContext(read("assets/editor.js"), env);

  // Build sample cards inside viewRoot
  const forumPost = dom.document.createElement("article");
  forumPost.className = "forum-post";
  forumPost.dataset.forumId = "post-1";
  forumPost.setAttribute("data-forum-id", "post-1");

  const rentalCard = dom.document.createElement("article");
  rentalCard.className = "rental-card";
  rentalCard.dataset.rentalCard = "r1";
  rentalCard.setAttribute("data-rental-card", "r1");
  const rentalInfo = dom.document.createElement("div");
  rentalInfo.className = "rental-info";
  rentalCard.append(rentalInfo);

  const shopCard = dom.document.createElement("article");
  shopCard.className = "shop-item-card";
  shopCard.dataset.shopCard = "p1";
  shopCard.setAttribute("data-shop-card", "p1");

  const newsCard = dom.document.createElement("article");
  newsCard.className = "news-card-feed";
  newsCard.dataset.newsId = "n1";
  newsCard.setAttribute("data-news-id", "n1");

  const eventCard = dom.document.createElement("article");
  eventCard.className = "event-card";
  eventCard.dataset.eventId = "e1";
  eventCard.setAttribute("data-event-id", "e1");

  dom.viewRoot.append(forumPost, rentalCard, shopCard, newsCard, eventCard);

  const DATA = {
    forumPosts: [{ id: "post-1", author: "Spammer", text: "Купи гараж" }],
    rentals: [{ id: "r1", name: "Истра", priceNote: "от 4 500 ₽" }],
    products: [{ id: "p1", name: "Боты Tech 7" }],
    news: [{ id: "n1", title: "Новость" }],
    events: [{ id: "e1", title: "Прохват" }],
  };

  env.window.EnduroEditor.mountOwner({
    data: DATA,
    state: { session: { nick: "OwnerNick", serverOwner: true } },
    nick: "OwnerNick",
    refresh() {},
    showToast() {},
    request: async (action, payload) => {
      requests.push({ action, payload });
      if (action === "reports") {
        return {
          reports: [{
            id: "rep-1",
            target: "forum:post-1",
            author: "RiderA",
            body: JSON.stringify({ text: "Спам" }),
            created: Date.now(),
            context: { id: "post-1", author: "Spammer", kind: "post", text: "Купи гараж" },
          }],
          decisions: [],
        };
      }
      return { ok: true };
    },
  });

  await new Promise((r) => setTimeout(r, 20));

  const ownerBar = dom.document.querySelector(".ep-owner-bar");
  assert.ok(ownerBar, "Owner bar must be mounted");
  assert.match(ownerBar.innerHTML, /Режим владельца · OwnerNick/);
  assert.match(ownerBar.innerHTML, /Кнопки на карточках: Вкл/);
  assert.ok(requests.some((r) => r.action === "reports"));

  // Forum post gets flagged inline bar as direct child
  const modBar = forumPost.children.find((c) => c.classList.contains("ep-inline-mod-bar"));
  assert.ok(modBar, "Forum post must have direct child .ep-inline-mod-bar");
  assert.match(modBar.innerHTML, /🚩 Жалоба/);
  assert.match(modBar.innerHTML, /Скрыть \+ Бан Spammer/);

  // Rental card gets inline bar inside .rental-info
  const rentalBar = rentalInfo.children.find((c) => c.classList.contains("ep-inline-card-bar"));
  assert.ok(rentalBar, "Rental .rental-info must have .ep-inline-card-bar");
  assert.match(rentalBar.innerHTML, /Править примечание/);
  assert.match(rentalBar.innerHTML, /Все поля/);

  // Shop, news, event cards get compact edit bars
  assert.ok(shopCard.children.some((c) => c.classList.contains("ep-inline-card-bar") && /data-inline-open-kind="products"/.test(c.innerHTML)));
  assert.ok(newsCard.children.some((c) => c.classList.contains("ep-inline-card-bar") && /data-inline-open-kind="news"/.test(c.innerHTML)));
  assert.ok(eventCard.children.some((c) => c.classList.contains("ep-inline-card-bar") && /data-inline-open-kind="events"/.test(c.innerHTML)));

  // Unmount cleanly removes owner bar and all inline bars
  env.window.EnduroEditor.unmountOwner();
  assert.equal(dom.document.querySelector(".ep-owner-bar"), null);
  assert.equal(dom.document.querySelectorAll(".ep-inline-mod-bar").length, 0);
  assert.equal(dom.document.querySelectorAll(".ep-inline-card-bar").length, 0);
});
