const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const app = require("./helpers/modules.cjs")("state", "ui", "media", "news-read", "admin", "news-text", "api", "news-feed", "news-view");
const dataJs = readFileSync(path.join(__dirname, "..", "data.js"), "utf8").replace(/\r\n/g, "\n");
const indexHtml = readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/\r\n/g, "\n");
const { CSS_MODULES, readCombinedCss } = require("../scripts/css-manifest.cjs");
const stylesCss = readCombinedCss();

function appFunction(name) {
  const match = app.match(new RegExp("^  (?:async )?function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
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

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let idx = 0;
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count += 1;
    idx += needle.length;
  }
  return count;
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

function createNewsSandbox({
  news = [],
  expandedNewsId = null,
  fetchImpl = null,
  storage = createMemoryStorage(),
  publishedNewsFeed = "./assets/live-news.json",
  initialPublishedNewsPending = false,
  translateImpl = null,
  glossary = {
    titleOverrides: {},
    summaryOverrides: {},
    motorcycleContext: /enduro|ktm|bike/i,
    bicycleContext: /bicycle/i,
    bikeWord: /\bbike(s)?\b/giu,
    bikeTranslations: { en: ["motorcycle", "motorcycles"], de: ["Motorrad", "Motorräder"] },
    russianBicycleWord: /(?<![А-Яа-яЁё])велосипед(?:(н[а-яё]+)|(ами|ам|ах|ов|ом|ы|а|у|е))?(?![А-Яа-яЁё])/giu,
    replacements: [],
  },
} = {}) {
  let renderCount = 0;
  const toasts = [];

  const state = {
    activeTab: "news",
    expandedNewsId,
    newsFilter: "all",
    newsPage: 1,
    newsRefreshing: false,
    likedNewsIds: [],
    repostedNewsIds: [],
    likedCommentKeys: [],
    openCommentsNewsIds: [],
    replyingTo: { newsId: null, commentId: null },
    readNewsMap: {},
    newsPhotoIndex: {},
  };

  const DATA = {
    news: news.slice(),
    newsIncomingQueue: [],
  };

  const viewRoot = {
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  const esc = (v) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const code = [
    appConst("NEWS_PER_PAGE"),
    appConst("NEWS_NEW_TTL_MS"),
    appConstBlock("RU_MONTH_INDEX"),
    appConst("RU_MONTH_GENITIVE"),
    appConst("CYRILLIC_RE"),
    appConst("publishedNewsCacheKey"),
    appConst("PROMO_NEWS_URL_RE"),
    appConst("PROMO_NEWS_TEXT_RE"),
    appConst("PROMO_TG_TEXT_RE"),
    appConst("WP_RESIZE_SUFFIX_RE"),
    "let initialPublishedNewsPending = " + JSON.stringify(initialPublishedNewsPending) + ";",
    "let nextPagesNewsCheckAt = Date.now() + 3600000;",
    "let adminRefreshPending = false;",
    "const newsCoverHistory = { batches: [], pending: [], loaded: false, reading: false, readError: false, writing: false, writeError: false, nextBefore: null };",
    "const newsSource = {get initialPublishedNewsPending(){return initialPublishedNewsPending}};",
    "const adminSession = {newsCoverHistory, adminRefreshPending:false};",
    "const pagesNewsSources = [];",
    appFunction("getNewsTimestamp"),
    appFunction("getNewsDateGroupLabel"),
    appFunction("getSortedNews"),
    appFunction("getNewsReadKey"),
    appFunction("isNewsRead"),
    appFunction("isNewsItemNew"),
    appFunction("isNewsDigest"),
    appFunction("normalizeLiveNewsItem"),
    appFunction("isPromoNews"),
    appFunction("isPromoNormalizedNews"),
    appFunction("pickHdPublisherCover"),
    appFunction("decodeNewsHtmlEntities"),
    appFunction("feedText"),
    appFunction("feedUrl"),
    appFunction("getNewsJson"),
    appFunction("parsePublisherJsonText"),
    appFunction("getPublisherJson"),
    appFunction("normalizeNewsCompareText"),
    appFunction("isNewsStubText"),
    appFunction("isDuplicateOrOverlapNewsText"),
    appFunction("dedupeNewsTextList"),
    appFunction("truncateNewsPreview"),
    appFunction("splitLongNewsParagraph"),
    appFunction("extractNewsHtmlParagraphs"),
    appFunction("buildNewsExpandedViewModel"),
    appFunction("isIncomingNewsContentRicher"),
    appFunction("upgradeExistingNewsContent"),
    appFunction("applyNewsTextOverrides"),
    appFunction("isMotorcycleNews"),
    appFunction("matchNewsWordCase"),
    appFunction("prepareMotoTranslation"),
    appFunction("translateMotoNews"),
    appFunction("publisherApi"),
    appFunction("fetchPublisherCovers"),
    appFunction("fetchPublisherItems"),
    appFunction("fetchPagesNews"),
    appFunction("refreshNewsFeed"),
    appFunction("renderNewsView"),
    "({ publishedNewsCacheKey, normalizeLiveNewsItem, parsePublisherJsonText, extractNewsHtmlParagraphs, buildNewsExpandedViewModel, isIncomingNewsContentRicher, upgradeExistingNewsContent, fetchPublisherItems, fetchPagesNews, refreshNewsFeed, renderNewsView });",
  ].join("\n");

  const api = vm.runInNewContext(code, {
    setTimeout,
    URL,
    URLSearchParams,
    Intl,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    AbortSignal,
    crypto: webcrypto,
    fetch: fetchImpl || (async () => { throw new Error("fetch not mocked"); }),
    localStorage: storage,
    window: { location: { hash: "#/news" } },
    document: { hidden: false, activeElement: null, querySelector: () => null },
    DATA,
    state,
    viewRoot,
    esc,
    publishedNewsFeed,
    dedicatedNewsAdmin: false,
    canViewNewsCoverLog: () => false,
    renderNewsCoverLog: () => "",
    renderEmptyState: (title) => `<div class="empty">${title}</div>`,
    renderEntityCarousel: () => "",
    renderCommentsSection: () => "",
    iconHeart: () => "<svg></svg>",
    iconComment: () => "<svg></svg>",
    iconRepost: () => "<svg></svg>",
    iconEye: () => "<svg></svg>",
    renderAuthorInline: (author) => `<span>${author}</span>`,
    renderReportBtn: () => "",
    getEntityImages: (item) => (Array.isArray(item?.images) && item.images.length ? item.images : item?.image ? [item.image] : []),
    createNewsCoverValidator: () => async (url) => Boolean(url),
    filterNewsCovers: async (item) => item,
    loadMotoGlossary: async () => glossary,
    translateFeedText: translateImpl || (async (text) => "Перевод: " + text),
    rememberPendingNewsCoverHistory: () => {},
    saveNewsCoverHistory: async () => {},
    syncFromHash: () => {},
    syncExpiredNewsBadges: () => 0,
    showToast: (msg) => { toasts.push(msg); },
    renderActiveView: () => { renderCount += 1; },
  });

  return {
    api,
    DATA,
    state,
    storage,
    toasts,
    getRenderCount: () => renderCount,
  };
}

test("exact duplicate summary === fullText renders paragraph ONCE without redundant bullet list", () => {
  const text = "Новая модель эндуро-мотоцикла получила усиленную раму и обновлённую подвеску для хард-эндуро.";
  const item = {
    id: "live_exact_dup",
    title: "Обновлённый эндуро-байк 2027",
    category: "new_bikes",
    categoryLabel: "Новые байки",
    region: "Мир",
    published: "11 дек 2026",
    publishedIso: "2026-12-11T10:00:00Z",
    summary: [text],
    fullText: [text],
    sources: [{ name: "Enduro.de", url: "https://www.enduro.de/test-article-123/" }],
    likes: 3,
    reposts: 0,
    views: 10,
    comments: [],
  };

  const { api } = createNewsSandbox({ news: [item], expandedNewsId: item.id });
  const vmResult = api.buildNewsExpandedViewModel(item);
  assert.deepEqual(Array.from(vmResult.bullets), []);
  assert.deepEqual(Array.from(vmResult.paragraphs), [text]);
  assert.equal(vmResult.isShortNote, true);
  assert.equal(vmResult.isStubOnly, false);

  const html = api.renderNewsView();
  assert.equal(countOccurrences(html, text), 1, "Exact duplicate text must appear exactly ONCE in expanded HTML");
  assert.doesNotMatch(html, /class="news-excerpt-list"/, "Must not render bullet list for single-paragraph duplicate");
  assert.match(html, /class="news-brief-callout"/, "Short note should show structured info callout");
  assert.match(html, /class="source-link source-link-primary"[^>]*data-news-source-link="live_exact_dup"[^>]*>Читать полностью в источнике \(Enduro\.de\) ↗<\/a>/);
});

test("prefix duplicate (fullText[0] starts with summary[0] + ellipsis) renders only fuller fullText with zero duplicate lead", () => {
  const shortLead = "Билли Болт уверенно провёл финал чемпионата мира по суперэндуро в Кракове и забрал победу во всех трёх заездах…";
  const fullFirst = "Билли Болт уверенно провёл финал чемпионата мира по суперэндуро в Кракове и забрал победу во всех трёх заездах, опередив Джонни Уокера по итогам вечера на 14 очков.";
  const fullSecond = "Трасса в этом году отличилась особенно длинной секцией из мокрых брёвен и каменным садом перед финишным трамплином, где лидеры теряли по несколько секунд.";
  const item = {
    id: "live_prefix_dup",
    title: "Билли Болт выиграл этап SuperEnduro в Кракове",
    category: "tournaments",
    categoryLabel: "Турниры",
    region: "Мир",
    published: "11 дек 2026",
    publishedIso: "2026-12-11T09:00:00Z",
    summary: [shortLead],
    fullText: [fullFirst, fullSecond],
    sources: [{ name: "Dirt Hub", url: "https://www.dirthub.co.uk/billy-bolt-krakow/" }],
    likes: 5,
    reposts: 1,
    views: 42,
    comments: [],
  };

  const { api } = createNewsSandbox({ news: [item], expandedNewsId: item.id });
  const vmResult = api.buildNewsExpandedViewModel(item);
  assert.deepEqual(Array.from(vmResult.bullets), []);
  assert.deepEqual(Array.from(vmResult.paragraphs), [fullFirst, fullSecond]);
  assert.equal(vmResult.isShortNote, false);

  const html = api.renderNewsView();
  assert.doesNotMatch(html, /class="news-excerpt-list"/);
  assert.equal(countOccurrences(html, "Билли Болт уверенно провёл финал"), 1);
  assert.ok(html.includes(fullFirst));
  assert.ok(html.includes(fullSecond));
  assert.match(html, /data-news-source-link="live_prefix_dup"/);
});

test("generic stub 'Свежий материал из ленты...' does not repeat stub and renders clean source CTA", () => {
  const stub = "Свежий материал из ленты Enduro21: Обзор нового этапа в Испании.";
  const item = {
    id: "live_stub_1",
    title: "Обзор нового этапа в Испании",
    category: "tournaments",
    categoryLabel: "Турниры",
    region: "Мир",
    published: "11 дек 2026",
    publishedIso: "2026-12-11T08:00:00Z",
    summary: [stub],
    fullText: [stub],
    sources: [{ name: "Enduro21", url: "https://enduro21.com/en/racing/latest/spain-round" }],
    likes: 1,
    reposts: 0,
    views: 5,
    comments: [],
  };

  // Collapsed check
  const collapsedSandbox = createNewsSandbox({ news: [item], expandedNewsId: null });
  const collapsedHtml = collapsedSandbox.api.renderNewsView();
  assert.equal(countOccurrences(collapsedHtml, "Свежий материал из ленты"), 0);
  assert.ok(collapsedHtml.includes("Анонс из ленты Enduro21"));

  // Expanded check
  const expandedSandbox = createNewsSandbox({ news: [item], expandedNewsId: item.id });
  const vmResult = expandedSandbox.api.buildNewsExpandedViewModel(item);
  assert.equal(vmResult.isStubOnly, true);
  assert.deepEqual(Array.from(vmResult.bullets), []);
  assert.deepEqual(Array.from(vmResult.paragraphs), []);

  const expandedHtml = expandedSandbox.api.renderNewsView();
  assert.equal(countOccurrences(expandedHtml, "Свежий материал из ленты"), 0, "Generic stub must not be rendered in expanded card");
  assert.doesNotMatch(expandedHtml, /class="news-excerpt-list"/);
  assert.match(expandedHtml, /class="news-brief-callout"/);
  assert.match(expandedHtml, /Читать полностью в источнике \(Enduro21\) ↗/);
  assert.match(expandedHtml, /data-news-source-link="live_stub_1"/);
});

test("rich static data.js items render both distinct key points and full paragraphs without duplicates", () => {
  const dataContext = vm.createContext({ window: {} });
  vm.runInContext(dataJs, dataContext);
  const allStaticNews = [
    ...dataContext.window.ENDURO_DATA.news,
    ...(dataContext.window.ENDURO_DATA.newsIncomingQueue || []),
  ];
  assert.ok(allStaticNews.length >= 16, "Expected static news items in data.js");

  const n1 = allStaticNews.find((item) => item.id === "n1");
  assert.ok(n1, "Expected static item n1");

  const { api } = createNewsSandbox({ news: [n1], expandedNewsId: n1.id });
  const html = api.renderNewsView();
  assert.match(html, /class="news-key-points"/);
  assert.match(html, /<div class="news-section-label">Главное<\/div>/);
  assert.match(html, /class="news-excerpt-list"/);

  for (const bullet of n1.summary) {
    assert.equal(countOccurrences(html, bullet), 1, "Static bullet must appear once");
  }
  for (const para of n1.fullText) {
    assert.equal(countOccurrences(html, para), 1, "Static paragraph must appear once");
  }
  assert.doesNotMatch(html, /class="news-brief-callout"/, "Rich article must not show brief-note callout");

  // Every single static item n1..n18 preserves all distinct bullets and paragraphs
  for (const item of allStaticNews) {
    const vmResult = api.buildNewsExpandedViewModel(item);
    assert.equal(vmResult.isStubOnly, false, `Static item ${item.id} must not be stub`);
    assert.equal(vmResult.isShortNote, false, `Static item ${item.id} must not be short note`);
    assert.ok(vmResult.bullets.length >= 2, `Static item ${item.id} must keep distinct summary bullets`);
    assert.ok(vmResult.paragraphs.length >= 2, `Static item ${item.id} must keep fullText paragraphs`);
  }
});

test("rich multi-paragraph live item renders all paragraphs cleanly without duplicate lead", () => {
  const p1 = "Производитель представил обновлённую линейку двухтактных эндуро 2027 модельного года с переработанной геометрией рамы и новым инжектором.";
  const p2 = "Главная доработка коснулась передней вилки закрытого типа: инженеры изменили пакет шайб для более мягкой отработки корней и камней на малой скорости.";
  const p3 = "Также обновили электропроводку, перенесли блок реле под сиденье и установили более производительный вентилятор радиатора с датчиком температуры.";
  const p4 = "Первые поставки к европейским дилерам запланированы на осень, а ориентировочная стоимость базовой версии останется на уровне прошлого сезона.";
  const item = {
    id: "live_rich_multi",
    title: "Новая линейка эндуро 2027: все технические подробности",
    category: "new_bikes",
    categoryLabel: "Новые байки",
    region: "Мир",
    published: "11 дек 2026",
    publishedIso: "2026-12-11T11:00:00Z",
    summary: [p1],
    fullText: [p1, p2, p3, p4],
    sources: [{ name: "ADV Pulse", url: "https://www.advpulse.com/adv-news/new-2027-enduro/" }],
    likes: 7,
    reposts: 2,
    views: 88,
    comments: [],
  };

  const { api } = createNewsSandbox({ news: [item], expandedNewsId: item.id });
  const vmResult = api.buildNewsExpandedViewModel(item);
  assert.deepEqual(Array.from(vmResult.bullets), []);
  assert.deepEqual(Array.from(vmResult.paragraphs), [p1, p2, p3, p4]);
  assert.equal(vmResult.isShortNote, false);
  assert.equal("readTimeLabel" in vmResult, false);

  const html = api.renderNewsView();
  assert.doesNotMatch(html, /class="news-excerpt-list"/);
  assert.doesNotMatch(html, /class="news-brief-callout"/);
  assert.doesNotMatch(html, /news-article-readtime|мин чтения|Короткая заметка|Анонс источника/);
  assert.match(html, /<div class="news-article-meta">[\s\S]*<strong>ADV Pulse<\/strong>[\s\S]*11 дек 2026[\s\S]*<\/div>/);
  for (const para of [p1, p2, p3, p4]) {
    assert.equal(countOccurrences(html, para), 1);
  }
});

test("fetchPublisherItems parses Enduro.de <style>-prefixed WP JSON with content, extracts real paragraphs, and falls back without content", async () => {
  const requestedUrls = [];
  const enduroDePayload =
    '<style type="text/css">.wp-block-gallery[data-cols="2"]{display:grid;}</style>\n' +
    JSON.stringify([
      {
        date_gmt: "2026-12-11T10:15:00",
        link: "https://www.enduro.de/hard-enduro-season-opener-12345/",
        title: { rendered: "Hard Enduro Season Opener Highlights &amp; Results" },
        excerpt: { rendered: "<p>Hard Enduro season opener kicked off in Germany with intense battles&#8230;</p>" },
        content: {
          rendered:
            '[vc_row][vc_column]' +
            '<style>.inline-junk{display:none;}</style>' +
            '<script>console.log("ad");</script>' +
            '<p>Hard Enduro season opener kicked off in Germany with intense battles across rocky climbs and wet forest trails.</p>' +
            '<p>More than two hundred riders lined up at the start gate for the three-hour main race on Sunday morning.</p>' +
            '<p>We use cookies to improve your browsing experience and personalize content.</p>' +
            '<p>In the Pro class, factory riders switched to softer gummy tires for the final lap to maintain traction on steep roots.</p>' +
            '<p>Organizers confirmed that the next championship round will feature a brand-new prologue inside the city arena.</p>' +
            '<p>The post Hard Enduro Season Opener Highlights appeared first on Enduro.de.</p>' +
            '[/vc_column][/vc_row]',
        },
        yoast_head_json: {
          og_image: [{ url: "https://www.enduro.de/wp-content/uploads/opener-1200x800.jpg", width: 1200, height: 800 }],
        },
      },
    ]);

  const { api } = createNewsSandbox({
    fetchImpl: async (url) => {
      const href = String(url);
      requestedUrls.push(href);
      if (href.includes("enduro.de")) {
        return { ok: true, status: 200, text: async () => enduroDePayload, json: async () => JSON.parse(enduroDePayload) };
      }
      if (href.includes("fallback.example") && href.includes("content")) {
        return { ok: false, status: 400, text: async () => "Bad fields" };
      }
      if (href.includes("fallback.example")) {
        const body = JSON.stringify([
          {
            date_gmt: "2026-12-11T09:00:00",
            link: "https://fallback.example/post-1/",
            title: { rendered: "Fallback Publisher Post" },
            excerpt: { rendered: "<p>Excerpt when content field is rejected by WP host.</p>" },
          },
        ]);
        return { ok: true, status: 200, text: async () => body };
      }
      throw new Error("Unexpected URL: " + href);
    },
    translateImpl: async (text) => "Русский перевод: " + text,
  });

  const enduroSource = {
    name: "Enduro.de",
    rss: "https://www.enduro.de/feed/",
    slug: "endurode",
    category: "tournaments",
    label: "Турниры",
    postLookup: "include",
    language: "de",
  };

  const posts = await api.fetchPublisherItems(enduroSource);
  assert.equal(posts.length, 1);
  assert.ok(requestedUrls[0].includes("content"), "WP API request must include content in _fields");
  assert.ok(posts[0].content.includes("factory riders switched to softer gummy tires"));

  const paragraphs = api.extractNewsHtmlParagraphs(posts[0].content, posts[0].description);
  assert.equal(paragraphs.length, 4, "Should extract 4 substantive paragraphs without shortcodes, script/style, cookie notice, or Yoast tail");
  assert.ok(paragraphs.every((p) => !/\[vc_|cookie|appeared first on|console\.log/i.test(p)));
  assert.ok(paragraphs.join(" ").length > 350, "Extracted fullText must not be truncated to 300 chars");

  // Verify fetchPagesNews produces both concise summary and rich multi-paragraph fullText
  const pagesResult = await api.fetchPagesNews(enduroSource, new Map(), async () => true);
  assert.equal(pagesResult.items.length, 1);
  const built = pagesResult.items[0];
  assert.ok(built.summary.length >= 1 && built.summary[0].length <= 260, "summary should be a concise lead");
  assert.equal(built.fullText.length, 4, "fullText should preserve all 4 translated paragraphs");
  assert.ok(built.fullText.join(" ").length > 400, "fullText should not be truncated to 300 chars");

  // Verify graceful fallback when a WP host rejects `_fields=...content...`
  const fallbackSource = {
    name: "Fallback Site",
    rss: "https://fallback.example/feed/",
    slug: "fallback",
    category: "tournaments",
    label: "Турниры",
    postLookup: "wp",
    language: "en",
  };
  const fallbackPosts = await api.fetchPublisherItems(fallbackSource);
  assert.equal(fallbackPosts.length, 1);
  assert.equal(fallbackPosts[0].link, "https://fallback.example/post-1/");
});

test("refreshNewsFeed upgrades thin/stub existing news item with richer incoming snapshot and triggers re-render", async () => {
  const url = "https://www.enduro.de/rich-upgrade-123/";
  const existingThin = {
    id: "live_endurode_upgrade1",
    image: "./assets/live-news/upgrade1.jpg",
    images: ["./assets/live-news/upgrade1.jpg"],
    title: "Новый сезон хард-эндуро 2027",
    category: "tournaments",
    categoryLabel: "Турниры",
    region: "Мир",
    published: "11 дек 2026",
    publishedIso: "2026-12-11T10:00:00Z",
    summary: ["Свежий материал из ленты Enduro.de: Новый сезон хард-эндуро 2027."],
    fullText: ["Свежий материал из ленты Enduro.de: Новый сезон хард-эндуро 2027."],
    sources: [{ name: "Enduro.de", url }],
    likes: 2,
    reposts: 0,
    views: 15,
    comments: [],
  };

  const richIncoming = {
    id: "live_endurode_upgrade1",
    image: "./assets/live-news/upgrade1.jpg",
    title: "Новый сезон хард-эндуро 2027",
    category: "tournaments",
    categoryLabel: "Турниры",
    region: "Мир",
    published: "11 дек 2026",
    publishedIso: "2026-12-11T10:00:00Z",
    summary: ["Организаторы объявили календарь чемпионата на 2027 год с двумя новыми горными этапами."],
    fullText: [
      "Организаторы объявили календарь чемпионата на 2027 год с двумя новыми горными этапами в Австрии и Испании.",
      "В новом регламенте усилены требования к защите двигателя и введена отдельная квалификация для любителей класса Silver.",
      "Регистрация участников откроется в январе, а заводские команды уже приступили к зимним тестам обновлённых двухтактников.",
    ],
    sources: [{ name: "Enduro.de", url }],
  };

  const storage = createMemoryStorage();
  const sandbox = createNewsSandbox({
    news: [existingThin],
    storage,
    publishedNewsFeed: "./assets/live-news.json",
    initialPublishedNewsPending: false,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [richIncoming] }),
    }),
  });

  await sandbox.api.refreshNewsFeed(false);

  assert.equal(sandbox.DATA.news.length, 1, "Must upgrade existing item in place without duplicating card");
  assert.equal(sandbox.DATA.news[0].fullText.length, 3, "Existing item fullText must be upgraded to 3 paragraphs");
  assert.equal(sandbox.DATA.news[0].summary[0], richIncoming.summary[0]);
  assert.equal(sandbox.getRenderCount(), 1, "Content upgrade must trigger UI re-render");

  const cachedRaw = storage.getItem("enduro-pulse-published-news-v3");
  assert.ok(cachedRaw, "Upgraded live news must be saved under v3 cache key");
  const cachedItems = JSON.parse(cachedRaw);
  assert.equal(cachedItems[0].fullText.length, 3);

  // A subsequent thinner/stub snapshot must NEVER downgrade the rich item
  const stubSnapshot = {
    ...richIncoming,
    summary: ["Свежий материал из ленты Enduro.de: Новый сезон хард-эндуро 2027."],
    fullText: ["Свежий материал из ленты Enduro.de: Новый сезон хард-эндуро 2027."],
  };
  assert.equal(sandbox.api.isIncomingNewsContentRicher(sandbox.DATA.news[0], stubSnapshot), false);
});

test("multi-bullet overlap and title-repeat items never render duplicate lines", () => {
  const title = "Новый этап чемпионата России по хард-эндуро в Геленджике";
  const titleRepeat = {
    id: "live_title_repeat",
    title,
    category: "ru_scene",
    categoryLabel: "РФ-сцена",
    region: "РФ",
    published: "11 дек 2026",
    publishedIso: "2026-12-11T07:00:00Z",
    summary: [title],
    fullText: [title],
    sources: [{ name: "Мотогонки.РУ", url: "https://www.motogonki.ru/enduro/gelendzhik.html" }],
    likes: 1,
    reposts: 0,
    views: 4,
    comments: [],
  };

  const mixedOverlap = {
    id: "live_mixed_overlap",
    title: "Итоги квалификации в классе Gold",
    category: "tournaments",
    categoryLabel: "Турниры",
    region: "Мир",
    published: "11 дек 2026",
    publishedIso: "2026-12-11T07:30:00Z",
    summary: [
      "Первый тезис о квалификации с отрывом в три секунды…",
      "Отдельный важный факт про замену заднего амортизатора перед финалом.",
    ],
    fullText: [
      "Первый тезис о квалификации с отрывом в три секунды подтвердился по протоколам хронометража.",
      "Во второй половине дня трасса подсохла и среднее время круга улучшилось на 8 секунд.",
    ],
    sources: [{ name: "SuperEnduro", url: "https://superenduro.org/qualifying-gold/" }],
    likes: 2,
    reposts: 0,
    views: 9,
    comments: [],
  };

  const sandbox = createNewsSandbox({ news: [titleRepeat, mixedOverlap], expandedNewsId: titleRepeat.id });
  const titleVm = sandbox.api.buildNewsExpandedViewModel(titleRepeat);
  assert.equal(titleVm.isStubOnly, true);
  assert.deepEqual(Array.from(titleVm.paragraphs), []);
  const titleHtml = sandbox.api.renderNewsView();
  assert.equal(countOccurrences(titleHtml, title), 1, "Title must appear only in <h2>, never repeated in expanded body");

  sandbox.state.expandedNewsId = mixedOverlap.id;
  const mixedVm = sandbox.api.buildNewsExpandedViewModel(mixedOverlap);
  assert.deepEqual(Array.from(mixedVm.bullets), []);
  assert.equal(mixedVm.paragraphs.length, 3);
  const mixedHtml = sandbox.api.renderNewsView();
  assert.equal(countOccurrences(mixedHtml, "Первый тезис о квалификации с отрывом"), 1);
  assert.equal(countOccurrences(mixedHtml, "Отдельный важный факт про замену"), 1);
});

test("Zona Enduro checks advertised sizes before the original and limits concurrent cover downloads", async () => {
  const host = "https://zonaenduro.ro";
  const posts = Array.from({ length: 5 }, (_, index) => ({
    link: `${host}/superenduro-${index}/`,
    date_gmt: "2026-12-11T12:00:00",
    title: { rendered: `SuperEnduro ${index}` },
    _embedded: { "wp:featuredmedia": [{
      source_url: `${host}/cover-${index}.webp`,
      media_details: { width: 1200, height: 800, sizes: {
        large: { source_url: `${host}/cover-${index}-1000x667.webp`, width: 1000, height: 667 },
        "ze-article-840": { source_url: `${host}/cover-${index}-840x560.webp`, width: 840, height: 560 },
      } },
    }] },
  }));
  const { api } = createNewsSandbox({
    fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify(posts) }),
    translateImpl: async text => "Суперэндуро " + text,
  });
  const source = {
    name: "Zona Enduro", rss: host + "/feed/", slug: "zonaenduro",
    postLookup: "wp", language: "en", coverSizes: ["ze-article-840", "large"],
  };
  const requests = new Map();
  let active = 0;
  let peak = 0;
  const { items } = await api.fetchPagesNews(source, new Map(), async (url, article) => {
    if (!url) return false;
    const urls = requests.get(article.title) || [];
    urls.push(url);
    requests.set(article.title, urls);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return !url.endsWith("cover-0-840x560.webp");
  });
  assert.equal(items.length, posts.length);
  assert.equal(items[0].image, host + "/cover-0-1000x667.webp");
  assert.equal(items[1].image, host + "/cover-1-840x560.webp");
  assert.deepEqual(requests.get("SuperEnduro 0"), [
    host + "/cover-0-840x560.webp", host + "/cover-0-1000x667.webp",
  ]);
  assert.ok(peak <= 3, `Observed ${peak} concurrent validations`);
});

test("cache key v3, index.html cache-busting, and expanded news CSS classes are wired up without reading-time indicator", () => {
  const { api } = createNewsSandbox();
  assert.equal(api.publishedNewsCacheKey, "enduro-pulse-published-news-v3");
  const linkedCss = [...indexHtml.matchAll(/<link rel="stylesheet" href="\.\/(assets\/styles\/[\w-]+\.css)\?v=\d{8}-[a-z0-9-]+">/g)].map((m) => m[1]);
  assert.deepEqual(linkedCss, [...CSS_MODULES]);
  assert.match(indexHtml, /<script defer src="\.\/app\.js\?v=\d{8}-[a-z0-9-]+"><\/script>/);
  assert.match(stylesCss, /\.news-key-points\s*\{/);
  assert.match(stylesCss, /\.news-article-body\s*\{/);
  assert.match(stylesCss, /\.news-brief-callout\s*\{/);
  assert.match(stylesCss, /\.source-link\.source-link-primary\s*\{/);
  assert.doesNotMatch(stylesCss, /\.news-article-readtime\b/);
  assert.doesNotMatch(app, /formatNewsReadingTime|news-article-readtime|мин чтения/);
});

test("Zona Enduro вне первых 40 берётся из снимка один раз",async()=>{
 const url="https://zonaenduro.ro/race/", image="./assets/live-news/live_zonaenduro_1-0123456789ab.webp";
 const row={id:"live_zonaenduro_1",title:"Эндуро в горах",image,images:[image],sources:[{name:"Zona Enduro",url}]};
 const {api,DATA}=createNewsSandbox({news:[],publishedNewsFeed:"./assets/live-news.json",
   fetchImpl:async()=>({ok:true,json:async()=>({items:[],zonaItems:[row]})})});
 await api.refreshNewsFeed(false);
 assert.equal(DATA.news.filter(x=>x.id===row.id).length,1);
 assert.equal(DATA.news.find(x=>x.id===row.id).image,image);
});

test("В новостях скрыты старые просмотры и локальные лайки/репосты",()=>{
  const {api,state}=createNewsSandbox({news:[{
    id:"n-z",title:"Контрольная новость",category:"bikes",categoryLabel:"Новые байки",region:"РФ",
    published:"16 дек",summary:["Текст новости"],fullText:["Текст новости"],likes:98765,reposts:23456,views:45678,comments:[]
  }]});
  state.likedNewsIds=["n-z"];
  state.repostedNewsIds=["n-z"];
  const html=api.renderNewsView();
  assert.match(html,/data-news-like-count[^>]*>0/);
  assert.equal((html.match(/<div class="news-actions-left">[\s\S]*?<\/div>/)?.[0].match(/<button\b/g)||[]).length,3);
  assert.match(html,/aria-label="Репост"/);
  assert.doesNotMatch(html,/news-views|data-news-shared-count|По ссылкам|98765|23456|45678/);
});

test("Новостные дайджесты не возвращаются из свежего снимка и кэша, а обычная статья с упоминанием сохраняется", async () => {
  const ordinary={id:"ordinary",title:"Экипировка из прошлогоднего дайджеста: что изменилось",summary:["Одна статья"],category:"gear_parts",sources:[{name:"Издание",url:"https://example.test/gear"}]};
  const rejected=[
    {id:"digest",title:"«Еженедельный дайджест: пять анонсов»"},
    {id:"motodigest",title:"Мотодайджест недели: зима"},
    {id:"tagged",title:"Итоги месяца",category:"news_digest"},
    {id:"roundup",title:"Weekly roundup — главные новости"},
  ];
  const {api,DATA,storage}=createNewsSandbox({news:[],initialPublishedNewsPending:true,publishedNewsFeed:"./assets/live-news.json",
    fetchImpl:async()=>({ok:true,json:async()=>({items:[ordinary,...rejected]})})});
  storage.setItem(api.publishedNewsCacheKey,JSON.stringify([{id:"cached-digest",title:"Дайджест эндуро"}]));
  await api.refreshNewsFeed(false);
  assert.deepEqual(DATA.news.map(x=>x.id),["ordinary"]);
  assert.match(api.renderNewsView(),/<h1>Новости<\/h1>/);
  assert.doesNotMatch(api.renderNewsView(),/Новости и дайджесты/);
});

test("Фоновая обработка снимка при открытии магазина не теряет записи при переходе в ленту",async()=>{
 const items=Array.from({length:14},(_,i)=>({id:"article"+i,title:"Репортаж с гонки "+i,summary:["Первый поворот на трассе"]}));
 items[6]={...items[0]};
 items[10]={id:"roundup",title:"Дайджест эндуро"};
 const {api,state,DATA}=createNewsSandbox({news:[],initialPublishedNewsPending:true,publishedNewsFeed:"./assets/live-news.json",
   fetchImpl:async()=>({ok:true,json:async()=>({items})})});
 state.activeTab="shops";
 const refresh=api.refreshNewsFeed(false);
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(DATA.news.length,0);
 state.activeTab="news";
 await refresh;
 assert.equal(DATA.news.length,12);
 assert.equal(new Set(DATA.news.map(x=>x.id)).size,12);
 assert.ok(!DATA.news.some(x=>x.id==="roundup"));
 assert.equal(state.newsRefreshing,false);
});

test("EP-12 недоступный RSS не считается успешно проверенным источником",async()=>{
  const {api}=createNewsSandbox({fetchImpl:async()=>{throw new TypeError("fetch failed")}});
  const result=await api.fetchPagesNews({rss:"https://example.test/feed/"},new Map(),async()=>true);
  assert.equal(result.failed,true);
  assert.equal(result.incomplete,true);
  assert.equal(result.items.length,0);
});
