"use strict";
globalThis.EnduroModules.calendar = function createCalendar({
    DATA, state, viewRoot, globalSearchInput, globalSearchDropdown, renderLkPanel,
    renderGlobalSearchDropdown, feedUrl, getNewsJson, refreshOpenRide, renderActiveView, club
  }) {
  // Live auto-updating races (Enduro Club / MarshalOne / TG) & MSK/MO locals
  const publishedRacesFeed = document.querySelector('meta[name="enduro-races-feed"]')?.content;
  const publishedLocalsFeed = document.querySelector('meta[name="enduro-locals-feed"]')?.content;
  const LIVE_RACES_CACHE_KEY = "enduro-pulse-live-races-v2";
  const LIVE_LOCALS_CACHE_KEY = "enduro-pulse-live-locals-v2";
  const BASE_EVENTS_SNAPSHOT = (DATA.events || []).map((ev) => ({ ...ev }));
  for (const ch of DATA.channels || []) {
    ch.kind ||= ch.platform === "Web" ? "site" : ch.platform === "VK" ? "group" : "channel";
  }
  const BASE_CHANNELS_SNAPSHOT = (DATA.channels || []).map((ch) => ({ ...ch }));
  const RU_MONTHS_SHORT = ["ЯНВ", "ФЕВ", "МАР", "АПР", "МАЯ", "ИЮН", "ИЮЛ", "АВГ", "СЕН", "ОКТ", "НОЯ", "ДЕК"];
  const RU_MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  let lastLiveRacesSignature = "";
  let racesRefreshInFlight = null;

  function formatIsoDateRu(isoStr) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(String(isoStr || "").trim());
    if (!m) return "";
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (dt.toISOString().slice(0, 10) !== m[0]) return "";
    return `${Number(m[3])} ${RU_MONTHS_GEN[Number(m[2]) - 1]} ${m[1]}`;
  }

  function formatIsoDateRangeRu(startIso, endIso) {
    const start = formatIsoDateRu(startIso);
    if (!start) return "";
    const end = endIso && endIso !== startIso ? formatIsoDateRu(endIso) : "";
    if (!end) return start;
    const s = String(startIso).split("-"), e = String(endIso).split("-");
    if (s[0] === e[0] && s[1] === e[1]) return `${Number(s[2])}–${Number(e[2])} ${RU_MONTHS_GEN[Number(s[1]) - 1]} ${s[0]}`;
    if (s[0] === e[0]) return `${Number(s[2])} ${RU_MONTHS_GEN[Number(s[1]) - 1]} – ${Number(e[2])} ${RU_MONTHS_GEN[Number(e[1]) - 1]} ${s[0]}`;
    return `${start} – ${end}`;
  }

  function normalizeEventText(raw) {
    const src = String(raw ?? "");
    if (!src) return "";
    const tokens = [];
    const masked = src.replace(
      /https?:\/\/[^\s<>"']+|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:ru|su|рф|com|org|net|me|io|pro|club|info|tv|app|dev)(?:\/[^\s<>"']*)?/gi,
      (m) => { const idx = tokens.push(m) - 1; return `\u0000L${idx}\u0000`; }
    );
    const cleaned = masked
      .replace(/\b(\d{4}-\d{2}-\d{2})\s*[—–-]\s*(\d{4}-\d{2}-\d{2})\b/g, (m, a, b) => formatIsoDateRangeRu(a, b) || m)
      .replace(/(?<![\w/-])(\d{4}-\d{2}-\d{2})(?![\w/-])/g, (m, d) => formatIsoDateRu(d) || m)
      .replace(/\s+([.!?:])([А-ЯЁA-Z«(])/g, "$1 $2")
      .replace(/([а-яёa-z0-9»)"])([.!?])([А-ЯЁA-Z«"(])/g, "$1$2 $3")
      .replace(/([А-ЯЁA-Z]{2,})([.!?])([А-ЯЁA-Z«"(])/g, "$1$2 $3")
      .replace(/([а-яёА-ЯЁa-zA-Z»)])(:)([А-ЯЁA-Z«(])/g, "$1$2 $3")
      .replace(/(»)([А-ЯЁA-Z0-9])/g, "$1 $2");
    return cleaned.replace(/\u0000L(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
  }

  function parseIsoDateParts(isoStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoStr || ""));
    if (!m) return { day: "—", month: "ДАТА", iso: "" };
    const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
    return { day: m[3], month: RU_MONTHS_SHORT[monthIdx], iso: `${m[1]}-${m[2]}-${m[3]}` };
  }

  function detectLiveEventLevel(classes, discipline, title) {
    const hay = `${(classes || []).join(" ")} ${discipline || ""} ${title || ""}`.toLowerCase();
    if (/профи|золото|gold|\bpro\b/.test(hay)) return { level: "pro", label: "Профи" };
    if (/хард|hard|экстрим|суперэндуро|super\s*enduro/.test(hay)) return { level: "hard", label: "Хард" };
    if (/новичок|начинающ|питбайк|дети|юниор|бронза/.test(hay)) return { level: "beginner", label: "Новичок" };
    if (/лайт|light|серебро|хобби/i.test(hay)) return { level: "light", label: "Лайт" };
    return { level: "unknown", label: "Уровень уточняется" };
  }

  function mapLiveRaceToEvent(race, existingById) {
    const prev = existingById.get(race.id);
    const dt = parseIsoDateParts(race.startDate);
    const classes = Array.isArray(race.classes) ? race.classes.filter(Boolean) : [];
    const lvl = detectLiveEventLevel(classes, race.discipline, race.title);
    const location = race.locationText || [race.city, race.region].filter(Boolean).join(", ") || "РФ";
    const coordsText = race.coords && race.coords.lat != null && race.coords.lng != null
      ? ` (${Number(race.coords.lat).toFixed(5)}, ${Number(race.coords.lng).toFixed(5)})`
      : "";
    const dateLine = formatIsoDateRangeRu(race.startDate, race.endDate);
    const statusLine = [
      dateLine,
      race.stale ? "Статус регистрации уточните у организатора" : race.registrationLabel,
      !race.stale && race.competitorsCount != null
        ? `Участников: ${race.competitorsCount}${race.maxCompetitors ? ` / ${race.maxCompetitors}` : ""}`
        : ""
    ].filter(Boolean).join(" · ");
    const poster = race.poster ? String(race.poster) : "";
    const extraInfo = Array.isArray(race.extraUrls) && race.extraUrls.length > 0
      ? ` Также в: ${race.extraUrls.map((u) => u.label).filter(Boolean).join(", ")}.`
      : "";
    const headText = `${race.title || ""} ${race.discipline || ""}`;
    const summaryText = String(race.summary || "");
    const isRaceHead = /чемпионат|кубок|первенство|суперэндуро|super\s*enduro|кантри[\s-]?кросс|мотокросс/i.test(headText);
    const isTraining = /тренир|сборы|мастер-класс/i.test(headText)
      || (!isRaceHead && /открыт\w+\s+(?:эндуро[\s-]?)?тренировк/i.test(summaryText));
    const isRide = /прохват|покатушк|выезд|квест|ориентирован|мотоприключ|вне\s+дорог|рейд|пробег/i.test(headText)
      || (!isRaceHead && /прохват|покатушк|совместн\w+\s+выезд|клубн\w+\s+выезд|командн\w+\s+квест|gps[\s-]?ориентирован|маршрутн\w+\s+эндуро/i.test(summaryText));
    const area=race.isMskMo || /^(Москва|Московская область|МО)$/i.test(race.region?.trim() || "") ? "МО" : "РФ";
    const type=isTraining?"Тренировка "+area:isRide?"Прохват "+area:"Турнир РФ";
    const levels=new Map([lvl,...classes.filter(c=>/бронза|нович|питбайк|дети|юниор|начинающ|профи|золото|gold|pro|хард|hard|лайт|light|серебро|хобби/i.test(c)).map(c=>detectLiveEventLevel([c],"",""))].map(x=>[x.level,x.label]));

    return {
      id: race.id, coords: race.coords, isMskMo: race.isMskMo === true, stale: race.stale === true,
      image: poster,
      images: poster ? [poster] : [],
      startDate: dt.iso,
      endDate: parseIsoDateParts(race.endDate).iso || dt.iso,
      city: race.city,
      region: race.region,
      day: dt.day,
      month: dt.month,
      title: race.title || "Эндуро-гонка",
      type,
      level: lvl.level,
      levels:[...levels.keys()],
      levelLabel: [...levels.values()].join(" · "),
      location,
      sourceName: race.sourceLabel || "Enduro Club",
      url: feedUrl(race.url) || "",
      motif: /суперэндуро|стадион/i.test(race.discipline || "") ? "stadium" : "race",
      registrationStatus: race.registrationStatus, registrationLabel: race.registrationLabel,
      accent: race.registrationStatus === "open" ? "#FF5A1F" : "#3B82F6",
      rating: prev ? prev.rating : 0,
      reviewsCount: prev ? prev.reviewsCount : 0,
      details: {
        description: normalizeEventText(`${race.summary || "Официальный анонс соревнования по эндуро."}${extraInfo}`).trim(),
        route: normalizeEventText([race.discipline || "Эндуро", location].filter(Boolean).join(" · ")),
        requirements: classes.length > 0 ? `Классы: ${classes.join(", ")}` : "Классы уточняются в регламенте организатора.",
        schedule: normalizeEventText(statusLine) || "Уточняйте в источнике",
        cost: race.feeText || "По регламенту организатора",
        meetingPoint: `${location}${coordsText}`
      },
      reviews: prev && Array.isArray(prev.reviews) ? prev.reviews : []
    };
  }

  function mapLocalDirectoryToChannel(entry) {
    const platform = {telegram:"Telegram", vk:"VK", site:"Web"}[String(entry.platform || "").toLowerCase()];
    let url;
    try { url = new URL(entry.url); } catch { return null; }
    if (!platform || url.protocol !== "https:" || url.username || url.password || url.port) return null;
    if (platform === "Telegram" && url.hostname !== "t.me") return null;
    if (platform === "VK" && !["vk.com","vk.ru"].includes(url.hostname)) return null;
    if (platform !== "Web" && (!/^\/(?:joinchat\/)?[a-z0-9._+-]+\/?$/i.test(url.pathname) || url.search || url.hash)) return null;
    const tags = Array.isArray(entry.tags) ? entry.tags.filter(t => typeof t === "string") : [];
    const kind = ["chat","channel","group"].includes(entry.kind) ? entry.kind
      : platform === "Web" ? "site" : platform === "VK" ? "group"
      : tags.includes("Чат") ? "chat" : tags.includes("Канал") ? "channel" : "other";
    return {
      id: entry.id, platform, kind,
      title: entry.name || entry.title || "Сообщество",
      region: entry.area || "",
      description: entry.verifiedAt ? entry.description : "",
      verifiedAt: /^\d{4}-\d{2}-\d{2}$/.test(entry.verifiedAt) ? entry.verifiedAt.split("-").reverse().join(".") : "",
      tags, url: url.href
    };
  }

  function normalizeChannelUrl(url) {
    return String(url || "").trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/^vk\.ru\//,"vk.com/").replace(/\/+$/, "");
  }

  function applyLiveRacesAndLocals(racesPayload, localsPayload) {
    if (racesPayload) {
      const stamp = Date.parse(racesPayload.lastSuccessAt || racesPayload.checkedAt);
      const when = Number.isFinite(stamp) ? new Date(stamp).toLocaleString("ru-RU", {timeZone:"Europe/Moscow",dateStyle:"short",timeStyle:"short"}) + " МСК" : "";
      const warning = racesPayload.collectionStatus === "partial" ? "Обновились не все источники. "
        : racesPayload.collectionFailed || racesPayload.collectionStatus === "failed" ? "Не удалось обновить календарь. " : "";
      state.raceStatus = warning + (when ? "Последняя полная проверка: " + when : "");
      if (warning && !racesPayload.items?.length) racesPayload = null;
    }
    const existingById = new Map((DATA.events || []).map((ev) => [ev.id, ev]));
    const nextEvents = [];
    const seenEventIds = new Set();

    if (Array.isArray(racesPayload?.items)) {
      const upcoming = racesPayload.items.filter(r=>r&&r.registrationStatus!=="finished"&&
        /^\d{4}-\d{2}-\d{2}$/.test(r.startDate)&&Number.isFinite(Date.parse(r.startDate))&&new Date(r.startDate).toISOString().slice(0,10)===r.startDate);
      upcoming.forEach((race) => {
        if (!race || !race.id || seenEventIds.has(race.id)) return;
        seenEventIds.add(race.id);
        const stale = racesPayload.collectionStatus === "failed" || (racesPayload.collectionFailed && !racesPayload.collectionStatus);
        nextEvents.push(mapLiveRaceToEvent(stale ? {...race,stale:true} : race, existingById));
      });
    }

    if (Array.isArray(racesPayload?.items)) {
      // Сохраняем родные прохваты/тренировки МО и мировые турниры из data.js (никаких блог-постов и фильмов)
      BASE_EVENTS_SNAPSHOT.forEach((ev) => {
        if (
          (ev.type === "Прохват МО" || ev.type === "Тренировка МО" || ev.type === "Турнир Мир") &&
          !seenEventIds.has(ev.id)
        ) {
          seenEventIds.add(ev.id);
          nextEvents.push(existingById.get(ev.id) || ev);
        }
      });
      DATA.events.splice(0, DATA.events.length, ...nextEvents);
    }

    if (localsPayload && Array.isArray(localsPayload.directory) && localsPayload.directory.length > 0) {
      const nextChannels = [];
      const seenUrls = new Set();
      localsPayload.directory.forEach((entry) => {
        if (!entry || !entry.url) return;
        const channel = mapLocalDirectoryToChannel(entry);
        if (!channel) return;
        const key = normalizeChannelUrl(channel.url);
        if (seenUrls.has(key)) return;
        seenUrls.add(key);
        nextChannels.push(channel);
      });
      BASE_CHANNELS_SNAPSHOT.forEach((ch) => {
        const key = normalizeChannelUrl(ch.url);
        if (!seenUrls.has(key)) {
          seenUrls.add(key);
          nextChannels.push(ch);
        }
      });
      DATA.channels.splice(0, DATA.channels.length, ...nextChannels);
    }
  }

  function hydrateCachedRacesAndLocals() {
    let cachedRaces = null;
    let cachedLocals = null;
    try {
      cachedRaces = JSON.parse(window.localStorage.getItem(LIVE_RACES_CACHE_KEY) || "null");
      cachedLocals = JSON.parse(window.localStorage.getItem(LIVE_LOCALS_CACHE_KEY) || "null");
    } catch (_) {
      return;
    }
    if (cachedRaces || cachedLocals) {
      applyLiveRacesAndLocals(cachedRaces, cachedLocals);
      lastLiveRacesSignature = `${cachedRaces?.checkedAt || ""}|${cachedLocals?.checkedAt || ""}`;
    }
  }

  async function refreshRacesAndLocals() {
    if (!publishedRacesFeed && !publishedLocalsFeed) return;
    if (racesRefreshInFlight) return racesRefreshInFlight;
    racesRefreshInFlight = (async () => {
      try {
        const [racesRes, localsRes] = await Promise.allSettled([
          publishedRacesFeed ? getNewsJson(publishedRacesFeed, 7500) : Promise.resolve(null),
          publishedLocalsFeed ? getNewsJson(publishedLocalsFeed, 7500) : Promise.resolve(null)
        ]);
        const racesData = racesRes.status === "fulfilled" && racesRes.value && Array.isArray(racesRes.value.items) ? racesRes.value : null;
        const localsData = localsRes.status === "fulfilled" && localsRes.value && Array.isArray(localsRes.value.directory) ? localsRes.value : null;
        const failedEmpty = racesData && !racesData.items.length && (racesData.collectionFailed || ["partial","failed"].includes(racesData.collectionStatus));
        if (!racesData && !localsData && !publishedRacesFeed) return;

        try {
          if (racesData && !failedEmpty) window.localStorage.setItem(LIVE_RACES_CACHE_KEY, JSON.stringify(racesData));
          if (localsData?.directory.length) window.localStorage.setItem(LIVE_LOCALS_CACHE_KEY, JSON.stringify(localsData));
        } catch (_) {
          // ignore quota errors
        }

        const sig = `${racesData?.attemptedAt || racesData?.checkedAt || ""}|${racesData?.collectionStatus || ""}|${localsData?.checkedAt || ""}|${racesData?.items?.length || 0}|${localsData?.directory?.length || 0}`;
        applyLiveRacesAndLocals(racesData, localsData);
        if(racesData&&!failedEmpty)club.evaluate();
        if (!racesData && publishedRacesFeed) state.raceStatus = "Календарь не обновился. Проверьте дату у организатора.";
        if (sig !== lastLiveRacesSignature) {
          lastLiveRacesSignature = sig;
          if(globalSearchInput?.value&&globalSearchDropdown&&!globalSearchDropdown.classList.contains("hidden"))renderGlobalSearchDropdown(globalSearchInput.value);
          if(state.lkOpen)renderLkPanel();
          if (state.activeTab === "ride") refreshOpenRide();
          if (["events","home","profile","search"].includes(state.activeTab)) {
            const draftKey = el => el.id || (el.closest("[data-event-id]") ? el.closest("[data-event-id]").dataset.eventId + ":" + (el.name || el.className || el.tagName) : "");
            const drafts=[...viewRoot.querySelectorAll("textarea,input[type=text]")].map(el=>[draftKey(el),el.value,el===document.activeElement]);
            renderActiveView();
            for(const el of viewRoot.querySelectorAll("textarea,input[type=text]")){
              const key=draftKey(el);
              const draft=drafts.find(([id])=>id&&id===key);
              if(draft){el.value=draft[1];if(draft[2])el.focus({preventScroll:true});}
            }
          }
        }
      } finally {
        racesRefreshInFlight = null;
      }
    })();
    return racesRefreshInFlight;
  }

  return { hydrateCachedRacesAndLocals, refreshRacesAndLocals };
};
