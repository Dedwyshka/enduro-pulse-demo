const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("P1 Security: sources[].url в новостях фильтрует javascript:/data:/http: и оставляет только https:", () => {
  const env = vm.createContext({ EnduroModules: {}, URL });
  vm.runInContext(read("assets/app/news-text.js"), env);
  vm.runInContext(read("assets/app/news-read.js"), env);

  const newsText = env.EnduroModules.newsText();
  const newsRead = env.EnduroModules.newsRead({
    DATA: { news: [] },
    isNewsDigest: newsText.isNewsDigest,
    READ_NEWS_STORAGE_KEY: "ep-read",
    NEWS_NEW_TTL_MS: 86400000,
    READ_NEWS_RETENTION_MS: 86400000 * 30,
    READ_NEWS_MAX_ENTRIES: 500,
    state: { readNewsMap: {}, activeTab: "news" },
    viewRoot: null,
    CYRILLIC_RE: newsText.CYRILLIC_RE,
    feedUrl: newsText.feedUrl,
  });

  const dirtySources = [
    { name: "XSS", url: "javascript:alert(1)" },
    { name: "Data", url: "data:text/html,<script>alert(1)</script>" },
    { name: "HTTP", url: "http://example.com/news" },
    { name: "Valid", url: "https://enduro.de/article-1" },
  ];

  const normalized = newsRead.normalizeLiveNewsItem({
    id: "live_1",
    title: "Тестовая новость про эндуро",
    summary: ["Короткое описание тестовой новости про новый эндуро байк."],
    sources: dirtySources,
  }, 0);
  assert.deepEqual(normalized.sources.map((s) => s.url), ["https://enduro.de/article-1"]);
  assert.equal(normalized.clusterCount, 1);

  // Даже если грязный item попал напрямую (например, из старого кэша localStorage)
  const expanded = newsText.buildNewsExpandedViewModel({
    title: "Тестовая новость про эндуро",
    summary: ["Короткое описание тестовой новости про новый эндуро байк."],
    sources: dirtySources,
  });
  assert.deepEqual(expanded.sources.map((s) => s.url), ["https://enduro.de/article-1"]);
  assert.equal(expanded.primarySource?.url, "https://enduro.de/article-1");
});

test("P1 Runtime: connectAdminBrowser чистит #admin-connect из URL даже при сломанном sessionStorage", async () => {
  const replaced = [];
  let synced = 0;
  const storageStubs = [
    {
      getItem() { throw new Error("SecurityError"); },
      removeItem() { throw new Error("SecurityError"); },
    },
    {
      getItem() { return "{broken-json"; },
      removeItem() { throw new Error("SecurityError"); },
    },
  ];

  for (const brokenSessionStorage of storageStubs) {
    replaced.length = 0;
    synced = 0;
    const env = vm.createContext({
      EnduroModules: {},
      EnduroDeployment: {
        site: "https://example.test",
        api: "https://admin.example.test",
        matches: () => true,
        isAdmin: () => false,
      },
      URL,
      URLSearchParams,
      location: { href: "https://example.test/#admin-connect=one-time-secret" },
      history: {
        state: null,
        replaceState(_s, _t, url) { replaced.push(String(url)); },
      },
      sessionStorage: brokenSessionStorage,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      document: { querySelector: () => null },
      window: { location: { href: "https://example.test/#admin-connect=one-time-secret" } },
    });
    vm.runInContext(read("assets/app/admin.js"), env);
    const admin = env.EnduroModules.admin({
      DATA: { users: {} },
      state: { session: null, modal: {} },
      clearPrivateView() {},
      ownerLogoutPending: () => false,
      switchPrefs() {},
      isValidEmail: () => true,
      loadAccounts: () => [],
      saveAccounts() {},
      loadSession: () => null,
      saveSession() {},
      getCurrentUser: () => null,
      getUserProfile: () => ({}),
      showToast() {},
      navigateTo() {},
      syncFromHash() { synced += 1; },
      updateAuthTopbar() {},
      refreshNewsFeed() {},
      renderModalContent() {},
      renderActiveView() {},
      completeLogin() {},
      openNewsCoverHistory() {},
    });

    const result = await admin.connectAdminBrowser();
    assert.equal(result, false);
    assert.equal(synced, 1);
    assert.equal(replaced.length, 1);
    assert.ok(!replaced[0].includes("one-time-secret"), "Одноразовый code не должен оставаться в URL");
    assert.ok(replaced[0].endsWith("#/news"));
  }
});

test("P1 Runtime: readShopCatalog делает fallback fetch с AbortSignal.timeout при неудачном EnduroInitialCatalog", async () => {
  const fetchCalls = [];
  const fakeProduct = {
    id: "shop-1",
    name: "Test Helmet",
    brand: "Airoh",
    variants: [{ label: "M", offers: [] }],
  };
  const env = vm.createContext({
    EnduroModules: {},
    AbortSignal,
    location: { protocol: "https:", hash: "#/shops" },
    document: { documentElement: { dataset: { catalog: "./assets/shop-catalog.js?v=1", parts: "./assets/bike-parts.js" } } },
    window: {
      EnduroInitialCatalog: Promise.resolve(null),
      EnduroMarket: { parseCatalog: (txt) => JSON.parse(txt) },
    },
    fetch: async (url, opts) => {
      fetchCalls.push({ url, opts });
      return {
        ok: true,
        text: async () => JSON.stringify({ products: [fakeProduct] }),
      };
    },
  });
  vm.runInContext(read("assets/app/catalog.js"), env);
  const DATA = { products: [] };
  const state = { activeTab: "shops", shopsFilter: {}, lkOpen: false };
  const catalog = env.EnduroModules.catalog({
    DATA,
    loadAsset: async () => {},
    state,
    globalSearchInput: { value: "" },
    globalSearchDropdown: { classList: { contains: () => true } },
    showToast() {},
    syncFromHash() {},
    renderLkPanel() {},
    renderGlobalSearchDropdown() {},
    renderActiveView() {},
    club: { merge() {}, evaluate() {} },
  });

  catalog.ensureCatalog();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(fetchCalls.length, 1, "Должен сработать fallback fetch после null из EnduroInitialCatalog");
  assert.equal(fetchCalls[0].url, "./assets/shop-catalog.js?v=1");
  assert.equal(fetchCalls[0].opts.mode, "same-origin");
  assert.ok(fetchCalls[0].opts.signal, "fetch каталога должен передавать AbortSignal");
  assert.equal(catalog.catalogFailed, false);
  assert.equal(catalog.shopCatalogProducts.length, 1);
  assert.equal(DATA.products[0].id, "shop-1");

  // При явном HTTP 503 от EnduroInitialCatalog скрытый повторный fetch НЕ выполняется
  const retryFetchCalls = [];
  const env503 = vm.createContext({
    EnduroModules: {},
    AbortSignal,
    location: { protocol: "https:", hash: "#/shops" },
    document: { documentElement: { dataset: { catalog: "./assets/shop-catalog.js?v=1", parts: "./assets/bike-parts.js" } } },
    window: {
      EnduroInitialCatalog: Promise.resolve({ ok: false, status: 503, text: async () => "" }),
      EnduroMarket: { parseCatalog: (txt) => JSON.parse(txt) },
    },
    fetch: async (url, opts) => {
      retryFetchCalls.push({ url, opts });
      return { ok: true, text: async () => JSON.stringify({ products: [fakeProduct] }) };
    },
  });
  vm.runInContext(read("assets/app/catalog.js"), env503);
  const catalog503 = env503.EnduroModules.catalog({
    DATA: { products: [] },
    loadAsset: async () => {},
    state: { activeTab: "shops", shopsFilter: {}, lkOpen: false },
    globalSearchInput: { value: "" },
    globalSearchDropdown: { classList: { contains: () => true } },
    showToast() {},
    syncFromHash() {},
    renderLkPanel() {},
    renderGlobalSearchDropdown() {},
    renderActiveView() {},
    club: { merge() {}, evaluate() {} },
  });
  catalog503.ensureCatalog();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(retryFetchCalls.length, 0, "При HTTP 503 от EnduroInitialCatalog не должно быть скрытого повтора");
  assert.equal(catalog503.catalogFailed, true);
});

test("P2 CSP/Build: maps.js без inline onerror, worker-restore.cjs выгружает styles и riders", () => {
  const mapsSrc = read("assets/app/maps.js");
  assert.doesNotMatch(mapsSrc, /\bonerror\s*=/i, "В maps.js не должно быть inline onerror=");
  assert.match(mapsSrc, /addEventListener\(\s*"error"[\s\S]*ymap-popup-img[\s\S]*,\s*true\s*\)/);

  const restoreSrc = read("scripts/worker-restore.cjs");
  assert.match(restoreSrc, /assets\/styles\//);
  assert.match(restoreSrc, /riders-/);
  assert.match(restoreSrc, /index\.html/);
});
