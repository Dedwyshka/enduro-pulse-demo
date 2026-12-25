"use strict";
globalThis.EnduroModules.newsRead = function createNewsRead({
    DATA, isNewsDigest, READ_NEWS_STORAGE_KEY, NEWS_NEW_TTL_MS, READ_NEWS_RETENTION_MS,
    READ_NEWS_MAX_ENTRIES, state, viewRoot, CYRILLIC_RE, feedUrl
  }) {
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
    return DATA.news
      .map((item, idx) => ({ item, idx, ts: getNewsTimestamp(item) }))
      .sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : a.idx - b.idx))
      .map((entry) => entry.item);
  }

  function normalizeLiveNewsItem(item, idx) {
    if (!item || typeof item !== "object") return null;
    const title = String(item.title || "").trim();
    if (!title || !CYRILLIC_RE.test(title) || isNewsDigest(item)) return null;
    const rawImgs = Array.isArray(item.images) && item.images.length ? item.images : item.image ? [item.image] : [];
    const imgs = rawImgs.map((u) => String(u || "").trim()).filter(Boolean);

    const cleanParagraphs = (value) => {
      const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
      const out = [];
      const seen = new Set();
      for (const entry of list) {
        const text = String(entry || "").replace(/\s+/g, " ").trim();
        if (!text || !CYRILLIC_RE.test(text)) continue;
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(text);
      }
      return out;
    };
    const rawSummary = cleanParagraphs(item.summary);
    const rawFull = cleanParagraphs(item.fullText);
    const auto=!item.manualCategory&&!item.editorial;
    const gear=auto&&/топливн[а-я]* бак|(?:^|\s)бак[аи]? .*?(?:rtech|tenere|ténéré)|rtech.*бак|fuel tank|мотобот|мотошлем|экипиров|мотоперчат|мотоочк|кроссов[а-я]* очк|защитн[а-я]* очк|очки (?:100%|leatt|scott|oakley|fox|klim|ariete)|goggles|джерси|мотокуртк|fxr.*(?:helium|podium)/i.test(title);
    const race=auto&&/анонс гонки|этап чемпионата|стартует гонка/i.test(title);
    const bike=auto&&/тест-драйв|обзор (?:нового |мотоцикла |эндуро |ktm|yamaha|honda)/i.test(title);
    const category = gear?"gear_parts":race?"tournaments":bike?"new_bikes":item.category || "new_bikes";
    const region = item.region && !(category === "ru_scene" && item.region === "Мир")
      ? item.region
      : category === "ru_scene" ? "РФ" : "Мир";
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
    return {
      id: item.id || `live-${Date.now()}-${idx}`,
      image: imgs[0] || "",
      images: imgs,
      title,
      category,
      categoryLabel: gear?"Экип и запчасти":race?"Турниры":bike?"Новые байки":item.categoryLabel || "Новые байки",
      region,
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
  }

  return {
    loadReadNews, isNewsItemNew, markNewsAsRead, syncExpiredNewsBadges, getNewsDateGroupLabel,
    getSortedNews, normalizeLiveNewsItem
  };
};
