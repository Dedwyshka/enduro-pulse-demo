"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); },
    _dump: () => Object.fromEntries(map.entries())
  };
}

function loadAdminStore(storage = makeMemoryStorage()) {
  const ctx = vm.createContext({
    window: { localStorage: storage, location: { hash: "#/admin/reports" } },
    localStorage: storage,
    URL,
    Date,
    setTimeout,
    clearTimeout
  });
  ctx.globalThis = ctx;
  const files = [
    "assets/admin/store-constants.js",
    "assets/admin/store-persistence.js",
    "assets/admin/store-resolver.js",
    "assets/admin/store-reports.js",
    "assets/admin/store-sync.js",
    "assets/admin/store-crud.js",
    "assets/admin-store.js"
  ];
  for (const file of files) {
    vm.runInContext(read(file), ctx, { filename: file });
  }
  return { store: ctx.window.EnduroAdminStore, storage };
}

test("В data.js и всех JSON/JS каталогах нет предзаполненных отзывов, рейтингов и жалоб", () => {
  const dataCtx = vm.createContext({ window: {}, globalThis: {} });
  dataCtx.window = dataCtx;
  dataCtx.globalThis = dataCtx;
  vm.runInContext(read("data.js"), dataCtx, { filename: "data.js" });
  const DATA = dataCtx.ENDURO_DATA;

  for (const kind of ["rentals", "products", "events"]) {
    assert.ok(Array.isArray(DATA[kind]), `DATA.${kind} must be an array`);
    for (const item of DATA[kind]) {
      assert.equal(Array.isArray(item.reviews) ? item.reviews.length : 0, 0, `DATA.${kind}[${item.id}] не должен иметь фейковых отзывов`);
      assert.equal(Number(item.reviewsCount || 0), 0, `DATA.${kind}[${item.id}].reviewsCount должен быть 0`);
      assert.equal(Number(item.rating || 0), 0, `DATA.${kind}[${item.id}].rating должен быть 0`);
    }
  }
  for (const article of [...(DATA.news || []), ...(DATA.newsIncomingQueue || [])]) {
    assert.equal(Array.isArray(article.comments) ? article.comments.length : 0, 0, `Новость ${article.id} в data.js не должна иметь фейковых комментариев`);
  }
  assert.equal(DATA.forumPosts.length, 0, "DATA.forumPosts не должен содержать предзаполненных постов");
  assert.equal(DATA.initialNotifications.length, 0, "DATA.initialNotifications должен быть пуст");

  // Проверяем, что getAllCommentsAndReviews на реальном data.js возвращает 0 записей
  const { store: freshStore } = loadAdminStore();
  assert.equal(freshStore.getAllCommentsAndReviews(DATA).length, 0, "В админке должно быть 0 комментариев и отзывов на старте");

  const jsonFiles = [
    "assets/live-rentals.json",
    "assets/shop-catalog.json",
    "assets/locals-data.json",
    "assets/locals-extra.json",
    "assets/live-races.json",
    "assets/live-news.json"
  ].filter((rel) => fs.existsSync(path.join(root, rel)));

  const inspectNoSeeds = (node, label) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((v, i) => inspectNoSeeds(v, `${label}[${i}]`));
      return;
    }
    if (Array.isArray(node.reviews)) {
      assert.equal(node.reviews.length, 0, `${label}.reviews должен быть пустым`);
    }
    if (Array.isArray(node.comments)) {
      assert.equal(node.comments.length, 0, `${label}.comments должен быть пустым`);
    }
    if (Array.isArray(node.reports)) {
      assert.equal(node.reports.length, 0, `${label}.reports должен быть пустым`);
    }
    if (typeof node.reviewsCount === "number") {
      assert.equal(node.reviewsCount, 0, `${label}.reviewsCount должен быть 0`);
    }
    if (typeof node.reviewCount === "number") {
      assert.equal(node.reviewCount, 0, `${label}.reviewCount должен быть 0`);
    }
    if (typeof node.rating === "number") {
      assert.equal(node.rating, 0, `${label}.rating должен быть 0`);
    }
    for (const [k, v] of Object.entries(node)) {
      if (v && typeof v === "object") inspectNoSeeds(v, `${label}.${k}`);
    }
  };

  for (const rel of jsonFiles) {
    inspectNoSeeds(JSON.parse(read(rel)), rel);
  }

  const catalogCtx = vm.createContext({ window: {}, globalThis: {} });
  catalogCtx.window = catalogCtx;
  catalogCtx.globalThis = catalogCtx;
  vm.runInContext(read("assets/shop-catalog.js"), catalogCtx, { filename: "assets/shop-catalog.js" });
  inspectNoSeeds(catalogCtx.ENDURO_SHOP_CATALOG, "assets/shop-catalog.js");
});

test("В коде админки и приложения нет механизма автосидирования фейковых жалоб", () => {
  const checkedFiles = [
    "assets/admin/store-reports.js",
    "assets/admin/ui-actions.js",
    "assets/admin-store.js",
    "assets/editor.js"
  ];
  for (const rel of checkedFiles) {
    const src = read(rel);
    assert.doesNotMatch(src, /ensureSampleReports|samplesSeeded|seedIfEmpty/, `${rel} не должен содержать сидирование фейковых жалоб`);
    assert.doesNotMatch(src, /source:\s*["']sample["']/, `${rel} не должен создавать sample-жалобы`);
  }
  const { store } = loadAdminStore();
  assert.equal(store.ensureSampleReports, undefined, "EnduroAdminStore не должен экспортировать ensureSampleReports");
  const sampleData = {
    rentals: [{ id: "r1", name: "Прокат 1", reviews: [], reviewsCount: 0, rating: 0 }],
    news: [{ id: "n1", title: "Новость 1", comments: [] }],
    products: [{ id: "p1", name: "Товар 1", reviews: [], reviewsCount: 0, rating: 0 }],
    events: [{ id: "e1", title: "Событие 1", reviews: [], reviewsCount: 0, rating: 0 }],
    forumPosts: [],
    channels: []
  };
  assert.deepEqual([...store.getMergedReports([], sampleData)], []);
  assert.equal(store.getOpenReportsCount(), 0);

  const generatedAdmin = read("cloudflare/admin-ui.generated.mjs");
  assert.doesNotMatch(generatedAdmin, /ensureSampleReports|samplesSeeded|seedIfEmpty/);
});

test("Миграция localStorage вычищает старые seed-жалобы и seed-отзывы, но сохраняет настоящие пользовательские", () => {
  const legacyStore = {
    version: 1,
    samplesSeeded: true,
    reports: [
      {
        id: "local-rep-1",
        target: "review:rentals:r1:demo-rev-1",
        author: "Alex_EXC",
        body: JSON.stringify({ text: "Реклама стороннего Telegram-канала и накрученный отзыв со ссылками" }),
        created: 1700000001000,
        status: "new",
        source: "sample",
        context: { id: "demo-rev-1", kind: "rentals", target: "r1", author: "PromoBot_99", text: "Скидки на запчасти только в нашем канале" }
      },
      {
        id: "local-rep-2",
        target: "comment:n1:c101",
        author: "KtmRider_MO",
        body: JSON.stringify({ text: "Переход на личности и грубое оскорбление участников обсуждения" }),
        created: 1700000002000,
        status: "new",
        source: "sample"
      },
      {
        id: "local-rep-3",
        target: "review:products:p1:demo-rev-2",
        author: "MotoTrail_77",
        body: JSON.stringify({ text: "Неактуальная информация о цене и наличии в магазине, модель уже обновилась" }),
        created: 1700000003000,
        status: "progress",
        source: "sample",
        context: { id: "demo-rev-2", kind: "products", target: "p1", author: "OldPriceUser", text: "Видел эти боты за 15 000 ₽ на рынке" }
      },
      {
        id: "local-rep-1766735800000-real",
        target: "forum:post-real-1",
        author: "Dedwyshka",
        body: JSON.stringify({ text: "Настоящая жалоба пользователя на спам" }),
        created: 1766735800000,
        status: "new",
        source: "local",
        context: { id: "post-real-1", kind: "post", author: "RealAuthor", text: "Текст реального поста" }
      }
    ],
    reportMeta: {
      "local-rep-1": { status: "progress", note: "seed note" },
      "local-rep-1766735800000-real": { note: "Реальная заметка модератора" }
    },
    decisions: [
      { id: "dec-seed", reportId: "local-rep-1", entry: "demo-rev-1", decision: "hide", reason: "Спам", created: 1700000005000 },
      { id: "dec-seed-comment", reportId: "local-rep-2", entry: "c101", decision: "hide", reason: "Оскорбление", created: 1700000006000 },
      { id: "dec-real", reportId: "local-rep-1766735800000-real", entry: "post-real-1", decision: "progress", reason: "В работе", created: 1766735810000 }
    ],
    hiddenEntryIds: ["demo-rev-1", "c101", "c201", "real-hidden-entry"],
    deletedEntryIds: ["demo-rev-2", "c801", "real-deleted-entry"],
    commentEdits: {
      "review:rentals:r1:demo-rev-1": { status: "hidden" },
      "comment:n1:c101": { status: "hidden" },
      "comment:n2:c201": { text: "Правка старого сида" },
      "comment:n1:real-cm-7": { text: "Правка реального комментария" },
      "review:rentals:r1:real-rev-9": { text: "Правка реального отзыва" }
    },
    created: {
      news: [
        {
          id: "custom-n1",
          title: "Своя новость",
          comments: [
            { id: "c101", author: "Димон_300", text: "Сид" },
            { id: "real-cm-1", author: "Dedwyshka", text: "Настоящий комментарий" }
          ]
        }
      ],
      rentals: [
        {
          id: "custom-r1",
          name: "Свой прокат",
          reviews: [
            { id: "demo-rev-1", author: "PromoBot_99", rating: 1, text: "Скидки на запчасти только в нашем канале" },
            { id: "real-rev-1", author: "Dedwyshka", rating: 5, text: "Отличная трасса и новые байки" }
          ]
        }
      ]
    }
  };

  const storage = makeMemoryStorage({ ep_admin_store_v1: JSON.stringify(legacyStore) });
  const { store } = loadAdminStore(storage);
  const loaded = store.loadStore();

  assert.equal(loaded.reports.length, 1, "Должна остаться ровно 1 реальная жалоба");
  assert.equal(loaded.reports[0].id, "local-rep-1766735800000-real");
  assert.equal(loaded.reportMeta["local-rep-1"], undefined, "Метаданные seed-жалобы должны быть удалены");
  assert.equal(loaded.reportMeta["local-rep-1766735800000-real"]?.note, "Реальная заметка модератора");
  assert.equal(loaded.decisions.length, 1);
  assert.equal(loaded.decisions[0].id, "dec-real");
  assert.deepEqual([...loaded.hiddenEntryIds], ["real-hidden-entry"]);
  assert.deepEqual([...loaded.deletedEntryIds], ["real-deleted-entry"]);
  assert.equal(loaded.commentEdits["review:rentals:r1:demo-rev-1"], undefined);
  assert.equal(loaded.commentEdits["comment:n1:c101"], undefined);
  assert.equal(loaded.commentEdits["comment:n2:c201"], undefined);
  assert.equal(loaded.commentEdits["comment:n1:real-cm-7"]?.text, "Правка реального комментария");
  assert.equal(loaded.commentEdits["review:rentals:r1:real-rev-9"]?.text, "Правка реального отзыва");
  assert.equal(loaded.created.news[0].comments.length, 1);
  assert.equal(loaded.created.news[0].comments[0].id, "real-cm-1");
  assert.equal(loaded.created.rentals[0].reviews.length, 1);
  assert.equal(loaded.created.rentals[0].reviews[0].id, "real-rev-1");

  // Проверяем, что очищенное состояние перезаписалось обратно в localStorage
  const persisted = JSON.parse(storage.getItem("ep_admin_store_v1"));
  assert.equal(persisted.reports.length, 1);
  assert.equal(persisted.reports[0].id, "local-rep-1766735800000-real");
});

test("Создание и модерация настоящей пользовательской жалобы работают при пустом стартовом сторе", () => {
  const { store } = loadAdminStore();
  const DATA = {
    rentals: [{ id: "r1", name: "Enduro Base", reviews: [], reviewsCount: 0, rating: 0 }],
    news: [],
    products: [],
    events: [],
    forumPosts: [],
    channels: []
  };
  assert.equal(store.getOpenReportsCount(), 0);

  const created = store.addReport({
    target: "rental:r1",
    reason: "Неактуальная информация",
    details: "Прайс обновился",
    author: "Dedwyshka"
  }, DATA);
  assert.ok(created.id.startsWith("local-rep-"));
  assert.equal(store.getOpenReportsCount(), 1);
  assert.equal(store.getMergedReports([], DATA).length, 1);

  store.updateReportState(created.id, { status: "resolved" }, {
    decision: "resolve",
    reason: "Прайс обновлён",
    moderator: "Dedwyshka",
    title: created.title,
    target: "rental:r1"
  });
  assert.equal(store.getOpenReportsCount(), 0);
  const decisions = store.getMergedDecisions([], DATA, store.getMergedReports([], DATA));
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].decisionLabel, "Решено");
});

test("Пустые состояния отзывов (0 отзывов / 0 рейтинг) не выдают NaN, undefined и битых звёзд", () => {
  const uiCtx = vm.createContext({ EnduroModules: {}, Intl });
  uiCtx.globalThis = uiCtx;
  vm.runInContext(read("assets/app/ui.js"), uiCtx, { filename: "assets/app/ui.js" });
  const ui = uiCtx.EnduroModules.ui({
    THEME_STORAGE_KEY: "theme",
    state: { theme: "dark", reportedKeys: [], session: { nick: "Dedwyshka" } },
    themeIconSun: { classList: { add() {}, remove() {} } },
    themeIconMoon: { classList: { add() {}, remove() {} } },
    modalOverlay: null,
    toastEl: { classList: { add() {}, remove() {} }, textContent: "" },
    getUserProfile: (n) => ({ nick: n }),
    renderAvatarInner: () => ""
  });

  for (const [rating, count] of [[0, 0], [undefined, 0], [null, 0], [NaN, 0], [0, undefined]]) {
    const lbl = ui.ratingLabel(rating, count);
    const stars = ui.renderStars(rating, count);
    assert.equal(lbl, "Пока нет оценок");
    assert.match(stars, /Пока нет оценок/);
    assert.doesNotMatch(lbl, /NaN|undefined|null/i);
    assert.doesNotMatch(stars, /NaN|undefined|null/i);
  }
  assert.equal(ui.partialReviews({ reviews: [], reviewsCount: 0 }), "");
});

test("storage.sanitizeUserData очищает legacy seed-ключи demo-rev-1/2 и c101..c801 из reportedKeys, likedReviewKeys и likedCommentKeys", () => {
  const ctx = vm.createContext({ EnduroModules: {}, window: {}, localStorage: makeMemoryStorage() });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/app/storage.js"), ctx, { filename: "assets/app/storage.js" });
  const state = {
    session: { nick: "Dedwyshka", serverOwner: true },
    favorites: { shops: [], rentals: [], events: [] },
    likedNewsIds: [],
    likedCommentKeys: ["n1:c101", "live_n1:c201", "live_n1:real-cm-9"],
    likedForumPostIds: [],
    likedReviewKeys: ["shop:p1:demo-rev-2", "shop:p1:real-rev-5"],
    reportedKeys: ["review:rentals:r1:demo-rev-1", "review:products:p1:demo-rev-2", "comment:n1:c101", "comment:n8:c801", "forum:post-real-1"],
    wishlist: []
  };
  const storageApi = ctx.EnduroModules.storage({
    DATA: { rentals: [], news: [], users: {} },
    SESSION_STORAGE_KEY: "s",
    USERDATA_STORAGE_KEY: "u",
    ACCOUNTS_STORAGE_KEY: "a",
    state,
    showToast() {}
  });
  storageApi.sanitizeUserData();
  assert.deepEqual([...state.likedCommentKeys], ["live_n1:real-cm-9"]);
  assert.deepEqual([...state.likedReviewKeys], ["shop:p1:real-rev-5"]);
  assert.deepEqual([...state.reportedKeys], ["forum:post-real-1"]);
});
