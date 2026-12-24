"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { readCombinedCss } = require("../scripts/css-manifest.cjs");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

test("1. Новости в обычном браузере не делают внешних запросов в Google Translate / MyMemory / ADV Pulse / Dirt Hub", async () => {
  const fetchedUrls = [];
  const env = vm.createContext({
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    AbortSignal,
    Intl,
    Date,
    setTimeout,
    clearTimeout,
    EnduroModules: {},
    window: { location: { protocol: "https:", hash: "#/news" } },
    document: { hidden: false, activeElement: null, querySelector: () => null },
    localStorage: {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
    },
    fetch: async (url) => {
      const href = String(url);
      fetchedUrls.push(href);
      if (href.includes("live-news.json")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: [{
              id: "live_local_1",
              title: "Тестовая новость из снимка",
              image: "./assets/live-news/local.webp",
              summary: ["Краткий анонс новости."],
              fullText: ["Полный текст тестовой новости."],
              publishedIso: "2026-12-20T10:00:00Z",
              category: "new_bikes",
              categoryLabel: "Новые байки",
              region: "Мир",
              sources: [{ name: "Enduro.de", url: "https://www.enduro.de/post-1/" }],
            }],
          }),
        };
      }
      if (href.includes("news-glossary.json")) {
        return {
          ok: true,
          status: 200,
          json: async () => JSON.parse(read("assets/news-glossary.json")),
        };
      }
      throw new Error("Unexpected external fetch: " + href);
    },
  });

  for (const mod of ["api", "news-text", "news-translate", "news-fetch", "news-feed", "news-read"]) {
    vm.runInContext(read(`assets/app/${mod}.js`), env, { filename: mod + ".js" });
  }

  const { getNewsJson, getPublisherJson } = env.EnduroModules.api();
  const textApi = env.EnduroModules.newsText();
  const translateApi = env.EnduroModules.newsTranslate({
    CYRILLIC_RE: textApi.CYRILLIC_RE,
    feedText: textApi.feedText,
    getNewsJson,
  });
  const fetchApi = env.EnduroModules.newsFetch({
    getEntityImages: (x) => (x?.images?.length ? x.images : x?.image ? [x.image] : []),
    CYRILLIC_RE: textApi.CYRILLIC_RE,
    isPromoNews: textApi.isPromoNews,
    pickHdPublisherCover: textApi.pickHdPublisherCover,
    feedText: textApi.feedText,
    feedUrl: textApi.feedUrl,
    getNewsJson,
    getPublisherJson,
    isDuplicateOrOverlapNewsText: textApi.isDuplicateOrOverlapNewsText,
    dedupeNewsTextList: textApi.dedupeNewsTextList,
    truncateNewsPreview: textApi.truncateNewsPreview,
    extractNewsHtmlParagraphs: textApi.extractNewsHtmlParagraphs,
    loadMotoGlossary: translateApi.loadMotoGlossary,
    translateMotoNews: translateApi.translateMotoNews,
  });

  const DATA = { news: [] };
  const state = { activeTab: "news", newsRefreshing: false, newsFilter: "all", newsPage: 1, readNewsMap: {} };
  const toasts = [];
  const newsRead = env.EnduroModules.newsRead({
    DATA,
    isNewsDigest: textApi.isNewsDigest,
    READ_NEWS_STORAGE_KEY: "read",
    NEWS_NEW_TTL_MS: 86400000,
    READ_NEWS_RETENTION_MS: 86400000,
    READ_NEWS_MAX_ENTRIES: 100,
    state,
    viewRoot: { querySelector: () => null, querySelectorAll: () => [] },
    CYRILLIC_RE: textApi.CYRILLIC_RE,
    feedUrl: textApi.feedUrl,
  });

  // Seed dirty cache with blocked advpulse cover URL
  env.localStorage.setItem("ep-cache", JSON.stringify([{
    id: "live_advpulse_old",
    title: "Старая кэшированная новость",
    image: "https://www.advpulse.com/wp-content/uploads/broken.jpg",
    images: ["https://www.advpulse.com/wp-content/uploads/broken.jpg"],
    summary: ["Анонс"],
    publishedIso: "2026-12-19T10:00:00Z",
    sources: [{ name: "ADV Pulse", url: "https://www.advpulse.com/old/" }],
  }]));

  const feed = env.EnduroModules.newsFeed({
    DATA,
    isNewsDigest: textApi.isNewsDigest,
    NEWS_PER_PAGE: 15,
    state,
    viewRoot: { querySelector: () => null, querySelectorAll: () => [] },
    showToast: (m) => toasts.push(m),
    scrollElementIntoTopView: () => {},
    syncFromHash: () => {},
    getEntityImages: (x) => (x?.images?.length ? x.images : x?.image ? [x.image] : []),
    createNewsCoverValidator: () => async () => true,
    filterNewsCovers: async (item) => item,
    syncExpiredNewsBadges: () => 0,
    getSortedNews: newsRead.getSortedNews,
    normalizeLiveNewsItem: newsRead.normalizeLiveNewsItem,
    publishedNewsFeed: "./assets/live-news.json",
    adminSession: { newsCoverHistory: { pending: [] }, adminRefreshPending: false },
    publishedNewsCacheKey: "ep-cache",
    canViewNewsCoverLog: () => false,
    rememberPendingNewsCoverHistory: () => {},
    saveNewsCoverHistory: async () => {},
    isPromoNormalizedNews: textApi.isPromoNormalizedNews,
    pagesNewsSources: textApi.pagesNewsSources,
    feedUrl: textApi.feedUrl,
    getNewsJson,
    upgradeExistingNewsContent: textApi.upgradeExistingNewsContent,
    loadMotoGlossary: translateApi.loadMotoGlossary,
    applyNewsTextOverrides: translateApi.applyNewsTextOverrides,
    fetchPagesNews: fetchApi.fetchPagesNews,
    renderActiveView: () => {},
    club: { matches: () => false },
  });

  await feed.refreshNewsFeed(false);
  await feed.refreshNewsFeed(true);

  // Direct browser calls to fetchPagesNews and translateMotoNews must also stay offline by default
  const directPages = await fetchApi.fetchPagesNews(textApi.pagesNewsSources[1], new Map(), async () => true);
  assert.deepEqual(JSON.parse(JSON.stringify(directPages)), { failed: false, incomplete: false, items: [] });

  const glossary = await translateApi.loadMotoGlossary();
  await assert.rejects(() => translateApi.translateMotoNews("New ADV bike", "Hard Enduro", glossary, "en"));

  // Verify zero external third-party API URLs were ever requested
  for (const url of fetchedUrls) {
    assert.doesNotMatch(url, /translate\.googleapis\.com|mymemory\.translated\.net|advpulse\.com|dirthub\.co\.uk|rss2json\.com/i);
  }
  assert.ok(DATA.news.some((n) => n.id === "live_local_1"));
  const cachedItem = DATA.news.find((n) => n.id === "live_advpulse_old");
  assert.equal(cachedItem.image, "", "Blocked advpulse image must be stripped from stale cache");
  assert.ok(!toasts.some((t) => /Не удалось проверить RSS/i.test(t)), "Manual refresh on snapshot must not complain about RSS");
});

test("2. Битые ORB-домены товаров (sevenmx.com, images.cmsnl.com, rozetka, skybike) заменяются на локальный SVG-плейсхолдер и не спамят повторными запросами", () => {
  const errorListeners = [];
  const DATA = {
    products: [
      {
        id: "p-seven",
        name: "Мотоперчатки Seven Annex",
        brand: "Seven",
        category: "equip",
        subcategory: "gloves",
        categoryLabel: "Экипировка",
        images: [
          "https://sevenmx.com/cdn/shop/products/Annex.jpg",
          "https://images.cmsnl.com/img/parts/123.jpg",
        ],
        variants: [{ label: "M", offers: [] }],
        reviews: [],
      },
      {
        id: "p-multi",
        name: "Шлем Airoh",
        brand: "Airoh",
        category: "equip",
        subcategory: "helmets",
        categoryLabel: "Экипировка",
        images: [
          "https://shop.example/bad-first.jpg",
          "https://shop.example/good-second.jpg",
        ],
        variants: [{ label: "L", offers: [] }],
        reviews: [],
      },
    ],
  };
  const env = vm.createContext({
    URL,
    Date,
    Intl,
    EnduroModules: {},
    window: {
      addEventListener(type, fn, capture) {
        if (type === "error" && capture) errorListeners.push(fn);
      },
    },
    document: {},
  });
  vm.runInContext(read("assets/market.js"), env);
  vm.runInContext(read("assets/app/media.js"), env);
  vm.runInContext(read("assets/app/shop-detail.js"), env);

  const media = env.EnduroModules.media({ DATA, state: { newsPhotoIndex: {}, eventPhotoIndex: {} }, viewRoot: {}, esc });

  // Pre-filtering removes ORB/blocked domains before any network request is made
  const cardHtml = media.shopMedia.renderPhoto(DATA.products[0], 0, "side", DATA.products[0].variants[0]);
  assert.doesNotMatch(cardHtml, /sevenmx\.com|cmsnl\.com|Фото недоступно/);
  assert.match(cardHtml, /shop-photo-placeholder/);
  assert.match(cardHtml, /data:image\/svg\+xml/);

  // Detail view also never emits blocked ORB URLs or bare "Фото недоступно"
  const { renderShopDetailView } = env.EnduroModules.shopDetail({
    DATA,
    state: { shopsFilter: { variantIdx: 0, galleryIdx: 0, missingVariant: false }, favorites: { shops: [] }, wishlist: [], likedReviewKeys: [], shopReviewDrafts: new Map() },
    formatMoscowTime: () => "20.12.2026 10:00",
    esc,
    formatPrice: (n) => `${n} ₽`,
    partialReviews: () => "",
    renderStars: () => "",
    iconHeart: () => "",
    iconBell: () => "",
    renderAuthorInline: () => "",
    reviewKey: () => "",
    renderReportBtn: () => "",
    variantPhotos: (p, v) => (Array.isArray(v?.images) ? v.images : p.images || []),
    renderProductPhotoHtml: () => "SHOULD_NOT_FALLBACK_TO_RAW",
    renderStarRatingField: () => "",
    club: { fitLabel: () => "", history: () => "" },
  });
  const detailHtml = renderShopDetailView(DATA.products[0], () => "Перчатки");
  assert.doesNotMatch(detailHtml, /sevenmx\.com|cmsnl\.com|Фото недоступно/);
  assert.match(detailHtml, /shop-photo-placeholder/);

  // Runtime error handler switches to next working image, remembers failed URL, and then falls back to SVG placeholder
  assert.equal(errorListeners.length, 1);
  let stopped = 0;
  const parent = {
    innerHTML: "",
    classList: { remove() {}, add() {} },
    matches: () => false,
  };
  const img = {
    tagName: "IMG",
    src: "https://shop.example/bad-first.jpg",
    referrerPolicy: "",
    dataset: { fallbackProduct: "p-multi", fallbackView: "side", shopVariantIdx: "0" },
    parentElement: parent,
    getAttribute(attr) { return attr === "src" ? this.src : null; },
  };
  errorListeners[0]({ target: img, stopPropagation() { stopped += 1; } });
  assert.equal(img.src, "https://shop.example/good-second.jpg");
  assert.equal(stopped, 1);
  assert.equal(media.shopMedia.isBlockedUrl("https://shop.example/bad-first.jpg"), true, "Failed URL must be cached to prevent retry spam");

  // If second image also fails, falls back to clean local SVG placeholder
  errorListeners[0]({ target: img, stopPropagation() { stopped += 1; } });
  assert.equal(stopped, 2);
  assert.match(parent.innerHTML, /shop-photo-placeholder/);
  assert.doesNotMatch(parent.innerHTML, /Фото недоступно/);

  // Compact gallery thumbnail ([data-shop-gallery]) preserves "Нет фото" and aria-label without overflowing
  const thumbParent = {
    textContent: "",
    attrs: { "aria-label": "Шлем Airoh — фото 1" },
    classes: new Set(["is-photo"]),
    classList: {
      remove(...c) { c.forEach((x) => thumbParent.classes.delete(x)); },
      add(...c) { c.forEach((x) => thumbParent.classes.add(x)); },
    },
    matches: (sel) => sel === "[data-shop-gallery]",
    getAttribute(k) { return this.attrs[k] || ""; },
    setAttribute(k, v) { this.attrs[k] = v; },
  };
  const thumbImg = {
    tagName: "IMG",
    src: "https://shop.example/good-second.jpg",
    dataset: { fallbackProduct: "p-multi", fallbackView: "side", shopVariantIdx: "0" },
    parentElement: thumbParent,
    getAttribute(attr) { return attr === "src" ? this.src : null; },
  };
  errorListeners[0]({ target: thumbImg, stopPropagation() { stopped += 1; } });
  assert.equal(thumbParent.textContent, "Нет фото");
  assert.match(thumbParent.attrs["aria-label"], /^Нет фото · Шлем Airoh — фото 1$/);
  assert.ok(thumbParent.classes.has("is-unavailable"));
});

test("3. В #/news активной и красной подсвечивается только реально выбранная кнопка фильтра", () => {
  const env = vm.createContext({ EnduroModules: {}, Intl, Date });
  vm.runInContext(read("assets/app/news-view.js"), env);
  const state = {
    newsFilter: "all",
    newsPage: 1,
    expandedNewsId: null,
    openCommentsNewsIds: [],
    likedCommentKeys: [],
    replyingTo: { newsId: null },
    commentDrafts: new Map(),
    session: null,
  };
  const { renderNewsView } = env.EnduroModules.newsView({
    NEWS_PER_PAGE: 15,
    state,
    viewRoot: { querySelector: () => null },
    esc,
    renderEmptyState: () => "",
    iconHeart: () => "",
    iconComment: () => "",
    iconRepost: () => "",
    renderAuthorInline: () => "",
    renderReportBtn: () => "",
    getEntityImages: () => [],
    renderEntityCarousel: () => "",
    isNewsItemNew: () => false,
    getNewsDateGroupLabel: () => "24 декабря 2026",
    getSortedNews: () => [],
    dedicatedNewsAdmin: false,
    newsSource: { initialPublishedNewsPending: false },
    adminSession: { newsCoverHistory: { batches: [], pending: [] } },
    canViewNewsCoverLog: () => false,
    buildNewsExpandedViewModel: () => ({ previewText: "", bullets: [], paragraphs: [], sources: [] }),
    club: { matches: () => false },
  });

  const htmlAll = renderNewsView();
  const chipsAll = [...htmlAll.matchAll(/<button class="([^"]+)"[^>]*data-news-chip="([^"]+)"[^>]*aria-pressed="(true|false)"/g)];
  assert.ok(chipsAll.length >= 6);
  const activeAll = chipsAll.filter((m) => m[1].includes("is-active") || m[3] === "true");
  assert.equal(activeAll.length, 1);
  assert.equal(activeAll[0][2], "all");
  const newBikesAll = chipsAll.find((m) => m[2] === "new_bikes");
  assert.ok(newBikesAll && !newBikesAll[1].includes("is-active") && newBikesAll[3] === "false");

  // Switching to new_bikes activates only new_bikes
  state.newsFilter = "new_bikes";
  const htmlBikes = renderNewsView();
  const chipsBikes = [...htmlBikes.matchAll(/<button class="([^"]+)"[^>]*data-news-chip="([^"]+)"[^>]*aria-pressed="(true|false)"/g)];
  const activeBikes = chipsBikes.filter((m) => m[1].includes("is-active") || m[3] === "true");
  assert.equal(activeBikes.length, 1);
  assert.equal(activeBikes[0][2], "new_bikes");

  // Invalid/stale filter falls back cleanly to "all"
  state.newsFilter = "nonexistent_filter";
  const htmlFallback = renderNewsView();
  assert.equal(state.newsFilter, "all");
  assert.match(htmlFallback, /class="chip is-active"[^>]*data-news-chip="all"[^>]*aria-pressed="true"/);

  // CSS rules explicitly keep inactive news chips neutral
  const css = readCombinedCss(root);
  assert.match(css, /\.news-filter-chips\s+\.chip:not\(\.is-active\)\s*\{[^}]*background:\s*var\(--bg-surface\)/);
  assert.match(css, /\.news-filter-chips\s+\.chip\.is-active/);
});

test("4. Главная (#/home) рендерит содержательный блок Магазины с цифрами из #shopSummary без загрузки shop-catalog.js", () => {
  const now = Date.parse("2026-12-24T10:00:00Z");
  const summaryJson = JSON.stringify({
    models: 686,
    groups: [[now - 3600000, now - 3600000, 412], [null, null, 88]],
    monitor: { checkedAt: new Date(now - 3600000).toISOString(), total: 500, prices: 412, stocks: 412 },
  });
  let clickHandler = null;
  const env = vm.createContext({
    Date: { now: () => now, parse: Date.parse },
    EnduroModules: {},
    window: { location: { hash: "#/home" } },
    document: {
      getElementById: (id) => (id === "shopSummary" ? { textContent: summaryJson } : null),
    },
    localStorage: { getItem: () => null, setItem() {} },
  });
  vm.runInContext(read("assets/app/home.js"), env);

  const state = {
    featuredRentalId: "r2",
    shopsMode: "catalog",
    shopsSelectedId: null,
    shopsFilter: { category: "all", subcategory: "all", brand: "", size: "" },
    shopVisibleCounts: new Map(),
  };
  const DATA = {
    events: [],
    rentals: [{ id: "r2", name: "Истра", district: "МО", freshUpdate: { text: "Открыто" } }],
    forumPosts: [],
    shopCategories: [
      { id: "equip", label: "Экипировка" },
      { id: "tires", label: "Шины и резина" },
      { id: "parts", label: "Запчасти" },
    ],
    shopSubcategories: {
      equip: [{ id: "helmets", label: "Шлемы" }, { id: "boots", label: "Мотоботы" }],
      tires: [{ id: "rear", label: "Задние шины" }],
    },
    products: [],
  };
  const home = env.EnduroModules.home({
    moscowDay: () => "2026-12-24",
    DATA,
    catalogStore: { verifiedCatalog: null, shopCatalogProducts: [] },
    state,
    viewRoot: { addEventListener: (ev, fn) => { if (ev === "click") clickHandler = fn; }, querySelector: () => null },
    esc,
    showToast: () => {},
    uiIcon: () => "",
    getEntityImages: () => [],
    renderImageSource: () => "",
    getSortedNews: () => [],
    newsSource: { initialPublishedNewsPending: false },
    formatRentalMinPrice: () => "от 4 500 ₽",
    eventRegion: () => "Москва и МО",
    forumNotice: () => "",
    renderActiveView: () => {},
    club: { locateEvent: () => null },
  });

  const html = home.renderHomeView();
  assert.match(html, /686<\/strong> моделей/);
  assert.match(html, /500<\/strong> предложений/);
  assert.match(html, /412<\/strong>/);
  assert.match(html, /data-home-shop-cat="equip"/);
  assert.match(html, /Экипировка/);
  assert.match(html, /Шлемы · Мотоботы/);
  assert.match(html, /data-home-catalog/);

  // Clicking a category row filters shops and navigates to #/shops
  clickHandler({ target: { closest: (sel) => (sel === "[data-home-shop-cat]" ? { dataset: { homeShopCat: "tires" } } : null) } });
  assert.equal(state.shopsFilter.category, "tires");
  assert.equal(env.window.location.hash, "#/shops");
});

test("5. EnduroDiagnostics: по умолчанию 0 сетевых запросов, при явном HTTPS endpoint отправляет ошибки и поддерживает exportSnapshot()", async () => {
  function mountDiag({ config, metaEndpoint, beaconOk = true } = {}) {
    let now = Date.parse("2026-12-24T10:00:00Z");
    const listeners = new Map();
    const beacons = [];
    const fetches = [];
    const ctx = vm.createContext({
      URL,
      Blob,
      structuredClone,
      Date: Object.assign(function FakeDate(v) { return new Date(v ?? now); }, { now: () => now, parse: Date.parse }),
      location: { hash: "#/news?secret=123" },
      navigator: {
        sendBeacon(url, payload) {
          beacons.push({ url, payload });
          return beaconOk;
        },
      },
      fetch: async (url, init) => {
        fetches.push({ url, init });
        return { ok: true };
      },
      window: {
        EnduroTelemetryConfig: config,
        addEventListener(type, fn) { listeners.set(type, fn); },
      },
      document: {
        addEventListener() {},
        querySelector: (sel) => (sel === 'meta[name="enduro-telemetry"]' && metaEndpoint ? { content: metaEndpoint } : null),
      },
    });
    vm.runInContext(read("assets/diagnostics.js"), ctx);
    return { d: ctx.window.EnduroDiagnostics, listeners, beacons, fetches, advance: (ms) => { now += ms; } };
  }

  // Default: telemetry disabled -> 0 network requests, snapshot works
  const off = mountDiag();
  off.listeners.get("error")({ message: "Boom", filename: "https://site.test/app.js?tok=1", lineno: 10 });
  off.d.count("api_error", { action: "load", status: 502 });
  assert.equal(off.beacons.length, 0);
  assert.equal(off.fetches.length, 0);
  const snapOff = off.d.exportSnapshot();
  assert.equal(snapOff.telemetryEnabled, false);
  assert.equal(snapOff.counts.ui_error, 1);
  assert.equal(snapOff.counts.api_error, 1);
  assert.equal(snapOff.recentErrors.length, 2);
  assert.equal(snapOff.recentErrors[0].source, "https://site.test/app.js", "Query string must be stripped from error source");

  // Non-HTTPS endpoint must be rejected
  const insecure = mountDiag({ metaEndpoint: "http://evil.example/ingest" });
  insecure.d.count("api_error", { action: "load" });
  assert.equal(insecure.beacons.length, 0);
  assert.equal(insecure.d.exportSnapshot().telemetryEnabled, false);

  // Explicit HTTPS endpoint sends beacon for error / unhandledrejection / api_error
  const on = mountDiag({ metaEndpoint: "https://telemetry.enduro.ru/v1/errors" });
  on.listeners.get("error")({ message: "TypeError: x", filename: "https://site.test/app.js", lineno: 42 });
  on.listeners.get("unhandledrejection")({ reason: new Error("Promise failed") });
  on.d.count("api_error", { action: "publish", status: 503 });
  assert.equal(on.beacons.length, 3);
  assert.equal(on.beacons[0].url, "https://telemetry.enduro.ru/v1/errors");
  const body0 = JSON.parse(await on.beacons[0].payload.text());
  assert.equal(body0.kind, "error");
  assert.equal(body0.route, "#/news", "Route must strip query params");
  assert.equal(on.d.exportSnapshot().telemetryEnabled, true);

  // Fallback to fetch when sendBeacon returns false
  const fb = mountDiag({ config: { endpoint: "https://telemetry.enduro.ru/v1/errors" }, beaconOk: false });
  fb.d.count("api_error", { action: "prefsSave", status: 500 });
  assert.equal(fb.fetches.length, 1);
  assert.equal(fb.fetches[0].url, "https://telemetry.enduro.ru/v1/errors");
});

test("6. Клиентская синхронизация профиля в assets/riders.js (prefsGet после load, дебаунс prefsSave, фолбэк на localStorage)", async () => {
  const calls = [];
  let savedLocalCount = 0;
  let renderedCount = 0;
  let serverDown = false;
  let serverPayload = {
    v: 1,
    garage: [{ model: "KTM 300 EXC", year: 2025 }],
    wishlist: [{ id: "w-srv", productId: "p1", variantLabel: "43", mode: "discount" }],
    favorites: { shops: ["p2"], rentals: ["r2"], events: ["e1"] },
    interests: "хард-эндуро",
  };

  const docListeners = [];
  const scope = vm.createContext({
    window: {},
    document: { addEventListener(type, fn, capture) { docListeners.push({ type, fn, capture }); } },
    setTimeout,
    clearTimeout,
    TextEncoder,
    AbortSignal,
    queueMicrotask,
    fetch: async (url, init) => {
      const action = String(url).split("/").pop();
      const body = JSON.parse(init.body);
      calls.push({ action, body });
      if (serverDown) return { ok: false, status: 404, json: async () => ({ error: "Not found" }) };
      if (action === "prefsGet") {
        return { ok: true, status: 200, json: async () => ({ payload: serverPayload, updated: Date.now() }) };
      }
      if (action === "prefsSave") {
        serverPayload = body.payload;
        return { ok: true, status: 200, json: async () => ({ ok: true, updated: Date.now(), bytes: JSON.stringify(body.payload).length }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  vm.runInContext(read("assets/market.js"), scope);
  vm.runInContext(read("assets/riders.js"), scope);

  const state = {
    session: { nick: "RiderOne" },
    garage: [{ model: "Beta RR 300", year: 2024 }],
    wishlist: [],
    favorites: { shops: ["p1"], rentals: [], events: [] },
    interests: "",
    notifications: [],
    channelsConfig: { site: true },
    seen: {},
  };
  const api = scope.window.createRiderClub({
    state,
    DATA: { forumPosts: [], news: [], events: [], products: [] },
    esc,
    showToast: () => {},
    saveUserData: () => { savedLocalCount += 1; return true; },
    renderNotifications: () => {},
    renderActiveView: () => { renderedCount += 1; },
    access: () => "",
    endpoint: "https://api.enduro.ru/api/riders/",
  });

  // Trigger apply with me -> pulls prefsGet and merges remote + local without losing local entries
  api.apply({ entries: [], me: { nick: "RiderOne" } });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(calls[0].action, "prefsGet");
  assert.equal(calls[0].body.as, "RiderOne");
  assert.equal(state.garage.length, 2);
  assert.deepEqual(Array.from(state.favorites.shops).sort(), ["p1", "p2"]);
  assert.deepEqual(Array.from(state.favorites.rentals), ["r2"]);
  assert.equal(state.wishlist.length, 1);
  assert.equal(state.interests, "хард-эндуро");
  assert.ok(savedLocalCount >= 1);
  assert.ok(renderedCount >= 1);

  // Mutate favorites and schedule debounced prefsSave -> sends once with clean payload
  state.favorites.shops.push("p99");
  api.pushPrefs(20);
  api.pushPrefs(20);
  await new Promise((r) => setTimeout(r, 60));

  const saveCalls = calls.filter((c) => c.action === "prefsSave");
  assert.equal(saveCalls.length, 1, "Multiple rapid changes must debounce into a single prefsSave");
  assert.ok(saveCalls[0].body.payload.favorites.shops.includes("p99"));
  assert.equal("password" in saveCalls[0].body.payload, false);

  // Capture-phase listener fires prefsSave even when click handler calls stopPropagation
  const clickListener = docListeners.find((l) => l.type === "click" && l.capture === true);
  assert.ok(clickListener, "onPrefAction click listener must be registered in capture phase");
  state.favorites.rentals.push("r9");
  clickListener.fn({ target: { closest: (sel) => (sel.includes("[data-fav-rental]") ? {} : null) } });
  await new Promise((r) => setTimeout(r, 520));
  const captureSaves = calls.filter((c) => c.action === "prefsSave");
  assert.ok(captureSaves.length >= 2 && captureSaves.at(-1).body.payload.favorites.rentals.includes("r9"));

  // Graceful fallback when server returns 404 (no exception, local state stays intact)
  serverDown = true;
  api.resetSession();
  state.favorites.shops.push("p-offline");
  assert.equal(await api.syncPrefs("RiderOne"), false);
  assert.ok(state.favorites.shops.includes("p-offline"));
});
