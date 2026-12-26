"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { readCombinedCss } = require("../scripts/css-manifest.cjs");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); },
  };
}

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
      isConnected: true,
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
            return m[3] === undefined
              ? node.hasAttribute(m[2]) || Object.hasOwn(node.dataset, m[2].replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase()))
              : node.getAttribute(m[2]) === m[3];
          }
          if (clean.startsWith("[")) {
            const m = clean.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
            if (!m) return false;
            return m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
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
    documentElement: createEl("html"),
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

function makeSampleData() {
  return {
    users: { Dedwyshka: { nick: "Dedwyshka", city: "Москва", bike: "KTM 300 EXC" } },
    news: [
      {
        id: "n1",
        title: "KTM 300 EXC Hardenduro 2026–2027",
        category: "new_bikes",
        categoryLabel: "Новые байки",
        region: "Мир",
        published: "28 ноя 2026",
        image: "./assets/news/n1.jpg",
        summary: ["Обновлён блок TBI"],
        fullText: ["Подробности о KTM 300 EXC."],
        sources: [{ name: "Enduro21", url: "https://enduro21.com/" }],
        comments: [
          { id: "cm-user-1", author: "TestRider", time: "2 ч назад", text: "Отличные низы на TBI!" }
        ]
      }
    ],
    newsIncomingQueue: [
      {
        id: "n17",
        title: "Kove 800X Rally в России",
        category: "ru_scene",
        categoryLabel: "РФ-сцена",
        region: "РФ",
        published: "29 ноя 2026",
        image: "./assets/news/n17.jpg",
        summary: ["169 кг сухого веса"],
        fullText: ["Текст про Kove 800X Rally."],
        comments: []
      }
    ],
    rentals: [
      {
        id: "r1",
        name: "Enduro Trail House (Дмитровка)",
        district: "Север / Дмитровское ш.",
        address: "Дмитровский г.о., Яхрома",
        minPrice: 7500,
        priceNote: "от 7 500 ₽ / 2 часа",
        hasGear: true,
        hasGuide: true,
        classes: ["soft_enduro", "hard_enduro"],
        bikes: [{ name: "KTM 300 EXC TBI", price: "10 500 ₽ / 2 ч", isNew: true }],
        reviews: [{ id: "rev-r1-1", author: "Pilot_99", rating: 5, text: "Огонь прокат!" }]
      }
    ],
    products: [
      {
        id: "p1",
        brand: "Alpinestars",
        name: "Мотоботы Alpinestars Tech 7 Enduro",
        category: "equip",
        categoryLabel: "Экипировка",
        subcategory: "boots",
        images: ["./assets/products/alpinestars-tech7-1.jpg"],
        variants: [{ label: "42 EU", offers: [{ store: "Ekipka.ru", price: 39900, oldPrice: 43500, inStock: true, url: "https://ekipka.ru/" }] }],
        reviews: [{ id: "rev-p1-1", author: "BootRider", rating: 4, text: "Удобные без разноса" }]
      }
    ],
    events: [
      {
        id: "e1",
        title: "100% Эндуро — Геленджик",
        type: "Турнир РФ",
        level: "hard",
        levelLabel: "Хард",
        startDate: "2026-05-05",
        day: "05",
        month: "МАЯ",
        location: "Геленджик",
        url: "https://100enduro.ru/",
        details: { description: "Главная гонка страны" },
        reviews: [{ id: "rev-e1-1", author: "GoldRider", rating: 5, text: "Жесткий пролог!" }]
      }
    ],
    forumPosts: [
      {
        id: "fp1",
        tag: "#маршруты",
        author: "Spammer",
        text: "Купи гараж срочно по дешёвке",
        time: "1 ч назад",
        replies: [{ id: "fr1", author: "RiderB", text: "Это спам, удалите" }]
      }
    ],
    channels: [
      {
        id: "c1",
        platform: "Telegram",
        title: "Rolling Moto Official",
        region: "РФ",
        tags: ["Техника", "Обзоры"],
        autoParse: true,
        url: "https://t.me/Rollingmoto_Official"
      }
    ]
  };
}

function loadAdminEnv(storage = makeMemoryStorage()) {
  const dom = makeFakeDom();
  const env = vm.createContext({
    URL,
    Date,
    queueMicrotask: (fn) => fn(),
    setTimeout,
    clearTimeout,
    localStorage: storage,
    window: { localStorage: storage, location: { hash: "#/home" } },
    document: dom.document,
  });
  const indexHtml = read("index.html");
  const adminScripts = [
    ...indexHtml.matchAll(/<script defer src="\.\/(assets\/admin\/[\w-]+\.js|assets\/admin-store\.js|assets\/editor\.js)\?v=[\w-]+"><\/script>/g),
  ].map((m) => m[1]);
  assert.ok(adminScripts.length >= 21, "index.html must include all admin store + UI modules");
  for (const file of adminScripts) {
    vm.runInContext(read(file), env, { filename: file });
  }
  return { env, dom, storage, store: env.window.EnduroAdminStore, editor: env.window.EnduroEditor };
}

test("Variant 3 CSS: .forum-post > .ep-inline-mod-bar spans full grid width (1 / -1), mobile drawer 100vw, Admin Studio CSS loaded", () => {
  const css = readCombinedCss(root);
  assert.match(css, /\.forum-post\s*>\s*\.ep-inline-mod-bar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
  assert.match(css, /\.ep-owner-bar\s*\{/);
  assert.match(css, /\.ep-admin-drawer\s*\{[^}]*width:\s*min\(420px,\s*100vw\)/);
  assert.match(css, /@media\s*\(max-width:\s*620px\)\s*\{[\s\S]*\.ep-admin-drawer\s*\{[^}]*width:\s*100vw/);
  assert.match(css, /\.ep-adm-root\b/);
  assert.match(css, /\.ep-mod-queue\b/);
  assert.match(css, /\.ep-kpi-strip\b/);
});

test("Variant 3 Owner UI: mountOwner renders .ep-owner-bar, live report count, inline bars on forum/rentals/shops/news/events, and unmount cleans DOM", async () => {
  const { dom, editor } = loadAdminEnv();
  const requests = [];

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

  editor.mountOwner({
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
  assert.match(ownerBar.innerHTML, /Режим администратора · OwnerNick/);
  assert.match(ownerBar.innerHTML, /Кнопки на карточках: Вкл/);
  assert.match(ownerBar.innerHTML, /Быстрый редактор/);
  assert.match(ownerBar.innerHTML, /Полная админка →/);
  assert.ok(requests.some((r) => r.action === "reports"));

  const modBar = forumPost.children.find((c) => c.classList.contains("ep-inline-mod-bar"));
  assert.ok(modBar, "Forum post must have direct child .ep-inline-mod-bar");
  assert.match(modBar.innerHTML, /class="ep-inline-flag"[\s\S]*Жалоба/);
  assert.doesNotMatch(modBar.innerHTML, /[🚩👁🚫✏️⚙️]/);
  assert.match(modBar.innerHTML, /Скрыть \+ Бан Spammer/);

  const rentalBar = rentalInfo.children.find((c) => c.classList.contains("ep-inline-card-bar"));
  assert.ok(rentalBar, "Rental .rental-info must have .ep-inline-card-bar");
  assert.match(rentalBar.innerHTML, /Править примечание/);
  assert.match(rentalBar.innerHTML, /Все поля/);

  assert.ok(shopCard.children.some((c) => c.classList.contains("ep-inline-card-bar") && /data-inline-open-kind="products"/.test(c.innerHTML)));
  assert.ok(newsCard.children.some((c) => c.classList.contains("ep-inline-card-bar") && /data-inline-open-kind="news"/.test(c.innerHTML)));
  assert.ok(eventCard.children.some((c) => c.classList.contains("ep-inline-card-bar") && /data-inline-open-kind="events"/.test(c.innerHTML)));

  editor.unmountOwner();
  assert.equal(dom.document.querySelector(".ep-owner-bar"), null);
  assert.equal(dom.document.querySelectorAll(".ep-inline-mod-bar").length, 0);
  assert.equal(dom.document.querySelectorAll(".ep-inline-card-bar").length, 0);
});

test("Human-readable resolver kills r1, review:rentals:r1:0, forum:fp1, comment:n1:c101 and raw English decisions", () => {
  const { store } = loadAdminEnv();
  const DATA = makeSampleData();

  const r1Entity = store.resolveEntity("rentals", "r1", DATA);
  assert.equal(r1Entity.found, true);
  assert.equal(r1Entity.title, "Enduro Trail House (Дмитровка)");
  assert.equal(r1Entity.hash, "#/rentals/r1");

  const deletedEntity = store.resolveEntity("rentals", "r999", DATA);
  assert.equal(deletedEntity.found, false);
  assert.match(deletedEntity.title, /Материал удалён/);
  assert.doesNotMatch(deletedEntity.title, /r999/);

  const cases = [
    {
      row: { id: "rep-1", target: "review:rentals:r1:rev-r1-1", author: "RiderA", body: JSON.stringify({ text: "Спам и реклама канала" }), created: Date.now() },
      expectType: "Жалоба на отзыв о прокате",
      expectTitle: "Отзыв о прокате «Enduro Trail House (Дмитровка)»",
      expectReason: "Спам",
      forbid: /\br1\b|review:rentals/
    },
    {
      row: { id: "rep-2", target: "comment:n1:cm-user-1", author: "RiderB", body: JSON.stringify({ text: "Грубое оскорбление" }), created: Date.now() },
      expectType: "Жалоба на комментарий",
      expectTitle: "Комментарий к новости «KTM 300 EXC Hardenduro 2026–2027»",
      expectReason: "Оскорбление",
      forbid: /\bn1\b|comment:n1/
    },
    {
      row: { id: "rep-3", target: "review:products:p1:rev-p1-1", author: "RiderC", body: JSON.stringify({ text: "Фейковый отзыв" }), created: Date.now() },
      expectType: "Жалоба на отзыв о товаре",
      expectTitle: "Отзыв о товаре «Мотоботы Alpinestars Tech 7 Enduro»",
      expectReason: "Фейк",
      forbid: /\bp1\b|review:products/
    },
    {
      row: { id: "rep-4", target: "review:events:e1:rev-e1-1", author: "RiderD", body: JSON.stringify({ text: "Неактуальная дата" }), created: Date.now() },
      expectType: "Жалоба на отзыв о событии",
      expectTitle: "Отзыв о событии «100% Эндуро — Геленджик»",
      expectReason: "Неактуально",
      forbid: /\be1\b|review:events/
    },
    {
      row: { id: "rep-5", target: "forum:fp1", author: "RiderE", body: JSON.stringify({ text: "Мошенничество" }), created: Date.now() },
      expectType: "Жалоба на пост форума",
      expectTitle: "Пост форума «Купи гараж срочно по дешёвке»",
      expectReason: "Мошенничество",
      forbid: /\bfp1\b|forum:/
    },
    {
      row: { id: "rep-6", target: "freply:fp1:fr1", author: "RiderF", body: JSON.stringify({ text: "Нарушение правил" }), created: Date.now() },
      expectType: "Жалоба на ответ в форуме",
      expectTitle: "Ответ в теме «Купи гараж срочно по дешёвке»",
      expectReason: "Нарушение правил",
      forbid: /\bfr1\b|freply:/
    }
  ];

  cases.forEach((c, idx) => {
    const formatted = store.formatReport(c.row, DATA, idx);
    assert.equal(formatted.typeLabel, c.expectType);
    assert.equal(formatted.title, c.expectTitle);
    assert.equal(formatted.reason.label, c.expectReason);
    assert.equal(formatted.displayIndex, `#${idx + 1}`);
    assert.doesNotMatch(formatted.title, c.forbid);
    assert.doesNotMatch(formatted.typeLabel, c.forbid);
  });

  assert.equal(store.getDecisionLabel("hide"), "Скрыто");
  assert.equal(store.getDecisionLabel("restore"), "Восстановлено");
  assert.equal(store.getDecisionLabel("dismiss"), "Отклонено");
  assert.equal(store.getDecisionLabel("resolve"), "Решено");
});

test("Повторное применение админки сохраняет новые тарифы и отметку об устаревании", () => {
  const { store } = loadAdminEnv(makeMemoryStorage());
  const data = makeSampleData();
  store.applyToData(data, {});
  const row = { id: data.rentals[0].id, status: "ok", checkedAt: "2026-12-26T19:00:00Z", tariffs: [{ weekdayPrice: 7000 }] };
  data.rentals[0].liveTariffs = row;
  store.applyToData(data, {});
  assert.equal(data.rentals[0].liveTariffs?.tariffs[0].weekdayPrice, 7000);
  data.rentals[0].liveTariffs = { ...row, status: "stale" };
  store.applyToData(data, {});
  assert.equal(data.rentals[0].liveTariffs.status, "stale");
});

test("EnduroAdminStore CRUD, status visibility, queue publish, comments, settings, undo and persistence across reload", () => {
  const storage = makeMemoryStorage();
  const { store } = loadAdminEnv(storage);
  const DATA = makeSampleData();
  const state = { featuredRentalId: "r1", session: { nick: "Dedwyshka" } };

  // Create new rental
  const created = store.saveEntity("rentals", {
    name: "Новый прокат Истра",
    district: "Запад / Новая Рига",
    minPrice: 6000,
    priceNote: "от 6 000 ₽",
    hasGear: true,
    hasGuide: false,
    status: "published"
  }, DATA, "Dedwyshka");
  assert.ok(created.id);
  store.applyToData(DATA, state);
  assert.equal(DATA.rentals.length, 2);

  // Duplicate creates a draft -> excluded from public DATA.rentals, still in getAllItems
  const copy = store.duplicateEntity("rentals", created.id, DATA, "Dedwyshka");
  assert.equal(copy.status, "draft");
  assert.match(copy.name, /\(копия\)$/);
  store.applyToData(DATA, state);
  assert.equal(DATA.rentals.length, 2);
  assert.equal(store.getAllItems("rentals", DATA).length, 3);

  // Soft delete + restore
  const removed = store.deleteEntity("rentals", created.id, DATA, "Dedwyshka");
  assert.equal(removed.title, "Новый прокат Истра");
  store.applyToData(DATA, state);
  assert.equal(DATA.rentals.some((r) => r.id === created.id), false);
  store.restoreDeletedEntity("rentals", created.id);
  store.applyToData(DATA, state);
  assert.equal(DATA.rentals.some((r) => r.id === created.id), true);

  // Publish from newsIncomingQueue
  assert.equal(store.getQueueItems(DATA).length, 1);
  store.publishFromQueue("n17", DATA, "Dedwyshka");
  store.applyToData(DATA, state);
  assert.equal(store.getQueueItems(DATA).length, 0);
  assert.equal(DATA.news.some((n) => n.id === "n17"), true);

  // Edit & hide comment
  const comments = store.getAllCommentsAndReviews(DATA);
  assert.ok(comments.some((c) => c.key === "comment:n1:cm-user-1"));
  store.updateCommentItem("comment:n1:cm-user-1", { text: "Исправленный комментарий", status: "hidden" }, "cm-user-1");
  store.applyToData(DATA, state);
  assert.equal(DATA.news.find((n) => n.id === "n1").comments.length, 0);
  assert.equal(store.getAllCommentsAndReviews(DATA).find((c) => c.key === "comment:n1:cm-user-1").text, "Исправленный комментарий");

  // Settings + export/import + reload persistence
  store.saveSettings({
    supportUrl: "https://example.test/donate",
    featuredRentalId: created.id,
    ownerProfile: { nick: "Dedwyshka", city: "Красногорск", bike: "Beta RR 300" }
  }, DATA, state);
  assert.equal(state.featuredRentalId, created.id);
  assert.equal(DATA.users.Dedwyshka.bike, "Beta RR 300");

  const exported = store.exportJson();
  const reloadEnv = loadAdminEnv(storage);
  const freshData = makeSampleData();
  const freshState = { featuredRentalId: "r1", session: { nick: "Dedwyshka" } };
  reloadEnv.store.applyToData(freshData, freshState);
  assert.equal(freshData.rentals.some((r) => r.name === "Новый прокат Истра"), true);
  assert.equal(freshState.featuredRentalId, created.id);
  assert.equal(freshData.news.some((n) => n.id === "n17"), true);

  // Reset & re-import
  reloadEnv.store.resetStore();
  reloadEnv.store.importJson(exported, freshData, freshState);
  assert.equal(freshData.rentals.some((r) => r.name === "Новый прокат Истра"), true);
});

test("Admin Studio renderAdminPage renders all 9 sections cleanly with human-friendly moderation UI and zero data-open-profile hijacks", () => {
  const { dom, store, editor } = loadAdminEnv();
  const DATA = makeSampleData();
  const state = { session: { nick: "Dedwyshka", serverOwner: true }, featuredRentalId: "r1", theme: "dark" };
  const container = dom.document.createElement("section");
  dom.viewRoot.append(container);

  const sections = ["overview", "reports", "news", "events", "rentals", "shops", "forum", "comments", "settings"];
  for (const sec of sections) {
    editor.renderAdminPage({
      container,
      section: sec,
      DATA,
      state,
      onDataChange() {},
      showToast() {},
      navigateTo() {},
    });
    assert.ok(container.innerHTML.includes("ep-adm-shell"), `Section ${sec} must render shell`);
    assert.ok(container.innerHTML.includes(`data-studio-nav="${sec}"`), `Section ${sec} nav button missing`);
  }

  // Verify Moderator Menu (reports) starts clean with 0 artificial reports
  editor.renderAdminPage({ container, section: "reports", DATA, state });
  const emptyReportsHtml = container.innerHTML;
  assert.match(emptyReportsHtml, /ep-kpi-strip/);
  assert.match(emptyReportsHtml, /Жалоб нет — на сайте чисто/);
  assert.doesNotMatch(emptyReportsHtml, /PromoBot_99|OldPriceUser|local-rep-1|demo-rev-1/);

  // Add a real user report and verify human-friendly moderation card rendering
  store.addReport({
    target: "review:rentals:r1:rev-r1-1",
    reason: "Спам / реклама",
    details: "Тестовая пользовательская жалоба на спам",
    author: "RealRider"
  }, DATA);
  editor.renderAdminPage({ container, section: "reports", DATA, state });
  const reportsHtml = container.innerHTML;
  assert.match(reportsHtml, /ep-kpi-strip/);
  assert.match(reportsHtml, /Всего/);
  assert.match(reportsHtml, /Новые/);
  assert.match(reportsHtml, /В работе/);
  assert.match(reportsHtml, /Решённые/);
  assert.match(reportsHtml, /Отклонённые/);
  assert.match(reportsHtml, /Жалоба на отзыв о прокате/);
  assert.match(reportsHtml, /Enduro Trail House \(Дмитровка\)/);
  assert.match(reportsHtml, /Открыть объект/);
  assert.match(reportsHtml, /Редактировать объект/);
  assert.match(reportsHtml, /Скрыть контент/);
  assert.match(reportsHtml, /Удалить контент/);
  assert.match(reportsHtml, /Отметить решённой/);
  assert.match(reportsHtml, /Отклонить жалобу/);
  assert.match(reportsHtml, /Заметка модератора/);
  // Must NOT hijack clicks to another profile or expose raw review:rentals:r1
  assert.doesNotMatch(reportsHtml, /data-open-profile/);
  assert.doesNotMatch(reportsHtml, /review:rentals:r1/);
  assert.doesNotMatch(reportsHtml, />r1</);

  // Verify Settings uses human-readable rental selector (NOT raw r1) and has NO defaultTheme setting (п. 19)
  editor.renderAdminPage({ container, section: "settings", DATA, state });
  assert.match(container.innerHTML, /Enduro Trail House \(Дмитровка\)/);
  assert.doesNotMatch(container.innerHTML, /<option[^>]*>r1<\/option>/);
  assert.doesNotMatch(container.innerHTML, /Тема оформления по умолчанию|name="defaultTheme"/);
});

test("Admin fixes (п. 3, 11, 14, 15, 16, 17, 18, 19, 20): delete report, map link parser, media moderation, undo forum post, drawer footer, CSS guards", async () => {
  const { dom, store, editor } = loadAdminEnv();
  const DATA = makeSampleData();
  const state = { session: { nick: "Dedwyshka", serverOwner: true }, featuredRentalId: "r1", theme: "dark" };
  const css = readCombinedCss(root);

  // п. 3: Drawer uses dedicated non-overlapping .ep-admin-drawer-footer (no negative-margin sticky hack)
  assert.match(css, /\.ep-admin-drawer-footer\s*\{[^}]*flex-shrink:\s*0/);
  assert.doesNotMatch(css, /\.ep-admin-drawer\s+\.ep-adm-drawer-foot\s*\{[^}]*margin:\s*4px\s+-16px\s+-24px/);

  // п. 16 & 17: High-contrast SVG checkbox tick + repeater inputs exclude checkbox + bikes grid layout
  assert.match(css, /input\[type="checkbox"\]:checked,\s*input\[type="checkbox"\]:indeterminate\s*\{[^}]*background-color:\s*var\(--accent\)/);
  assert.match(css, /\.ep-adm-repeater-fields\s+input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\)/);
  assert.match(css, /\.ep-adm-repeater\[data-repeater="bikes"\]\s+\.ep-adm-repeater-fields/);

  // п. 15: Map link parser handles Yandex (ll/pt/rtext), Google (@ and !3d!4d), 2GIS, OSM, geo:
  const plain = (v) => (v ? { lat: v.lat, lng: v.lng } : null);
  assert.deepEqual(plain(editor.parseMapLink("https://yandex.ru/maps/?ll=37.617635%2C55.755814&z=14")), { lat: 55.755814, lng: 37.617635 });
  assert.deepEqual(plain(editor.parseMapLink("https://yandex.ru/maps/?pt=37.557675,56.273296,pm2rdm")), { lat: 56.273296, lng: 37.557675 });
  assert.deepEqual(plain(editor.parseMapLink("https://www.google.com/maps/@55.751244,37.618423,15z")), { lat: 55.751244, lng: 37.618423 });
  assert.deepEqual(plain(editor.parseMapLink("https://www.google.com/maps/place/Test/data=!3d44.5612!4d38.0768")), { lat: 44.5612, lng: 38.0768 });
  assert.deepEqual(plain(editor.parseMapLink("https://2gis.ru/moscow?m=37.620393%2C55.75396%2F16")), { lat: 55.75396, lng: 37.620393 });
  assert.deepEqual(plain(editor.parseMapLink("https://www.openstreetmap.org/#map=14/56.2512/37.4821")), { lat: 56.2512, lng: 37.4821 });
  assert.deepEqual(plain(editor.parseMapLink("geo:55.9339,37.1892")), { lat: 55.9339, lng: 37.1892 });

  // п. 11: Delete report removes it from merged reports and persists exclusion
  const rep = store.addReport({ target: "forum:fp1", reason: "Спам", author: "RiderA" }, DATA);
  assert.equal(store.getMergedReports([], DATA).some((r) => r.id === rep.id), true);
  store.deleteReport(rep.id, { moderator: "Dedwyshka", title: rep.title });
  assert.equal(store.getMergedReports([{ id: rep.id, target: "forum:fp1", author: "RiderA", body: "Спам", created: Date.now() }], DATA).some((r) => r.id === rep.id), false);

  // п. 18: Creating a forum post and undoing create (from Overview) removes it from BOTH DATA and Forum & Sources
  const createdPost = store.saveEntity("forumPosts", { kind: "post", author: "Dedwyshka", tag: "#ремонт", text: "Тест отката из обзора", status: "published" }, DATA, "Dedwyshka");
  store.applyToData(DATA, state);
  assert.equal(store.getAllItems("forumPosts", DATA).some((p) => p.id === createdPost.id), true);
  const createChange = store.loadStore().changeLog.find((c) => c.target === createdPost.id && c.field === "create");
  assert.ok(createChange);
  store.undoChange(createChange.id, DATA, state);
  assert.equal(DATA.forumPosts.some((p) => p.id === createdPost.id), false);
  assert.equal(store.getAllItems("forumPosts", DATA).some((p) => p.id === createdPost.id), false);

  // п. 20: Media moderation card renders image/video preview and approve/hide/delete buttons
  const mediaPost = store.saveEntity("forumPosts", {
    kind: "post", author: "RiderMedia", tag: "#маршруты", text: "Фото с трассы", status: "published",
    attachments: [
      { id: "att-1", type: "image", url: "./assets/news/n1.jpg", name: "photo.jpg", status: "pending" },
      { id: "att-2", type: "video", url: "https://example.test/clip.mp4", name: "clip.mp4", status: "pending" }
    ]
  }, DATA, "RiderMedia");
  store.applyToData(DATA, state);
  store.addReport({
    target: `forum-media:${mediaPost.id}`,
    reasonCode: "media",
    reason: "Проверка медиавложений",
    author: "RiderMedia",
    context: { kind: "forum_media", id: mediaPost.id, target: mediaPost.id, author: "RiderMedia", text: "Фото с трассы", attachments: mediaPost.attachments }
  }, DATA);
  const container = dom.document.createElement("section");
  dom.viewRoot.append(container);
  editor.renderAdminPage({ container, section: "reports", DATA, state });
  assert.match(container.innerHTML, /Модерация медиа форума/);
  assert.match(container.innerHTML, /ep-mod-media-grid/);
  assert.match(container.innerHTML, /<img[^>]+n1\.jpg/);
  assert.match(container.innerHTML, /<video[^>]+clip\.mp4/);
  assert.match(container.innerHTML, /data-report-action="approve-media"/);
  assert.match(container.innerHTML, /data-report-action="hide-media"/);
  assert.match(container.innerHTML, /data-report-action="delete-report"/);

  // п. 14: News editor uses ep-adm-autogrow on fullText/summary
  editor.renderAdminPage({ container, section: "news", itemId: "n1", DATA, state });
  assert.match(container.innerHTML, /textarea class="ep-adm-autogrow" name="fullText"/);
  assert.match(container.innerHTML, /textarea class="ep-adm-autogrow" name="summary"/);
});
