"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const escHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

test("Audit C1: riders-garage.js экранирует b.year (нет Stored XSS)", () => {
  const ctx = vm.createContext({ window: {}, globalThis: {} });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/riders-garage.js"), ctx);
  const g = ctx.EnduroRiders.createGarage({
    state: { garage: [{ model: "KTM 300", year: '<img src=x onerror="alert(1)">' }], session: null },
    DATA: { products: [] },
    esc: escHtml,
    getUserProfile: () => null,
    money: (n) => `${n} ₽`,
    terms: () => [],
    panel: (title, body) => `<section>${title}${body}</section>`,
    getClubData: () => ({}),
  });
  const html = g.garage();
  assert.doesNotMatch(html, /<img\s+src=x/i);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
});

test("Audit C2: forum.js сохраняет апостроф, #ё-теги и не превращает email в @mention", () => {
  const ctx = vm.createContext({
    EnduroModules: {},
    EnduroForum: { actions: () => "", replyActions: () => "", stickers: () => "" },
  });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/app/forum.js"), ctx);
  const forum = ctx.EnduroModules.forum({
    DATA: {
      forumPosts: [
        {
          id: "fp-test-1",
          author: "Dedwyshka",
          handle: "@dedwyshka",
          time: "только что",
          tag: "#ремонт",
          text: "Rider's тест #ёлка rider@example.com @Dedwyshka",
          likes: 0,
          reposts: 0,
          replies: [],
        },
      ],
    },
    FORUM_TAGS: ["#ремонт"],
    state: {
      forumFilter: "all",
      searchQuery: "",
      forumStatus: "ready",
      likedForumPostIds: [],
      openForumThreadIds: [],
      replyingForumTo: { postId: null },
      repostedForumIds: [],
    },
    getCurrentUser: () => ({ nick: "Dedwyshka" }),
    getUserProfile: () => ({ nick: "Dedwyshka" }),
    esc: escHtml,
    matchesQuery: () => true,
    renderEmptyState: () => "",
    iconHeart: () => "",
    iconComment: () => "",
    iconRepost: () => "",
    iconEye: () => "",
    renderAvatarInner: () => "",
    renderAuthorInline: (a) => escHtml(a),
    renderReportBtn: () => "",
    renderMotifSvg: () => "",
    club: { postTools: () => "", canDelete: () => false, canBump: () => false, memberBadge: () => "", moreButton: () => "" },
  });
  const out = forum.renderForumView();
  assert.doesNotMatch(out, /data-forum-filter="#39"|>#39</);
  assert.match(out, /Rider&#39;s/);
  assert.match(out, /data-forum-filter="#ёлка"/);
  assert.doesNotMatch(out, /data-open-profile="example/);
  assert.match(out, /data-open-profile="Dedwyshka"/);
});

test("Audit H2/H3/QA-H2: shopMedia.filterImages блокирует javascript:, data:, avantsb.ru и sevenmx.com", () => {
  const ctx = vm.createContext({
    EnduroModules: {},
    URL,
    Image: class {},
    document: { addEventListener() {}, querySelectorAll: () => [] },
    window: { addEventListener() {} },
  });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/app/media.js"), ctx);
  const media = ctx.EnduroModules.media({
    DATA: { news: [], events: [], rentals: [], products: [] },
    state: { mediaIndexes: {} },
    esc: escHtml,
    renderMotifSvg: () => "",
  });
  const safe = media.shopMedia.filterImages([
    "javascript:alert(1)",
    "data:image/svg+xml,<svg/>",
    "https://www.avantsb.ru/upload/a.jpg",
    "https://sevenmx.com/cdn/shop/a.jpg",
    "./assets/thumbs/r1.webp",
    "https://www.rollingmoto.ru/upload/ok.jpg",
  ]);
  assert.deepEqual([...safe], ["./assets/thumbs/r1.webp", "https://www.rollingmoto.ru/upload/ok.jpg"]);
});

test("Audit C1 (routing): paintShopPage не падает на deep link (#/shops/item/... и wishlist) при наличии [data-shop-intro]", () => {
  const ctx = vm.createContext({
    EnduroModules: {},
    URLSearchParams,
    CSS: { escape: (s) => String(s) },
    window: { location: { hash: "#/shops/wishlist" }, scrollTo() {}, EnduroAdminStore: null, EnduroEditor: null },
    document: {
      activeElement: null,
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: () => ({ innerHTML: "", content: { querySelector: () => null } }),
    },
    requestAnimationFrame: () => {},
  });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/app/routing.js"), ctx);
  const introEl = {
    querySelector: () => ({ textContent: "" }),
    removeAttribute() {},
    lastElementChild: { replaceWith() {} },
    nextSibling: null,
    after() {},
  };
  let htmlWritten = "";
  const viewRoot = {
    get innerHTML() { return htmlWritten; },
    set innerHTML(v) { htmlWritten = v; },
    querySelector: (sel) => (sel === "[data-shop-intro]" ? introEl : null),
    querySelectorAll: () => [],
    focus() {},
  };
  const state = {
    activeTab: "home",
    shopsMode: "catalog",
    shopsSelectedId: null,
    shopsFilter: { variantIdx: 0, galleryIdx: 0 },
    wishlist: [],
    modal: {},
    openForumThreadIds: [],
    eventsFilter: { level: "all", type: "all" },
  };
  const routing = ctx.EnduroModules.routing({
    DATA: { news: [], rentals: [], products: [{ id: "p1", variants: [{ sku: "s1", label: "M" }] }], events: [] },
    catalogStore: { verifiedCatalog: true, catalogFailed: false },
    ensureCatalog() {},
    NEWS_PER_PAGE: 10,
    state,
    viewRoot,
    globalSearchInput: null,
    getStickyHeaderOffset: () => 0,
    scrollElementIntoTopView() {},
    flashElement() {},
    toggleNotifDropdown() {},
    syncBulkIndeterminate() {},
    enhanceCustomSelects() {},
    toggleLkPanel() {},
    closeGlobalSearchDropdown() {},
    renderGlobalSearchView: () => "",
    renderHomeView: () => "",
    markNewsAsRead() {},
    getSortedNews: () => [],
    renderNewsView: () => "",
    getFilteredRentals: () => [],
    appendInBatches() {},
    mountRentalView() {},
    hideBikeTooltip() {},
    closeWishlistPopover() {},
    defaultVariantIndex: () => 0,
    renderShopsView: () => '<div class="wishlist-page">Избранное без .section-head</div>',
    renderEventsView: () => "",
    renderForumView: () => "",
    renderProfileView: () => "",
    openModal() {},
    closeModal() {},
    destroyYandexMap() {},
    syncYandexLeafletMap() {},
    queueNewsMetrics() {},
    club: { merge() {}, mount() {}, matches: () => false },
    openNewsCoverHistory() {},
    renderNewsCoverLog: () => "",
    adminSession: {},
    showToast() {},
    openUndo() {},
    updateAdminBadge() {},
  });
  assert.doesNotThrow(() => routing.syncFromHash());
  assert.equal(state.activeTab, "shops");
  assert.equal(state.shopsMode, "wishlist");
  assert.match(htmlWritten, /Избранное/);
});

test("Audit H3/H4 (ride-planner): guideFee добавляется один раз на компанию и уровень medium матчит light", () => {
  const planner = require(path.join(root, "assets/ride-planner.js"));
  const q = planner.breakdown({ people: 3, own: 0, budget: 0 }, 5000, null, 2000);
  assert.equal(q.total, 17000, "3 * 5000 + 2000 (инструктор один раз, не 3 * 2000)");
  assert.equal(q.guideExtra, 2000);

  const calc = require(path.join(root, "assets/ride-planner-calc.js"));
  const plan = calc.buildPlan(
    {
      search: new URLSearchParams("bike=own&level=medium"),
      rentals: [],
      events: [
        { id: "e-light", title: "Прохват Лайт", startDate: "2027-05-10", level: "light", isMskMo: true, location: "Москва и МО" },
        { id: "e-pro", title: "Хард Про", startDate: "2027-05-10", level: "pro", isMskMo: true, location: "Москва и МО" },
      ],
    },
    "2027-05-01"
  );
  assert.equal(plan.listings.length, 1);
  assert.equal(plan.listings[0].id, "e-light");
});

test("Audit C3/C5 (admin): syncOwnerProfileStorage хранит массив профилей и FNV-1a скрывает встроенные отзывы без .id", () => {
  const storage = new Map();
  const ctx = vm.createContext({
    window: {},
    URL,
    Date,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
  });
  ctx.globalThis = ctx;
  for (const file of [
    "assets/admin/store-constants.js",
    "assets/admin/store-persistence.js",
    "assets/admin/store-sync.js",
    "assets/admin/store-crud.js",
    "assets/admin/store-reports.js",
    "assets/admin/store-resolver.js",
    "assets/admin-store.js",
  ]) {
    vm.runInContext(read(file), ctx, { filename: file });
  }
  const store = ctx.window.EnduroAdminStore;
  const DATA = {
    users: {},
    rentals: [{ id: "r1", name: "База 1", reviews: [{ author: "Гость", rating: 5, text: "Спам-отзыв без ID", date: "10.12.2026" }] }],
    news: [], events: [], products: [], forumPosts: [], channels: [], newsIncomingQueue: [],
  };
  store.saveSettings({ ownerProfile: { nick: "Dedwyshka", city: "Москва" } }, DATA, { session: { nick: "Dedwyshka" } });
  const savedOwnerList = JSON.parse(storage.get("ep-owner-profile"));
  assert.ok(Array.isArray(savedOwnerList), "ep-owner-profile должен сохраняться массивом");
  assert.equal(savedOwnerList[0].nick, "Dedwyshka");

  const reviewId = store.getReviewId(DATA.rentals[0].reviews[0]);
  assert.match(reviewId, /^demo-[0-9a-f]+$/);
  store.mutateStore((s) => { s.hiddenEntryIds.push(reviewId); });
  store.applyToData(DATA, {});
  assert.equal(DATA.rentals[0].reviews.length, 0, "встроенный отзыв без .id должен скрываться через FNV-1a ID");
});

test("Audit CRIT-02/CRIT-03 (backend): resolveRequestHost режет спуфинг X-Forwarded-Host и resolveDeployment уважает SITE_URL", async () => {
  const { resolveRequestHost } = await import(new URL("../deploy/rf-http.mjs", "file://" + __filename.replace(/\\/g, "/")));
  const { resolveDeployment } = await import(new URL("../cloudflare/lib/http.mjs", "file://" + __filename.replace(/\\/g, "/")));

  const allowed = new Set(["enduro.ru", "admin.enduro.ru"]);
  const spoofedReq = { headers: { host: "enduro.ru", "x-forwarded-host": "evil.attacker.test" } };
  assert.equal(resolveRequestHost(spoofedReq, { trustProxy: true, allowedHosts: allowed, fallbackHost: "enduro.ru" }), "enduro.ru");

  const validProxyReq = { headers: { host: "127.0.0.1:3000", "x-forwarded-host": "admin.enduro.ru" } };
  assert.equal(resolveRequestHost(validProxyReq, { trustProxy: true, allowedHosts: allowed, fallbackHost: "enduro.ru" }), "admin.enduro.ru");

  const dep = resolveDeployment({ SITE_URL: "https://enduro-rf.ru/" });
  assert.equal(dep.siteOrigin, "https://enduro-rf.ru");
  assert.equal(dep.site, "https://enduro-rf.ru");
});
