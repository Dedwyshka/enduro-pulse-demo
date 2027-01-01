const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const glossaryJson = JSON.parse(read("assets/news-glossary.json"));

function bootNewsStack({
  news = [],
  fetchJson = async () => ({ items: [] }),
  storageInit = {},
  translateFeed = null,
  canViewCoverLog = false,
  coverCheck = null,
} = {}) {
  const store = new Map(Object.entries(storageInit));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    _store: store,
  };
  const env = vm.createContext({
    URL,
    URLSearchParams,
    Intl,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    setTimeout,
    clearTimeout,
    localStorage,
    window: { location: { hash: "#/news", protocol: "file:" } },
    document: { hidden: false, activeElement: null, querySelector: () => null },
    CSS: { escape: String },
    EnduroModules: {},
  });
  env.globalThis = env;
  for (const file of [
    "assets/app/news-text.js",
    "assets/app/news-translate.js",
    "assets/app/news-read.js",
    "assets/app/news-fetch.js",
    "assets/app/news-feed.js",
    "assets/app/news-view.js",
  ]) {
    vm.runInContext(read(file), env, { filename: file });
  }

  const DATA = { news: news.slice(), newsIncomingQueue: [] };
  const state = {
    activeTab: "news",
    expandedNewsId: null,
    newsFilter: "all",
    newsPage: 1,
    newsRefreshing: false,
    likedCommentKeys: [],
    openCommentsNewsIds: [],
    replyingTo: { newsId: null, commentId: null },
    readNewsMap: {},
    newsPhotoIndex: {},
  };
  const viewRoot = { querySelector: () => null, querySelectorAll: () => [] };
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const getEntityImages = (entity) =>
    Array.isArray(entity?.images) && entity.images.length
      ? entity.images.filter(Boolean)
      : entity?.image
        ? [entity.image]
        : [];
  const checkedCovers = [];
  const defaultCoverCheck = () => {
    const fn = async (url) => {
      checkedCovers.push(url);
      return Boolean(url);
    };
    fn.gone = new Set();
    return fn;
  };
  const deps = {
    DATA,
    state,
    viewRoot,
    esc,
    NEWS_PER_PAGE: 12,
    NEWS_NEW_TTL_MS: 24 * 3600 * 1000,
    READ_NEWS_STORAGE_KEY: "ep-read-news",
    READ_NEWS_RETENTION_MS: 30 * 24 * 3600 * 1000,
    READ_NEWS_MAX_ENTRIES: 400,
    publishedNewsFeed: "./assets/live-news.json",
    publishedNewsCacheKey: "enduro-pulse-published-news-v3",
    adminSession: { newsCoverHistory: { batches: [], pending: [] }, adminRefreshPending: false },
    canViewNewsCoverLog: () => canViewCoverLog,
    rememberPendingNewsCoverHistory: () => {},
    saveNewsCoverHistory: async () => {},
    getEntityImages,
    createNewsCoverValidator: coverCheck || defaultCoverCheck,
    filterNewsCovers: async (item, check, stage) => {
      const imgs = getEntityImages(item);
      const valid = await Promise.all(imgs.map((u) => check(u, { title: item.title, source: "test", stage, articleId: item.id })));
      item.images = imgs.filter((_, i) => valid[i]);
      item.image = item.images[0] || "";
      return item;
    },
    renderEntityCarousel: (_kind, entity, cls, _fb, attrs) =>
      `<img class="${cls}" src="${esc(entity.image)}" ${attrs}>`,
    renderEmptyState: (t) => `<div class="empty">${esc(t)}</div>`,
    iconHeart: () => "<svg/>",
    iconComment: () => "<svg/>",
    iconRepost: () => "<svg/>",
    renderAuthorInline: (a) => `<span>${esc(a)}</span>`,
    renderReportBtn: () => "",
    club: { matches: () => true },
    showToast: () => {},
    scrollElementIntoTopView: () => {},
    syncFromHash: () => {},
    renderActiveView: () => {},
    getNewsJson: async (url) => {
      const href = String(url);
      if (href.includes("news-glossary.json")) return glossaryJson;
      if (href.includes("translate.googleapis.com") && translateFeed) {
        const q = new URL(href).searchParams.get("q");
        return [[[translateFeed(q)]]];
      }
      return fetchJson(href);
    },
    getPublisherJson: async () => [],
  };

  Object.assign(deps, env.EnduroModules.newsText());
  Object.assign(deps, env.EnduroModules.newsTranslate(deps));
  Object.assign(deps, env.EnduroModules.newsRead(deps));
  Object.assign(deps, env.EnduroModules.newsFetch(deps));
  deps.newsSource = env.EnduroModules.newsFeed(deps);
  Object.assign(deps, deps.newsSource);
  Object.assign(deps, env.EnduroModules.newsView(deps));

  return { deps, DATA, state, localStorage, checkedCovers };
}

test("glossary and client translator protect all required enduro brands/terms without breaking software beta", async () => {
  const required = [
    "Beta", "KTM", "GasGas", "Sherco", "Husqvarna", "TM Racing", "Rieju",
    "Fantic", "Stark Varg", "Dust Moto", "EnduroGP", "Hard Enduro",
    "SuperEnduro", "Dakar", "Mission 1000", "FIM", "ISDE",
  ];
  for (const term of required) {
    assert.ok(glossaryJson.protectedTerms.includes(term), `Missing protectedTerm: ${term}`);
  }

  let sentToMt = "";
  const { deps } = bootNewsStack({
    translateFeed: (q) => {
      sentToMt = q;
      return q.replace("Brad Freeman leaves", "Брэд Фриман покидает").replace("after 10 years in", "после 10 лет в");
    },
  });
  const glossary = await deps.loadMotoGlossary();
  const translated = await deps.translateMotoNews(
    "Brad Freeman leaves Beta after 10 years in EnduroGP",
    "Hard Enduro Beta Racing",
    glossary,
    "en"
  );
  assert.doesNotMatch(sentToMt, /\bBeta\b/, "Beta must be masked before MT call");
  assert.equal(translated, "Брэд Фриман покидает Beta после 10 лет в EnduroGP");

  // Software beta context must NOT rewrite legitimate software beta release text
  const sw = deps.sanitizeNewsRuText("Вышла бета-версия приложения для Android", "прошивка приложения Android");
  assert.match(sw, /бета-версия/i);
});

test("client sanitizer fixes machine translation defects and normalizes ALL CAPS titles while keeping acronyms", () => {
  const { deps } = bootNewsStack();

  assert.equal(
    deps.sanitizeNewsRuText("Брэд Фриман покинул бета-версию после 10 лет работы в EnduroGP", "", true),
    "Брэд Фриман покинул Beta после 10 лет работы в EnduroGP"
  );
  assert.equal(
    deps.sanitizeNewsRuText("Брэд Фриман расстался с Бетой спустя 10 лет", "", true),
    "Брэд Фриман расстался с Beta спустя 10 лет"
  );
  assert.equal(
    deps.sanitizeNewsRuText("X-Trial Pamplona: Боу побеждает, Гелаберт поднимается на подиум по электроэнергетике", "", true),
    "X-Trial Pamplona: Боу побеждает, Гелаберт поднимается на подиум в электроклассе"
  );
  assert.equal(
    deps.sanitizeNewsRuText("TERRA Prime SS: E-Dual Sport весом менее 250 фунтов и дальностью полета 140 миль", "", true),
    "TERRA Prime SS: E-Dual Sport весом менее 250 фунтов и запасом хода 140 миль"
  );
  assert.equal(
    deps.sanitizeNewsRuText("ТЕСТИРОВАНИЕ ИЗМЕНЕНИЙ SUZUKI RM-Z450 НА 2027 ГОДУ: ОБЗОР", "", true),
    "Тестирование изменений Suzuki RM-Z450 на 2027 год: обзор"
  );
  assert.equal(
    deps.sanitizeNewsRuText("DUNLOP ОТКРЫВАЕТ ЗАЯВКИ НА СПОНСОРСТВО КОМАНДЫ DUNLOP ДЛЯ ЛЮБИТЕЛЕЙ 2027 ГОДА", "", true),
    "Dunlop открывает заявки на спонсорство команды Dunlop для любителей 2027 года"
  );
  assert.equal(
    deps.sanitizeNewsRuText("SLR HONDA ОБЪЯВЛЯЕТ СОСТАВ КОМАНДЫ НА 2027 ГОД", "", true),
    "SLR Honda объявляет состав команды на 2027 год"
  );
  assert.equal(
    deps.sanitizeNewsRuText("FIM И KTM В США И РФ: НОВЫЙ BMW В MX И GP", "", true),
    "FIM и KTM в США и РФ: новый BMW в MX и GP"
  );
  assert.equal(
    deps.sanitizeNewsRuText("Превращаем YZ125 ВО ВНЕДОРОЖНОЕ ОРУЖИЕ: 2-ТАКТНЫЙ ВИДЕО ВТОРНИКА", "", true),
    "Превращаем YZ125 во внедорожное оружие: 2-тактный видео вторника"
  );
  assert.equal(
    deps.sanitizeNewsRuText("СБОРНАЯ МОСКВЫ. КАК УСТРОЕНА «КРАСНАЯ МАШИНА»?", "", true),
    "Сборная Москвы. Как устроена «Красная машина»?"
  );
});

test("client deduplication merges Freeman and Jarvis cross-source duplicates without merging distinct stories", async () => {
  const snapshotItems = [
    {
      id: "live_zonaenduro_freeman",
      title: "Брэд Фриман покинул бета-версию после 10 лет работы в EnduroGP",
      category: "tournaments",
      categoryLabel: "Турниры",
      region: "Мир",
      publishedIso: "2026-12-30T18:14:21Z",
      image: "./assets/live-news/freeman-111111111111.webp",
      summary: ["Десятикратный чемпион мира Брэд Фриман объявил об уходе из Beta."],
      fullText: ["Десятикратный чемпион мира Брэд Фриман объявил об уходе из Beta после 10 лет."],
      sources: [{ name: "Zona Enduro", url: "https://zonaenduro.ro/brad-freeman-leaves-beta/" }],
    },
    {
      id: "live_dirthub_freeman",
      title: "Брэд Фриман расстался с Бетой спустя 10 лет",
      category: "tournaments",
      categoryLabel: "Турниры",
      region: "Мир",
      publishedIso: "2026-12-30T12:03:41Z",
      image: "./assets/live-news/freeman-222222222222.jpg",
      summary: ["Брэд Фриман объявил об уходе из Beta."],
      fullText: ["Брэд Фриман объявил об уходе из Beta."],
      sources: [{ name: "Dirt Hub", url: "https://www.dirthub.co.uk/brad-freeman-parts-ways-with-beta/" }],
    },
    {
      id: "live_zonaenduro_jarvis",
      title: "Дакар-2027: Грэм Джарвис встретится с пятью соперниками в «Миссии 1000»",
      category: "tournaments",
      categoryLabel: "Турниры",
      region: "Мир",
      publishedIso: "2026-12-30T15:32:42Z",
      image: "./assets/live-news/jarvis-111111111111.webp",
      summary: ["Грэм Джарвис выступит в Mission 1000 на Дакаре 2027."],
      fullText: ["Грэм Джарвис выступит в Mission 1000 на Дакаре 2027."],
      sources: [{ name: "Zona Enduro", url: "https://zonaenduro.ro/dakar-2027-graham-jarvis/" }],
    },
    {
      id: "live_endurode_jarvis",
      title: "Дакарская миссия 1000 2027: Грэм Джарвис стартует в составе шести человек",
      category: "tournaments",
      categoryLabel: "Турниры",
      region: "Мир",
      publishedIso: "2026-12-30T11:53:00Z",
      image: "./assets/live-news/jarvis-222222222222.webp",
      summary: ["В стартовом списке Mission 1000 шесть мотоциклов, включая Грэма Джарвиса."],
      fullText: ["В стартовом списке Mission 1000 шесть мотоциклов, включая Грэма Джарвиса."],
      sources: [{ name: "Enduro.de", url: "https://www.enduro.de/dakar-mission-1000-2027-graham-jarvis/" }],
    },
    {
      id: "live_zonaenduro_africa",
      title: "«Дакар-2027» возвращается в Африку – 4341 километр на время!",
      category: "tournaments",
      categoryLabel: "Турниры",
      region: "Мир",
      publishedIso: "2026-12-29T07:01:10Z",
      image: "./assets/live-news/africa-111111111111.jpg",
      summary: ["Португалия и Марокко примут ралли 2027 года."],
      fullText: ["Португалия и Марокко примут ралли 2027 года."],
      sources: [{ name: "Zona Enduro", url: "https://zonaenduro.ro/dakar-2027-returns-to-africa/" }],
    },
  ];

  const { deps, DATA } = bootNewsStack({
    fetchJson: async () => ({ items: snapshotItems }),
  });
  await deps.refreshNewsFeed(false);

  const sorted = deps.getSortedNews();
  assert.equal(sorted.length, 3, "Expected 1 Freeman + 1 Jarvis + 1 Dakar Africa");
  const freeman = sorted.find((n) => /Брэд Фриман/.test(n.title));
  assert.ok(freeman);
  assert.match(freeman.title, /Beta/);
  assert.doesNotMatch(freeman.title, /бета-верси|Бетой/i);
  assert.equal(freeman.sources.length, 2, "Duplicate story should merge source links");
  assert.equal(DATA.news.length, 3);
});

test("region and category classification prevents Dust Moto from getting РФ-сцена and keeps real RU news in РФ", () => {
  const { deps } = bootNewsStack();

  const dustMoto = deps.normalizeLiveNewsItem({
    id: "live_1_dust",
    title: "Основатель Dust Moto ищет покупателя или партнера, чтобы запустить Hightail в производство",
    category: "ru_scene",
    categoryLabel: "РФ-сцена",
    region: "РФ",
    publishedIso: "2026-12-29T12:51:49Z",
    summary: ["Колин Годби, сооснователь Dust Moto, ищет инвестора для электрического внедорожного мотоцикла Hightail."],
    fullText: ["Колин Годби, сооснователь Dust Moto, ищет инвестора для электрического внедорожного мотоцикла Hightail."],
    sources: [{ name: "Мотосалон №1", url: "https://news.msn1.ru/osnovatel-dust-moto-3841/" }],
  }, 0);
  assert.equal(dustMoto.region, "Мир");
  assert.equal(dustMoto.category, "new_bikes");
  assert.equal(dustMoto.categoryLabel, "Новые байки");

  const freemanWithTitleWord = deps.normalizeLiveNewsItem({
    id: "live_zona_freeman",
    title: "Брэд Фриман покинул Beta после 10 лет в EnduroGP",
    category: "tournaments",
    categoryLabel: "Турниры",
    region: "Мир",
    publishedIso: "2026-12-30T18:00:00Z",
    summary: ["За 10 лет британец завоевал 10 титулов чемпиона мира."],
    sources: [{ name: "Zona Enduro", url: "https://zonaenduro.ro/freeman/" }],
  }, 1);
  assert.equal(freemanWithTitleWord.region, "Мир", "Word 'титулов' must not falsely trigger Тула -> РФ");

  const spbPoints = deps.normalizeLiveNewsItem({
    id: "live_rgpmx_spb",
    title: "СБОРНАЯ САНКТ-ПЕТЕРБУРГА. НА 65 ОЧКОВ БЛИЖЕ К ЗОЛОТУ",
    category: "gear_parts",
    categoryLabel: "Экип и запчасти",
    region: "РФ",
    publishedIso: "2026-12-21T13:53:49Z",
    summary: ["Второй год подряд сборная Санкт-Петербурга завоёвывает серебро Чемпионата России RGP MX."],
    sources: [{ name: "RGP MX", url: "https://rgpmx.ru/news/316" }],
  }, 2);
  assert.equal(spbPoints.title, "Сборная Санкт-Петербурга. На 65 очков ближе к золоту");
  assert.equal(spbPoints.region, "РФ");
  assert.equal(spbPoints.category, "ru_scene", "Score points ('очков') must not misclassify as goggles gear_parts");

  const mfrShadrinsk = deps.normalizeLiveNewsItem({
    id: "live_tgmfr_shadrinsk",
    title: "26–27 декабря в Шадринске прошёл чемпионат МФР по гонкам на льду.",
    category: "ru_scene",
    categoryLabel: "РФ-сцена",
    region: "РФ",
    publishedIso: "2026-12-29T12:36:42Z",
    summary: ["Гонка стала отборочной к личному чемпионату России."],
    sources: [{ name: "МФР", url: "https://t.me/mfr_ru_official/3716" }],
  }, 3);
  assert.equal(mfrShadrinsk.region, "РФ");
  assert.equal(mfrShadrinsk.category, "ru_scene");
});

test("stale cached local covers missing from fresh snapshot are stripped without 404 fetches and unsafe paths fall back in news-view", async () => {
  const cachedOld = {
    id: "live_old_cached_1",
    title: "Архивная новость из локального кэша",
    category: "new_bikes",
    categoryLabel: "Новые байки",
    region: "Мир",
    publishedIso: "2026-12-20T10:00:00Z",
    image: "./assets/live-news/live_old_cached_1-aaaaaaaaaaaa.jpg",
    images: ["./assets/live-news/live_old_cached_1-aaaaaaaaaaaa.jpg"],
    summary: ["Текст старой новости."],
    fullText: ["Текст старой новости."],
    sources: [{ name: "Enduro21", url: "https://enduro21.com/en/news/old-cached" }],
  };
  const freshSnapshotItem = {
    id: "live_fresh_1",
    title: "Свежая новость со свежей обложкой",
    category: "new_bikes",
    categoryLabel: "Новые байки",
    region: "Мир",
    publishedIso: "2026-12-30T10:00:00Z",
    image: "./assets/live-news/live_fresh_1-bbbbbbbbbbbb.webp",
    images: ["./assets/live-news/live_fresh_1-bbbbbbbbbbbb.webp"],
    summary: ["Свежий материал с актуальной обложкой."],
    fullText: ["Свежий материал с актуальной обложкой."],
    sources: [{ name: "Enduro21", url: "https://enduro21.com/en/news/fresh-item" }],
  };

  const { deps, DATA, checkedCovers } = bootNewsStack({
    fetchJson: async () => ({ items: [freshSnapshotItem] }),
    storageInit: {
      "enduro-pulse-published-news-v3": JSON.stringify([cachedOld]),
    },
  });
  await deps.refreshNewsFeed(false);

  assert.equal(checkedCovers.includes(cachedOld.image), false, "Retired local cover from cache must not trigger 404 fetch");
  const cachedInFeed = DATA.news.find((n) => n.id === cachedOld.id);
  assert.ok(cachedInFeed);
  assert.equal(cachedInFeed.image, "");
  assert.deepEqual(Array.from(cachedInFeed.images), []);

  // news-view safely falls back to is-no-media on invalid/traversal cover paths
  DATA.news.push({
    id: "bad_cover_card",
    title: "Карточка с битым путём",
    category: "new_bikes",
    categoryLabel: "Новые байки",
    region: "Мир",
    published: "30 дек 2026",
    publishedIso: "2026-12-30T09:00:00Z",
    image: "./assets/live-news/../../secret.jpg",
    images: ["./assets/live-news/../../secret.jpg", "http://insecure.example/a.jpg"],
    summary: ["Описание карточки."],
    fullText: ["Описание карточки."],
    sources: [{ name: "Enduro21", url: "https://enduro21.com/en/news/bad-cover" }],
    comments: [],
  });
  const html = deps.renderNewsView();
  assert.match(html, /data-news-id="bad_cover_card"/);
  assert.doesNotMatch(html, /secret\.jpg|insecure\.example/);
  assert.match(html, /class="news-card-feed\s+is-no-media" data-news-id="bad_cover_card"/);
});

test("Hare & Hounds, Hare Scramble and adventure-tire slang are sanitized in title, summary and fullText", async () => {
  const { deps } = bootNewsStack();
  const glossary = await deps.loadMotoGlossary();
  const item = {
    id: "live_dirthub_1d69e3e90e74105bdf69",
    title: "2027 Glynduro Monster Mountain 3-часовой заяц и гончие – списки участников",
    summary: ["Команда Glynduro Events начинает сезон с 3-часовым зайцем и гончими Monster Mountain."],
    fullText: [
      "Команда Glynduro Events начинает сезон с 3-часовым зайцем и гончими Monster Mountain.",
      "Художественное изображение предоставлено Glynduro Events",
      "Также готовится этап заячьей схватки.",
    ],
  };
  assert.equal(deps.applyNewsTextOverrides(item, glossary), true);
  assert.equal(item.title, "2027 Glynduro Monster Mountain 3-часовая эндуро-гонка Hare & Hounds – списки участников");
  assert.equal(item.summary[0], "Команда Glynduro Events начинает сезон с 3-часовой эндуро-гонкой Hare & Hounds Monster Mountain.");
  assert.equal(item.fullText[1], "Фото предоставлено Glynduro Events");
  assert.equal(item.fullText[2], "Также готовится этап Hare Scramble.");

  assert.equal(
    deps.sanitizeNewsRuText("Выбор шин для приключенческого мотоцикла: насколько они должны быть неровными?", "", true),
    "Выбор шин для турэндуро: насколько зубастым должен быть протектор?"
  );
});
