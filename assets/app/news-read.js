"use strict";
globalThis.EnduroModules.newsRead = function createNewsRead({
    DATA, isNewsDigest, READ_NEWS_STORAGE_KEY, NEWS_NEW_TTL_MS, READ_NEWS_RETENTION_MS,
    READ_NEWS_MAX_ENTRIES, state, viewRoot, CYRILLIC_RE, feedUrl,
    sanitizeNewsRuText, isDuplicateNewsStory
  }) {
  const RU_SCENE_SIGNAL_RE = /(?<![А-Яа-яЁё])(?:росси[яиюей]|российск\p{L}*|рф(?![А-Яа-яЁё])|ссср(?![А-Яа-яЁё])|мфр(?![А-Яа-яЁё])|москв\p{L}*|подмосков\p{L}*|санкт-?петербург\p{L}*|петербург\p{L}*|ленинград\p{L}*|геленджик\p{L}*|владикавказ\p{L}*|шадринск\p{L}*|сукко(?![А-Яа-яЁё])|ярославл\p{L}*|краснодар\p{L}*|сочи(?![А-Яа-яЁё])|казан[иью]|екатеринбург\p{L}*|свердловск\p{L}*|новосибирск\p{L}*|красноярск\p{L}*|челябинск\p{L}*|перм[иью]|пермск\p{L}*|самар[аеуы]|самарск\p{L}*|нижн\p{L}*\s+новгород\p{L}*|ростов\p{L}*\s+на\s+дону|ростовск\p{L}*|крым(?:а|у|ом|е)?(?![А-Яа-яЁё])|северн\p{L}*\s+кавказ\p{L}*|алта[йяе](?![А-Яа-яЁё])|урал(?:а|е|у|ом)?(?![А-Яа-яЁё])|сибир[иью]|карели[яиюей]|примор\p{L}*|камчатк\p{L}*|дагестан\p{L}*|северн\p{L}*\s+осети\p{L}*|адыге[яиюей]|башкири[яиюей]|татарстан\p{L}*|рязан[иью]|тул[аеуы](?![А-Яа-яЁё])|калуг[аеуи]|твер[иью](?![А-Яа-яЁё])|воронеж\p{L}*|саратов\p{L}*|волгоград\p{L}*|тюмен[иью]|омск(?:а|е|у|ий|ой)?(?![А-Яа-яЁё])|томск(?:а|е|у|ий|ой)?(?![А-Яа-яЁё])|иркутск\p{L}*|хабаровск\p{L}*|руб(?:л[яей]|лей|\.)(?![А-Яа-яЁё])|чемпионат\p{L}*\s+россии|кубк\p{L}*\s+россии|первенств\p{L}*\s+россии|федераци\p{L}*\s+мотоциклетн\p{L}*\s+спорта\s+россии|сборн\p{L}*\s+(?:россии|москвы|санкт-петербурга)|буйн\p{L}*\s+есть|100%\s*эндуро|байкпост\p{L}*)|\brgp\s*mx\b|\bxenduro\b|\benduro\s*club\b|₽/iu;
  const FOREIGN_SOURCES = new Set(["Enduro21", "ADV Pulse", "Dirt Bike Magazine", "Enduro.de", "SuperEnduro", "Dirt Hub", "Zona Enduro"]);
  const EXPLICIT_RUSSIA_RE = /(?<![А-Яа-яЁё])(?:росси[яиюей]|российск\p{L}*|рф|мфр)(?![А-Яа-яЁё])/iu;
  const GEAR_NEWS_RE = /топливн\p{L}*\s+бак|(?:^|\s)бак[аи]?\s+.*?(?:rtech|tenere|ténéré)|rtech.*\bбак|fuel\s+tank|мотобот|мотошлем|экипиров|мотоперчат|мотоочк|кроссов\p{L}*\s+очк|защитн\p{L}*\s+очк|эндуро[- ]очк|очки\s+(?:100%|leatt|scott|oakley|fox|klim|ariete|alpinestars|eks|havoc)|линз\p{L}*\s+для\s+очк|goggles|джерси|мотокуртк|fxr.*(?:helium|podium)|выбор\s+шин|моторезин|шины\s+для/iu;
  const TOURNAMENT_NEWS_RE = /анонс\s+гонки|этап\s+чемпионата|стартует\s+гонка|\bdakar\b|дакар|\bmxgp\b|\bama\b|суперкросс|supercross|endurogp|superenduro|хард-?эндуро|isde|6days|\bfim\b|rallygp|mission\s+1000|erzberg|romaniacs|x-?trial|adac\s+mx|подиум|титул|чемпионат|кубок\s+мира|спонсорств|состав\s+команд|выставляет\s+\d+\s+пилот|продолжит\s+работу\s+с\s+команд/iu;
  const ADV_TOUR_NEWS_RE = /турэндуро|приключенческ\p{L}*\s+мотоцикл|adventure|dual[-\s]?sport|дуал[-\s]?спорт|tenere|ténéré|baja/iu;
  const BIKE_TITLE_RE = /тест-драйв|обзор\s+(?:нового\s+|мотоцикла\s+|эндуро\s+|ktm|yamaha|honda|suzuki|beta|sherco|gasgas)/iu;

  function classifyNewsRegionAndCategory(item) {
    if (!item || typeof item !== "object" || item.manualCategory || item.editorial) return item;
    const title = String(item.title || "");
    const blob = [title, ...(Array.isArray(item.summary) ? item.summary : []), ...(Array.isArray(item.fullText) ? item.fullText : [])].join(" ");
    const sources = Array.isArray(item.sources) ? item.sources.map((s) => String(s?.name || "")).filter(Boolean) : [];
    const allForeign = sources.length > 0 && sources.every((src) => FOREIGN_SOURCES.has(src));
    const hasRu = allForeign ? EXPLICIT_RUSSIA_RE.test(blob) : RU_SCENE_SIGNAL_RE.test(blob);

    let category = item.category || "new_bikes";
    let categoryLabel = item.categoryLabel || "Новые байки";
    if (GEAR_NEWS_RE.test(title)) {
      category = "gear_parts"; categoryLabel = "Экип и запчасти";
    } else if (/анонс гонки|этап чемпионата|стартует гонка/i.test(title)) {
      category = "tournaments"; categoryLabel = "Турниры";
    } else if (BIKE_TITLE_RE.test(title)) {
      category = "new_bikes"; categoryLabel = "Новые байки";
    } else if (category === "gear_parts" && !GEAR_NEWS_RE.test(blob) && hasRu) {
      category = "ru_scene"; categoryLabel = "РФ-сцена";
    }

    let region = item.region || (category === "ru_scene" ? "РФ" : "Мир");
    if (hasRu) {
      region = "РФ";
    } else {
      if (category === "ru_scene") {
        if (GEAR_NEWS_RE.test(blob)) { category = "gear_parts"; categoryLabel = "Экип и запчасти"; }
        else if (TOURNAMENT_NEWS_RE.test(blob)) { category = "tournaments"; categoryLabel = "Турниры"; }
        else if (ADV_TOUR_NEWS_RE.test(blob)) { category = "adv_tour"; categoryLabel = "Турэндуро"; }
        else { category = "new_bikes"; categoryLabel = "Новые байки"; }
      }
      if (region === "РФ" || !region) region = "Мир";
    }
    item.category = category;
    item.categoryLabel = categoryLabel;
    item.region = region;
    return item;
  }
  const RU_MONTH_INDEX = {
    янв: 0, января: 0,
    фев: 1, февраля: 1,
    мар: 2, марта: 2,
    апр: 3, апреля: 3,
    май: 4, мая: 4,
    июн: 5, июня: 5,
    июл: 6, июля: 6,
    авг: 7, августа: 7,
    сен: 8, сент: 8, сентября: 8,
    окт: 9, октября: 9,
    ноя: 10, ноября: 10,
    дек: 11, декабря: 11
  };
  const RU_MONTH_GENITIVE = [
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря"
  ];

  function getNewsTimestamp(item, nowMs = Date.now()) {
    if (!item) return 0;
    const isoRaw = item.publishedIso || item.publishedAt;
    if (isoRaw) {
      const parsed = Date.parse(isoRaw);
      if (Number.isFinite(parsed)) return parsed;
    }
    const pub = String(item.published || "").trim().toLowerCase();
    if (!pub) return 0;
    if (pub.includes("только что") || pub.includes("сегодня")) {
      return nowMs;
    }
    if (pub.includes("вчера")) {
      return nowMs - NEWS_NEW_TTL_MS;
    }
    const ruMatch = pub.match(/(\d{1,2})\s+([а-яё]+)\.?\s+(\d{4})/i);
    if (ruMatch) {
      const day = Number(ruMatch[1]);
      const monKey = ruMatch[2].toLowerCase();
      const monthIdx = Object.prototype.hasOwnProperty.call(RU_MONTH_INDEX, monKey)
        ? RU_MONTH_INDEX[monKey]
        : RU_MONTH_INDEX[monKey.slice(0, 3)];
      const year = Number(ruMatch[3]);
      if (Number.isFinite(day) && Number.isFinite(year) && typeof monthIdx === "number") {
        return Date.UTC(year, monthIdx, day, 12, 0, 0);
      }
    }
    const fallback = Date.parse(item.published);
    return Number.isFinite(fallback) ? fallback : 0;
  }

  function getReadNewsStorage() {
    try {
      if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
      if (typeof localStorage !== "undefined") return localStorage;
    } catch (_) {
      // Storage may be unavailable in restricted contexts.
    }
    return null;
  }

  function pruneReadNewsMap(rawMap, nowMs = Date.now()) {
    if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return {};
    const entries = [];
    for (const [rawKey, rawVal] of Object.entries(rawMap)) {
      const key = typeof rawKey === "string" ? rawKey.trim() : "";
      const readAt = Number(rawVal);
      if (!key || !Number.isFinite(readAt) || readAt <= 0) continue;
      if ((nowMs - readAt) >= READ_NEWS_RETENTION_MS) continue;
      entries.push([key, readAt]);
    }
    if (entries.length > READ_NEWS_MAX_ENTRIES) {
      entries.sort((a, b) => b[1] - a[1]);
      entries.length = READ_NEWS_MAX_ENTRIES;
    }
    const next = {};
    for (const [key, readAt] of entries) {
      next[key] = readAt;
    }
    return next;
  }

  function loadReadNews(nowMs = Date.now()) {
    try {
      const storage = getReadNewsStorage();
      if (!storage) return {};
      const raw = storage.getItem(READ_NEWS_STORAGE_KEY+(state.session?.nick?":"+state.session.nick:""));
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return pruneReadNewsMap(parsed, nowMs);
    } catch (_) {
      return {};
    }
  }

  function saveReadNews(map = state.readNewsMap, nowMs = Date.now()) {
    const pruned = pruneReadNewsMap(map, nowMs);
    state.readNewsMap = pruned;
    try {
      const storage = getReadNewsStorage();
      if (storage) {
        storage.setItem(READ_NEWS_STORAGE_KEY+(state.session?.nick?":"+state.session.nick:""), JSON.stringify(pruned));
      }
    } catch (_) {
      // ignore storage quota/security errors
    }
    return pruned;
  }

  function getNewsReadKey(newsOrId) {
    if (typeof newsOrId === "string") {
      return newsOrId.trim();
    }
    if (!newsOrId || typeof newsOrId !== "object") return "";
    const id = typeof newsOrId.id === "string" ? newsOrId.id.trim() : "";
    if (id) return id;
    if (Array.isArray(newsOrId.sources)) {
      for (const source of newsOrId.sources) {
        const url = typeof feedUrl === "function" ? feedUrl(source?.url) : String(source?.url || "").trim();
        if (url) return url;
      }
    }
    return "";
  }

  function isNewsRead(newsOrId) {
    const key = getNewsReadKey(newsOrId);
    if (!key || !state.readNewsMap || typeof state.readNewsMap !== "object") return false;
    return Object.prototype.hasOwnProperty.call(state.readNewsMap, key);
  }

  function isNewsItemNew(item, nowMs = Date.now()) {
    if (!item || isNewsRead(item)) return false;
    const ts = getNewsTimestamp(item, nowMs);
    if (!Number.isFinite(ts) || ts <= 0) return false;
    return (nowMs - ts) < NEWS_NEW_TTL_MS;
  }

  function markNewsAsRead(newsOrId, nowMs = Date.now()) {
    const key = getNewsReadKey(newsOrId);
    if (!key) return false;
    if (!state.readNewsMap || typeof state.readNewsMap !== "object") {
      state.readNewsMap = {};
    }
    const isFreshRead = !Object.prototype.hasOwnProperty.call(state.readNewsMap, key);
    if (isFreshRead) {
      state.readNewsMap[key] = nowMs;
      saveReadNews(state.readNewsMap, nowMs);
    }
    if (typeof viewRoot !== "undefined" && viewRoot && typeof viewRoot.querySelectorAll === "function") {
      const escapedKey = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(key) : key;
      viewRoot.querySelectorAll(`[data-news-new-badge="${escapedKey}"]`).forEach((badge) => badge.remove());
    }
    return isFreshRead;
  }

  function syncExpiredNewsBadges(nowMs = Date.now()) {
    if (state.activeTab !== "news") return 0;
    if (typeof viewRoot === "undefined" || !viewRoot || typeof viewRoot.querySelectorAll !== "function") return 0;
    let removed = 0;
    viewRoot.querySelectorAll("[data-news-new-badge]").forEach((badge) => {
      const newsId = badge.getAttribute ? badge.getAttribute("data-news-new-badge") : badge.dataset?.newsNewBadge;
      const item = newsId ? DATA.news.find((n) => n.id === newsId) : null;
      if (!item || !isNewsItemNew(item, nowMs)) {
        badge.remove();
        removed += 1;
      }
    });
    return removed;
  }

  function getNewsDateGroupLabel(item) {
    const ts = getNewsTimestamp(item);
    if (ts > 0) {
      const d = new Date(ts);
      return `${d.getDate()} ${RU_MONTH_GENITIVE[d.getMonth()]} ${d.getFullYear()}`;
    }
    return item && item.published ? String(item.published) : "Без даты";
  }

  function getSortedNews() {
    const sorted = DATA.news
      .map((item, idx) => ({ item, idx, ts: getNewsTimestamp(item) }))
      .sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : a.idx - b.idx))
      .map((entry) => entry.item);
    if (typeof isDuplicateNewsStory !== "function") return sorted;
    const deduped = [];
    for (const item of sorted) {
      if (deduped.some((prev) => prev.id === item.id || isDuplicateNewsStory(prev, item))) continue;
      deduped.push(item);
    }
    return deduped;
  }

  function normalizeLiveNewsItem(item, idx) {
    if (!item || typeof item !== "object") return null;
    const rawTitle = String(item.title || "").trim();
    if (!rawTitle || !CYRILLIC_RE.test(rawTitle) || isNewsDigest(item)) return null;
    const rawImgs = Array.isArray(item.images) && item.images.length ? item.images : item.image ? [item.image] : [];
    const imgs = rawImgs.map((u) => String(u || "").trim()).filter(Boolean);

    const cleanParagraphs = (value, ctx) => {
      const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
      const out = [];
      const seen = new Set();
      for (const entry of list) {
        let text = String(entry || "").replace(/\s+/g, " ").trim();
        if (!text || !CYRILLIC_RE.test(text)) continue;
        if (typeof sanitizeNewsRuText === "function" && !item.editorial) text = sanitizeNewsRuText(text, ctx);
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(text);
      }
      return out;
    };
    const rawSummarySeed = Array.isArray(item.summary) ? item.summary.join(" ") : String(item.summary || "");
    const title = typeof sanitizeNewsRuText === "function" && !item.editorial
      ? sanitizeNewsRuText(rawTitle, rawSummarySeed, true)
      : rawTitle;
    const rawSummary = cleanParagraphs(item.summary, title);
    const rawFull = cleanParagraphs(item.fullText, title);
    const publishedIso = item.publishedIso || item.publishedAt || "";
    const parsedIso = publishedIso ? Date.parse(publishedIso) : NaN;
    const published = item.published || (Number.isFinite(parsedIso)
      ? new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium" }).format(new Date(parsedIso))
      : "");
    const safeSources = Array.isArray(item.sources)
      ? item.sources
          .map((s) => {
            const url = typeof feedUrl === "function" ? feedUrl(s?.url) : "";
            if (!url) return null;
            const name = String(s?.name || "").trim();
            return { ...s, name: name || new URL(url).hostname, url };
          })
          .filter(Boolean)
      : [];
    const normalized = {
      id: item.id || `live-${Date.now()}-${idx}`,
      image: imgs[0] || "",
      images: imgs,
      title,
      category: item.category || "new_bikes",
      categoryLabel: item.categoryLabel || "Новые байки",
      region: item.region || (item.category === "ru_scene" ? "РФ" : "Мир"),
      manualCategory: Boolean(item.manualCategory),
      editorial: Boolean(item.editorial),
      published,
      publishedIso,
      accent: item.accent || "#ff5449",
      motif: item.motif || "bike",
      clusterCount: safeSources.length || 1,
      likes: 0,
      reposts: 0,
      views: 0,
      summary: rawSummary.length ? rawSummary : (rawFull.length ? [rawFull[0]] : [title]),
      fullText: rawFull,
      sources: safeSources,
      comments: []
    };
    if (typeof classifyNewsRegionAndCategory === "function") {
      classifyNewsRegionAndCategory(normalized);
    } else if (!normalized.manualCategory && !normalized.editorial) {
      const gear = /топливн[а-я]* бак|(?:^|\s)бак[аи]? .*?(?:rtech|tenere|ténéré)|rtech.*бак|fuel tank|мотобот|мотошлем|экипиров|мотоперчат|мотоочк|кроссов[а-я]* очк|защитн[а-я]* очк|очки (?:100%|leatt|scott|oakley|fox|klim|ariete)|goggles|джерси|мотокуртк|fxr.*(?:helium|podium)/i.test(title);
      const race = /анонс гонки|этап чемпионата|стартует гонка/i.test(title);
      const bike = /тест-драйв|обзор (?:нового |мотоцикла |эндуро |ktm|yamaha|honda)/i.test(title);
      if (gear) { normalized.category = "gear_parts"; normalized.categoryLabel = "Экип и запчасти"; }
      else if (race) { normalized.category = "tournaments"; normalized.categoryLabel = "Турниры"; }
      else if (bike) { normalized.category = "new_bikes"; normalized.categoryLabel = "Новые байки"; }
      normalized.region = item.region && !(normalized.category === "ru_scene" && item.region === "Мир")
        ? item.region
        : normalized.category === "ru_scene" ? "РФ" : "Мир";
    }
    delete normalized.manualCategory;
    delete normalized.editorial;
    return normalized;
  }

  return {
    loadReadNews, isNewsItemNew, markNewsAsRead, syncExpiredNewsBadges, getNewsDateGroupLabel,
    getSortedNews, normalizeLiveNewsItem, classifyNewsRegionAndCategory
  };
};
