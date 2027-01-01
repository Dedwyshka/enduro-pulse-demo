"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { readCombinedCss } = require("../scripts/css-manifest.cjs");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const lineCount = (rel) => {
  const txt = read(rel).replace(/\r\n/g, "\n");
  return txt.split("\n").length - (txt.endsWith("\n") ? 1 : 0);
};

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); }
  };
}

function makeContainer() {
  return {
    isConnected: true,
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      contains(c) { return this._set.has(c); }
    },
    innerHTML: "",
    onclick: null,
    querySelector: () => null,
    querySelectorAll: () => []
  };
}

function loadAdminStack({ fetchMock, hash = "#/admin/news", token = "test-admin-token" } = {}) {
  const storage = makeMemoryStorage();
  const sessionStorage = makeMemoryStorage();
  if (token) sessionStorage.setItem("enduro-pulse-news-admin", token);
  const env = vm.createContext({
    URL,
    URLSearchParams,
    Date,
    Intl,
    AbortSignal,
    setTimeout,
    clearTimeout,
    queueMicrotask: (fn) => fn(),
    localStorage: storage,
    sessionStorage,
    fetch: fetchMock,
    EnduroDeployment: { api: "https://worker.unit.test", apiOrigin: "https://worker.unit.test" },
    window: {
      localStorage: storage,
      sessionStorage,
      location: { hash, protocol: "https:", hostname: "dedwyshka.github.io", origin: "https://dedwyshka.github.io" },
      history: { state: null, replaceState(_s, _t, u) { this._last = u; } }
    },
    location: { hash, protocol: "https:", hostname: "dedwyshka.github.io", origin: "https://dedwyshka.github.io" },
    document: {
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      body: null
    }
  });
  env.globalThis = env;
  const indexHtml = read("index.html");
  const scripts = [
    ...indexHtml.matchAll(/<script defer src="\.\/(assets\/admin\/[\w-]+\.js|assets\/admin-store\.js|assets\/editor\.js)\?v=[\w-]+"><\/script>/g)
  ].map((m) => m[1]);
  for (const file of scripts) {
    vm.runInContext(read(file), env, { filename: file });
  }
  return { env, editor: env.window.EnduroEditor, store: env.window.EnduroAdminStore, mods: env.EnduroAdminModules };
}

function makeSampleQueueResponse(now = Date.now()) {
  return {
    ok: true,
    telegramTopicReady: false,
    counts: { pending: 1, approved: 1, rejected: 1 },
    items: [
      {
        id: "q_pending_1",
        status: "pending",
        created: now - 45 * 60 * 1000,
        autoPublishAt: now + 135 * 60 * 1000,
        resolvedAt: null,
        resolvedBy: null,
        payload: {
          id: "q_pending_1",
          title: "Новый KTM 300 EXC 2027 показали на тестах",
          summary: ["Обновлённая подвеска WP XACT и прошивка TBI."],
          category: "new_bikes",
          categoryLabel: "Новые байки",
          region: "Мир",
          source: "Enduro21",
          sourceUrl: "https://enduro21.com/en/news/ktm-300-2027",
          image: "https://enduro21.com/img/ktm300.jpg",
          published: "31 дек 2026",
          publishedAt: new Date(now).toISOString()
        }
      },
      {
        id: "q_approved_1",
        status: "approved",
        created: now - 4 * 3600 * 1000,
        autoPublishAt: now - 3600 * 1000,
        resolvedAt: now - 3600 * 1000,
        resolvedBy: "auto:1h",
        payload: {
          id: "q_approved_1",
          title: "Этап чемпионата РФ по хард-эндуро в Геленджике",
          summary: "Открыта регистрация участников.",
          category: "ru_scene",
          categoryLabel: "РФ-сцена",
          region: "РФ",
          source: "100% Эндуро",
          sourceUrl: "https://100enduro.ru/news/1",
          image: "./assets/news/n1.jpg"
        }
      },
      {
        id: "q_rejected_1",
        status: "rejected",
        created: now - 5 * 3600 * 1000,
        autoPublishAt: now - 2 * 3600 * 1000,
        resolvedAt: now - 3 * 3600 * 1000,
        resolvedBy: "Dedwyshka",
        payload: {
          id: "q_rejected_1",
          title: "Рекламный пост со скидками",
          summary: "Промокод на распродажу.",
          category: "gear_parts",
          categoryLabel: "Экип и запчасти",
          region: "РФ",
          source: "Promo",
          sourceUrl: "https://example.test/promo"
        }
      }
    ]
  };
}

test("Предложка новостей: рендер, deep-link ?queue=<id>, русские статусы без сырых ID и автопубликация (1 ч)", async () => {
  const calls = [];
  const sample = makeSampleQueueResponse();
  const fetchMock = async (url, opts) => {
    calls.push({ url: String(url), method: opts?.method || "GET", headers: opts?.headers || {}, credentials: opts?.credentials, body: opts?.body });
    if (String(url).endsWith("/api/admin/news-queue")) {
      return { ok: true, status: 200, json: async () => sample };
    }
    if (String(url).endsWith("/api/admin/news-queue/init-topic")) {
      return { ok: true, status: 200, json: async () => ({ ok: true, topicId: 777, created: true }) };
    }
    return { ok: false, status: 404, json: async () => ({ error: "Not found" }) };
  };

  const { editor, env } = loadAdminStack({ fetchMock, hash: "#/admin/news?queue=q_pending_1" });
  const container = makeContainer();
  const DATA = { news: [], events: [], rentals: [], products: [], forumPosts: [], channels: [], users: {} };
  const state = { session: { nick: "Dedwyshka", serverOwner: true } };

  editor.renderAdminPage({ container, section: "news", DATA, state, showToast() {} });
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(calls.some((c) => c.url === "https://worker.unit.test/api/admin/news-queue" && c.credentials === "include" && c.headers.Authorization === "Bearer test-admin-token"));
  const html = container.innerHTML;
  assert.match(html, /Предложка новостей/);
  assert.match(html, /На проверке \(1\)/);
  assert.match(html, /Опубликовано \(1\)/);
  assert.match(html, /Отклонено \(1\)/);
  assert.match(html, /Создать тему в Telegram/);
  assert.match(html, /is-highlighted/);
  assert.match(html, /автопубликация в \d{2}:\d{2} МСК \(осталось 2 ч/);
  assert.match(html, /Новый KTM 300 EXC 2027 показали на тестах/);
  assert.match(html, /Опубликовать/);
  assert.match(html, /Править/);
  assert.match(html, /Отклонить/);
  assert.match(html, /class="ep-nq-subtab-badge">1</);
  assert.doesNotMatch(html, />pending<|>approved<|>rejected<|auto:1h|auto:3h/);

  // Switch filter to approved -> check human-readable "Автопубликация (1 ч)" without raw auto:1h
  const fakeClick = (selMap) => ({
    target: { closest: (sel) => selMap[sel] || null }
  });
  container.onclick(fakeClick({ "[data-nq-filter]": { dataset: { nqFilter: "approved" } } }));
  const approvedHtml = container.innerHTML;
  assert.match(approvedHtml, /Автопубликация \(1 ч\)/);
  assert.match(approvedHtml, /Снять с публикации/);
  assert.match(approvedHtml, /Этап чемпионата РФ по хард-эндуро в Геленджике/);
  assert.doesNotMatch(approvedHtml, /auto:1h|auto:3h/);

  // Switch filter to rejected
  container.onclick(fakeClick({ "[data-nq-filter]": { dataset: { nqFilter: "rejected" } } }));
  const rejectedHtml = container.innerHTML;
  assert.match(rejectedHtml, /Отклонено/);
  assert.match(rejectedHtml, /Dedwyshka/);
  assert.match(rejectedHtml, /Рекламный пост со скидками/);

  // Init Telegram topic removes button after success
  container.onclick(fakeClick({ "[data-nq-init-topic]": {} }));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(calls.some((c) => c.url === "https://worker.unit.test/api/admin/news-queue/init-topic" && c.method === "POST"));
  assert.doesNotMatch(container.innerHTML, /data-nq-init-topic/);
  assert.ok(env.window.EnduroEditor);
});

test("Предложка новостей: редактирование, публикация и сохранение через /api/admin/news-queue/action", async () => {
  const sample = makeSampleQueueResponse();
  const actionBodies = [];
  const fetchMock = async (url, opts) => {
    if (String(url).endsWith("/api/admin/news-queue")) {
      return { ok: true, status: 200, json: async () => sample };
    }
    if (String(url).endsWith("/api/admin/news-queue/action")) {
      const body = JSON.parse(opts.body);
      actionBodies.push(body);
      const base = sample.items.find((x) => x.id === body.id);
      const updated = {
        ...base,
        status: body.action === "approve" ? "approved" : body.action === "reject" ? "rejected" : base.status,
        resolvedAt: body.action === "save" ? base.resolvedAt : Date.now(),
        resolvedBy: body.action === "save" ? base.resolvedBy : "Dedwyshka",
        payload: { ...base.payload, ...(body.patch || {}) }
      };
      return { ok: true, status: 200, json: async () => ({ ok: true, item: updated, telegramUpdated: true }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const { editor } = loadAdminStack({ fetchMock, hash: "#/admin/news?queue=q_pending_1" });
  const container = makeContainer();
  const toasts = [];
  const DATA = { news: [], events: [], rentals: [], products: [], forumPosts: [], channels: [], users: {} };
  const state = { session: { nick: "Dedwyshka", serverOwner: true } };

  editor.renderAdminPage({ container, section: "news", DATA, state, showToast: (m) => toasts.push(m) });
  await new Promise((r) => setTimeout(r, 20));

  // Open inline edit form
  container.onclick({ target: { closest: (s) => (s === "[data-nq-edit]" ? { dataset: { nqEdit: "q_pending_1" } } : null) } });
  const editHtml = container.innerHTML;
  assert.match(editHtml, /data-nq-edit-form="q_pending_1"/);
  assert.match(editHtml, /Сохранить и опубликовать/);
  assert.match(editHtml, /Сохранить без публикации/);
  assert.match(editHtml, /value="adv_tour"/);
  assert.match(editHtml, /value="РФ"/);

  // Trigger "save without publishing" via save-only button
  const errEl = { textContent: "" };
  const fakeForm = {
    dataset: { nqEditForm: "q_pending_1" },
    elements: {
      title: { value: "KTM 300 EXC 2027 — правленый заголовок" },
      summary: { value: "Уточнённый лид новости." },
      category: { value: "adv_tour" },
      region: { value: "РФ" },
      image: { value: "https://enduro21.com/img/ktm300-new.jpg" }
    },
    querySelector: (s) => (s === "[data-nq-form-error]" ? errEl : null)
  };
  container.onclick({
    target: {
      closest: (s) => (s === "[data-nq-save-only]" ? { dataset: { nqSaveOnly: "q_pending_1" }, closest: () => fakeForm } : null)
    }
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(actionBodies[0].action, "save");
  assert.equal(actionBodies[0].patch.title, "KTM 300 EXC 2027 — правленый заголовок");
  assert.equal(actionBodies[0].patch.categoryLabel, "Турэндуро");
  assert.equal(actionBodies[0].patch.region, "РФ");

  // Trigger approve directly
  container.onclick({
    target: {
      closest: (s) => (s === "[data-nq-action]" ? { dataset: { nqAction: "approve", nqId: "q_pending_1" } } : null)
    }
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(actionBodies[1].action, "approve");
  assert.ok(DATA.news.some((n) => n.id === "q_pending_1" && n.title === "KTM 300 EXC 2027 — правленый заголовок"));
  assert.ok(toasts.some((m) => /Новость опубликована.*Telegram обновлён/.test(m)));
});

test("news-feed.js: мгновенно скрывает rejectedIds/pendingIds, добавляет и обновляет approved из /api/news/approved и молча переживает офлайн", async () => {
  const glossaryJson = JSON.parse(read("assets/news-glossary.json"));
  function boot({ overlayResponse, overlayThrows = false } = {}) {
    const store = new Map();
    const localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); }
    };
    const env = vm.createContext({
      URL, URLSearchParams, Intl, TextEncoder, TextDecoder, Uint8Array, AbortSignal,
      setTimeout, clearTimeout, localStorage,
      EnduroDeployment: { api: "https://worker.unit.test", apiOrigin: "https://worker.unit.test" },
      fetch: async (url) => {
        if (String(url) === "https://worker.unit.test/api/news/approved") {
          if (overlayThrows) throw new Error("network down");
          return { ok: true, status: 200, json: async () => overlayResponse };
        }
        return { ok: false, status: 404, json: async () => null };
      },
      window: { location: { hash: "#/news", protocol: "https:", hostname: "dedwyshka.github.io" } },
      location: { hash: "#/news", protocol: "https:", hostname: "dedwyshka.github.io" },
      document: { hidden: false, activeElement: null, querySelector: () => null },
      CSS: { escape: String },
      EnduroModules: {}
    });
    env.globalThis = env;
    for (const file of ["assets/app/news-text.js", "assets/app/news-translate.js", "assets/app/news-read.js", "assets/app/news-fetch.js", "assets/app/news-feed.js"]) {
      vm.runInContext(read(file), env, { filename: file });
    }
    const DATA = { news: [], newsIncomingQueue: [] };
    const state = { activeTab: "news", expandedNewsId: null, newsFilter: "all", newsPage: 1, newsRefreshing: false, readNewsMap: {} };
    let renders = 0;
    const snapshot = [
      {
        id: "live_edit_me", title: "Старый заголовок мотоцикла Beta", category: "new_bikes", categoryLabel: "Новые байки",
        region: "Мир", publishedIso: "2026-12-30T10:00:00Z", summary: ["Старое описание."],
        sources: [{ name: "Enduro21", url: "https://enduro21.com/1" }]
      },
      {
        id: "live_hide_pending", title: "Новость ещё на проверке", category: "new_bikes", categoryLabel: "Новые байки",
        region: "Мир", publishedIso: "2026-12-30T11:00:00Z", summary: ["Ждёт одобрения."],
        sources: [{ name: "Enduro21", url: "https://enduro21.com/2" }]
      },
      {
        id: "live_hide_rejected", title: "Отклонённая новость", category: "new_bikes", categoryLabel: "Новые байки",
        region: "Мир", publishedIso: "2026-12-30T12:00:00Z", summary: ["Отклонена модератором."],
        sources: [{ name: "Enduro21", url: "https://enduro21.com/3" }]
      }
    ];
    const deps = {
      DATA, state, viewRoot: { querySelector: () => null },
      NEWS_PER_PAGE: 12, NEWS_NEW_TTL_MS: 86400000, READ_NEWS_STORAGE_KEY: "ep-r", READ_NEWS_RETENTION_MS: 86400000, READ_NEWS_MAX_ENTRIES: 50,
      publishedNewsFeed: "./assets/live-news.json", publishedNewsCacheKey: "ep-cache",
      adminSession: { newsCoverHistory: { batches: [], pending: [] }, adminRefreshPending: false },
      canViewNewsCoverLog: () => false, rememberPendingNewsCoverHistory: () => {}, saveNewsCoverHistory: async () => {},
      getEntityImages: (e) => (Array.isArray(e?.images) && e.images.length ? e.images : e?.image ? [e.image] : []),
      createNewsCoverValidator: () => { const fn = async () => true; fn.gone = new Set(); return fn; },
      filterNewsCovers: async (it) => it,
      club: { matches: () => true }, showToast: () => {}, scrollElementIntoTopView: () => {}, syncFromHash: () => {},
      renderActiveView: () => { renders += 1; },
      getNewsJson: async (u) => (String(u).includes("news-glossary.json") ? glossaryJson : { items: snapshot }),
      getPublisherJson: async () => []
    };
    Object.assign(deps, env.EnduroModules.newsText());
    Object.assign(deps, env.EnduroModules.newsTranslate(deps));
    Object.assign(deps, env.EnduroModules.newsRead(deps));
    Object.assign(deps, env.EnduroModules.newsFetch(deps));
    Object.assign(deps, env.EnduroModules.newsFeed(deps));
    return { deps, DATA, getRenders: () => renders };
  }

  const run1 = boot({
    overlayResponse: {
      approved: [
        {
          id: "live_edit_me",
          title: "Исправленный заголовок мотоцикла Beta RR 300",
          summary: "Ручная правка из предложки.",
          category: "adv_tour",
          categoryLabel: "Турэндуро",
          region: "РФ",
          source: "Enduro21",
          sourceUrl: "https://enduro21.com/1",
          publishedAt: "2026-12-30T10:00:00Z"
        },
        {
          id: "live_instant_new",
          title: "Срочная одобренная новость о хард-эндуро",
          summary: "Вышла сразу после клика в Telegram.",
          category: "tournaments",
          categoryLabel: "Турниры",
          region: "РФ",
          source: "МФР",
          sourceUrl: "https://t.me/mfr_ru_official/9999",
          publishedAt: "2026-12-31T09:00:00Z"
        }
      ],
      pendingIds: ["live_hide_pending"],
      rejectedIds: ["live_hide_rejected"],
      updatedAt: Date.now()
    }
  });
  await run1.deps.refreshNewsFeed(false);

  assert.equal(run1.DATA.news.some((n) => n.id === "live_hide_pending"), false);
  assert.equal(run1.DATA.news.some((n) => n.id === "live_hide_rejected"), false);
  const edited = run1.DATA.news.find((n) => n.id === "live_edit_me");
  assert.equal(edited?.title, "Исправленный заголовок мотоцикла Beta RR 300");
  assert.equal(edited?.category, "adv_tour");
  assert.equal(edited?.region, "РФ");
  const instant = run1.DATA.news.find((n) => n.id === "live_instant_new");
  assert.ok(instant, "Instant approved item must be added to DATA.news");
  assert.equal(instant.sources[0]?.url, "https://t.me/mfr_ru_official/9999");
  assert.ok(run1.getRenders() >= 1);

  // Silent fallback when /api/news/approved fails
  const runOffline = boot({ overlayThrows: true });
  await runOffline.deps.refreshNewsFeed(false);
  assert.equal(runOffline.DATA.news.length, 3, "Offline overlay failure must keep static snapshot intact");
});

test("Соблюдение жёстких лимитов строк и подключение стилей предложки", () => {
  assert.ok(lineCount("assets/admin/ui-news-queue.js") <= 380, "ui-news-queue.js must be <= 380 lines");
  for (const js of [
    "assets/admin/ui-shared.js", "assets/admin/ui-studio.js", "assets/admin/ui-studio-lists.js",
    "assets/admin/ui-studio-events.js", "assets/editor.js", "assets/app/admin.js",
    "assets/app/news-fetch.js", "assets/app/news-feed.js"
  ]) {
    assert.ok(lineCount(js) <= 400, `${js} exceeds 400 lines (${lineCount(js)})`);
  }
  assert.ok(lineCount("assets/styles/18-admin-moderation.css") <= 450, "18-admin-moderation.css exceeds 450 lines");
  const css = readCombinedCss(root);
  assert.match(css, /\.ep-nq-card\b/);
  assert.match(css, /\.ep-nq-edit-form\b/);
});
