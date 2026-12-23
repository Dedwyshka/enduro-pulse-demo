const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const app = require("./helpers/modules.cjs")("state", "news-read", "news-text", "news-view", "rentals", "dialogs", "interaction", "gallery-events", "app", "storage", "actions", "routing");
const indexHtml = readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/\r\n/g, "\n");

function appFunction(name) {
  const match = app.match(new RegExp("^  function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
  assert.ok(match, "Missing function " + name + " in app.js");
  return match[0];
}

function appConst(name) {
  const match = app.match(new RegExp("^  const " + name + " = [\\s\\S]*?;$", "m"));
  assert.ok(match, "Missing const " + name + " in app.js");
  return match[0];
}

function appConstBlock(name) {
  const match = app.match(new RegExp("^  const " + name + " = \\{[\\s\\S]*?^  \\};$", "m"));
  assert.ok(match, "Missing const block " + name + " in app.js");
  return match[0];
}

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    _store: store,
  };
}

function createBadgeSandbox({
  storage = createMemoryStorage(),
  news = [],
  stateOverrides = {},
  badges = [],
  hash = "#/home",
} = {}) {
  const removedBadges = [];
  const badgeNodes = badges.map((id) => ({
    id,
    removed: false,
    dataset: { newsNewBadge: id },
    getAttribute(attr) {
      return attr === "data-news-new-badge" ? id : null;
    },
    remove() {
      this.removed = true;
      removedBadges.push(id);
    },
  }));

  const navigatedHashes = [];
  let renderCount = 0;

  const state = {
    activeTab: "news",
    expandedNewsId: null,
    newsFilter: "all",
    newsPage: 1,
    likedNewsIds: [],
    likedCommentKeys: [],
    likedForumPostIds: [],
    openCommentsNewsIds: [],
    openForumThreadIds: [],
    pendingScrollSelector: null,
    favorites: { shops: [], events: [], rentals: [] },
    wishlist: [],
    modal: { type: null, id: null, meta: null },
    readNewsMap: {},
    ...stateOverrides,
  };

  const DATA = {
    news: news.slice(),
    products: [],
    events: [],
    rentals: [],
    forumPosts: [],
  };

  const viewRoot = {
    querySelectorAll(selector) {
      if (selector === "[data-news-new-badge]") {
        return badgeNodes.filter((b) => !b.removed);
      }
      const exact = selector.match(/^\[data-news-new-badge="(.+)"\]$/);
      if (exact) {
        return badgeNodes.filter((b) => !b.removed && b.id === exact[1]);
      }
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const win = {
    localStorage: storage,
    location: { hash },
  };

  const code = [
    appConst("READ_NEWS_STORAGE_KEY"),
    appConst("NEWS_NEW_TTL_MS"),
    appConst("READ_NEWS_RETENTION_MS"),
    appConst("READ_NEWS_MAX_ENTRIES"),
    appConst("NEWS_PER_PAGE"),
    appConstBlock("RU_MONTH_INDEX"),
    appConst("CYRILLIC_RE"),
    appFunction("feedUrl"),
    appFunction("getValidFavorites"),
    appFunction("sanitizeUserData"),
    appFunction("getNewsTimestamp"),
    appFunction("getReadNewsStorage"),
    appFunction("pruneReadNewsMap"),
    appFunction("loadReadNews"),
    appFunction("saveReadNews"),
    appFunction("getNewsReadKey"),
    appFunction("isNewsRead"),
    appFunction("isNewsItemNew"),
    appFunction("markNewsAsRead"),
    appFunction("syncExpiredNewsBadges"),
    appFunction("getSortedNews"),
    appFunction("isNewsDigest"),
    appFunction("normalizeLiveNewsItem"),
    appFunction("syncFromHash"),
    appFunction("jumpToLikedTarget"),
    "({ READ_NEWS_STORAGE_KEY, NEWS_NEW_TTL_MS, READ_NEWS_RETENTION_MS, READ_NEWS_MAX_ENTRIES, getNewsTimestamp, pruneReadNewsMap, loadReadNews, saveReadNews, getNewsReadKey, isNewsRead, isNewsItemNew, markNewsAsRead, syncExpiredNewsBadges, normalizeLiveNewsItem, sanitizeUserData, syncFromHash, jumpToLikedTarget });",
  ].join("\n");

  const api = vm.runInNewContext(code, {
    URL,
    URLSearchParams,
    Intl,
    CSS: { escape: (v) => String(v) },
    window: win,
    localStorage: storage,
    document: { querySelector: () => null },
    requestAnimationFrame: () => {},
    globalSearchInput: null,
    DATA,
    state,
    viewRoot,
    hideBikeTooltip: () => {},
    closeWishlistPopover: () => {},
    toggleNotifDropdown: () => {},
    toggleLkPanel: () => {},
    closeGlobalSearchDropdown: () => {},
    closeModal: () => {},
    openModal: () => {},
    flashElement: () => {},
    syncNavActiveState: () => {},
    renderActiveView: () => { renderCount += 1; },
    navigateTo: (nextHash) => {
      navigatedHashes.push(nextHash);
      win.location.hash = nextHash;
      api.syncFromHash();
    },
  });

  return {
    api,
    state,
    DATA,
    storage,
    win,
    badgeNodes,
    removedBadges,
    navigatedHashes,
    getRenderCount: () => renderCount,
  };
}

test("isNewsItemNew honors strict 24h TTL and rejects invalid or missing timestamps", () => {
  const { api } = createBadgeSandbox();
  const now = Date.parse("2026-12-11T12:00:00Z");

  assert.equal(api.NEWS_NEW_TTL_MS, 24 * 60 * 60 * 1000);

  // < 24h unread => true
  assert.equal(api.isNewsItemNew({ id: "live_1", publishedIso: "2026-12-11T11:59:00Z" }, now), true);
  assert.equal(api.isNewsItemNew({ id: "live_2", publishedIso: new Date(now - api.NEWS_NEW_TTL_MS + 1).toISOString() }, now), true);

  // Exactly 24h => false
  assert.equal(api.isNewsItemNew({ id: "live_3", publishedIso: new Date(now - api.NEWS_NEW_TTL_MS).toISOString() }, now), false);

  // > 24h => false
  assert.equal(api.isNewsItemNew({ id: "live_4", publishedIso: new Date(now - api.NEWS_NEW_TTL_MS - 1).toISOString() }, now), false);
  assert.equal(api.isNewsItemNew({ id: "n1", publishedIso: "2026-11-28T18:30:00+03:00" }, now), false);

  // Missing / invalid timestamps => false (never stuck on "Новое")
  assert.equal(api.isNewsItemNew(null, now), false);
  assert.equal(api.isNewsItemNew({ id: "no_date" }, now), false);
  assert.equal(api.isNewsItemNew({ id: "bad_iso", publishedIso: "not-a-date", published: "" }, now), false);
  assert.equal(api.isNewsItemNew({ id: "epoch_zero", publishedIso: "1970-01-01T00:00:00Z" }, now), false);
  assert.equal(api.isNewsItemNew({ id: "pre_epoch", publishedIso: "1969-12-31T23:59:59Z" }, now), false);

  // "Вчера" fallback is exactly 24h old => false
  assert.equal(api.isNewsItemNew({ id: "yesterday", published: "Вчера" }, now), false);

  // Russian date fallback
  assert.equal(api.isNewsItemNew({ id: "ru_fresh", published: "11 дек 2026" }, now), true);
  assert.equal(api.isNewsItemNew({ id: "ru_old", published: "10 дек 2026" }, now), false);
});

test("marking a fresh news item as read hides the badge immediately and persists across reloads", () => {
  const storage = createMemoryStorage();
  const now = Date.parse("2026-12-11T12:00:00Z");
  const freshItem = { id: "live_endurode_abc123", publishedIso: "2026-12-11T10:00:00Z", isNew: true };

  const firstSession = createBadgeSandbox({
    storage,
    news: [freshItem],
    badges: [freshItem.id, "live_other"],
  });

  assert.equal(firstSession.api.isNewsItemNew(freshItem, now), true);
  assert.equal(firstSession.api.markNewsAsRead(freshItem, now), true);
  assert.equal(firstSession.api.isNewsRead(freshItem), true);
  assert.equal(firstSession.api.isNewsItemNew(freshItem, now), false);
  assert.deepEqual(firstSession.removedBadges, [freshItem.id]);

  // Second mark is idempotent
  assert.equal(firstSession.api.markNewsAsRead(freshItem.id, now + 5000), false);
  assert.equal(firstSession.state.readNewsMap[freshItem.id], now);

  // Simulate full reload: DATA.news only has static n1 before refreshNewsFeed loads live_* items
  const secondSession = createBadgeSandbox({
    storage,
    news: [{ id: "n1", publishedIso: "2026-11-28T18:30:00+03:00" }],
  });
  secondSession.state.readNewsMap = secondSession.api.loadReadNews(now + 60_000);
  secondSession.state.likedNewsIds = ["n1", freshItem.id];

  // Startup sanitizeUserData() must NOT wipe read live_* entries
  secondSession.api.sanitizeUserData();
  assert.deepEqual(Array.from(secondSession.state.likedNewsIds), ["n1", freshItem.id]);
  assert.equal(secondSession.api.isNewsRead(freshItem.id), true);
  assert.equal(secondSession.api.isNewsItemNew(freshItem, now + 60_000), false);
});

test("normalizeLiveNewsItem and cached isNew:true cannot force badge back on read or expired news", () => {
  const storage = createMemoryStorage();
  const now = Date.parse("2026-12-11T12:00:00Z");
  const { api } = createBadgeSandbox({ storage });

  const normalizedOld = api.normalizeLiveNewsItem({
    id: "live_cached_old",
    title: "Старая кэшированная новость",
    publishedIso: "2026-12-09T12:00:00Z",
    isNew: true,
  }, 0);
  assert.equal("isNew" in normalizedOld, false);
  assert.equal(api.isNewsItemNew(normalizedOld, now), false);

  const normalizedNoDate = api.normalizeLiveNewsItem({
    id: "live_no_date",
    title: "Новость без даты публикации",
    isNew: true,
  }, 1);
  assert.equal(normalizedNoDate.published, "");
  assert.equal(normalizedNoDate.publishedIso, "");
  assert.equal(api.isNewsItemNew(normalizedNoDate, now), false);

  const normalizedFresh = api.normalizeLiveNewsItem({
    id: "live_cached_fresh",
    title: "Свежая новость из ленты",
    publishedIso: "2026-12-11T08:00:00Z",
    isNew: true,
  }, 2);
  assert.equal(api.isNewsItemNew(normalizedFresh, now), true);
  api.markNewsAsRead(normalizedFresh.id, now);
  // Even if raw cached item still carries isNew: true, badge stays hidden
  assert.equal(api.isNewsItemNew({ ...normalizedFresh, isNew: true }, now), false);
});

test("storage pruning removes entries older than 30 days, caps size, and survives broken localStorage", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const { api } = createBadgeSandbox();

  const pruned = api.pruneReadNewsMap({
    keep_recent: now - 1000,
    drop_exact_30d: now - api.READ_NEWS_RETENTION_MS,
    drop_old: now - api.READ_NEWS_RETENTION_MS - 1000,
    drop_invalid: "nope",
    drop_zero: 0,
    "": now,
  }, now);
  assert.deepEqual({ ...pruned }, { keep_recent: now - 1000 });

  // Size cap at READ_NEWS_MAX_ENTRIES keeps newest entries
  const oversized = {};
  for (let i = 0; i < api.READ_NEWS_MAX_ENTRIES + 25; i += 1) {
    oversized["live_" + i] = now - (api.READ_NEWS_MAX_ENTRIES + 25 - i) * 1000;
  }
  const capped = api.pruneReadNewsMap(oversized, now);
  assert.equal(Object.keys(capped).length, api.READ_NEWS_MAX_ENTRIES);
  assert.equal(Object.prototype.hasOwnProperty.call(capped, "live_0"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(capped, "live_" + (api.READ_NEWS_MAX_ENTRIES + 24)), true);

  // Corrupted JSON and throwing storage do not throw
  const corruptSandbox = createBadgeSandbox({
    storage: createMemoryStorage({ [api.READ_NEWS_STORAGE_KEY]: "{broken json" }),
  });
  assert.deepEqual({ ...corruptSandbox.api.loadReadNews(now) }, {});

  const throwingStorage = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
  };
  const safeSandbox = createBadgeSandbox({ storage: throwingStorage });
  assert.deepEqual({ ...safeSandbox.api.loadReadNews(now) }, {});
  assert.equal(safeSandbox.api.markNewsAsRead("live_in_mem", now), true);
  assert.equal(safeSandbox.api.isNewsRead("live_in_mem"), true);
});

test("jumpToLikedTarget and syncFromHash mark news read even with pre-set expandedNewsId or cold live deep-link", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const item = { id: "live_jump_1", publishedIso: "2026-12-11T11:00:00Z", views: 5, category: "tournaments" };
  const sandbox = createBadgeSandbox({
    news: [item],
    badges: [item.id],
    hash: "#/home",
  });

  // jumpToLikedTarget pre-sets state.expandedNewsId before calling navigateTo -> syncFromHash
  sandbox.api.jumpToLikedTarget({ kind: "news", id: item.id, openComments: false });
  assert.equal(sandbox.state.expandedNewsId, item.id);
  assert.equal(sandbox.api.isNewsRead(item.id), true);
  assert.equal(sandbox.api.isNewsItemNew(item, now), false);
  assert.deepEqual(sandbox.removedBadges, [item.id]);

  // Cold load #/news/<live_id> before refreshNewsFeed populates DATA.news
  const coldSandbox = createBadgeSandbox({
    news: [{ id: "n1", publishedIso: "2026-11-28T18:30:00+03:00", views: 10 }],
    hash: "#/news/live_cold_999",
  });
  coldSandbox.api.syncFromHash();
  assert.equal(coldSandbox.state.activeTab, "news");
  assert.equal(coldSandbox.state.expandedNewsId, null);
  assert.equal(coldSandbox.api.isNewsRead("live_cold_999"), true);

  // Once live_cold_999 arrives from refreshNewsFeed, it is already marked read
  const arrivedItem = { id: "live_cold_999", publishedIso: "2026-12-11T11:30:00Z", views: 1 };
  assert.equal(coldSandbox.api.isNewsItemNew(arrivedItem, now), false);
});

test("syncExpiredNewsBadges removes expired badges live without touching fresh ones or other tabs", () => {
  const t0 = Date.parse("2026-12-11T12:00:00Z");
  const expiringItem = { id: "live_expiring", publishedIso: "2026-12-10T12:01:00Z" }; // 23h59m old at t0
  const freshItem = { id: "live_fresh", publishedIso: "2026-12-11T10:00:00Z" };       // 2h old at t0

  const sandbox = createBadgeSandbox({
    news: [expiringItem, freshItem],
    badges: [expiringItem.id, freshItem.id],
    stateOverrides: { activeTab: "home" },
  });

  // Inactive tab: no DOM mutation
  assert.equal(sandbox.api.syncExpiredNewsBadges(t0 + 2 * 60 * 1000), 0);
  assert.deepEqual(sandbox.removedBadges, []);

  // Switch to news tab at t0: both still < 24h => 0 removed
  sandbox.state.activeTab = "news";
  assert.equal(sandbox.api.syncExpiredNewsBadges(t0), 0);
  assert.deepEqual(sandbox.removedBadges, []);

  // 2 minutes later: live_expiring crossed 24h => removed; live_fresh remains
  assert.equal(sandbox.api.syncExpiredNewsBadges(t0 + 2 * 60 * 1000), 1);
  assert.deepEqual(sandbox.removedBadges, [expiringItem.id]);
  assert.equal(sandbox.badgeNodes.find((b) => b.id === freshItem.id).removed, false);
});

test("app.js and index.html wire up badge rendering, read triggers, live expiry, rental preservation, and cache busting", () => {
  // News badge uses isNewsItemNew and never n.isNew
  assert.match(app, /isNewsItemNew\(n,\s*newsRenderNow\)\s*\?\s*`\s*<span class="pill pill-ok" data-news-new-badge="/);
  assert.doesNotMatch(app, /\bn\.isNew\b/);

  // Rental bikes b.isNew remains intact
  const rentalIsNewMatches = app.match(/\bb\.isNew\b/g) || [];
  assert.ok(rentalIsNewMatches.length >= 2, "Rental bike b.isNew checks must remain untouched");

  // Source links carry data-news-source-link and mark read on click & auxclick
  assert.match(app, /data-news-source-link="\$\{esc\(n\.id\)\}"/);
  assert.match(app, /e\.target\.closest\("\[data-news-source-link\]"\)/);
  assert.match(app, /viewRoot\.addEventListener\("auxclick"/);

  // Periodic timer and visibilitychange trigger syncExpiredNewsBadges
  assert.match(app, /setInterval\(\(\) => \{\s*if\(document.hidden\)return;\s*syncExpiredNewsBadges\(\);\s*refreshNewsFeed\(false\);\s*\}, 45000\);/);
  assert.match(app, /document\.addEventListener\("visibilitychange",\s*\(\) => \{\s*if \(document\.visibilityState === "visible"\) \{\s*syncExpiredNewsBadges\(\);\s*\}\s*\}\);/);

  // index.html cache-busting query bumped
  assert.match(indexHtml, /<script defer src="\.\/app\.js\?v=\d{8}-[a-z0-9-]+"><\/script>/);
  assert.doesNotMatch(indexHtml, /app\.js\?v=20261211-cover-timeout-10s"/);
  assert.doesNotMatch(indexHtml, /app\.js\?v=20261211-owner-account"/);
});
