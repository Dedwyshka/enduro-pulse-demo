"use strict";
window.EnduroAdminStore = (() => {
  const STORAGE_KEY = "ep_admin_store_v1";
  const ACCOUNTS_KEY = "enduro_accounts_v1";
  const OWNER_PROFILE_KEY = "ep-owner-profile";

  const KIND_META = {
    news: { plural: "Новости", singular: "Новость", route: "news", adminSection: "news" },
    events: { plural: "Прохваты и турниры", singular: "Событие", route: "events", adminSection: "events" },
    rentals: { plural: "Прокаты МО", singular: "Прокат", route: "rentals", adminSection: "rentals" },
    products: { plural: "Магазины и товары", singular: "Товар", route: "shops", adminSection: "shops" },
    forumPosts: { plural: "Форум", singular: "Пост форума", route: "forum", adminSection: "forum" },
    channels: { plural: "Каналы и источники", singular: "Источник", route: "news", adminSection: "forum" },
    comments: { plural: "Комментарии и отзывы", singular: "Комментарий", route: "news", adminSection: "comments" },
    support: { plural: "Поддержка проекта", singular: "Поддержка проекта", route: "admin", adminSection: "settings" },
    users: { plural: "Пользователи", singular: "Пользователь", route: "profile", adminSection: "settings" }
  };

  const NEWS_CATEGORIES = {
    new_bikes: "Новые байки",
    gear_parts: "Экип и запчасти",
    tournaments: "Турниры",
    ru_scene: "РФ-сцена",
    adv_tour: "Турэндуро"
  };

  const EVENT_LEVELS = {
    novice: "Новичок",
    light: "Лайт",
    hard: "Хард",
    pro: "Pro",
    adv: "Турэндуро"
  };

  const EVENT_TYPES = ["Турнир РФ", "Турнир Мир", "Прохват МО"];

  const RENTAL_CLASSES = {
    pitbike: "Питбайки",
    soft_enduro: "Софт-эндуро",
    hard_enduro: "Хард-эндуро",
    adv: "Турэндуро",
    kids: "Детская техника",
    electric: "Электро"
  };

  const SHOP_CATEGORIES = {
    equip: "Экипировка",
    parts: "Запчасти и расходники",
    tires: "Резина и муссы",
    electronics: "Электроника и свет",
    luggage: "Багаж и туризм",
    tools: "Инструмент и химия"
  };

  const SHOP_SUBCATEGORIES = {
    boots: "Мотоботы",
    helmets: "Шлемы",
    goggles: "Маски и очки",
    protection: "Защита тела и коленей",
    jerseys: "Джерси и штаны",
    gloves: "Перчатки",
    consumables: "Фильтры, цепи, звёзды",
    suspension: "Подвеска",
    brakes: "Тормоза",
    tires: "Покрышки",
    mousses: "Муссы и камеры",
    lights: "Фары и свет",
    nav: "Навигация",
    bags: "Сумки и рюкзаки",
    oils: "Масла и смазки",
    tools: "Инструмент"
  };

  const ENTITY_STATUSES = {
    published: "Опубликовано",
    draft: "Черновик",
    hidden: "Скрыто"
  };

  const REPORT_STATUSES = {
    new: { code: "new", label: "Новая", className: "is-status-new" },
    progress: { code: "progress", label: "В работе", className: "is-status-progress" },
    resolved: { code: "resolved", label: "Решена", className: "is-status-resolved" },
    dismissed: { code: "dismissed", label: "Отклонена", className: "is-status-dismissed" }
  };

  const REASON_META = {
    spam: { code: "spam", label: "Спам", pillClass: "pill-warn" },
    insult: { code: "insult", label: "Оскорбление", pillClass: "pill-bad" },
    fake: { code: "fake", label: "Фейк", pillClass: "pill-warn" },
    outdated: { code: "outdated", label: "Неактуально", pillClass: "pill-neutral" },
    rules: { code: "rules", label: "Нарушение правил", pillClass: "pill-bad" },
    scam: { code: "scam", label: "Мошенничество", pillClass: "pill-bad" }
  };

  const DECISION_LABELS = {
    hide: "Скрыто",
    hideDirect: "Скрыто",
    restore: "Восстановлено",
    restoreDirect: "Восстановлено",
    dismiss: "Отклонено",
    resolve: "Решено",
    delete: "Удалено",
    progress: "Взято в работу"
  };

  const FIELD_LABELS = {
    name: "Название",
    title: "Заголовок",
    brand: "Бренд",
    address: "Адрес",
    district: "Направление",
    location: "Локация",
    website: "Сайт",
    vk: "VK",
    telegram: "Telegram",
    priceNote: "Примечание к тарифу",
    minPrice: "Минимальная цена",
    url: "HTTPS-ссылка",
    category: "Рубрика",
    subcategory: "Подкатегория",
    region: "Регион",
    published: "Дата публикации",
    image: "Обложка / фото",
    summary: "Тезисы",
    fullText: "Полный текст",
    sources: "Источники",
    type: "Тип события",
    level: "Уровень",
    day: "День",
    month: "Месяц",
    startDate: "Дата начала",
    endDate: "Дата окончания",
    details: "Подробности",
    hasGear: "Экипировка включена",
    hasGuide: "Выезд с гидом",
    bikes: "Парк байков",
    freshUpdate: "Свежее обновление",
    variants: "Варианты и цены",
    tag: "Тег",
    text: "Текст",
    pinned: "Закреплено",
    platform: "Платформа",
    autoParse: "Автопарсинг",
    status: "Статус",
    blocked: "Блокировка публикаций"
  };

  const COLLECTIONS = ["news", "events", "rentals", "products", "forumPosts", "channels"];
  const baseSnapshots = new WeakMap();
  let memoryFallback = null;

  function clone(v) {
    if (v === null || v === undefined || typeof v !== "object") return v;
    try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
  }

  function createEmptyStore() {
    return {
      version: 1,
      overrides: { news: {}, events: {}, rentals: {}, products: {}, forumPosts: {}, channels: {} },
      created: { news: [], events: [], rentals: [], products: [], forumPosts: [], channels: [] },
      deleted: { news: [], events: [], rentals: [], products: [], forumPosts: [], channels: [] },
      publishedQueueIds: [],
      commentEdits: {},
      reports: [],
      reportMeta: {},
      decisions: [],
      hiddenEntryIds: [],
      deletedEntryIds: [],
      changeLog: [],
      settings: {
        supportUrl: "",
        featuredRentalId: "",
        defaultTheme: "",
        ownerProfile: {
          nick: "Dedwyshka",
          status: "",
          bike: "",
          city: "",
          email: "",
          phone: ""
        }
      },
      samplesSeeded: false
    };
  }

  function normalizeStore(raw) {
    const base = createEmptyStore();
    if (!raw || typeof raw !== "object") return base;
    for (const k of COLLECTIONS) {
      if (raw.overrides && raw.overrides[k] && typeof raw.overrides[k] === "object") {
        base.overrides[k] = clone(raw.overrides[k]);
      }
      if (raw.created && Array.isArray(raw.created[k])) {
        base.created[k] = clone(raw.created[k]);
      }
      if (raw.deleted && Array.isArray(raw.deleted[k])) {
        base.deleted[k] = [...new Set(raw.deleted[k].map(String))];
      }
    }
    if (Array.isArray(raw.publishedQueueIds)) base.publishedQueueIds = [...new Set(raw.publishedQueueIds.map(String))];
    if (raw.commentEdits && typeof raw.commentEdits === "object") base.commentEdits = clone(raw.commentEdits);
    if (Array.isArray(raw.reports)) base.reports = clone(raw.reports);
    if (raw.reportMeta && typeof raw.reportMeta === "object") base.reportMeta = clone(raw.reportMeta);
    if (Array.isArray(raw.decisions)) base.decisions = clone(raw.decisions);
    if (Array.isArray(raw.hiddenEntryIds)) base.hiddenEntryIds = [...new Set(raw.hiddenEntryIds.map(String))];
    if (Array.isArray(raw.deletedEntryIds)) base.deletedEntryIds = [...new Set(raw.deletedEntryIds.map(String))];
    if (Array.isArray(raw.changeLog)) base.changeLog = clone(raw.changeLog).slice(0, 120);
    if (raw.settings && typeof raw.settings === "object") {
      base.settings.supportUrl = typeof raw.settings.supportUrl === "string" ? raw.settings.supportUrl : "";
      base.settings.featuredRentalId = typeof raw.settings.featuredRentalId === "string" ? raw.settings.featuredRentalId : "";
      base.settings.defaultTheme = typeof raw.settings.defaultTheme === "string" ? raw.settings.defaultTheme : "";
      if (raw.settings.ownerProfile && typeof raw.settings.ownerProfile === "object") {
        base.settings.ownerProfile = { ...base.settings.ownerProfile, ...clone(raw.settings.ownerProfile) };
      }
    }
    base.samplesSeeded = Boolean(raw.samplesSeeded);
    return base;
  }

  function loadStore() {
    try {
      if (typeof localStorage !== "undefined" && localStorage?.getItem) {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          memoryFallback = normalizeStore(JSON.parse(raw));
          return memoryFallback;
        }
      }
    } catch {
      // Fallback to in-memory store
    }
    if (!memoryFallback) memoryFallback = createEmptyStore();
    return memoryFallback;
  }

  function saveStore(store) {
    const normalized = normalizeStore(store);
    memoryFallback = normalized;
    try {
      if (typeof localStorage !== "undefined" && localStorage?.setItem) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
      }
    } catch {
      // Ignore quota / private browsing errors
    }
    return normalized;
  }

  function mutateStore(fn) {
    const store = loadStore();
    const res = fn(store);
    saveStore(store);
    return res !== undefined ? res : store;
  }

  function resetStore() {
    const empty = createEmptyStore();
    empty.samplesSeeded = true;
    return saveStore(empty);
  }

  function isValidHttpsUrl(value) {
    if (typeof value !== "string" || !value.trim()) return false;
    try {
      const u = new URL(value.trim());
      return u.protocol === "https:" && !u.username && !u.password;
    } catch {
      return false;
    }
  }

  function formatTime(ts) {
    if (!Number.isFinite(Number(ts))) return "";
    try {
      return new Date(Number(ts)).toLocaleString("ru-RU", {
        day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
      });
    } catch {
      return "";
    }
  }

  function parseBodyText(raw) {
    if (!raw) return "";
    if (typeof raw === "object") return String(raw.text || raw.reason || "");
    try {
      const parsed = JSON.parse(raw);
      return String(parsed?.text || parsed?.reason || raw);
    } catch {
      return String(raw);
    }
  }

  function classifyReason(rawText, reasonCode) {
    if (reasonCode && Object.hasOwn(REASON_META, reasonCode)) return REASON_META[reasonCode];
    const t = String(rawText || "").toLowerCase();
    if (/мошен|развод|кидал|обман|фишинг|scam/.test(t)) return REASON_META.scam;
    if (/спам|реклам|гараж|куплю|продам|рассыл|бот|spam/.test(t)) return REASON_META.spam;
    if (/оскорб|травл|мат|хам|груб|униж|insult/.test(t)) return REASON_META.insult;
    if (/фейк|накрут|выдум|лож|недостовер|fake/.test(t)) return REASON_META.fake;
    if (/неактуал|устарел|закрыт|не работа|старые цен|outdated/.test(t)) return REASON_META.outdated;
    return REASON_META.rules;
  }

  function getDecisionLabel(code) {
    return DECISION_LABELS[code] || "Обработано";
  }

  function getStatusMeta(code) {
    return REPORT_STATUSES[code] || REPORT_STATUSES.new;
  }

  function ensureBaseSnapshot(DATA) {
    if (!DATA || typeof DATA !== "object") return null;
    if (baseSnapshots.has(DATA)) return baseSnapshots.get(DATA);
    const snap = {
      news: clone(Array.isArray(DATA.news) ? DATA.news : []),
      newsIncomingQueue: clone(Array.isArray(DATA.newsIncomingQueue) ? DATA.newsIncomingQueue : []),
      events: clone(Array.isArray(DATA.events) ? DATA.events : []),
      rentals: clone(Array.isArray(DATA.rentals) ? DATA.rentals : []),
      products: clone(Array.isArray(DATA.products) ? DATA.products : []),
      forumPosts: clone(Array.isArray(DATA.forumPosts) ? DATA.forumPosts : []),
      channels: clone(Array.isArray(DATA.channels) ? DATA.channels : [])
    };
    baseSnapshots.set(DATA, snap);
    return snap;
  }

  function syncSnapshotExternalItems(DATA) {
    const snap = ensureBaseSnapshot(DATA);
    if (!snap) return null;
    const store = loadStore();
    // Preserve any newly fetched live items (e.g., live news, catalog products, community forum posts) in snapshot
    for (const kind of COLLECTIONS) {
      const liveArr = Array.isArray(DATA[kind]) ? DATA[kind] : [];
      const createdIds = new Set((store.created[kind] || []).map((x) => x.id));
      const deletedIds = new Set(store.deleted[kind] || []);
      const snapIds = new Set(snap[kind].map((x) => x.id));
      for (const item of liveArr) {
        if (!item?.id || createdIds.has(item.id) || deletedIds.has(item.id)) continue;
        if (!snapIds.has(item.id)) {
          snap[kind].push(clone(item));
          snapIds.add(item.id);
        }
      }
    }
    return snap;
  }

  function mergeEntity(baseItem, patch, kind) {
    const merged = clone(baseItem);
    if (patch && typeof patch === "object") {
      for (const [key, val] of Object.entries(patch)) {
        if (val === undefined) continue;
        if ((key === "details" || key === "freshUpdate") && val && typeof val === "object" && !Array.isArray(val)) {
          merged[key] = { ...(merged[key] || {}), ...clone(val) };
        } else {
          merged[key] = clone(val);
        }
      }
    }
    if (!merged.status) merged.status = "published";
    if (kind === "news" && merged.category && Object.hasOwn(NEWS_CATEGORIES, merged.category)) {
      merged.categoryLabel = NEWS_CATEGORIES[merged.category];
    }
    if (kind === "events" && merged.level && Object.hasOwn(EVENT_LEVELS, merged.level)) {
      merged.levelLabel = EVENT_LEVELS[merged.level];
    }
    if (kind === "products" && merged.category && Object.hasOwn(SHOP_CATEGORIES, merged.category)) {
      merged.categoryLabel = SHOP_CATEGORIES[merged.category];
    }
    if (kind === "rentals" && Array.isArray(merged.classes)) {
      merged.classLabels = merged.classes.map((c) => RENTAL_CLASSES[c] || c);
    }
    return merged;
  }

  function getAllItems(kind, DATA) {
    if (!COLLECTIONS.includes(kind)) return [];
    const snap = syncSnapshotExternalItems(DATA);
    const store = loadStore();
    const deletedSet = new Set(store.deleted[kind] || []);
    const overrides = store.overrides[kind] || {};
    const list = [];
    const seen = new Set();

    const baseList = snap ? [...snap[kind]] : (Array.isArray(DATA?.[kind]) ? clone(DATA[kind]) : []);
    if (kind === "news" && snap && Array.isArray(snap.newsIncomingQueue)) {
      const pubIds = new Set(store.publishedQueueIds || []);
      for (const qItem of snap.newsIncomingQueue) {
        if (pubIds.has(qItem.id) && !baseList.some((x) => x.id === qItem.id)) {
          baseList.unshift(clone(qItem));
        }
      }
    }

    for (const item of store.created[kind] || []) {
      if (!item?.id || deletedSet.has(item.id) || seen.has(item.id)) continue;
      seen.add(item.id);
      list.push(mergeEntity(item, overrides[item.id], kind));
    }

    for (const item of baseList) {
      if (!item?.id || deletedSet.has(item.id) || seen.has(item.id)) continue;
      seen.add(item.id);
      list.push(mergeEntity(item, overrides[item.id], kind));
    }
    return list;
  }

  function getQueueItems(DATA) {
    const snap = ensureBaseSnapshot(DATA);
    const store = loadStore();
    const pubIds = new Set(store.publishedQueueIds || []);
    const delIds = new Set(store.deleted.news || []);
    const queue = snap?.newsIncomingQueue || (Array.isArray(DATA?.newsIncomingQueue) ? DATA.newsIncomingQueue : []);
    return queue.filter((q) => q?.id && !pubIds.has(q.id) && !delIds.has(q.id)).map(clone);
  }

  function getItemTitle(kind, item) {
    if (!item) return "";
    if (kind === "forumPosts") {
      const txt = String(item.text || item.title || "").trim();
      return txt ? (txt.length > 72 ? txt.slice(0, 72) + "…" : txt) : "Пост на форуме";
    }
    return String(item.name || item.title || "").trim();
  }

  function getItemSubtitle(kind, item) {
    if (!item) return "";
    if (kind === "rentals") return [item.district, item.priceNote].filter(Boolean).join(" · ");
    if (kind === "products") return [item.brand, item.categoryLabel || SHOP_CATEGORIES[item.category]].filter(Boolean).join(" · ");
    if (kind === "news") return [item.categoryLabel || NEWS_CATEGORIES[item.category], item.region, item.published].filter(Boolean).join(" · ");
    if (kind === "events") return [item.type, item.location, item.day && item.month ? `${item.day} ${item.month}` : item.startDate].filter(Boolean).join(" · ");
    if (kind === "forumPosts") return [item.tag, item.author ? `Автор: ${item.author}` : ""].filter(Boolean).join(" · ");
    if (kind === "channels") return [item.platform, item.region].filter(Boolean).join(" · ");
    return "";
  }

  function getItemHash(kind, id) {
    if (!id) return "#/home";
    const enc = encodeURIComponent(id);
    if (kind === "rentals") return `#/rentals/${enc}`;
    if (kind === "products") return `#/shops/item/${enc}`;
    if (kind === "news") return `#/news/${enc}`;
    if (kind === "events") return `#/events/${enc}`;
    if (kind === "forumPosts") return `#/forum/${enc}`;
    if (kind === "channels") return "#/news";
    if (kind === "users") return `#/profile/${enc}`;
    return "#/home";
  }

  function findItemInAnySource(kind, id, DATA) {
    if (!id) return null;
    const all = getAllItems(kind, DATA);
    const hit = all.find((x) => x.id === id);
    if (hit) return hit;
    const snap = baseSnapshots.get(DATA);
    const snapHit = snap?.[kind]?.find((x) => x.id === id);
    if (snapHit) return snapHit;
    const liveHit = Array.isArray(DATA?.[kind]) ? DATA[kind].find((x) => x.id === id) : null;
    if (liveHit) return liveHit;
    const store = loadStore();
    return (store.created[kind] || []).find((x) => x.id === id) || null;
  }

  function resolveEntity(kind, id, DATA) {
    const cleanKind = kind === "forum" ? "forumPosts" : (kind === "shops" ? "products" : kind);
    const meta = KIND_META[cleanKind] || { plural: "Раздел", singular: "Запись", route: "home", adminSection: "overview" };
    if (cleanKind === "support") {
      return {
        found: true,
        kind: "support",
        kindLabel: "Поддержка проекта",
        id: id || "footer",
        title: "Блок поддержки проекта (футер)",
        subtitle: "Ссылка в подвале сайта",
        hash: "#/admin/settings",
        adminSection: "settings",
        image: "",
        status: "published",
        entity: null
      };
    }
    if (cleanKind === "users") {
      return {
        found: true,
        kind: "users",
        kindLabel: "Пользователь",
        id: String(id || ""),
        title: id ? `Профиль «${id}»` : "Пользователь",
        subtitle: "Участник сообщества",
        hash: id ? `#/profile/${encodeURIComponent(id)}` : "#/admin/settings",
        adminSection: "settings",
        image: "",
        status: "published",
        entity: null
      };
    }
    const entity = findItemInAnySource(cleanKind, id, DATA);
    if (!entity) {
      return {
        found: false,
        kind: cleanKind,
        kindLabel: meta.singular,
        id: String(id || ""),
        title: "Материал удалён (архивная запись)",
        subtitle: meta.plural,
        hash: `#/${meta.route}`,
        adminSection: meta.adminSection,
        image: "",
        status: "hidden",
        entity: null
      };
    }
    const title = getItemTitle(cleanKind, entity) || `${meta.singular} без названия`;
    return {
      found: true,
      kind: cleanKind,
      kindLabel: meta.singular,
      id: entity.id,
      title,
      subtitle: getItemSubtitle(cleanKind, entity),
      hash: getItemHash(cleanKind, entity.id),
      adminSection: meta.adminSection,
      image: entity.image || (Array.isArray(entity.images) ? entity.images[0] : "") || "",
      status: entity.status || "published",
      entity
    };
  }

  function parseTargetDescriptor(row, DATA) {
    const target = String(row?.target || "");
    const parts = target.split(":");
    const prefix = parts[0] || "";
    const ctxKind = row?.context?.kind || "";

    // review:<rentals|products|events>:<entityId>:<revId>
    if (prefix === "review" || ["rentals", "products", "events"].includes(ctxKind)) {
      const subKind = prefix === "review" ? parts[1] : ctxKind;
      const entityId = prefix === "review" ? parts[2] : (row?.context?.target || "");
      const reviewId = prefix === "review" ? parts.slice(3).join(":") : (row?.context?.id || "");
      const resolved = resolveEntity(subKind, entityId, DATA);
      const map = {
        rentals: { typeCode: "review_rental", typeLabel: "Жалоба на отзыв о прокате", sectionLabel: "Прокаты МО", titlePrefix: "Отзыв о прокате" },
        products: { typeCode: "review_product", typeLabel: "Жалоба на отзыв о товаре", sectionLabel: "Магазины", titlePrefix: "Отзыв о товаре" },
        events: { typeCode: "review_event", typeLabel: "Жалоба на отзыв о событии", sectionLabel: "Прохваты и турниры", titlePrefix: "Отзыв о событии" }
      }[subKind] || { typeCode: "other", typeLabel: "Жалоба на отзыв", sectionLabel: "Отзывы", titlePrefix: "Отзыв" };

      const title = resolved.found
        ? `${map.titlePrefix} «${resolved.title}»`
        : `${map.titlePrefix} (архивная запись)`;
      return {
        ...map,
        title,
        entityKind: subKind,
        entityId,
        entryId: row?.context?.id || reviewId || target,
        openHash: resolved.hash,
        editSection: resolved.adminSection,
        editId: entityId
      };
    }

    // comment:<newsId>:<commentId>
    if (prefix === "comment" || ctxKind === "comment") {
      const newsId = prefix === "comment" ? parts[1] : (row?.context?.target || "");
      const commentId = prefix === "comment" ? parts.slice(2).join(":") : (row?.context?.id || "");
      const resolved = resolveEntity("news", newsId, DATA);
      const title = resolved.found
        ? `Комментарий к новости «${resolved.title}»`
        : "Комментарий к новости (материал удалён)";
      return {
        typeCode: "comment",
        typeLabel: "Жалоба на комментарий",
        sectionLabel: "Новости",
        title,
        entityKind: "news",
        entityId: newsId,
        entryId: row?.context?.id || commentId || target,
        openHash: resolved.hash,
        editSection: "news",
        editId: newsId
      };
    }

    // freply:<postId>:<replyId>
    if (prefix === "freply" || ctxKind === "reply") {
      const postId = prefix === "freply" ? parts[1] : (row?.context?.target || "");
      const replyId = prefix === "freply" ? parts.slice(2).join(":") : (row?.context?.id || "");
      const resolved = resolveEntity("forumPosts", postId, DATA);
      const title = resolved.found
        ? `Ответ в теме «${resolved.title}»`
        : "Ответ в теме форума";
      return {
        typeCode: "reply",
        typeLabel: "Жалоба на ответ в форуме",
        sectionLabel: "Форум",
        title,
        entityKind: "forumPosts",
        entityId: postId,
        entryId: row?.context?.id || replyId || target,
        openHash: resolved.hash,
        editSection: "forum",
        editId: postId
      };
    }

    // forum:<postId>
    if (prefix === "forum" || ctxKind === "post") {
      const postId = prefix === "forum" ? parts.slice(1).join(":") : (row?.context?.id || "");
      const resolved = resolveEntity("forumPosts", postId, DATA);
      const snippet = row?.context?.text ? String(row.context.text).trim().slice(0, 64) : "";
      const title = resolved.found
        ? `Пост форума «${resolved.title}»`
        : (snippet ? `Пост форума «${snippet}${row.context.text.length > 64 ? "…" : ""}»` : "Пост на форуме (архивная запись)");
      return {
        typeCode: "post",
        typeLabel: "Жалоба на пост форума",
        sectionLabel: "Форум",
        title,
        entityKind: "forumPosts",
        entityId: postId,
        entryId: row?.context?.id || postId || target,
        openHash: resolved.hash,
        editSection: "forum",
        editId: postId
      };
    }

    // Direct entity reports: rental:<id>, event:<id>, news:<id>, product:<id>
    const directMap = {
      rental: { kind: "rentals", typeCode: "rental", typeLabel: "Жалоба на прокат", sectionLabel: "Прокаты МО", prefix: "Прокат" },
      rentals: { kind: "rentals", typeCode: "rental", typeLabel: "Жалоба на прокат", sectionLabel: "Прокаты МО", prefix: "Прокат" },
      event: { kind: "events", typeCode: "event", typeLabel: "Жалоба на событие", sectionLabel: "Прохваты и турниры", prefix: "Событие" },
      events: { kind: "events", typeCode: "event", typeLabel: "Жалоба на событие", sectionLabel: "Прохваты и турниры", prefix: "Событие" },
      news: { kind: "news", typeCode: "news", typeLabel: "Жалоба на новость", sectionLabel: "Новости", prefix: "Новость" },
      product: { kind: "products", typeCode: "product", typeLabel: "Жалоба на товар", sectionLabel: "Магазины", prefix: "Товар" },
      products: { kind: "products", typeCode: "product", typeLabel: "Жалоба на товар", sectionLabel: "Магазины", prefix: "Товар" }
    };
    if (Object.hasOwn(directMap, prefix)) {
      const dm = directMap[prefix];
      const entityId = parts.slice(1).join(":");
      const resolved = resolveEntity(dm.kind, entityId, DATA);
      return {
        typeCode: dm.typeCode,
        typeLabel: dm.typeLabel,
        sectionLabel: dm.sectionLabel,
        title: resolved.found ? `${dm.prefix} «${resolved.title}»` : `${dm.prefix} (удалён)`,
        entityKind: dm.kind,
        entityId,
        entryId: row?.context?.id || entityId || target,
        openHash: resolved.hash,
        editSection: resolved.adminSection,
        editId: entityId
      };
    }

    return {
      typeCode: "other",
      typeLabel: "Жалоба на материал",
      sectionLabel: "Сайт",
      title: row?.title || "Материал на сайте",
      entityKind: null,
      entityId: "",
      entryId: row?.context?.id || row?.id || "",
      openHash: "#/home",
      editSection: "overview",
      editId: ""
    };
  }

  function formatReport(row, DATA, index = 0) {
    const store = loadStore();
    const metaOverride = (row?.id && store.reportMeta[row.id]) || {};
    const desc = parseTargetDescriptor(row, DATA);
    const complaintText = parseBodyText(row?.body || row?.complaintText || "");
    const reason = classifyReason(complaintText, metaOverride.reasonCode || row?.reasonCode);

    const hiddenBy = metaOverride.hiddenBy !== undefined ? metaOverride.hiddenBy : row?.context?.hiddenBy;
    const isHidden = Boolean(hiddenBy) || (desc.entryId && store.hiddenEntryIds.includes(desc.entryId));
    const isDeleted = Boolean(metaOverride.deleted) || (desc.entryId && store.deletedEntryIds.includes(desc.entryId));

    let statusCode = metaOverride.status || row?.status;
    if (!statusCode) {
      statusCode = isHidden ? "resolved" : "new";
    }
    const status = getStatusMeta(statusCode);

    let quote = row?.context?.text ? String(row.context.text).trim() : "";
    if (!quote && desc.typeCode === "comment" && desc.entityId) {
      const newsItem = findItemInAnySource("news", desc.entityId, DATA);
      const c = newsItem?.comments?.find((x) => x.id === desc.entryId);
      if (c?.text) quote = c.text;
    }
    if (!quote && desc.typeCode.startsWith("review_") && desc.entityId) {
      const ent = findItemInAnySource(desc.entityKind, desc.entityId, DATA);
      const r = ent?.reviews?.find((x, idx) => String(x.id ?? idx) === String(desc.entryId));
      if (r?.text) quote = r.text;
    }
    if (!quote && desc.typeCode === "post" && desc.entityId) {
      const post = findItemInAnySource("forumPosts", desc.entityId, DATA);
      if (post?.text) quote = post.text;
    }
    if (!quote) quote = isDeleted ? "Контент удалён модератором" : "Текст материала недоступен";

    return {
      id: String(row?.id || `rep-${index + 1}`),
      displayIndex: `#${index + 1}`,
      typeCode: desc.typeCode,
      typeLabel: desc.typeLabel,
      sectionLabel: desc.sectionLabel,
      title: desc.title,
      entityKind: desc.entityKind,
      entityId: desc.entityId,
      entryId: desc.entryId,
      openHash: desc.openHash,
      editSection: desc.editSection,
      editId: desc.editId,
      quote: quote.slice(0, 320),
      complaintText: complaintText || "Причина не указана заявителем",
      author: row?.context?.author || row?.contentAuthor || "Автор не указан",
      reporter: row?.author || "Участник клуба",
      reason,
      status,
      isHidden: Boolean(isHidden),
      isDeleted: Boolean(isDeleted),
      note: typeof metaOverride.note === "string" ? metaOverride.note : (row?.note || ""),
      created: Number(row?.created) || Date.now(),
      createdLabel: formatTime(row?.created || Date.now()),
      source: row?.source || "server",
      raw: row
    };
  }

  function formatDecision(d, DATA, reportsIndex = []) {
    const label = getDecisionLabel(d.decision);
    let title = d.title || "";
    if (!title && d.target) {
      title = parseTargetDescriptor({ target: d.target }, DATA).title;
    }
    if (!title && (d.report || d.reportId)) {
      const matched = reportsIndex.find((r) => r.id === (d.report || d.reportId));
      if (matched) title = matched.title;
    }
    if (!title && d.entry) {
      // Try finding entry across forum/news/reviews
      const post = findItemInAnySource("forumPosts", d.entry, DATA);
      if (post) title = `Пост форума «${getItemTitle("forumPosts", post)}»`;
      else title = "Материал сообщества";
    }
    if (!title) title = "Обращение в модерацию";
    return {
      id: d.id || `${d.report || d.entry || "dec"}-${d.created || 0}`,
      decision: d.decision,
      decisionLabel: label,
      title,
      reason: d.reason || "Без комментария",
      moderator: d.moderator || "Dedwyshka",
      created: Number(d.created) || Date.now(),
      createdLabel: formatTime(d.created || Date.now())
    };
  }

  function ensureSampleReports(DATA) {
    const store = loadStore();
    if (store.samplesSeeded || store.reports.length > 0) return store.reports;
    const now = Date.now();
    const rental1 = DATA?.rentals?.[0];
    const news1 = DATA?.news?.[0];
    const prod1 = DATA?.products?.[0];
    const comment1 = news1?.comments?.[0];

    const samples = [];
    if (rental1) {
      samples.push({
        id: "local-rep-1",
        target: `review:rentals:${rental1.id}:demo-rev-1`,
        author: "Alex_EXC",
        body: JSON.stringify({ text: "Реклама стороннего Telegram-канала и накрученный отзыв со ссылками" }),
        created: now - 35 * 60 * 1000,
        status: "new",
        reasonCode: "spam",
        note: "",
        source: "sample",
        context: {
          id: "demo-rev-1",
          kind: "rentals",
          target: rental1.id,
          author: "PromoBot_99",
          text: "Скидки на запчасти только в нашем канале, переходите по ссылке в профиле!"
        }
      });
    }
    if (news1) {
      samples.push({
        id: "local-rep-2",
        target: `comment:${news1.id}:${comment1?.id || "c101"}`,
        author: "KtmRider_MO",
        body: JSON.stringify({ text: "Переход на личности и грубое оскорбление участников обсуждения" }),
        created: now - 2 * 60 * 60 * 1000,
        status: "new",
        reasonCode: "insult",
        note: "",
        source: "sample",
        context: {
          id: comment1?.id || "c101",
          kind: "comment",
          target: news1.id,
          author: comment1?.author || "Димон_300",
          text: comment1?.text || "Если реально низы поправили на TBI без сторонней прошивки — это огромный плюс для леса."
        }
      });
    }
    if (prod1) {
      samples.push({
        id: "local-rep-3",
        target: `review:products:${prod1.id}:demo-rev-2`,
        author: "MotoTrail_77",
        body: JSON.stringify({ text: "Неактуальная информация о цене и наличии в магазине, модель уже обновилась" }),
        created: now - 6 * 60 * 60 * 1000,
        status: "progress",
        reasonCode: "outdated",
        note: "Проверяем актуальный прайс у дилера",
        source: "sample",
        context: {
          id: "demo-rev-2",
          kind: "products",
          target: prod1.id,
          author: "OldPriceUser",
          text: "Видел эти боты за 15 000 ₽ на рынке в прошлом году, тут завышено."
        }
      });
    }

    mutateStore((s) => {
      s.reports = samples;
      s.samplesSeeded = true;
    });
    return loadStore().reports;
  }

  function addReport({ target, reason, details, text, author = "Dedwyshka", reasonCode, context }, DATA) {
    const id = `local-rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const bodyText = String(text || [reason, details].filter(Boolean).join(" — ") || "").trim();
    const row = {
      id,
      target: String(target || ""),
      author: String(author || "Участник клуба"),
      body: JSON.stringify({ text: bodyText }),
      created: Date.now(),
      status: "new",
      reasonCode: reasonCode || classifyReason(bodyText || reason).code,
      note: "",
      source: "local",
      context: context || null
    };
    mutateStore((s) => {
      s.reports.unshift(row);
      s.samplesSeeded = true;
    });
    return formatReport(row, DATA, 0);
  }

  function getOpenReportsCount(DATA) {
    const store = loadStore();
    if (DATA && store.reports.length === 0 && !store.samplesSeeded) {
      ensureSampleReports(DATA);
    }
    const fresh = loadStore();
    let count = 0;
    for (const r of fresh.reports || []) {
      const meta = fresh.reportMeta[r.id] || {};
      const st = meta.status || r.status || (r.context?.hiddenBy ? "resolved" : "new");
      if (st === "new" || st === "progress") count += 1;
    }
    return count;
  }

  function getMergedReports(serverReports = [], DATA, { seedIfEmpty = false } = {}) {
    const store = loadStore();
    if (seedIfEmpty && (!Array.isArray(serverReports) || serverReports.length === 0) && store.reports.length === 0 && !store.samplesSeeded) {
      ensureSampleReports(DATA);
    }
    const fresh = loadStore();
    const byId = new Map();
    for (const r of Array.isArray(serverReports) ? serverReports : []) {
      if (r?.id) byId.set(r.id, { ...r, source: "server" });
    }
    for (const r of fresh.reports || []) {
      if (r?.id && !byId.has(r.id)) byId.set(r.id, r);
    }
    const sorted = [...byId.values()].sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0));
    return sorted.map((row, idx) => formatReport(row, DATA, idx));
  }

  function getMergedDecisions(serverDecisions = [], DATA, formattedReports = []) {
    const store = loadStore();
    const combined = [
      ...(store.decisions || []),
      ...(Array.isArray(serverDecisions) ? serverDecisions : [])
    ];
    const seen = new Set();
    const unique = [];
    for (const d of combined) {
      const key = d.id || `${d.report || d.reportId || ""}:${d.entry || d.entryId || ""}:${d.decision}:${d.created}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(formatDecision(d, DATA, formattedReports));
    }
    return unique.sort((a, b) => b.created - a.created).slice(0, 80);
  }

  function updateReportState(reportId, patch, { decision, reason, moderator = "Dedwyshka", entryId, title, target } = {}) {
    return mutateStore((s) => {
      const local = s.reports.find((r) => r.id === reportId);
      if (local) {
        Object.assign(local, patch);
        if (patch.hiddenBy !== undefined && local.context) {
          local.context.hiddenBy = patch.hiddenBy;
        }
      }
      s.reportMeta[reportId] = { ...(s.reportMeta[reportId] || {}), ...patch, updatedAt: Date.now() };
      if (entryId) {
        if (decision === "hide" || decision === "hideDirect") {
          if (!s.hiddenEntryIds.includes(entryId)) s.hiddenEntryIds.push(entryId);
        } else if (decision === "restore" || decision === "restoreDirect") {
          s.hiddenEntryIds = s.hiddenEntryIds.filter((x) => x !== entryId);
          s.deletedEntryIds = s.deletedEntryIds.filter((x) => x !== entryId);
        } else if (decision === "delete") {
          if (!s.deletedEntryIds.includes(entryId)) s.deletedEntryIds.push(entryId);
        }
      }
      if (decision) {
        s.decisions.unshift({
          id: `dec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          reportId,
          target: target || local?.target || "",
          entry: entryId || "",
          decision,
          reason: reason || getDecisionLabel(decision),
          moderator,
          title: title || "",
          created: Date.now()
        });
        s.decisions = s.decisions.slice(0, 100);
      }
    });
  }

  function undoDeleteEntry(entryId, reportId) {
    return mutateStore((s) => {
      s.deletedEntryIds = s.deletedEntryIds.filter((x) => x !== entryId);
      if (reportId && s.reportMeta[reportId]) {
        s.reportMeta[reportId].deleted = false;
        s.reportMeta[reportId].status = "progress";
      }
    });
  }

  function recordChange({ kind, target, title, field = "record", beforeValue, afterValue, snapshotBefore, snapshotAfter, author = "Dedwyshka" }) {
    return mutateStore((s) => {
      s.changeLog.unshift({
        id: `chg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind,
        target,
        title: title || target,
        field,
        beforeValue: beforeValue ?? null,
        afterValue: afterValue ?? null,
        snapshotBefore: snapshotBefore !== undefined ? clone(snapshotBefore) : undefined,
        snapshotAfter: snapshotAfter !== undefined ? clone(snapshotAfter) : undefined,
        author,
        created: Date.now()
      });
      s.changeLog = s.changeLog.slice(0, 120);
    });
  }

  function saveEntity(kind, itemData, DATA, author = "Dedwyshka") {
    if (!COLLECTIONS.includes(kind)) return null;
    ensureBaseSnapshot(DATA);
    const store = loadStore();
    const existing = itemData.id ? findItemInAnySource(kind, itemData.id, DATA) : null;
    const isNew = !existing;
    const prefix = { news: "n", events: "e", rentals: "r", products: "p", forumPosts: "fp", channels: "ch" }[kind] || "item";
    const id = itemData.id || `${prefix}-adm-${Date.now().toString(36)}`;
    const clean = clone(itemData);
    clean.id = id;
    if (!clean.status) clean.status = "published";

    const beforeSnap = existing ? clone(existing) : null;
    mutateStore((s) => {
      if (isNew) {
        s.created[kind].unshift(clean);
      } else {
        const createdIdx = s.created[kind].findIndex((x) => x.id === id);
        if (createdIdx >= 0) {
          s.created[kind][createdIdx] = mergeEntity(s.created[kind][createdIdx], clean, kind);
        } else {
          s.overrides[kind][id] = { ...(s.overrides[kind][id] || {}), ...clean };
        }
      }
      s.deleted[kind] = s.deleted[kind].filter((x) => x !== id);
    });

    const saved = findItemInAnySource(kind, id, DATA) || clean;
    const title = getItemTitle(kind, saved) || KIND_META[kind]?.singular || "Запись";
    recordChange({
      kind,
      target: id,
      title,
      field: isNew ? "create" : "update",
      beforeValue: isNew ? "новая запись" : getItemTitle(kind, beforeSnap),
      afterValue: title,
      snapshotBefore: beforeSnap,
      snapshotAfter: saved,
      author
    });
    return saved;
  }

  function duplicateEntity(kind, id, DATA, author = "Dedwyshka") {
    const existing = findItemInAnySource(kind, id, DATA);
    if (!existing) return null;
    const copy = clone(existing);
    delete copy.id;
    if (copy.title) copy.title = `${copy.title} (копия)`;
    else if (copy.name) copy.name = `${copy.name} (копия)`;
    else if (copy.text) copy.text = `${copy.text} (копия)`;
    copy.status = "draft";
    return saveEntity(kind, copy, DATA, author);
  }

  function setEntityStatus(kind, id, status, DATA, author = "Dedwyshka") {
    if (!COLLECTIONS.includes(kind) || !Object.hasOwn(ENTITY_STATUSES, status)) return null;
    const existing = findItemInAnySource(kind, id, DATA);
    if (!existing) return null;
    const prevStatus = existing.status || "published";
    mutateStore((s) => {
      const createdIdx = s.created[kind].findIndex((x) => x.id === id);
      if (createdIdx >= 0) {
        s.created[kind][createdIdx].status = status;
      } else {
        s.overrides[kind][id] = { ...(s.overrides[kind][id] || {}), status };
      }
    });
    recordChange({
      kind,
      target: id,
      title: getItemTitle(kind, existing),
      field: "status",
      beforeValue: ENTITY_STATUSES[prevStatus] || prevStatus,
      afterValue: ENTITY_STATUSES[status] || status,
      snapshotBefore: { status: prevStatus },
      snapshotAfter: { status },
      author
    });
    return findItemInAnySource(kind, id, DATA);
  }

  function deleteEntity(kind, id, DATA, author = "Dedwyshka") {
    if (!COLLECTIONS.includes(kind)) return null;
    const existing = findItemInAnySource(kind, id, DATA);
    if (!existing) return null;
    mutateStore((s) => {
      if (!s.deleted[kind].includes(id)) s.deleted[kind].push(id);
    });
    recordChange({
      kind,
      target: id,
      title: getItemTitle(kind, existing),
      field: "delete",
      beforeValue: "активна",
      afterValue: "удалена",
      snapshotBefore: existing,
      snapshotAfter: null,
      author
    });
    return { kind, id, title: getItemTitle(kind, existing) };
  }

  function restoreDeletedEntity(kind, id) {
    if (!COLLECTIONS.includes(kind)) return;
    mutateStore((s) => {
      s.deleted[kind] = s.deleted[kind].filter((x) => x !== id);
    });
  }

  function publishFromQueue(queueId, DATA, author = "Dedwyshka") {
    const snap = ensureBaseSnapshot(DATA);
    const qItem = (snap?.newsIncomingQueue || []).find((x) => x.id === queueId);
    if (!qItem) return null;
    mutateStore((s) => {
      if (!s.publishedQueueIds.includes(queueId)) s.publishedQueueIds.push(queueId);
      s.deleted.news = s.deleted.news.filter((x) => x !== queueId);
    });
    recordChange({
      kind: "news",
      target: queueId,
      title: qItem.title,
      field: "publish_queue",
      beforeValue: "очередь",
      afterValue: "опубликовано",
      author
    });
    return qItem;
  }

  function undoChange(changeId, DATA) {
    const store = loadStore();
    const chg = store.changeLog.find((c) => c.id === changeId);
    if (!chg) return false;
    mutateStore((s) => {
      if (COLLECTIONS.includes(chg.kind)) {
        if (chg.field === "delete") {
          s.deleted[chg.kind] = s.deleted[chg.kind].filter((x) => x !== chg.target);
        } else if (chg.field === "create") {
          s.created[chg.kind] = s.created[chg.kind].filter((x) => x.id !== chg.target);
        } else if (chg.snapshotBefore) {
          const idx = s.created[chg.kind].findIndex((x) => x.id === chg.target);
          if (idx >= 0) {
            s.created[chg.kind][idx] = mergeEntity(s.created[chg.kind][idx], chg.snapshotBefore, chg.kind);
          } else {
            s.overrides[chg.kind][chg.target] = { ...(s.overrides[chg.kind][chg.target] || {}), ...chg.snapshotBefore };
          }
        }
      } else if (chg.kind === "support") {
        s.settings.supportUrl = typeof chg.beforeValue === "string" && isValidHttpsUrl(chg.beforeValue) ? chg.beforeValue : "";
      }
      s.changeLog = s.changeLog.filter((c) => c.id !== changeId);
    });
    if (DATA) applyToData(DATA);
    return true;
  }

  function getAllCommentsAndReviews(DATA) {
    const snap = syncSnapshotExternalItems(DATA);
    const store = loadStore();
    const out = [];

    // 1. News comments
    for (const n of getAllItems("news", DATA)) {
      const snapNews = snap?.news?.find((x) => x.id === n.id);
      const baseComments = snapNews?.comments || n.comments || [];
      for (const c of baseComments) {
        const key = `comment:${n.id}:${c.id}`;
        const edit = store.commentEdits[key] || {};
        if (edit.deleted || store.deletedEntryIds.includes(c.id)) continue;
        const hidden = edit.status === "hidden" || store.hiddenEntryIds.includes(c.id);
        out.push({
          key,
          entryId: c.id,
          section: "news",
          sectionLabel: "Новости",
          typeLabel: "Комментарий к новости",
          parentId: n.id,
          parentTitle: n.title,
          openHash: `#/news/${encodeURIComponent(n.id)}`,
          author: c.author || "Участник",
          time: c.time || "",
          text: typeof edit.text === "string" ? edit.text : (c.text || ""),
          rating: null,
          status: hidden ? "hidden" : "published"
        });
      }
    }

    // 2. Forum replies
    for (const p of getAllItems("forumPosts", DATA)) {
      const snapPost = snap?.forumPosts?.find((x) => x.id === p.id);
      const baseReplies = snapPost?.replies || p.replies || [];
      for (const r of baseReplies) {
        const key = `freply:${p.id}:${r.id}`;
        const edit = store.commentEdits[key] || {};
        if (edit.deleted || store.deletedEntryIds.includes(r.id)) continue;
        const hidden = edit.status === "hidden" || store.hiddenEntryIds.includes(r.id);
        out.push({
          key,
          entryId: r.id,
          section: "forum",
          sectionLabel: "Форум",
          typeLabel: "Ответ в форуме",
          parentId: p.id,
          parentTitle: getItemTitle("forumPosts", p),
          openHash: `#/forum/${encodeURIComponent(p.id)}`,
          author: r.author || "Участник",
          time: r.time || "",
          text: typeof edit.text === "string" ? edit.text : (r.text || ""),
          rating: null,
          status: hidden ? "hidden" : "published"
        });
      }
    }

    // 3. Reviews (rentals, events, products)
    const revConfigs = [
      { kind: "rentals", section: "rentals", sectionLabel: "Прокаты МО", typeLabel: "Отзыв о прокате" },
      { kind: "events", section: "events", sectionLabel: "Прохваты и турниры", typeLabel: "Отзыв о событии" },
      { kind: "products", section: "shops", sectionLabel: "Магазины", typeLabel: "Отзыв о товаре" }
    ];
    for (const cfg of revConfigs) {
      for (const ent of getAllItems(cfg.kind, DATA)) {
        const snapEnt = snap?.[cfg.kind]?.find((x) => x.id === ent.id);
        const baseRevs = snapEnt?.reviews || ent.reviews || [];
        baseRevs.forEach((rv, idx) => {
          const rvId = String(rv.id || `idx-${idx}`);
          const key = `review:${cfg.kind}:${ent.id}:${rvId}`;
          const edit = store.commentEdits[key] || {};
          if (edit.deleted || (rv.id && store.deletedEntryIds.includes(rv.id))) return;
          const hidden = edit.status === "hidden" || (rv.id && store.hiddenEntryIds.includes(rv.id));
          out.push({
            key,
            entryId: rv.id || rvId,
            section: cfg.section,
            sectionLabel: cfg.sectionLabel,
            typeLabel: cfg.typeLabel,
            parentId: ent.id,
            parentTitle: getItemTitle(cfg.kind, ent),
            openHash: getItemHash(cfg.kind, ent.id),
            author: rv.author || "Участник",
            time: rv.time || "",
            text: typeof edit.text === "string" ? edit.text : (rv.text || ""),
            rating: Number.isFinite(Number(rv.rating)) ? Number(rv.rating) : null,
            status: hidden ? "hidden" : "published"
          });
        });
      }
    }
    return out;
  }

  function updateCommentItem(key, patch, entryId) {
    return mutateStore((s) => {
      s.commentEdits[key] = { ...(s.commentEdits[key] || {}), ...patch, updatedAt: Date.now() };
      if (entryId) {
        if (patch.status === "hidden") {
          if (!s.hiddenEntryIds.includes(entryId)) s.hiddenEntryIds.push(entryId);
        } else if (patch.status === "published") {
          s.hiddenEntryIds = s.hiddenEntryIds.filter((x) => x !== entryId);
        }
        if (patch.deleted === true) {
          if (!s.deletedEntryIds.includes(entryId)) s.deletedEntryIds.push(entryId);
        } else if (patch.deleted === false) {
          s.deletedEntryIds = s.deletedEntryIds.filter((x) => x !== entryId);
        }
      }
    });
  }

  function saveSettings(partialSettings, DATA, state) {
    mutateStore((s) => {
      if (partialSettings.supportUrl !== undefined) {
        s.settings.supportUrl = String(partialSettings.supportUrl || "").trim();
      }
      if (partialSettings.featuredRentalId !== undefined) {
        s.settings.featuredRentalId = String(partialSettings.featuredRentalId || "").trim();
      }
      if (partialSettings.defaultTheme !== undefined) {
        s.settings.defaultTheme = String(partialSettings.defaultTheme || "").trim();
      }
      if (partialSettings.ownerProfile && typeof partialSettings.ownerProfile === "object") {
        s.settings.ownerProfile = { ...s.settings.ownerProfile, ...clone(partialSettings.ownerProfile) };
      }
    });
    const store = loadStore();
    // Sync ownerProfile into local accounts storage so ЛК reflects edits immediately
    if (partialSettings.ownerProfile) {
      syncOwnerProfileStorage(store.settings.ownerProfile, DATA, state);
    }
    if (DATA) applyToData(DATA, state);
    return store.settings;
  }

  function syncOwnerProfileStorage(profilePatch, DATA, state) {
    const nick = profilePatch.nick || state?.session?.nick || "Dedwyshka";
    if (DATA?.users) {
      DATA.users[nick] = { ...(DATA.users[nick] || { nick }), ...profilePatch, nick };
    }
    try {
      if (typeof localStorage !== "undefined" && localStorage?.getItem) {
        const rawAcc = localStorage.getItem(ACCOUNTS_KEY);
        const accounts = rawAcc ? JSON.parse(rawAcc) : [];
        if (Array.isArray(accounts)) {
          const idx = accounts.findIndex((a) => a?.nick === nick);
          const next = { ...(idx >= 0 ? accounts[idx] : { nick }), ...profilePatch, nick };
          if (idx >= 0) accounts[idx] = next;
          else accounts.push(next);
          localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
        }
        const rawOwner = localStorage.getItem(OWNER_PROFILE_KEY);
        const ownerObj = rawOwner ? JSON.parse(rawOwner) : {};
        localStorage.setItem(OWNER_PROFILE_KEY, JSON.stringify({ ...ownerObj, ...profilePatch, nick }));
      }
    } catch {
      // Ignore storage errors
    }
  }

  function exportJson() {
    return JSON.stringify(loadStore(), null, 2);
  }

  function importJson(jsonString, DATA, state) {
    const parsed = JSON.parse(jsonString);
    if (!parsed || typeof parsed !== "object") throw new Error("Некорректный формат резервной копии");
    const saved = saveStore(parsed);
    if (DATA) applyToData(DATA, state);
    return saved;
  }

  function applyToData(DATA, state) {
    if (!DATA || typeof DATA !== "object") return;
    const snap = syncSnapshotExternalItems(DATA);
    const store = loadStore();

    // 1. Rebuild public collections (only published items visible on public pages)
    for (const kind of COLLECTIONS) {
      if (!Array.isArray(DATA[kind]) && !(store.created[kind]?.length)) continue;
      const all = getAllItems(kind, DATA);
      const visible = all.filter((item) => {
        if (item.status === "hidden" || item.status === "draft") return false;
        if (kind === "forumPosts" && (store.hiddenEntryIds.includes(item.id) || store.deletedEntryIds.includes(item.id))) return false;
        return true;
      });

      // Apply comment / reply / review edits, hiding, deletions on visible items
      if (kind === "news") {
        for (const n of visible) {
          if (!Array.isArray(n.comments)) continue;
          n.comments = n.comments
            .filter((c) => {
              const edit = store.commentEdits[`comment:${n.id}:${c.id}`];
              if (edit?.deleted || edit?.status === "hidden") return false;
              if (store.hiddenEntryIds.includes(c.id) || store.deletedEntryIds.includes(c.id)) return false;
              return true;
            })
            .map((c) => {
              const edit = store.commentEdits[`comment:${n.id}:${c.id}`];
              return edit && typeof edit.text === "string" ? { ...c, text: edit.text } : c;
            });
        }
      } else if (kind === "forumPosts") {
        for (const p of visible) {
          if (!Array.isArray(p.replies)) continue;
          p.replies = p.replies
            .filter((r) => {
              const edit = store.commentEdits[`freply:${p.id}:${r.id}`];
              if (edit?.deleted || edit?.status === "hidden") return false;
              if (store.hiddenEntryIds.includes(r.id) || store.deletedEntryIds.includes(r.id)) return false;
              return true;
            })
            .map((r) => {
              const edit = store.commentEdits[`freply:${p.id}:${r.id}`];
              return edit && typeof edit.text === "string" ? { ...r, text: edit.text } : r;
            });
        }
      } else if (["rentals", "events", "products"].includes(kind)) {
        for (const ent of visible) {
          if (!Array.isArray(ent.reviews)) continue;
          ent.reviews = ent.reviews
            .map((rv, idx) => ({ rv, rvId: String(rv.id || `idx-${idx}`) }))
            .filter(({ rv, rvId }) => {
              const edit = store.commentEdits[`review:${kind}:${ent.id}:${rvId}`];
              if (edit?.deleted || edit?.status === "hidden") return false;
              if (rv.id && (store.hiddenEntryIds.includes(rv.id) || store.deletedEntryIds.includes(rv.id))) return false;
              return true;
            })
            .map(({ rv, rvId }) => {
              const edit = store.commentEdits[`review:${kind}:${ent.id}:${rvId}`];
              return edit && typeof edit.text === "string" ? { ...rv, text: edit.text } : rv;
            });
        }
      }

      DATA[kind] = visible;
    }

    // 2. Update newsIncomingQueue
    if (snap && Array.isArray(DATA.newsIncomingQueue)) {
      DATA.newsIncomingQueue = getQueueItems(DATA);
    }

    // 3. Apply settings
    if (state && store.settings.featuredRentalId && DATA.rentals?.some((r) => r.id === store.settings.featuredRentalId)) {
      state.featuredRentalId = store.settings.featuredRentalId;
    }
    if (store.settings.ownerProfile && DATA.users) {
      const nick = store.settings.ownerProfile.nick || state?.session?.nick || "Dedwyshka";
      const hasAny = Object.entries(store.settings.ownerProfile).some(([k, v]) => k !== "nick" && Boolean(v));
      if (hasAny) {
        DATA.users[nick] = { ...(DATA.users[nick] || { nick }), ...store.settings.ownerProfile, nick };
      }
    }
    if (typeof document !== "undefined" && store.settings.supportUrl && isValidHttpsUrl(store.settings.supportUrl)) {
      const support = document.querySelector?.("#projectSupport");
      if (support) {
        const a = document.createElement("a");
        Object.assign(a, {
          href: store.settings.supportUrl,
          target: "_blank",
          className: "btn",
          rel: "noopener noreferrer",
          textContent: "Поддержать проект"
        });
        support.querySelector("[data-support-link]")?.replaceChildren(a);
        support.hidden = false;
      }
    }
  }

  return {
    STORAGE_KEY,
    KIND_META,
    NEWS_CATEGORIES,
    EVENT_LEVELS,
    EVENT_TYPES,
    RENTAL_CLASSES,
    SHOP_CATEGORIES,
    SHOP_SUBCATEGORIES,
    ENTITY_STATUSES,
    REPORT_STATUSES,
    REASON_META,
    DECISION_LABELS,
    FIELD_LABELS,
    loadStore,
    saveStore,
    mutateStore,
    resetStore,
    isValidHttpsUrl,
    formatTime,
    parseBodyText,
    classifyReason,
    getDecisionLabel,
    getStatusMeta,
    getAllItems,
    getQueueItems,
    getItemTitle,
    getItemSubtitle,
    getItemHash,
    resolveEntity,
    formatReport,
    formatDecision,
    ensureSampleReports,
    addReport,
    getOpenReportsCount,
    getMergedReports,
    getMergedDecisions,
    updateReportState,
    undoDeleteEntry,
    recordChange,
    saveEntity,
    duplicateEntity,
    setEntityStatus,
    deleteEntity,
    restoreDeletedEntity,
    publishFromQueue,
    undoChange,
    getAllCommentsAndReviews,
    updateCommentItem,
    saveSettings,
    exportJson,
    importJson,
    applyToData
  };
})();
