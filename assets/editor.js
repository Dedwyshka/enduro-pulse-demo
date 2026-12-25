"use strict";
window.EnduroEditor = (() => {
  const schema = {
    rentals: ["Прокаты МО", "name", "district", "address", "website", "vk", "telegram", "priceNote", "minPrice", "status"],
    products: ["Магазины и товары", "name", "brand", "category", "subcategory", "status"],
    news: ["Новости", "title", "category", "region", "published", "status"],
    events: ["Прохваты и турниры", "title", "type", "level", "location", "url", "status"],
    channels: ["Каналы и источники", "title", "platform", "region", "url", "status"],
    forumPosts: ["Форум", "tag", "text", "status"],
    users: ["Пользователи", "blocked"],
    support: ["Поддержка проекта", "url"]
  };

  const FORUM_TAGS = ["#ремонт", "#выборбайка", "#маршруты", "#экип", "#барахолка", "#новички", "#поездки", "#соревнования"];

  const REPORT_PRESETS = [
    "Спам и реклама (п. 1 Правил)",
    "Оскорбления и травля (п. 1)",
    "Фейк или недостоверные данные",
    "Неактуальная информация",
    "Нарушений правил не обнаружено"
  ];

  const ADMIN_SECTIONS = [
    { id: "overview", label: "Обзор", group: "main" },
    { id: "reports", label: "Модерация и жалобы", group: "main", badge: "reports" },
    { id: "news", label: "Новости", group: "content", badge: "news" },
    { id: "events", label: "Прохваты и турниры", group: "content", badge: "events" },
    { id: "rentals", label: "Прокаты МО", group: "content", badge: "rentals" },
    { id: "shops", label: "Магазины и товары", group: "content", badge: "products" },
    { id: "forum", label: "Форум и источники", group: "content", badge: "forum" },
    { id: "comments", label: "Комментарии и отзывы", group: "content", badge: "comments" },
    { id: "settings", label: "Профиль и настройки", group: "system" }
  ];

  const original = new WeakMap();
  let active = [];
  let ownerCtx = null;
  let cardsEnabled = true;
  let reportsState = { reports: [], decisions: [], loaded: false, error: false, serverOnline: false };
  let openReportByEntryId = new Map();
  let drawerApi = null;
  let studioCtx = null;
  let observer = null;
  let decorateScheduled = false;
  const savedRentalBadges = new Map();
  let justSavedId = null;
  let undoTimer = null;

  // Persistent UI state across re-renders of Admin Studio
  const uiState = {
    section: "overview",
    editing: null, // { kind, id (null = create), draft }
    newsSubTab: "all", // "all" | "queue"
    forumSubTab: "posts", // "posts" | "channels"
    filters: {
      reports: { status: "all", type: "all", reason: "all", query: "", selected: new Set(), showDecisions: false, editingNoteId: null },
      news: { status: "all", category: "all", query: "" },
      events: { status: "all", type: "all", level: "all", query: "" },
      rentals: { status: "all", district: "all", query: "" },
      shops: { status: "all", category: "all", query: "" },
      forum: { status: "all", tag: "all", platform: "all", query: "" },
      comments: { status: "all", section: "all", query: "", editingKey: null }
    }
  };

  function getStore() {
    if (typeof window !== "undefined" && window.EnduroAdminStore) return window.EnduroAdminStore;
    // Minimal safe fallback if admin-store.js wasn't loaded in an isolated unit test
    const fallbackStatus = { new: { code: "new", label: "Новая", className: "is-status-new" }, resolved: { code: "resolved", label: "Решена", className: "is-status-resolved" }, dismissed: { code: "dismissed", label: "Отклонена", className: "is-status-dismissed" }, progress: { code: "progress", label: "В работе", className: "is-status-progress" } };
    const fallbackDec = { hide: "Скрыто", hideDirect: "Скрыто", restore: "Восстановлено", restoreDirect: "Восстановлено", dismiss: "Отклонено", resolve: "Решено" };
    return {
      KIND_META: { news: { plural: "Новости", singular: "Новость" }, events: { plural: "Прохваты и турниры", singular: "Событие" }, rentals: { plural: "Прокаты МО", singular: "Прокат" }, products: { plural: "Магазины и товары", singular: "Товар" }, forumPosts: { plural: "Форум", singular: "Пост форума" }, channels: { plural: "Источники", singular: "Источник" } },
      NEWS_CATEGORIES: { new_bikes: "Новые байки", gear_parts: "Экип и запчасти", tournaments: "Турниры", ru_scene: "РФ-сцена", adv_tour: "Турэндуро" },
      EVENT_LEVELS: { novice: "Новичок", light: "Лайт", hard: "Хард", pro: "Pro", adv: "Турэндуро" },
      EVENT_TYPES: ["Турнир РФ", "Турнир Мир", "Прохват МО"],
      RENTAL_CLASSES: { pitbike: "Питбайки", soft_enduro: "Софт-эндуро", hard_enduro: "Хард-эндуро", adv: "Турэндуро", kids: "Детская техника", electric: "Электро" },
      SHOP_CATEGORIES: { equip: "Экипировка", parts: "Запчасти и расходники", tires: "Резина и муссы", electronics: "Электроника и свет", luggage: "Багаж и туризм", tools: "Инструмент и химия" },
      SHOP_SUBCATEGORIES: { boots: "Мотоботы", helmets: "Шлемы", goggles: "Маски и очки", protection: "Защита тела и коленей" },
      ENTITY_STATUSES: { published: "Опубликовано", draft: "Черновик", hidden: "Скрыто" },
      REPORT_STATUSES: fallbackStatus,
      REASON_META: { spam: { code: "spam", label: "Спам", pillClass: "pill-warn" }, rules: { code: "rules", label: "Нарушение правил", pillClass: "pill-bad" } },
      DECISION_LABELS: fallbackDec,
      FIELD_LABELS: { name: "Название", title: "Заголовок", brand: "Бренд", address: "Адрес", location: "Локация", website: "Сайт", priceNote: "Примечание к тарифу", url: "HTTPS-ссылка", category: "Рубрика", blocked: "Блокировка" },
      loadStore: () => ({ changeLog: [], settings: { supportUrl: "", featuredRentalId: "", defaultTheme: "", ownerProfile: { nick: "Dedwyshka" } }, reports: [], decisions: [] }),
      isValidHttpsUrl: (v) => { try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } },
      formatTime: (ts) => { try { return new Date(Number(ts)).toLocaleString("ru-RU"); } catch { return ""; } },
      getDecisionLabel: (c) => fallbackDec[c] || "Обработано",
      getAllItems: (k, d) => (Array.isArray(d?.[k]) ? d[k] : []),
      getQueueItems: (d) => (Array.isArray(d?.newsIncomingQueue) ? d.newsIncomingQueue : []),
      getItemTitle: (k, item) => item?.name || item?.title || item?.text || "Запись",
      getItemSubtitle: () => "",
      getItemHash: () => "#/home",
      resolveEntity: (k, id, d) => {
        const ent = Array.isArray(d?.[k]) ? d[k].find((x) => x.id === id) : null;
        return { found: Boolean(ent), kind: k, id, title: ent?.name || ent?.title || "Материал удалён", subtitle: "", hash: "#/home", adminSection: "overview", entity: ent };
      },
      formatReport: (r, d, idx = 0) => ({
        id: r.id, displayIndex: `#${idx + 1}`, typeCode: "post", typeLabel: "Жалоба на материал", sectionLabel: "Сайт",
        title: r.context?.text ? `Пост «${String(r.context.text).slice(0, 60)}»` : "Материал сообщества",
        entityKind: "forumPosts", entityId: r.context?.id || "", entryId: r.context?.id || r.id, openHash: "#/forum",
        editSection: "forum", editId: r.context?.id || "", quote: r.context?.text || "Материал не найден",
        complaintText: typeof r.body === "string" ? r.body : "", author: r.context?.author || "Автор неизвестен",
        reporter: r.author || "Участник", reason: { code: "rules", label: "Нарушение правил", pillClass: "pill-bad" },
        status: r.context?.hiddenBy ? fallbackStatus.resolved : fallbackStatus.new,
        isHidden: Boolean(r.context?.hiddenBy), isDeleted: false, note: "", created: r.created || Date.now(), createdLabel: "", raw: r
      }),
      getMergedReports: (sr, d) => (sr || []).map((r, i) => ({
        id: r.id, displayIndex: `#${i + 1}`, typeCode: "post", typeLabel: "Жалоба на пост форума", sectionLabel: "Форум",
        title: r.context?.text ? `Пост форума «${String(r.context.text).slice(0, 60)}»` : "Материал сообщества",
        entityKind: "forumPosts", entityId: r.context?.id || "", entryId: r.context?.id || r.id, openHash: "#/forum",
        editSection: "forum", editId: r.context?.id || "", quote: r.context?.text || "", complaintText: "", author: r.context?.author || "",
        reporter: r.author || "", reason: { code: "spam", label: "Спам", pillClass: "pill-warn" },
        status: r.context?.hiddenBy ? fallbackStatus.resolved : fallbackStatus.new,
        isHidden: Boolean(r.context?.hiddenBy), isDeleted: false, note: "", created: r.created || Date.now(), createdLabel: "", raw: r
      })),
      getMergedDecisions: (sd) => (sd || []).map((d) => ({ ...d, decisionLabel: fallbackDec[d.decision] || "Обработано", title: "Материал сообщества", createdLabel: "" })),
      updateReportState: () => {},
      undoDeleteEntry: () => {},
      saveEntity: (_k, item) => item,
      duplicateEntity: () => null,
      setEntityStatus: () => null,
      deleteEntity: () => null,
      restoreDeletedEntity: () => {},
      publishFromQueue: () => null,
      undoChange: () => false,
      getAllCommentsAndReviews: () => [],
      updateCommentItem: () => {},
      saveSettings: (s) => s,
      exportJson: () => "{}",
      importJson: () => ({}),
      resetStore: () => ({}),
      addReport: () => null,
      applyToData: () => {}
    };
  }

  function esc(v) {
    return String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatTime(ts) {
    return getStore().formatTime(ts);
  }

  function getActiveData(fallback) {
    return fallback || studioCtx?.DATA || ownerCtx?.data || (typeof window !== "undefined" ? window.ENDURO_DATA : {}) || {};
  }

  function getActiveState(fallback) {
    return fallback || studioCtx?.state || ownerCtx?.state || {};
  }

  function getActiveNick(ctx) {
    return ctx?.nick || ctx?.state?.session?.nick || ownerCtx?.nick || ownerCtx?.state?.session?.nick || "Dedwyshka";
  }

  function notify(msg, ctx) {
    const fn = ctx?.showToast || studioCtx?.showToast || ownerCtx?.showToast;
    if (typeof fn === "function") fn(msg);
  }

  function showUndoBar(message, onUndo, ctx) {
    if (typeof document === "undefined") {
      notify(message, ctx);
      return;
    }
    const bar = document.getElementById("bulkUndo");
    const status = document.getElementById("bulkUndoStatus");
    const btn = document.getElementById("bulkUndoButton");
    if (!bar || !status || !btn) {
      notify(message, ctx);
      return;
    }
    clearTimeout(undoTimer);
    status.textContent = message;
    bar.classList.remove("hidden");
    const handleUndo = () => {
      clearTimeout(undoTimer);
      bar.classList.add("hidden");
      btn.removeEventListener("click", handleUndo);
      onUndo();
    };
    btn.onclick = handleUndo;
    undoTimer = setTimeout(() => {
      bar.classList.add("hidden");
      btn.onclick = null;
    }, 8000);
  }

  function navigateHash(hash, ctx) {
    const nav = ctx?.navigateTo || studioCtx?.navigateTo || ownerCtx?.navigateTo;
    if (typeof nav === "function") {
      nav(hash);
      return;
    }
    if (typeof window !== "undefined" && window.location) {
      window.location.hash = hash.startsWith("#") ? hash : "#" + hash;
    }
  }

  function pruneHiddenEntry(data, entryId) {
    if (!data || !entryId) return;
    if (Array.isArray(data.forumPosts)) {
      data.forumPosts = data.forumPosts.filter((p) => p.id !== entryId);
      for (const p of data.forumPosts) {
        if (Array.isArray(p.replies)) p.replies = p.replies.filter((r) => r.id !== entryId);
      }
    }
    if (Array.isArray(data.news)) {
      for (const n of data.news) {
        if (Array.isArray(n.comments)) n.comments = n.comments.filter((c) => c.id !== entryId);
      }
    }
    for (const k of ["products", "events", "rentals"]) {
      if (!Array.isArray(data[k])) continue;
      for (const item of data[k]) {
        if (Array.isArray(item.reviews)) item.reviews = item.reviews.filter((r) => r.id !== entryId);
      }
    }
  }

  function apply(data, rows = active) {
    const store = getStore();
    const changed = JSON.stringify(rows) !== JSON.stringify(active);
    for (const row of active) {
      const entity = data?.[row.kind]?.find?.((e) => e.id === row.target);
      const old = entity && original.get(entity);
      if (old && Object.hasOwn(old, row.field)) {
        entity[row.field] = old[row.field];
        if (row.field === "category") entity.categoryLabel = old.categoryLabel;
      }
    }
    active = Array.isArray(rows) ? rows : [];
    const support = typeof document !== "undefined" ? document.querySelector?.("#projectSupport") : null;
    if (support) {
      support.hidden = true;
      support.querySelector("[data-support-link]")?.replaceChildren();
    }
    for (const { kind, target, field, value } of active) {
      if (!Object.hasOwn(schema, kind) || !schema[kind].slice(1).includes(field) || typeof value !== "string") continue;
      if (["url", "website", "vk", "telegram"].includes(field)) {
        if (!store.isValidHttpsUrl(value)) continue;
      }
      if (kind === "support") {
        if (support) {
          const a = document.createElement("a");
          Object.assign(a, {
            href: value, target: "_blank", className: "btn",
            rel: "noopener noreferrer", textContent: "Поддержать проект"
          });
          support.querySelector("[data-support-link]")?.replaceChildren(a);
          support.hidden = false;
        }
        continue;
      }
      if (kind === "users") continue;
      const entity = data?.[kind]?.find?.((e) => e.id === target);
      if (!entity) continue;
      if (!original.has(entity)) original.set(entity, {});
      const old = original.get(entity);
      if (!Object.hasOwn(old, field)) old[field] = entity[field];
      if (field === "category" && kind === "news") {
        if (!Object.hasOwn(store.NEWS_CATEGORIES, value)) continue;
        if (!Object.hasOwn(old, "categoryLabel")) old.categoryLabel = entity.categoryLabel;
        entity.categoryLabel = store.NEWS_CATEGORIES[value];
      }
      entity[field] = value;
    }
    // Layer local admin store overrides, created items, hidden flags & settings
    store.applyToData(data, getActiveState());
    if (ownerCtx) scheduleDecorate();
    return changed;
  }

  function getFormattedReports(data = getActiveData()) {
    const store = getStore();
    return store.getMergedReports(reportsState.reports, data, {
      seedIfEmpty: !reportsState.serverOnline
    });
  }

  function countOpenReports(data = getActiveData()) {
    return getFormattedReports(data).filter((r) => r.status.code === "new" || r.status.code === "progress").length;
  }

  function rebuildReportIndex(data = getActiveData()) {
    openReportByEntryId = new Map();
    for (const rep of getFormattedReports(data)) {
      if (rep.entryId && (rep.status.code === "new" || rep.status.code === "progress") && !rep.isHidden && !rep.isDeleted) {
        if (!openReportByEntryId.has(rep.entryId)) {
          openReportByEntryId.set(rep.entryId, rep.raw || rep);
        }
      }
    }
  }

  function updateOwnerBarCounts() {
    if (typeof document === "undefined") return;
    const n = countOpenReports();
    document.querySelectorAll("[data-owner-reports-count], .ep-nav-badge, #adminNavBadge, #lkAdminReportsBadge").forEach((el) => {
      el.textContent = String(n);
      el.classList.toggle("has-open", n > 0);
      if (el.classList.contains("ep-nav-badge") || el.id === "adminNavBadge") {
        el.hidden = n === 0;
      }
    });
    const tabCount = document.querySelector("[data-drawer-reports-count]");
    if (tabCount) tabCount.textContent = `(${n})`;
    if (typeof window !== "undefined" && typeof window.EnduroAppBridge?.updateAdminBadge === "function") {
      try { window.EnduroAppBridge.updateAdminBadge(n); } catch {}
    }
  }

  async function refreshReports(ctx = ownerCtx) {
    const data = getActiveData(ctx?.data);
    let serverOk = false;
    if (ctx?.request) {
      try {
        const res = await ctx.request("reports", {}, true);
        if (res && Array.isArray(res.reports)) {
          serverOk = true;
          reportsState = {
            reports: res.reports,
            decisions: Array.isArray(res.decisions) ? res.decisions : [],
            loaded: true,
            error: false,
            serverOnline: true
          };
        }
      } catch {
        serverOk = false;
      }
    }
    if (!serverOk) {
      // Offline / local fallback: seed sample queue once and never block moderator UI!
      reportsState = {
        reports: [],
        decisions: [],
        loaded: true,
        error: false,
        serverOnline: false
      };
    }
    rebuildReportIndex(data);
    updateOwnerBarCounts();
    drawerApi?.renderReports?.();
    if (studioCtx && uiState.section === "reports") rerenderStudio();
    if (ownerCtx) decorateCards();
    return true;
  }

  async function runEditorChange(ctx, { kind, target, field, value }) {
    const store = getStore();
    const data = getActiveData(ctx?.data);
    let workerSaved = null;
    if (ctx?.request) {
      try {
        const preview = await ctx.request("editor", { mode: "preview", kind, target, field, value }, true);
        if (preview && !preview.offline && preview.ok !== false && preview.version !== undefined) {
          workerSaved = await ctx.request("editor", {
            mode: "save", kind, target, field, value, version: preview.version
          }, true);
          if (Array.isArray(workerSaved?.corrections)) apply(data, workerSaved.corrections);
        }
      } catch {
        workerSaved = null;
      }
    }
    // Always persist locally too so offline/local changes survive reloads!
    if (kind === "support") {
      store.saveSettings({ supportUrl: value || "" }, data, getActiveState(ctx?.state));
    } else if (kind !== "users" && target) {
      const existing = store.resolveEntity(kind, target, data).entity;
      if (existing) {
        const patch = { id: target, [field]: value === null ? "" : value };
        store.saveEntity(kind, patch, data, getActiveNick(ctx));
        store.applyToData(data, getActiveState(ctx?.state));
      }
    }
    return workerSaved || { ok: true, local: true };
  }

  async function banUser(ctx, nick) {
    if (!nick) return false;
    const res = await runEditorChange(ctx, { kind: "users", target: nick, field: "blocked", value: "1" });
    if (res) {
      notify(`Пользователь ${nick} заблокирован`, ctx);
      drawerApi?.refreshHistory?.();
      return true;
    }
    notify(`Не удалось заблокировать ${nick}`, ctx);
    return false;
  }

  async function executeHideAndMaybeBan(ctx, { reportId, entryId, author, reason, ban, title, target }) {
    const store = getStore();
    const data = getActiveData(ctx?.data);
    const cleanReason = String(reason || "").trim() || REPORT_PRESETS[0];
    let serverOk = false;
    if (ctx?.request && reportId && !String(reportId).startsWith("local-")) {
      try {
        const payload = { target: reportId, decision: "hide", reason: cleanReason };
        const resolved = await ctx.request("resolve", payload, true);
        serverOk = Boolean(resolved?.ok);
      } catch {
        serverOk = false;
      }
    } else if (ctx?.request && !reportId && entryId) {
      try {
        const resolved = await ctx.request("resolve", { entryId, decision: "hideDirect", reason: cleanReason }, true);
        serverOk = Boolean(resolved?.ok);
      } catch {
        serverOk = false;
      }
    }

    if (reportId) {
      store.updateReportState(
        reportId,
        { status: "resolved", hiddenBy: reportId },
        { decision: "hide", reason: cleanReason, moderator: getActiveNick(ctx), entryId, title, target }
      );
    } else if (entryId) {
      store.updateReportState(
        `direct-${entryId}`,
        { status: "resolved", hiddenBy: `direct:${entryId}` },
        { decision: "hideDirect", reason: cleanReason, moderator: getActiveNick(ctx), entryId, title, target }
      );
    }
    if (entryId) pruneHiddenEntry(data, entryId);
    store.applyToData(data, getActiveState(ctx?.state));
    if (ban && author) await banUser(ctx, author);
    notify(ban && author ? `Контент скрыт, ${author} заблокирован` : "Контент скрыт", ctx);
    rebuildReportIndex(data);
    updateOwnerBarCounts();
    ctx?.refresh?.();
    if (serverOk) await refreshReports(ctx);
    else {
      drawerApi?.renderReports?.();
      if (studioCtx) rerenderStudio();
      if (ownerCtx) decorateCards();
    }
    return true;
  }

  async function performModerationAction(ctx, report, action, reasonText = "") {
    const store = getStore();
    const data = getActiveData(ctx?.data);
    const nick = getActiveNick(ctx);
    const reportId = report.id;
    const isServerReport = report.source === "server" && !String(reportId).startsWith("local-");

    if (action === "progress") {
      store.updateReportState(reportId, { status: "progress" }, {
        decision: "progress", reason: reasonText || "Взято в работу модератором", moderator: nick,
        entryId: report.entryId, title: report.title, target: report.raw?.target
      });
      notify("Жалоба взята в работу", ctx);
    } else if (action === "hide") {
      return executeHideAndMaybeBan(ctx, {
        reportId, entryId: report.entryId, reason: reasonText || REPORT_PRESETS[0],
        ban: false, title: report.title, target: report.raw?.target
      });
    } else if (action === "hide-ban") {
      return executeHideAndMaybeBan(ctx, {
        reportId, entryId: report.entryId, author: report.author,
        reason: reasonText || REPORT_PRESETS[0], ban: true, title: report.title, target: report.raw?.target
      });
    } else if (action === "restore") {
      const cleanReason = reasonText || "Материал восстановлен модератором";
      if (isServerReport && ctx?.request) {
        try { await ctx.request("resolve", { target: reportId, decision: "restore", reason: cleanReason }, true); } catch {}
      }
      store.updateReportState(reportId, { status: "progress", hiddenBy: null, deleted: false }, {
        decision: "restore", reason: cleanReason, moderator: nick,
        entryId: report.entryId, title: report.title, target: report.raw?.target
      });
      store.applyToData(data, getActiveState(ctx?.state));
      notify("Материал восстановлен", ctx);
    } else if (action === "delete") {
      const cleanReason = reasonText || "Контент удалён модератором";
      if (isServerReport && ctx?.request) {
        try { await ctx.request("resolve", { target: reportId, decision: "hide", reason: cleanReason }, true); } catch {}
      }
      store.updateReportState(reportId, { status: "resolved", hiddenBy: reportId, deleted: true }, {
        decision: "delete", reason: cleanReason, moderator: nick,
        entryId: report.entryId, title: report.title, target: report.raw?.target
      });
      if (report.entryId) pruneHiddenEntry(data, report.entryId);
      store.applyToData(data, getActiveState(ctx?.state));
      showUndoBar("Контент удалён", () => {
        store.undoDeleteEntry(report.entryId, reportId);
        store.applyToData(data, getActiveState(ctx?.state));
        rebuildReportIndex(data);
        updateOwnerBarCounts();
        ctx?.refresh?.();
        drawerApi?.renderReports?.();
        if (studioCtx) rerenderStudio();
        notify("Удаление отменено", ctx);
      }, ctx);
    } else if (action === "resolve") {
      const cleanReason = reasonText || "Жалоба рассмотрена и решена";
      if (isServerReport && ctx?.request) {
        try { await ctx.request("resolve", { target: reportId, decision: "dismiss", reason: cleanReason }, true); } catch {}
      }
      store.updateReportState(reportId, { status: "resolved" }, {
        decision: "resolve", reason: cleanReason, moderator: nick,
        entryId: report.entryId, title: report.title, target: report.raw?.target
      });
      notify("Жалоба отмечена решённой", ctx);
    } else if (action === "dismiss") {
      const cleanReason = reasonText || "Нарушений правил не обнаружено";
      if (isServerReport && ctx?.request) {
        try { await ctx.request("resolve", { target: reportId, decision: "dismiss", reason: cleanReason }, true); } catch {}
      }
      store.updateReportState(reportId, { status: "dismissed" }, {
        decision: "dismiss", reason: cleanReason, moderator: nick,
        entryId: report.entryId, title: report.title, target: report.raw?.target
      });
      notify("Жалоба отклонена", ctx);
    }

    rebuildReportIndex(data);
    updateOwnerBarCounts();
    ctx?.refresh?.();
    drawerApi?.renderReports?.();
    if (studioCtx) rerenderStudio();
    if (ownerCtx) decorateCards();
    return true;
  }

  function removeInlineBars() {
    if (typeof document === "undefined") return;
    document.querySelectorAll(".ep-inline-mod-bar, .ep-inline-card-bar").forEach((el) => el.remove());
  }

  function scheduleDecorate() {
    if (!ownerCtx || decorateScheduled) return;
    decorateScheduled = true;
    const run = () => {
      decorateScheduled = false;
      decorateCards();
    };
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else if (typeof setTimeout === "function") setTimeout(run, 0);
    else run();
  }

  function decorateCards() {
    if (typeof document === "undefined") return;
    const viewRoot = document.getElementById("viewRoot");
    if (!viewRoot) return;
    if (!ownerCtx || !cardsEnabled || viewRoot.querySelector(".ep-adm-root")) {
      removeInlineBars();
      return;
    }
    const ctx = ownerCtx;
    const data = ctx.data || {};
    const now = Date.now();

    // 1. Forum posts (.forum-post is a CSS Grid -> .ep-inline-mod-bar has grid-column: 1 / -1)
    viewRoot.querySelectorAll(".forum-post[data-forum-id]").forEach((card) => {
      const id = card.dataset.forumId;
      if (!id) return;
      const openRep = openReportByEntryId.get(id) || null;
      const sig = openRep ? `rep:${openRep.id}` : "direct";
      const existing = card.querySelector(":scope > .ep-inline-mod-bar");
      if (existing && existing.dataset.modSig === sig) return;
      existing?.remove();

      const post = data.forumPosts?.find?.((p) => p.id === id);
      const author = post?.author || card.querySelector(".author-link")?.textContent?.trim() || "";
      const bar = document.createElement("div");
      bar.className = "ep-inline-mod-bar";
      bar.dataset.modSig = sig;
      bar.innerHTML = openRep
        ? `<span class="ep-inline-flag">🚩 Жалоба</span>
           <button type="button" class="ep-inline-btn is-danger" data-inline-hide-report="${esc(openRep.id)}" data-entry-id="${esc(id)}">👁️ Скрыть</button>
           ${author ? `<button type="button" class="ep-inline-btn is-danger" data-inline-hide-ban-report="${esc(openRep.id)}" data-entry-id="${esc(id)}" data-author="${esc(author)}">🚫 Скрыть + Бан ${esc(author)}</button>` : ""}`
        : `<button type="button" class="ep-inline-btn is-danger" data-inline-hide-direct="${esc(id)}">👁️ Скрыть пост</button>
           ${author ? `<button type="button" class="ep-inline-btn is-danger" data-inline-hide-ban-direct="${esc(id)}" data-author="${esc(author)}">🚫 Скрыть + Бан ${esc(author)}</button>
           <button type="button" class="ep-inline-btn" data-inline-ban="${esc(author)}">🚫 Бан ${esc(author)}</button>` : ""}`;
      bar.addEventListener("click", async (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;
        e.stopPropagation();
        btn.disabled = true;
        try {
          if (btn.dataset.inlineHideReport) {
            await executeHideAndMaybeBan(ctx, { reportId: btn.dataset.inlineHideReport, entryId: btn.dataset.entryId, ban: false });
          } else if (btn.dataset.inlineHideBanReport) {
            await executeHideAndMaybeBan(ctx, { reportId: btn.dataset.inlineHideBanReport, entryId: btn.dataset.entryId, author: btn.dataset.author, ban: true });
          } else if (btn.dataset.inlineHideDirect) {
            await executeHideAndMaybeBan(ctx, { entryId: btn.dataset.inlineHideDirect, ban: false });
          } else if (btn.dataset.inlineHideBanDirect) {
            await executeHideAndMaybeBan(ctx, { entryId: btn.dataset.inlineHideBanDirect, author: btn.dataset.author, ban: true });
          } else if (btn.dataset.inlineBan) {
            await banUser(ctx, btn.dataset.inlineBan);
          }
        } finally {
          if (btn.isConnected) btn.disabled = false;
        }
      });
      card.append(bar);
    });

    // 2. Rental cards (.rental-card -> inside .rental-info)
    viewRoot.querySelectorAll(".rental-card[data-rental-card]").forEach((card) => {
      const id = card.dataset.rentalCard;
      const infoBox = card.querySelector(".rental-info");
      if (!id || !infoBox || infoBox.querySelector(".ep-inline-card-bar")) return;
      const bar = document.createElement("div");
      bar.className = "ep-inline-card-bar";
      const rental = data.rentals?.find?.((r) => r.id === id);
      const hasNoteCorrection = active.some((row) => row.kind === "rentals" && row.target === id && row.field === "priceNote");
      const justSaved = (savedRentalBadges.get(id) || 0) > now;
      bar.innerHTML = `
        <button type="button" class="ep-inline-btn" data-inline-edit-note="${esc(id)}">✏️ Править примечание</button>
        <button type="button" class="ep-inline-btn" data-inline-open-kind="rentals" data-inline-open-id="${esc(id)}">⚙️ Все поля</button>
        ${justSaved ? '<span class="ep-inline-saved" role="status">✓ Сохранено</span>' : ""}
        ${hasNoteCorrection && rental?.priceNote ? `<span class="ep-inline-note-preview" style="flex-basis:100%; font-size:12px; color:var(--text-secondary);">Примечание: ${esc(rental.priceNote)}</span>` : ""}`;
      bar.addEventListener("click", (e) => {
        e.stopPropagation();
        const openBtn = e.target.closest("[data-inline-open-kind]");
        if (openBtn) {
          open({ ...ctx, tab: "editor", kind: openBtn.dataset.inlineOpenKind, target: openBtn.dataset.inlineOpenId });
          return;
        }
        const editBtn = e.target.closest("[data-inline-edit-note]");
        if (editBtn) {
          const existingForm = bar.querySelector(".ep-inline-note-form");
          if (existingForm) { existingForm.remove(); return; }
          const curRental = data.rentals?.find?.((r) => r.id === id);
          const form = document.createElement("form");
          form.className = "ep-inline-note-form";
          form.innerHTML = `<input type="text" name="priceNote" maxlength="500" aria-label="Примечание к тарифу" placeholder="Новое примечание к тарифу..." value="${esc(curRental?.priceNote || "")}">
            <button type="submit" class="btn btn-primary btn-sm">Сохранить</button>
            <button type="button" class="btn btn-sm" data-inline-cancel>Отмена</button>`;
          form.addEventListener("click", (ev) => ev.stopPropagation());
          form.querySelector("[data-inline-cancel]").onclick = () => form.remove();
          form.onsubmit = async (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const submitBtn = form.querySelector("[type=submit]");
            const val = form.elements.priceNote.value.trim();
            submitBtn.disabled = true;
            const saved = await runEditorChange(ctx, { kind: "rentals", target: id, field: "priceNote", value: val || null });
            submitBtn.disabled = false;
            if (!saved) {
              notify("Не удалось сохранить примечание.", ctx);
              return;
            }
            savedRentalBadges.set(id, Date.now() + 4500);
            ctx.refresh?.();
            drawerApi?.refreshHistory?.();
          };
          bar.append(form);
          form.elements.priceNote.focus();
        }
      });
      infoBox.append(bar);
    });

    // 3. Shop cards, News cards, Event cards -> compact "Править" opening upgraded drawer
    const cardKinds = [
      ["[data-shop-card]", "shopCard", "products"],
      [".news-card-feed[data-news-id], .news-card[data-news-id]", "newsId", "news"],
      [".event-card[data-event-id]", "eventId", "events"]
    ];
    for (const [selector, dataProp, kind] of cardKinds) {
      viewRoot.querySelectorAll(selector).forEach((card) => {
        const id = card.dataset[dataProp];
        if (!id || card.querySelector(":scope > .ep-inline-card-bar")) return;
        const bar = document.createElement("div");
        bar.className = "ep-inline-card-bar";
        bar.innerHTML = `<button type="button" class="ep-inline-btn" data-inline-open-kind="${kind}" data-inline-open-id="${esc(id)}">✏️ Править</button>`;
        bar.addEventListener("click", (e) => {
          e.stopPropagation();
          const btn = e.target.closest("[data-inline-open-kind]");
          if (btn) open({ ...ctx, tab: "editor", kind: btn.dataset.inlineOpenKind, target: btn.dataset.inlineOpenId });
        });
        card.append(bar);
      });
    }
  }

  function renderOwnerBar() {
    if (typeof document === "undefined" || !ownerCtx) return;
    let bar = document.querySelector(".ep-owner-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "ep-owner-bar";
      bar.setAttribute("role", "region");
      bar.setAttribute("aria-label", "Панель администратора");
      const header = document.querySelector("header.topbar");
      if (header?.parentNode) header.parentNode.insertBefore(bar, header);
      else document.body?.prepend?.(bar);
    }
    const nick = getActiveNick(ownerCtx);
    const openCount = countOpenReports(ownerCtx.data);
    bar.innerHTML = `
      <div class="ep-owner-bar-group">
        <span class="ep-owner-badge">Режим администратора${nick ? " · " + esc(nick) : ""}</span>
        <button type="button" class="ep-owner-btn${cardsEnabled ? " is-active" : ""}" data-owner-toggle-cards aria-pressed="${cardsEnabled}">
          Кнопки на карточках: ${cardsEnabled ? "Вкл" : "Выкл"}
        </button>
      </div>
      <div class="ep-owner-bar-group">
        <button type="button" class="ep-owner-btn" data-owner-open-reports>
          Жалобы <span class="ep-owner-count${openCount ? " has-open" : ""}" data-owner-reports-count>${openCount}</span>
        </button>
        <button type="button" class="ep-owner-btn" data-owner-open-editor>Быстрый редактор</button>
        <button type="button" class="ep-owner-btn is-accent" data-owner-open-studio>Полная админка →</button>
      </div>`;
    bar.onclick = (e) => {
      if (e.target.closest("[data-owner-toggle-cards]")) {
        cardsEnabled = !cardsEnabled;
        renderOwnerBar();
        decorateCards();
        return;
      }
      if (e.target.closest("[data-owner-open-reports]")) {
        open({ ...ownerCtx, tab: "reports" });
        return;
      }
      if (e.target.closest("[data-owner-open-editor]")) {
        open({ ...ownerCtx, tab: "editor" });
        return;
      }
      if (e.target.closest("[data-owner-open-studio]")) {
        drawerApi?.close?.();
        navigateHash("#/admin/overview", ownerCtx);
      }
    };
  }

  function mountOwner(ctx) {
    ownerCtx = { ...ctx };
    if (ctx?.data) getStore().applyToData(ctx.data, ctx.state);
    renderOwnerBar();
    if (typeof MutationObserver === "function" && typeof document !== "undefined") {
      const viewRoot = document.getElementById("viewRoot");
      if (viewRoot && !observer) {
        observer = new MutationObserver(() => scheduleDecorate());
        observer.observe(viewRoot, { childList: true, subtree: true });
      }
    }
    scheduleDecorate();
    void refreshReports(ownerCtx);
  }

  function unmountOwner() {
    ownerCtx = null;
    reportsState = { reports: [], decisions: [], loaded: false, error: false, serverOnline: false };
    openReportByEntryId.clear();
    if (observer) { observer.disconnect(); observer = null; }
    drawerApi?.close?.();
    if (typeof document !== "undefined") {
      document.querySelector(".ep-owner-bar")?.remove();
      removeInlineBars();
    }
  }

  // =========================================================================
  // HUMAN-FRIENDLY MODERATOR QUEUE (shared by #/admin/reports and Drawer tab)
  // =========================================================================

  function renderModerationQueueHtml(data, { compact = false } = {}) {
    const store = getStore();
    const allReports = getFormattedReports(data);
    const f = uiState.filters.reports;

    const counts = {
      all: allReports.length,
      new: allReports.filter((r) => r.status.code === "new").length,
      progress: allReports.filter((r) => r.status.code === "progress").length,
      resolved: allReports.filter((r) => r.status.code === "resolved").length,
      dismissed: allReports.filter((r) => r.status.code === "dismissed").length
    };

    const q = f.query.trim().toLowerCase();
    const filtered = allReports.filter((r) => {
      if (f.status !== "all" && r.status.code !== f.status) return false;
      if (f.type !== "all" && r.typeCode !== f.type) return false;
      if (f.reason !== "all" && r.reason.code !== f.reason) return false;
      if (q) {
        const hay = `${r.title} ${r.typeLabel} ${r.sectionLabel} ${r.quote} ${r.complaintText} ${r.author} ${r.reporter} ${r.note} ${r.reason.label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const visibleIds = filtered.map((r) => r.id);
    const selectedVisible = visibleIds.filter((id) => f.selected.has(id));
    const decisions = store.getMergedDecisions(reportsState.decisions, data, allReports);

    const kpiHtml = `
      <div class="ep-kpi-strip" role="group" aria-label="Фильтр жалоб по статусу">
        <button type="button" class="ep-kpi-btn${f.status === "all" ? " is-active" : ""}" data-mod-kpi="all">
          <span class="ep-kpi-val">${counts.all}</span><span class="ep-kpi-lbl">Всего</span>
        </button>
        <button type="button" class="ep-kpi-btn${f.status === "new" ? " is-active" : ""}" data-mod-kpi="new">
          <span class="ep-kpi-dot is-accent"></span><span class="ep-kpi-val">${counts.new}</span><span class="ep-kpi-lbl">Новые</span>
        </button>
        <button type="button" class="ep-kpi-btn${f.status === "progress" ? " is-active" : ""}" data-mod-kpi="progress">
          <span class="ep-kpi-dot is-warn"></span><span class="ep-kpi-val">${counts.progress}</span><span class="ep-kpi-lbl">В работе</span>
        </button>
        <button type="button" class="ep-kpi-btn${f.status === "resolved" ? " is-active" : ""}" data-mod-kpi="resolved">
          <span class="ep-kpi-dot is-ok"></span><span class="ep-kpi-val">${counts.resolved}</span><span class="ep-kpi-lbl">Решённые</span>
        </button>
        <button type="button" class="ep-kpi-btn${f.status === "dismissed" ? " is-active" : ""}" data-mod-kpi="dismissed">
          <span class="ep-kpi-dot is-muted"></span><span class="ep-kpi-val">${counts.dismissed}</span><span class="ep-kpi-lbl">Отклонённые</span>
        </button>
      </div>`;

    const toolbarHtml = `
      <div class="ep-adm-toolbar">
        <div class="ep-adm-search">
          <input type="search" class="ep-adm-search-input" data-mod-search placeholder="Поиск по тексту, автору, объекту или заметке…" value="${esc(f.query)}">
        </div>
        <div class="ep-adm-filters">
          <select class="ep-adm-select" data-mod-filter-type aria-label="Фильтр по типу объекта">
            <option value="all"${f.type === "all" ? " selected" : ""}>Все типы</option>
            <option value="post"${f.type === "post" ? " selected" : ""}>Пост форума</option>
            <option value="reply"${f.type === "reply" ? " selected" : ""}>Ответ в форуме</option>
            <option value="comment"${f.type === "comment" ? " selected" : ""}>Комментарий</option>
            <option value="review_rental"${f.type === "review_rental" ? " selected" : ""}>Отзыв о прокате</option>
            <option value="review_product"${f.type === "review_product" ? " selected" : ""}>Отзыв о товаре</option>
            <option value="review_event"${f.type === "review_event" ? " selected" : ""}>Отзыв о событии</option>
            <option value="rental"${f.type === "rental" ? " selected" : ""}>Карточка проката</option>
            <option value="news"${f.type === "news" ? " selected" : ""}>Новость</option>
          </select>
          <select class="ep-adm-select" data-mod-filter-reason aria-label="Фильтр по причине">
            <option value="all"${f.reason === "all" ? " selected" : ""}>Все причины</option>
            ${Object.values(store.REASON_META).map((rm) => `<option value="${esc(rm.code)}"${f.reason === rm.code ? " selected" : ""}>${esc(rm.label)}</option>`).join("")}
          </select>
          ${(f.status !== "all" || f.type !== "all" || f.reason !== "all" || f.query)
            ? `<button type="button" class="btn btn-sm" data-mod-reset>Сбросить</button>`
            : ""}
          <button type="button" class="btn btn-sm" data-reports-reload title="Обновить очередь жалоб">↻ Обновить</button>
        </div>
      </div>`;

    const bulkBarHtml = filtered.length ? `
      <div class="ep-adm-bulk-bar">
        <label class="ep-adm-bulk-check">
          <input type="checkbox" data-mod-select-all ${selectedVisible.length && selectedVisible.length === filtered.length ? "checked" : ""}>
          <span>Выбрано: ${selectedVisible.length} из ${filtered.length}</span>
        </label>
        <div class="ep-adm-bulk-actions">
          <button type="button" class="ep-adm-action-btn" data-mod-bulk="progress" ${selectedVisible.length ? "" : "disabled"}>В работу</button>
          <button type="button" class="ep-adm-action-btn is-ok" data-mod-bulk="resolve" ${selectedVisible.length ? "" : "disabled"}>Отметить решёнными</button>
          <button type="button" class="ep-adm-action-btn" data-mod-bulk="dismiss" ${selectedVisible.length ? "" : "disabled"}>Отклонить</button>
          <button type="button" class="ep-adm-action-btn is-danger" data-mod-bulk="hide" ${selectedVisible.length ? "" : "disabled"}>Скрыть контент</button>
        </div>
      </div>` : "";

    const listHtml = filtered.length
      ? `<div class="ep-mod-list">${filtered.map((rep) => {
          const isNoteOpen = f.editingNoteId === rep.id;
          const isChecked = f.selected.has(rep.id);
          const canEditObj = Boolean(rep.editId && rep.editSection && rep.editSection !== "overview");
          return `
            <article class="ep-report-card ${esc(rep.status.className)}${rep.isHidden ? " is-hidden-entry" : ""}" data-report-card="${esc(rep.id)}">
              <div class="ep-mod-head">
                <div class="ep-mod-head-left">
                  <input type="checkbox" data-mod-select="${esc(rep.id)}" aria-label="Выбрать жалобу ${esc(rep.displayIndex)}" ${isChecked ? "checked" : ""}>
                  <span class="ep-mod-type-pill">${esc(rep.typeLabel)}</span>
                  <span class="ep-mod-reason-pill ${esc(rep.reason.pillClass)}">${esc(rep.reason.label)}</span>
                  <span class="ep-mod-status-pill ${esc(rep.status.className)}">${esc(rep.status.label)}</span>
                </div>
                <div class="ep-mod-head-right">
                  <span class="ep-mod-time">${esc(rep.createdLabel)}</span>
                  <span class="ep-mod-num">${esc(rep.displayIndex)}</span>
                </div>
              </div>

              <h3 class="ep-mod-title">${esc(rep.title)}</h3>

              <blockquote class="ep-mod-quote ep-report-quote">
                ${rep.isDeleted
                  ? '<span class="ep-mod-target-flag">Удалено модератором</span> '
                  : rep.isHidden
                    ? '<span class="ep-mod-target-flag">Скрыто модератором</span> '
                    : ""}
                ${esc(rep.quote)}
              </blockquote>

              <div class="ep-mod-reporter-note"><strong>Пояснение заявителя:</strong> «${esc(rep.complaintText)}»</div>

              <div class="ep-mod-meta">
                <span class="ep-mod-meta-item">Автор: <strong>${esc(rep.author)}</strong></span>
                <span class="ep-mod-meta-item">Пожаловался: <strong>${esc(rep.reporter)}</strong></span>
                <span class="ep-mod-meta-item">Раздел: <strong>${esc(rep.sectionLabel)}</strong></span>
              </div>

              ${rep.note && !isNoteOpen ? `<div class="ep-mod-note"><strong>Заметка модератора:</strong> ${esc(rep.note)}</div>` : ""}

              ${isNoteOpen ? `
                <div class="ep-mod-note-editor">
                  <textarea rows="2" maxlength="500" data-mod-note-input placeholder="Внутренняя заметка для команды модерации…">${esc(rep.note)}</textarea>
                  <div class="ep-mod-note-editor-actions">
                    <button type="button" class="btn btn-primary btn-sm" data-mod-note-save="${esc(rep.id)}">Сохранить заметку</button>
                    <button type="button" class="btn btn-sm" data-mod-note-cancel>Отмена</button>
                  </div>
                </div>` : ""}

              ${!compact ? `
              <div class="ep-report-presets">
                ${REPORT_PRESETS.map((p) => `<button type="button" class="ep-preset-chip" data-preset="${esc(p)}">${esc(p)}</button>`).join("")}
              </div>` : ""}

              <input class="ep-report-reason-input" type="text" maxlength="500" aria-label="Комментарий к решению" placeholder="Комментарий к решению (необязательно)…" value="${esc(rep.isHidden ? "Материал восстановлен модератором" : "")}">

              <div class="ep-mod-actions">
                <button type="button" class="ep-adm-action-btn" data-mod-open-hash="${esc(rep.openHash)}" title="Открыть объект на сайте без смены профиля">Открыть объект</button>
                ${canEditObj ? `<button type="button" class="ep-adm-action-btn" data-mod-edit-section="${esc(rep.editSection)}" data-mod-edit-id="${esc(rep.editId)}" title="Открыть карточку объекта в редакторе админки">Редактировать объект</button>` : ""}
                ${rep.status.code === "new" ? `<button type="button" class="ep-adm-action-btn is-warn" data-report-action="progress" data-report-id="${esc(rep.id)}" title="Перевести жалобу в статус «В работе»">В работу</button>` : ""}
                ${rep.isHidden || rep.isDeleted
                  ? `<button type="button" class="ep-adm-action-btn is-ok" data-report-action="restore" data-report-id="${esc(rep.id)}" title="Вернуть скрытый контент на сайт">Восстановить</button>`
                  : `<button type="button" class="ep-adm-action-btn is-danger" data-report-action="hide" data-report-id="${esc(rep.id)}" title="Скрыть контент с публичных страниц">Скрыть контент</button>`}
                ${!rep.isDeleted ? `<button type="button" class="ep-adm-action-btn is-danger" data-report-action="delete" data-report-id="${esc(rep.id)}" title="Удалить контент с возможностью отмены">Удалить контент</button>` : ""}
                ${rep.status.code !== "resolved" ? `<button type="button" class="ep-adm-action-btn is-ok" data-report-action="resolve" data-report-id="${esc(rep.id)}" title="Отметить жалобу как решённую">Отметить решённой</button>` : ""}
                ${rep.status.code !== "dismissed" ? `<button type="button" class="ep-adm-action-btn" data-report-action="dismiss" data-report-id="${esc(rep.id)}" title="Отклонить жалобу без скрытия контента">Отклонить жалобу</button>` : ""}
                <button type="button" class="ep-adm-action-btn" data-mod-note-toggle="${esc(rep.id)}" title="Добавить или изменить заметку модератора">Заметка модератора</button>
              </div>
            </article>`;
        }).join("")}</div>`
      : `<div class="ep-adm-empty">По выбранным фильтрам жалоб нет — на сайте чисто.</div>`;

    const decisionsHtml = `
      <div class="ep-mod-decisions">
        <button class="btn btn-sm" type="button" data-toggle-decisions aria-expanded="${f.showDecisions}">Последние решения (${decisions.length})</button>
        <div class="ep-decisions-list" data-decisions-list ${f.showDecisions ? "" : "hidden"}>
          ${decisions.length
            ? decisions.map((d) => `<div class="ep-decision-row"><strong>${esc(d.decisionLabel)}</strong> · ${esc(d.title)} · ${esc(d.reason)}<br><small>${esc(d.createdLabel)} · Модератор: ${esc(d.moderator)}</small></div>`).join("")
            : '<p style="font-size:12px; color:var(--text-muted); margin:6px 0;">Решений пока нет.</p>'}
        </div>
      </div>`;

    return `<div class="ep-mod-queue" data-mod-queue>${kpiHtml}${toolbarHtml}${bulkBarHtml}${listHtml}${decisionsHtml}</div>`;
  }

  function bindModerationQueue(rootEl, ctx, rerender) {
    const queue = rootEl.querySelector("[data-mod-queue]");
    if (!queue) return;
    const f = uiState.filters.reports;
    const store = getStore();
    const data = getActiveData(ctx?.data);

    let searchTimer = null;
    const searchInput = queue.querySelector("[data-mod-search]");
    if (searchInput) {
      searchInput.oninput = () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          f.query = searchInput.value;
          rerender();
        }, 120);
      };
    }

    const typeSel = queue.querySelector("[data-mod-filter-type]");
    if (typeSel) typeSel.onchange = () => { f.type = typeSel.value; rerender(); };
    const reasonSel = queue.querySelector("[data-mod-filter-reason]");
    if (reasonSel) reasonSel.onchange = () => { f.reason = reasonSel.value; rerender(); };

    queue.onclick = async (e) => {
      const kpiBtn = e.target.closest("[data-mod-kpi]");
      if (kpiBtn) {
        f.status = kpiBtn.dataset.modKpi;
        rerender();
        return;
      }
      if (e.target.closest("[data-mod-reset]")) {
        f.status = "all"; f.type = "all"; f.reason = "all"; f.query = "";
        rerender();
        return;
      }
      if (e.target.closest("[data-reports-reload]")) {
        await refreshReports(ctx);
        rerender();
        return;
      }
      const toggleDec = e.target.closest("[data-toggle-decisions]");
      if (toggleDec) {
        f.showDecisions = !f.showDecisions;
        rerender();
        return;
      }
      const preset = e.target.closest("[data-preset]");
      if (preset) {
        const card = preset.closest("[data-report-card]");
        const inp = card?.querySelector(".ep-report-reason-input");
        if (inp) inp.value = preset.dataset.preset;
        return;
      }
      const openHashBtn = e.target.closest("[data-mod-open-hash]");
      if (openHashBtn) {
        drawerApi?.close?.();
        navigateHash(openHashBtn.dataset.modOpenHash, ctx);
        return;
      }
      const editObjBtn = e.target.closest("[data-mod-edit-section]");
      if (editObjBtn) {
        const sec = editObjBtn.dataset.modEditSection;
        const id = editObjBtn.dataset.modEditId;
        drawerApi?.close?.();
        navigateHash(`#/admin/${encodeURIComponent(sec)}/${encodeURIComponent(id)}`, ctx);
        return;
      }
      const noteToggle = e.target.closest("[data-mod-note-toggle]");
      if (noteToggle) {
        const id = noteToggle.dataset.modNoteToggle;
        f.editingNoteId = f.editingNoteId === id ? null : id;
        rerender();
        return;
      }
      if (e.target.closest("[data-mod-note-cancel]")) {
        f.editingNoteId = null;
        rerender();
        return;
      }
      const noteSave = e.target.closest("[data-mod-note-save]");
      if (noteSave) {
        const id = noteSave.dataset.modNoteSave;
        const card = noteSave.closest("[data-report-card]");
        const text = card?.querySelector("[data-mod-note-input]")?.value?.trim() || "";
        store.updateReportState(id, { note: text });
        f.editingNoteId = null;
        notify("Заметка модератора сохранена", ctx);
        rerender();
        return;
      }
      const bulkBtn = e.target.closest("[data-mod-bulk]");
      if (bulkBtn) {
        const action = bulkBtn.dataset.modBulk;
        const allReps = getFormattedReports(data);
        const targets = allReps.filter((r) => f.selected.has(r.id));
        if (!targets.length) return;
        for (const rep of targets) {
          await performModerationAction(ctx, rep, action, "");
        }
        f.selected.clear();
        rerender();
        return;
      }
      const actionBtn = e.target.closest("[data-report-action]");
      if (actionBtn) {
        const action = actionBtn.dataset.reportAction;
        const id = actionBtn.dataset.reportId;
        const card = actionBtn.closest("[data-report-card]");
        const reason = card?.querySelector(".ep-report-reason-input")?.value?.trim() || "";
        const rep = getFormattedReports(data).find((r) => r.id === id);
        if (!rep) return;
        actionBtn.disabled = true;
        try {
          await performModerationAction(ctx, rep, action, reason);
        } finally {
          if (actionBtn.isConnected) actionBtn.disabled = false;
        }
        rerender();
      }
    };

    queue.onchange = (e) => {
      if (e.target.matches("[data-mod-select-all]")) {
        const checked = e.target.checked;
        queue.querySelectorAll("[data-mod-select]").forEach((cb) => {
          const id = cb.dataset.modSelect;
          if (checked) f.selected.add(id);
          else f.selected.delete(id);
        });
        rerender();
        return;
      }
      if (e.target.matches("[data-mod-select]")) {
        const id = e.target.dataset.modSelect;
        if (e.target.checked) f.selected.add(id);
        else f.selected.delete(id);
        rerender();
      }
    };
  }

  // =========================================================================
  // ENTITY FORM BUILDERS (Multi-field CRUD forms for Drawer & Admin Studio)
  // =========================================================================

  function renderStatusSegmented(currentStatus = "published") {
    const store = getStore();
    return `
      <div class="ep-adm-field">
        <span class="ep-adm-field-label">Статус публикации</span>
        <div class="ep-adm-seg" role="radiogroup" aria-label="Статус публикации">
          ${Object.entries(store.ENTITY_STATUSES).map(([code, label]) => `
            <button type="button" class="ep-adm-seg-btn${currentStatus === code ? " is-active" : ""}" data-status-seg="${esc(code)}" aria-pressed="${currentStatus === code}">${esc(label)}</button>`).join("")}
        </div>
        <input type="hidden" name="status" value="${esc(currentStatus)}">
      </div>`;
  }

  function renderImagePreviewField(imageUrl = "", label = "Обложка / фото (URL или ./assets/...)") {
    return `
      <div class="ep-adm-field">
        <label>${esc(label)}<input type="text" name="image" maxlength="500" value="${esc(imageUrl)}" placeholder="./assets/... или https://..." data-img-preview-input></label>
        <div class="ep-adm-img-preview">
          <div class="ep-adm-img-preview-box" data-img-preview-box>
            ${imageUrl ? `<img src="${esc(imageUrl)}" alt="Предпросмотр обложки" onerror="this.style.display='none'">` : `<span>Нет изображения</span>`}
          </div>
          <div class="ep-adm-img-preview-meta">Поддерживаются локальные пути <code>./assets/...</code> и безопасные <code>https://</code> ссылки.</div>
        </div>
      </div>`;
  }

  function renderEntityFormFields(kind, item = {}, { compact = false } = {}) {
    const store = getStore();
    const status = item.status || "published";

    if (kind === "news") {
      const cat = item.category || "new_bikes";
      const summaryText = Array.isArray(item.summary) ? item.summary.join("\n") : String(item.summary || "");
      const fullTextVal = Array.isArray(item.fullText) ? item.fullText.join("\n\n") : String(item.fullText || "");
      const galleryVal = Array.isArray(item.images) ? item.images.join("\n") : "";
      const sources = Array.isArray(item.sources) && item.sources.length ? item.sources : [{ name: "", url: "" }];
      return `
        ${renderStatusSegmented(status)}
        <div class="ep-adm-field"><label>Заголовок новости *<input type="text" name="title" required maxlength="300" value="${esc(item.title || "")}" placeholder="Например: Новый KTM 300 EXC 2027"></label></div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Рубрика<select name="category">${Object.entries(store.NEWS_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${cat === k ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label></div>
          <div class="ep-adm-field"><label>Регион<input type="text" name="region" maxlength="80" value="${esc(item.region || "РФ")}" placeholder="РФ / Мир / МО"></label></div>
        </div>
        <div class="ep-adm-field"><label>Дата публикации<input type="text" name="published" maxlength="80" value="${esc(item.published || new Date().toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" }))}"></label></div>
        ${renderImagePreviewField(item.image || "", "URL обложки")}
        ${!compact ? `<div class="ep-adm-field"><label>Галерея (по одному URL в строке)<textarea name="images" rows="2" placeholder="./assets/news/n1.jpg">${esc(galleryVal)}</textarea></label></div>` : ""}
        <div class="ep-adm-field"><label>Тезисы (каждый пункт с новой строки)<textarea name="summary" rows="3" placeholder="Ключевой факт 1&#10;Ключевой факт 2">${esc(summaryText)}</textarea></label></div>
        <div class="ep-adm-field"><label>Полный текст новости (абзацы через пустую строку)<textarea name="fullText" rows="5" placeholder="Подробный текст статьи…">${esc(fullTextVal)}</textarea></label></div>
        ${!compact ? `
        <div class="ep-adm-repeater" data-repeater="sources">
          <div class="ep-adm-repeater-head"><strong>Источники</strong><button type="button" class="btn btn-sm" data-repeater-add="sources">+ Источник</button></div>
          <div class="ep-adm-repeater-list" data-repeater-list="sources">
            ${sources.map((s) => `
              <div class="ep-adm-repeater-row">
                <div class="ep-adm-repeater-fields">
                  <input type="text" data-rep-field="name" placeholder="Название источника" value="${esc(s.name || "")}">
                  <input type="url" data-rep-field="url" placeholder="https://..." value="${esc(s.url || "")}">
                </div>
                <button type="button" class="btn btn-sm" data-repeater-remove title="Удалить источник">✕</button>
              </div>`).join("")}
          </div>
        </div>` : ""}`;
    }

    if (kind === "events") {
      const det = item.details || {};
      const lvl = item.level || "hard";
      const type = item.type || "Турнир РФ";
      return `
        ${renderStatusSegmented(status)}
        <div class="ep-adm-field"><label>Название события *<input type="text" name="title" required maxlength="240" value="${esc(item.title || "")}" placeholder="Например: 100% Эндуро — Геленджик"></label></div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Тип события<select name="type">${store.EVENT_TYPES.map((t) => `<option value="${esc(t)}"${type === t ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label></div>
          <div class="ep-adm-field"><label>Уровень сложности<select name="level">${Object.entries(store.EVENT_LEVELS).map(([k, v]) => `<option value="${esc(k)}"${lvl === k ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label></div>
        </div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Дата начала<input type="date" name="startDate" value="${esc(item.startDate || "")}"></label></div>
          <div class="ep-adm-field"><label>Дата окончания<input type="date" name="endDate" value="${esc(item.endDate || "")}"></label></div>
        </div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>День (на плашке)<input type="text" name="day" maxlength="10" value="${esc(item.day || "")}" placeholder="05"></label></div>
          <div class="ep-adm-field"><label>Месяц (на плашке)<input type="text" name="month" maxlength="16" value="${esc(item.month || "")}" placeholder="МАЯ"></label></div>
        </div>
        <div class="ep-adm-field"><label>Локация *<input type="text" name="location" required maxlength="240" value="${esc(item.location || "")}" placeholder="Город, полигон, трасса"></label></div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Источник<input type="text" name="sourceName" maxlength="120" value="${esc(item.sourceName || "")}" placeholder="100enduro.ru"></label></div>
          <div class="ep-adm-field"><label>HTTPS-ссылка<input type="url" name="url" maxlength="500" value="${esc(item.url || "")}" placeholder="https://..."></label></div>
        </div>
        ${renderImagePreviewField(item.image || "", "Обложка события")}
        <fieldset class="ep-adm-fieldset">
          <legend class="ep-adm-fieldset-title">Подробности события</legend>
          <div class="ep-adm-field"><label>Описание<textarea name="detail_description" rows="3">${esc(det.description || "")}</textarea></label></div>
          <div class="ep-adm-field"><label>Маршрут / спецучастки<textarea name="detail_route" rows="2">${esc(det.route || "")}</textarea></label></div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Требования<textarea name="detail_requirements" rows="2">${esc(det.requirements || "")}</textarea></label></div>
            <div class="ep-adm-field"><label>Расписание<textarea name="detail_schedule" rows="2">${esc(det.schedule || "")}</textarea></label></div>
          </div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Стоимость / взнос<input type="text" name="detail_cost" value="${esc(det.cost || "")}"></label></div>
            <div class="ep-adm-field"><label>Точка сбора<input type="text" name="detail_meetingPoint" value="${esc(det.meetingPoint || "")}"></label></div>
          </div>
        </fieldset>`;
    }

    if (kind === "rentals") {
      const classes = Array.isArray(item.classes) ? item.classes : [];
      const bikes = Array.isArray(item.bikes) && item.bikes.length ? item.bikes : [{ name: "", price: "", isNew: false }];
      const freshText = item.freshUpdate?.text || "";
      return `
        ${renderStatusSegmented(status)}
        <div class="ep-adm-field"><label>Название проката *<input type="text" name="name" required maxlength="200" value="${esc(item.name || "")}" placeholder="Например: Enduro Trail House (Дмитровка)"></label></div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Направление / округ<input type="text" name="district" maxlength="120" value="${esc(item.district || "")}" placeholder="Север / Дмитровское ш."></label></div>
          <div class="ep-adm-field"><label>Минимальная цена (₽)<input type="number" name="minPrice" min="0" step="100" value="${esc(item.minPrice ?? "")}"></label></div>
        </div>
        <div class="ep-adm-field"><label>Адрес<input type="text" name="address" maxlength="300" value="${esc(item.address || "")}"></label></div>
        <div class="ep-adm-field"><label>Примечание к тарифу<input type="text" name="priceNote" maxlength="300" value="${esc(item.priceNote || "")}" placeholder="от 7 500 ₽ / 2 часа с полным экипом"></label></div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Широта (lat)<input type="text" name="lat" value="${esc(item.lat ?? "")}" placeholder="56.25"></label></div>
          <div class="ep-adm-field"><label>Долгота (lng)<input type="text" name="lng" value="${esc(item.lng ?? "")}" placeholder="37.48"></label></div>
        </div>
        <div class="ep-adm-field">
          <span class="ep-adm-field-label">Классы техники</span>
          <div class="ep-adm-status-chips">
            ${Object.entries(store.RENTAL_CLASSES).map(([code, lbl]) => `
              <label class="ep-adm-chip"><input type="checkbox" name="classes" value="${esc(code)}" ${classes.includes(code) ? "checked" : ""}> ${esc(lbl)}</label>`).join("")}
          </div>
        </div>
        <div class="ep-adm-toggle-row">
          <div class="ep-adm-toggle-copy"><span class="ep-adm-toggle-title">Экипировка включена</span><span class="ep-adm-toggle-sub">Выдаётся шлем, боты, защита</span></div>
          <label class="settings-switch"><input type="checkbox" name="hasGear" ${item.hasGear ? "checked" : ""}><span class="settings-switch-slider"></span></label>
        </div>
        <div class="ep-adm-toggle-row">
          <div class="ep-adm-toggle-copy"><span class="ep-adm-toggle-title">Выезд с гидом</span><span class="ep-adm-toggle-sub">Сопровождение инструктора по маршруту</span></div>
          <label class="settings-switch"><input type="checkbox" name="hasGuide" ${item.hasGuide ? "checked" : ""}><span class="settings-switch-slider"></span></label>
        </div>
        <div class="ep-adm-field"><label>Свежее обновление парка / о базе<textarea name="freshUpdateText" rows="2" maxlength="500">${esc(freshText)}</textarea></label></div>
        ${renderImagePreviewField(item.image || "", "Фото базы")}
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Сайт (HTTPS)<input type="url" name="website" value="${esc(item.website || "")}" placeholder="https://..."></label></div>
          <div class="ep-adm-field"><label>Telegram (HTTPS)<input type="url" name="telegram" value="${esc(item.telegram || "")}" placeholder="https://t.me/..."></label></div>
        </div>
        <div class="ep-adm-field"><label>VK (HTTPS)<input type="url" name="vk" value="${esc(item.vk || "")}" placeholder="https://vk.com/..."></label></div>
        ${!compact ? `
        <div class="ep-adm-repeater" data-repeater="bikes">
          <div class="ep-adm-repeater-head"><strong>Парк байков</strong><button type="button" class="btn btn-sm" data-repeater-add="bikes">+ Байк</button></div>
          <div class="ep-adm-repeater-list" data-repeater-list="bikes">
            ${bikes.map((b) => `
              <div class="ep-adm-repeater-row">
                <div class="ep-adm-repeater-fields">
                  <input type="text" data-rep-field="name" placeholder="Модель байка" value="${esc(b.name || "")}">
                  <input type="text" data-rep-field="price" placeholder="Цена (напр. 7 500 ₽ / 2 ч)" value="${esc(b.price || "")}">
                  <label class="ep-adm-chip"><input type="checkbox" data-rep-field="isNew" ${b.isNew ? "checked" : ""}> NEW</label>
                </div>
                <button type="button" class="btn btn-sm" data-repeater-remove title="Удалить байк">✕</button>
              </div>`).join("")}
          </div>
        </div>` : ""}`;
    }

    if (kind === "products") {
      const cat = item.category || "equip";
      const sub = item.subcategory || "boots";
      const img = item.image || (Array.isArray(item.images) ? item.images[0] : "") || "";
      const firstVariant = Array.isArray(item.variants) && item.variants[0] ? item.variants[0] : { label: "Базовый", offers: [{ store: "", price: "", oldPrice: "", inStock: true, url: "" }] };
      const offers = Array.isArray(firstVariant.offers) && firstVariant.offers.length ? firstVariant.offers : [{ store: "", price: "", oldPrice: "", inStock: true, url: "" }];
      return `
        ${renderStatusSegmented(status)}
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Название товара *<input type="text" name="name" required maxlength="240" value="${esc(item.name || "")}"></label></div>
          <div class="ep-adm-field"><label>Бренд *<input type="text" name="brand" required maxlength="120" value="${esc(item.brand || "")}"></label></div>
        </div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Категория<select name="category">${Object.entries(store.SHOP_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${cat === k ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label></div>
          <div class="ep-adm-field"><label>Подкатегория<select name="subcategory">${Object.entries(store.SHOP_SUBCATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${sub === k ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label></div>
        </div>
        ${renderImagePreviewField(img, "Фото товара")}
        <div class="ep-adm-field"><label>Основной вариант / размер<input type="text" name="variantLabel" value="${esc(firstVariant.label || "Базовый")}" placeholder="Например: 42 EU / L"></label></div>
        ${!compact ? `
        <div class="ep-adm-repeater" data-repeater="offers">
          <div class="ep-adm-repeater-head"><strong>Предложения магазинов</strong><button type="button" class="btn btn-sm" data-repeater-add="offers">+ Предложение</button></div>
          <div class="ep-adm-repeater-list" data-repeater-list="offers">
            ${offers.map((o) => `
              <div class="ep-adm-repeater-row">
                <div class="ep-adm-repeater-fields">
                  <input type="text" data-rep-field="store" placeholder="Магазин" value="${esc(o.store || "")}">
                  <input type="number" data-rep-field="price" placeholder="Цена ₽" value="${esc(o.price ?? "")}">
                  <input type="number" data-rep-field="oldPrice" placeholder="Старая цена" value="${esc(o.oldPrice ?? "")}">
                  <input type="url" data-rep-field="url" placeholder="https://..." value="${esc(o.url || "")}">
                  <label class="ep-adm-chip"><input type="checkbox" data-rep-field="inStock" ${o.inStock !== false ? "checked" : ""}> В наличии</label>
                </div>
                <button type="button" class="btn btn-sm" data-repeater-remove title="Удалить предложение">✕</button>
              </div>`).join("")}
          </div>
        </div>` : ""}`;
    }

    if (kind === "forumPosts") {
      const tag = item.tag || FORUM_TAGS[0];
      return `
        ${renderStatusSegmented(status)}
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Тег темы<select name="tag">${FORUM_TAGS.map((t) => `<option value="${esc(t)}"${tag === t ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label></div>
          <div class="ep-adm-field"><label>Автор<input type="text" name="author" maxlength="80" value="${esc(item.author || getActiveNick())}"></label></div>
        </div>
        <div class="ep-adm-field"><label>Текст поста *<textarea name="text" required rows="5" maxlength="4000">${esc(item.text || "")}</textarea></label></div>
        <div class="ep-adm-toggle-row">
          <div class="ep-adm-toggle-copy"><span class="ep-adm-toggle-title">Закрепить наверху форума</span><span class="ep-adm-toggle-sub">Важное объявление или гайд</span></div>
          <label class="settings-switch"><input type="checkbox" name="pinned" ${item.pinned ? "checked" : ""}><span class="settings-switch-slider"></span></label>
        </div>`;
    }

    if (kind === "channels") {
      const plat = item.platform || "Telegram";
      const tagsStr = Array.isArray(item.tags) ? item.tags.join(", ") : "";
      return `
        ${renderStatusSegmented(status)}
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Название источника *<input type="text" name="title" required maxlength="160" value="${esc(item.title || "")}"></label></div>
          <div class="ep-adm-field"><label>Платформа<select name="platform">${["Telegram", "VK", "Web"].map((p) => `<option value="${esc(p)}"${plat === p ? " selected" : ""}>${esc(p)}</option>`).join("")}</select></label></div>
        </div>
        <div class="ep-adm-grid-2">
          <div class="ep-adm-field"><label>Регион<input type="text" name="region" maxlength="80" value="${esc(item.region || "РФ")}"></label></div>
          <div class="ep-adm-field"><label>Теги (через запятую)<input type="text" name="tags" value="${esc(tagsStr)}" placeholder="Техника, Обзоры, Гонки"></label></div>
        </div>
        <div class="ep-adm-field"><label>HTTPS-ссылка *<input type="url" name="url" required value="${esc(item.url || "")}" placeholder="https://t.me/..."></label></div>
        <div class="ep-adm-toggle-row">
          <div class="ep-adm-toggle-copy"><span class="ep-adm-toggle-title">Автопарсинг новостей</span><span class="ep-adm-toggle-sub">Собирать новые материалы из этого источника</span></div>
          <label class="settings-switch"><input type="checkbox" name="autoParse" ${item.autoParse !== false ? "checked" : ""}><span class="settings-switch-slider"></span></label>
        </div>`;
    }

    if (kind === "support") {
      const supportUrl = store.loadStore().settings.supportUrl || "";
      return `
        <div class="ep-adm-field">
          <label>HTTPS-ссылка на поддержку проекта<input type="url" name="url" value="${esc(supportUrl)}" placeholder="https://... (оставьте пустым, чтобы скрыть блок)"></label>
        </div>`;
    }

    return "";
  }

  function bindFormInteractiveControls(form) {
    if (!form) return;
    // Segmented status buttons
    form.addEventListener("click", (e) => {
      const seg = e.target.closest("[data-status-seg]");
      if (seg) {
        const val = seg.dataset.statusSeg;
        form.querySelectorAll("[data-status-seg]").forEach((b) => {
          const activeSeg = b.dataset.statusSeg === val;
          b.classList.toggle("is-active", activeSeg);
          b.setAttribute("aria-pressed", String(activeSeg));
        });
        const hidden = form.querySelector('input[name="status"]');
        if (hidden) hidden.value = val;
        return;
      }
      const remBtn = e.target.closest("[data-repeater-remove]");
      if (remBtn) {
        const row = remBtn.closest(".ep-adm-repeater-row");
        row?.remove();
        return;
      }
      const addBtn = e.target.closest("[data-repeater-add]");
      if (addBtn) {
        const type = addBtn.dataset.repeaterAdd;
        const list = form.querySelector(`[data-repeater-list="${type}"]`);
        if (!list) return;
        const row = document.createElement("div");
        row.className = "ep-adm-repeater-row";
        if (type === "sources") {
          row.innerHTML = `<div class="ep-adm-repeater-fields"><input type="text" data-rep-field="name" placeholder="Название источника"><input type="url" data-rep-field="url" placeholder="https://..."></div><button type="button" class="btn btn-sm" data-repeater-remove title="Удалить">✕</button>`;
        } else if (type === "bikes") {
          row.innerHTML = `<div class="ep-adm-repeater-fields"><input type="text" data-rep-field="name" placeholder="Модель байка"><input type="text" data-rep-field="price" placeholder="Цена"><label class="ep-adm-chip"><input type="checkbox" data-rep-field="isNew"> NEW</label></div><button type="button" class="btn btn-sm" data-repeater-remove title="Удалить">✕</button>`;
        } else if (type === "offers") {
          row.innerHTML = `<div class="ep-adm-repeater-fields"><input type="text" data-rep-field="store" placeholder="Магазин"><input type="number" data-rep-field="price" placeholder="Цена ₽"><input type="number" data-rep-field="oldPrice" placeholder="Старая цена"><input type="url" data-rep-field="url" placeholder="https://..."><label class="ep-adm-chip"><input type="checkbox" data-rep-field="inStock" checked> В наличии</label></div><button type="button" class="btn btn-sm" data-repeater-remove title="Удалить">✕</button>`;
        }
        list.append(row);
      }
    });

    // Live image preview
    const imgInput = form.querySelector("[data-img-preview-input]");
    const imgBox = form.querySelector("[data-img-preview-box]");
    if (imgInput && imgBox) {
      imgInput.addEventListener("input", () => {
        const val = imgInput.value.trim();
        imgBox.innerHTML = val
          ? `<img src="${esc(val)}" alt="Предпросмотр обложки" onerror="this.style.display='none'">`
          : `<span>Нет изображения</span>`;
      });
    }
  }

  function extractEntityFormPayload(kind, form, existingItem = {}) {
    const store = getStore();
    const val = (name) => form.elements[name]?.value?.trim() || "";
    const status = val("status") || "published";

    // Clear old validation states
    form.querySelectorAll(".is-invalid").forEach((el) => el.classList.remove("is-invalid"));
    form.querySelectorAll(".field-error").forEach((el) => el.remove());

    const failField = (name, msg) => {
      const inp = form.elements[name];
      const wrap = inp?.closest?.(".ep-adm-field");
      if (wrap) {
        wrap.classList.add("is-invalid");
        const err = document.createElement("div");
        err.className = "field-error";
        err.textContent = msg;
        wrap.append(err);
      }
      inp?.focus?.();
      return { error: msg };
    };

    const checkHttpsIfSet = (name) => {
      const u = val(name);
      if (u && !store.isValidHttpsUrl(u)) return failField(name, "Нужна корректная HTTPS-ссылка без логина и пароля.");
      return null;
    };

    if (kind === "support") {
      const err = checkHttpsIfSet("url");
      if (err) return err;
      return { data: { url: val("url") } };
    }

    if (kind === "news") {
      const title = val("title");
      if (!title) return failField("title", "Укажите заголовок новости.");
      const image = val("image");
      const galleryRaw = val("images");
      const images = galleryRaw
        ? galleryRaw.split(/\n+/).map((s) => s.trim()).filter(Boolean)
        : (image ? [image] : existingItem.images || []);
      const summary = val("summary").split(/\n+/).map((s) => s.trim()).filter(Boolean);
      const fullText = val("fullText").split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
      const sources = [];
      form.querySelectorAll('[data-repeater-list="sources"] .ep-adm-repeater-row').forEach((row) => {
        const sName = row.querySelector('[data-rep-field="name"]')?.value?.trim() || "";
        const sUrl = row.querySelector('[data-rep-field="url"]')?.value?.trim() || "";
        if (sName && sUrl && store.isValidHttpsUrl(sUrl)) sources.push({ name: sName, url: sUrl });
      });
      return {
        data: {
          ...existingItem,
          title,
          category: val("category") || "new_bikes",
          region: val("region") || "РФ",
          published: val("published") || existingItem.published || "",
          publishedIso: existingItem.publishedIso || new Date().toISOString(),
          image,
          images,
          summary,
          fullText,
          sources: sources.length ? sources : (existingItem.sources || []),
          comments: existingItem.comments || [],
          status
        }
      };
    }

    if (kind === "events") {
      const title = val("title");
      if (!title) return failField("title", "Укажите название события.");
      const location = val("location");
      if (!location) return failField("location", "Укажите локацию.");
      const urlErr = checkHttpsIfSet("url");
      if (urlErr) return urlErr;
      const image = val("image");
      return {
        data: {
          ...existingItem,
          title,
          type: val("type") || "Турнир РФ",
          level: val("level") || "hard",
          startDate: val("startDate"),
          endDate: val("endDate"),
          day: val("day") || (val("startDate") ? val("startDate").slice(8, 10) : ""),
          month: val("month") || "",
          location,
          sourceName: val("sourceName"),
          url: val("url"),
          image,
          images: image ? [image, ...(existingItem.images || []).filter((x) => x !== image)] : (existingItem.images || []),
          details: {
            ...(existingItem.details || {}),
            description: val("detail_description"),
            route: val("detail_route"),
            requirements: val("detail_requirements"),
            schedule: val("detail_schedule"),
            cost: val("detail_cost"),
            meetingPoint: val("detail_meetingPoint")
          },
          reviews: existingItem.reviews || [],
          status
        }
      };
    }

    if (kind === "rentals") {
      const name = val("name");
      if (!name) return failField("name", "Укажите название проката.");
      for (const uField of ["website", "vk", "telegram"]) {
        const uErr = checkHttpsIfSet(uField);
        if (uErr) return uErr;
      }
      const checkedClasses = [...form.querySelectorAll('input[name="classes"]:checked')].map((c) => c.value);
      const bikes = [];
      form.querySelectorAll('[data-repeater-list="bikes"] .ep-adm-repeater-row').forEach((row) => {
        const bName = row.querySelector('[data-rep-field="name"]')?.value?.trim() || "";
        const bPrice = row.querySelector('[data-rep-field="price"]')?.value?.trim() || "";
        const bNew = Boolean(row.querySelector('[data-rep-field="isNew"]')?.checked);
        if (bName) bikes.push({ name: bName, price: bPrice, isNew: bNew });
      });
      const minPriceNum = val("minPrice") !== "" ? Number(val("minPrice")) : (existingItem.minPrice ?? 0);
      const latVal = val("lat") !== "" ? Number(val("lat")) : existingItem.lat;
      const lngVal = val("lng") !== "" ? Number(val("lng")) : existingItem.lng;
      const freshText = val("freshUpdateText");
      return {
        data: {
          ...existingItem,
          name,
          district: val("district"),
          address: val("address"),
          minPrice: Number.isFinite(minPriceNum) ? minPriceNum : 0,
          priceNote: val("priceNote"),
          lat: Number.isFinite(latVal) ? latVal : undefined,
          lng: Number.isFinite(lngVal) ? lngVal : undefined,
          classes: checkedClasses.length ? checkedClasses : (existingItem.classes || []),
          hasGear: Boolean(form.elements.hasGear?.checked),
          hasGuide: Boolean(form.elements.hasGuide?.checked),
          freshUpdate: freshText ? { updatedAt: new Date().toISOString().slice(0, 10), text: freshText } : null,
          image: val("image"),
          website: val("website"),
          vk: val("vk"),
          telegram: val("telegram"),
          bikes: form.querySelector('[data-repeater-list="bikes"]') ? bikes : (existingItem.bikes || []),
          reviews: existingItem.reviews || [],
          status
        }
      };
    }

    if (kind === "products") {
      const name = val("name");
      if (!name) return failField("name", "Укажите название товара.");
      const brand = val("brand");
      if (!brand) return failField("brand", "Укажите бренд.");
      const img = val("image");
      const variantLabel = val("variantLabel") || "Базовый";
      const offers = [];
      form.querySelectorAll('[data-repeater-list="offers"] .ep-adm-repeater-row').forEach((row) => {
        const oStore = row.querySelector('[data-rep-field="store"]')?.value?.trim() || "";
        const oPrice = Number(row.querySelector('[data-rep-field="price"]')?.value);
        const oOldRaw = row.querySelector('[data-rep-field="oldPrice"]')?.value?.trim() || "";
        const oUrl = row.querySelector('[data-rep-field="url"]')?.value?.trim() || "";
        const oStock = Boolean(row.querySelector('[data-rep-field="inStock"]')?.checked);
        if (oStore && Number.isFinite(oPrice) && oPrice > 0) {
          offers.push({
            store: oStore,
            price: oPrice,
            oldPrice: oOldRaw && Number.isFinite(Number(oOldRaw)) ? Number(oOldRaw) : null,
            inStock: oStock,
            url: store.isValidHttpsUrl(oUrl) ? oUrl : ""
          });
        }
      });
      const existingVariants = Array.isArray(existingItem.variants) && existingItem.variants.length
        ? existingItem.variants.map((v) => ({ ...v }))
        : [{ label: variantLabel, offers: [] }];
      existingVariants[0] = {
        ...existingVariants[0],
        label: variantLabel,
        offers: form.querySelector('[data-repeater-list="offers"]') ? offers : (existingVariants[0].offers || [])
      };
      return {
        data: {
          ...existingItem,
          name,
          brand,
          category: val("category") || "equip",
          subcategory: val("subcategory") || "boots",
          image: img,
          images: img ? [img, ...(existingItem.images || []).filter((x) => x !== img)] : (existingItem.images || []),
          variants: existingVariants,
          reviews: existingItem.reviews || [],
          status
        }
      };
    }

    if (kind === "forumPosts") {
      const text = val("text");
      if (!text) return failField("text", "Введите текст поста.");
      return {
        data: {
          ...existingItem,
          tag: val("tag") || FORUM_TAGS[0],
          author: val("author") || getActiveNick(),
          text,
          pinned: Boolean(form.elements.pinned?.checked),
          time: existingItem.time || "только что",
          created: existingItem.created || Date.now(),
          likes: existingItem.likes || 0,
          replies: existingItem.replies || [],
          status
        }
      };
    }

    if (kind === "channels") {
      const title = val("title");
      if (!title) return failField("title", "Укажите название источника.");
      const uErr = checkHttpsIfSet("url");
      if (uErr) return uErr;
      if (!val("url")) return failField("url", "Укажите HTTPS-ссылку.");
      const tags = val("tags").split(",").map((t) => t.trim()).filter(Boolean);
      return {
        data: {
          ...existingItem,
          title,
          platform: val("platform") || "Telegram",
          region: val("region") || "РФ",
          tags,
          url: val("url"),
          autoParse: Boolean(form.elements.autoParse?.checked),
          status
        }
      };
    }

    return { error: "Неизвестный раздел." };
  }

  async function syncEntityToWorker(ctx, kind, prevItem, nextItem) {
    if (!ctx?.request || !nextItem?.id || !Object.hasOwn(schema, kind)) return;
    const allowedFields = schema[kind].slice(1);
    for (const field of allowedFields) {
      const prevVal = prevItem ? prevItem[field] : undefined;
      const nextVal = nextItem[field];
      if (nextVal === undefined || String(nextVal) === String(prevVal ?? "")) continue;
      if (typeof nextVal !== "string" && typeof nextVal !== "number" && typeof nextVal !== "boolean") continue;
      const strVal = String(nextVal).trim();
      if (!strVal) continue;
      try {
        const preview = await ctx.request("editor", { mode: "preview", kind, target: nextItem.id, field, value: strVal }, true);
        if (preview && !preview.offline && preview.ok !== false && preview.version !== undefined) {
          await ctx.request("editor", { mode: "save", kind, target: nextItem.id, field, value: strVal, version: preview.version }, true);
        }
      } catch {
        // Offline / Worker unavailable — local persistence already succeeded
        break;
      }
    }
  }

  function renderChangeLogHtml(data, serverHistory = []) {
    const store = getStore();
    const localLog = store.loadStore().changeLog || [];
    const combined = [
      ...localLog.map((c) => ({
        id: c.id,
        source: "local",
        kind: c.kind,
        target: c.target,
        title: c.title || store.resolveEntity(c.kind, c.target, data).title,
        fieldLabel: c.field === "create" ? "Создание" : c.field === "update" ? "Редактирование" : c.field === "delete" ? "Удаление" : c.field === "publish_queue" ? "Публикация из очереди" : (store.FIELD_LABELS[c.field] || c.field),
        before: c.beforeValue,
        after: c.afterValue,
        author: c.author || "Dedwyshka",
        created: c.created
      })),
      ...(Array.isArray(serverHistory) ? serverHistory.map((row) => {
        const resolved = store.resolveEntity(row.kind, row.target, data);
        return {
          id: String(row.id),
          source: "server",
          kind: row.kind,
          target: row.target,
          title: resolved.title,
          fieldLabel: store.FIELD_LABELS[row.field] || row.field,
          before: row.before_value,
          after: row.value ?? "сброс",
          author: row.author || "Dedwyshka",
          created: row.created
        };
      }) : [])
    ].sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0)).slice(0, 40);

    if (!combined.length) {
      return '<div class="ep-adm-empty">История правок пока пуста.</div>';
    }
    return `<div class="ep-adm-history-list">${combined.map((row) => `
      <div class="ep-adm-history-row">
        <div>
          <strong>${esc(row.title)}</strong> · ${esc(row.fieldLabel)}
          <div class="ep-adm-row-sub">${row.before ? `${esc(String(row.before).slice(0, 80))} → ` : ""}${esc(String(row.after ?? "").slice(0, 120))}</div>
          <small>${esc(formatTime(row.created))} · ${esc(row.author)}</small>
        </div>
        <button type="button" class="link-btn" data-undo-change="${esc(row.id)}" data-undo-source="${esc(row.source)}">↺ Откатить</button>
      </div>`).join("")}</div>`;
  }

  // =========================================================================
  // UPGRADED SLIDE-OVER DRAWER (.ep-admin-drawer.ep-adm-drawer-wide)
  // =========================================================================

  function open({ data, state, request, refresh, showToast, navigateTo, tab = "editor", kind = "rentals", target = "", field } = {}) {
    const ctx = {
      data: data || ownerCtx?.data || studioCtx?.DATA || {},
      state: state || ownerCtx?.state || studioCtx?.state || {},
      request: request || ownerCtx?.request || studioCtx?.request,
      refresh: refresh || ownerCtx?.refresh || studioCtx?.onDataChange || (() => {}),
      showToast: showToast || ownerCtx?.showToast || studioCtx?.showToast || (() => {}),
      navigateTo: navigateTo || ownerCtx?.navigateTo || studioCtx?.navigateTo
    };

    if (drawerApi) {
      drawerApi.switchTab(tab);
      if (kind || target) drawerApi.selectEntity(kind || "rentals", target || "");
      return;
    }

    const store = getStore();
    let activeTab = tab === "reports" ? "reports" : "editor";
    let selectedKind = Object.hasOwn(schema, kind) && kind !== "users" ? kind : "rentals";
    let selectedTarget = target || "";
    let isCreatingNew = false;
    let pickerQuery = "";
    let serverHistory = [];

    const backdrop = document.createElement("div");
    backdrop.className = "ep-admin-backdrop";

    const drawer = document.createElement("aside");
    drawer.className = "ep-admin-drawer ep-adm-drawer-wide edit-catalog";
    drawer.setAttribute("open", "");
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-label", "Быстрый редактор и модерация");
    drawer.innerHTML = `
      <div class="ep-admin-drawer-head">
        <div>
          <h2>Быстрый редактор</h2>
          <div class="ep-adm-drawer-head-meta">Администратор · ${esc(getActiveNick(ctx))}</div>
        </div>
        <div style="display:flex; gap:6px; align-items:center;">
          <button class="btn btn-sm" type="button" data-open-full-studio>Полная админка →</button>
          <button class="btn btn-sm" type="button" data-close aria-label="Закрыть панель">✕</button>
        </div>
      </div>
      <div class="ep-admin-drawer-tabs" role="tablist">
        <button class="ep-admin-tab" type="button" role="tab" data-drawer-tab="reports">Жалобы <span data-drawer-reports-count>(${countOpenReports(ctx.data)})</span></button>
        <button class="ep-admin-tab" type="button" role="tab" data-drawer-tab="editor">Редактор и журнал</button>
      </div>
      <div class="ep-admin-drawer-body">
        <section class="ep-admin-panel" data-drawer-panel="reports" hidden></section>
        <section class="ep-admin-panel" data-drawer-panel="editor" hidden></section>
      </div>`;

    const reportsPanel = drawer.querySelector('[data-drawer-panel="reports"]');
    const editorPanel = drawer.querySelector('[data-drawer-panel="editor"]');

    function close() {
      document.removeEventListener("keydown", onKeyDown);
      backdrop.remove();
      drawer.remove();
      drawerApi = null;
    }
    function onKeyDown(e) { if (e.key === "Escape") close(); }

    function renderReportsPanel() {
      updateOwnerBarCounts();
      reportsPanel.innerHTML = renderModerationQueueHtml(ctx.data, { compact: true });
      bindModerationQueue(reportsPanel, ctx, renderReportsPanel);
    }

    function renderEditorPanel() {
      const editableKinds = [
        ["rentals", "Прокаты МО"],
        ["news", "Новости"],
        ["events", "Прохваты и турниры"],
        ["products", "Магазины и товары"],
        ["forumPosts", "Посты форума"],
        ["channels", "Каналы и источники"],
        ["support", "Поддержка проекта"]
      ];
      const items = selectedKind !== "support" ? store.getAllItems(selectedKind, ctx.data) : [];
      if (!isCreatingNew && selectedKind !== "support" && !selectedTarget && items.length) {
        selectedTarget = items[0].id;
      }
      const currentItem = (!isCreatingNew && selectedKind !== "support" && selectedTarget)
        ? items.find((x) => x.id === selectedTarget) || null
        : null;
      const currentResolved = currentItem ? store.resolveEntity(selectedKind, currentItem.id, ctx.data) : null;

      const filteredPicker = items.filter((item) => {
        if (!pickerQuery.trim()) return true;
        const q = pickerQuery.trim().toLowerCase();
        const title = store.getItemTitle(selectedKind, item).toLowerCase();
        const sub = store.getItemSubtitle(selectedKind, item).toLowerCase();
        return title.includes(q) || sub.includes(q);
      }).slice(0, 14);

      const adminSec = store.KIND_META[selectedKind]?.adminSection || "overview";

      editorPanel.innerHTML = `
        <div class="ep-adm-editor-panel">
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field">
              <label>Раздел сайта
                <select data-drawer-kind>
                  ${editableKinds.map(([k, lbl]) => `<option value="${esc(k)}"${selectedKind === k ? " selected" : ""}>${esc(lbl)}</option>`).join("")}
                </select>
              </label>
            </div>
            ${selectedKind !== "support" ? `
            <div class="ep-adm-field" style="justify-content:flex-end;">
              <button type="button" class="btn btn-sm" data-drawer-create-new>${isCreatingNew ? "← К выбору объекта" : "+ Создать новую запись"}</button>
            </div>` : ""}
          </div>

          ${selectedKind !== "support" && !isCreatingNew ? `
          <div class="ep-adm-entity-picker">
            <label>Выбор объекта по названию
              <input type="search" data-picker-search placeholder="Начните вводить название, район или бренд…" value="${esc(pickerQuery)}" autocomplete="off">
            </label>
            ${currentResolved ? `
              <div class="ep-adm-picker-selected">
                <div class="ep-adm-picker-selected-info">
                  <div class="ep-adm-picker-selected-title">${esc(currentResolved.title)}</div>
                  <div class="ep-adm-picker-selected-sub">${esc(currentResolved.subtitle || currentResolved.kindLabel)}</div>
                </div>
                <span class="ep-adm-status-pill is-${esc(currentResolved.status)}">${esc(store.ENTITY_STATUSES[currentResolved.status] || "Опубликовано")}</span>
              </div>` : ""}
            <div class="ep-editor-matches" data-picker-list ${pickerQuery.trim() ? "" : "hidden"}>
              ${filteredPicker.length
                ? filteredPicker.map((item) => `
                  <button type="button" class="ep-editor-match-btn" data-pick-id="${esc(item.id)}">
                    <span>${esc(store.getItemTitle(selectedKind, item))}</span>
                    <small>${esc(store.getItemSubtitle(selectedKind, item) || store.ENTITY_STATUSES[item.status || "published"])}</small>
                  </button>`).join("")
                : '<div style="padding:8px 10px; font-size:12px; color:var(--text-muted);">Ничего не найдено</div>'}
            </div>
            ${!pickerQuery.trim() && items.length > 1 ? `
              <label style="margin-top:6px;">Быстрый выбор из списка
                <select data-picker-select>
                  ${items.map((item) => `<option value="${esc(item.id)}"${item.id === selectedTarget ? " selected" : ""}>${esc(store.getItemTitle(selectedKind, item))}${store.getItemSubtitle(selectedKind, item) ? " · " + esc(store.getItemSubtitle(selectedKind, item).slice(0, 42)) : ""}</option>`).join("")}
                </select>
              </label>` : ""}
          </div>` : ""}

          <form class="form-stack" data-drawer-entity-form novalidate>
            <input type="hidden" name="target" value="${esc(selectedKind === "support" ? "footer" : (isCreatingNew ? "" : selectedTarget))}">
            ${renderEntityFormFields(selectedKind, isCreatingNew ? {} : (currentItem || {}), { compact: true })}
            <p role="status" data-editor-status style="font-size:13px; color:var(--text-secondary); margin:4px 0;"></p>
            <div class="ep-adm-drawer-foot">
              <div class="ep-adm-drawer-foot-group">
                <button class="btn btn-primary" type="submit">Сохранить</button>
                ${selectedKind !== "support" && !isCreatingNew && currentItem ? `
                  <button class="btn btn-sm" type="button" data-drawer-duplicate>Дублировать</button>
                  <button class="btn btn-sm" type="button" data-drawer-delete style="color:var(--bad);">Удалить</button>` : ""}
              </div>
              <button class="link-btn" type="button" data-drawer-open-section="${esc(adminSec)}" data-drawer-open-item="${esc(selectedTarget)}">Открыть в полной админке →</button>
            </div>
          </form>

          <details style="margin-top:14px;">
            <summary>Журнал изменений</summary>
            <div data-history style="margin-top:8px;">${renderChangeLogHtml(ctx.data, serverHistory)}</div>
          </details>
        </div>`;

      const form = editorPanel.querySelector("[data-drawer-entity-form]");
      bindFormInteractiveControls(form);

      const kindSel = editorPanel.querySelector("[data-drawer-kind]");
      kindSel.onchange = () => {
        selectedKind = kindSel.value;
        selectedTarget = "";
        isCreatingNew = false;
        pickerQuery = "";
        renderEditorPanel();
      };

      const createBtn = editorPanel.querySelector("[data-drawer-create-new]");
      if (createBtn) {
        createBtn.onclick = () => {
          isCreatingNew = !isCreatingNew;
          renderEditorPanel();
        };
      }

      const pSearch = editorPanel.querySelector("[data-picker-search]");
      if (pSearch) {
        pSearch.oninput = () => {
          pickerQuery = pSearch.value;
          const list = editorPanel.querySelector("[data-picker-list]");
          if (!list) return;
          const hits = items.filter((item) => {
            const q = pickerQuery.trim().toLowerCase();
            if (!q) return false;
            return store.getItemTitle(selectedKind, item).toLowerCase().includes(q)
              || store.getItemSubtitle(selectedKind, item).toLowerCase().includes(q);
          }).slice(0, 14);
          list.hidden = !pickerQuery.trim();
          list.innerHTML = hits.length
            ? hits.map((item) => `<button type="button" class="ep-editor-match-btn" data-pick-id="${esc(item.id)}"><span>${esc(store.getItemTitle(selectedKind, item))}</span><small>${esc(store.getItemSubtitle(selectedKind, item))}</small></button>`).join("")
            : '<div style="padding:8px 10px; font-size:12px; color:var(--text-muted);">Ничего не найдено</div>';
        };
      }

      const pSelect = editorPanel.querySelector("[data-picker-select]");
      if (pSelect) {
        pSelect.onchange = () => {
          selectedTarget = pSelect.value;
          pickerQuery = "";
          renderEditorPanel();
        };
      }

      editorPanel.onclick = async (e) => {
        const pickBtn = e.target.closest("[data-pick-id]");
        if (pickBtn) {
          selectedTarget = pickBtn.dataset.pickId;
          pickerQuery = "";
          renderEditorPanel();
          return;
        }
        const dupBtn = e.target.closest("[data-drawer-duplicate]");
        if (dupBtn && currentItem) {
          const copy = store.duplicateEntity(selectedKind, currentItem.id, ctx.data, getActiveNick(ctx));
          if (copy) {
            store.applyToData(ctx.data, ctx.state);
            selectedTarget = copy.id;
            notify("Создана копия в статусе «Черновик»", ctx);
            ctx.refresh?.();
            renderEditorPanel();
          }
          return;
        }
        const delBtn = e.target.closest("[data-drawer-delete]");
        if (delBtn && currentItem) {
          const removed = store.deleteEntity(selectedKind, currentItem.id, ctx.data, getActiveNick(ctx));
          if (removed) {
            store.applyToData(ctx.data, ctx.state);
            selectedTarget = "";
            ctx.refresh?.();
            renderEditorPanel();
            showUndoBar(`Удалено: ${removed.title}`, () => {
              store.restoreDeletedEntity(removed.kind, removed.id);
              store.applyToData(ctx.data, ctx.state);
              selectedTarget = removed.id;
              ctx.refresh?.();
              renderEditorPanel();
            }, ctx);
          }
          return;
        }
        const openSecBtn = e.target.closest("[data-drawer-open-section]");
        if (openSecBtn) {
          const sec = openSecBtn.dataset.drawerOpenSection;
          const itm = openSecBtn.dataset.drawerOpenItem;
          close();
          navigateHash(itm && sec !== "settings" ? `#/admin/${sec}/${encodeURIComponent(itm)}` : `#/admin/${sec}`, ctx);
          return;
        }
        const undoBtn = e.target.closest("[data-undo-change]");
        if (undoBtn) {
          const id = undoBtn.dataset.undoChange;
          const src = undoBtn.dataset.undoSource;
          if (src === "server" && ctx.request) {
            const res = await ctx.request("editor", { mode: "undo", id: Number(id) }, true);
            if (res?.corrections) apply(ctx.data, res.corrections);
            await refreshHistory();
          } else {
            store.undoChange(id, ctx.data);
          }
          ctx.refresh?.();
          notify("Изменение отменено", ctx);
          renderEditorPanel();
        }
      };

      form.onsubmit = async (e) => {
        e.preventDefault();
        const statusEl = editorPanel.querySelector("[data-editor-status]");
        const extracted = extractEntityFormPayload(selectedKind, form, isCreatingNew ? {} : (currentItem || {}));
        if (extracted.error) {
          if (statusEl) statusEl.textContent = extracted.error;
          return;
        }
        if (selectedKind === "support") {
          await runEditorChange(ctx, { kind: "support", target: "footer", field: "url", value: extracted.data.url || null });
          notify("Настройки поддержки сохранены", ctx);
          ctx.refresh?.();
          if (statusEl) statusEl.textContent = "Сохранено.";
          renderEditorPanel();
          return;
        }
        const saved = store.saveEntity(selectedKind, extracted.data, ctx.data, getActiveNick(ctx));
        if (!saved) return;
        store.applyToData(ctx.data, ctx.state);
        void syncEntityToWorker(ctx, selectedKind, currentItem, saved);
        selectedTarget = saved.id;
        isCreatingNew = false;
        notify("Сохранено", ctx);
        ctx.refresh?.();
        renderEditorPanel();
      };
    }

    async function refreshHistory() {
      if (!ctx.request) return;
      try {
        const res = await ctx.request("editor", { mode: "history" }, true);
        if (Array.isArray(res?.history)) {
          serverHistory = res.history;
          const box = editorPanel.querySelector("[data-history]");
          if (box) box.innerHTML = renderChangeLogHtml(ctx.data, serverHistory);
        }
      } catch {
        // Offline fallback uses local changeLog
      }
    }

    function switchTab(nextTab) {
      activeTab = nextTab === "reports" ? "reports" : "editor";
      drawer.querySelectorAll("[data-drawer-tab]").forEach((btn) => {
        const on = btn.dataset.drawerTab === activeTab;
        btn.classList.toggle("is-active", on);
        btn.setAttribute("aria-selected", String(on));
      });
      reportsPanel.hidden = activeTab !== "reports";
      editorPanel.hidden = activeTab !== "editor";
      if (activeTab === "reports") {
        renderReportsPanel();
        void refreshReports(ctx);
      } else {
        renderEditorPanel();
        void refreshHistory();
      }
    }

    function selectEntity(nextKind, nextTarget) {
      if (nextKind && Object.hasOwn(schema, nextKind) && nextKind !== "users") {
        selectedKind = nextKind;
      }
      selectedTarget = nextTarget || "";
      isCreatingNew = false;
      pickerQuery = "";
      if (activeTab === "editor") renderEditorPanel();
    }

    drawer.querySelectorAll("[data-drawer-tab]").forEach((btn) => {
      btn.onclick = () => switchTab(btn.dataset.drawerTab);
    });
    drawer.querySelector("[data-close]").onclick = close;
    drawer.querySelector("[data-open-full-studio]").onclick = () => {
      const targetSec = activeTab === "reports" ? "reports" : (store.KIND_META[selectedKind]?.adminSection || "overview");
      close();
      navigateHash(`#/admin/${targetSec}`, ctx);
    };
    backdrop.onclick = close;
    document.addEventListener("keydown", onKeyDown);
    document.body.append(backdrop, drawer);

    drawerApi = { close, switchTab, selectEntity, renderReports: renderReportsPanel, refreshHistory };
    switchTab(activeTab);
  }

  // =========================================================================
  // FULL-PAGE ADMIN STUDIO (#/admin/<section>/<itemId>)
  // =========================================================================

  function renderCrudTableSection({ section, kind, title, subtitle, DATA, extraFilterHtml = "", filterPredicate = null, subTabsHtml = "" }) {
    const store = getStore();
    const f = uiState.filters[section] || { status: "all", query: "" };
    const allItems = store.getAllItems(kind, DATA);
    const q = (f.query || "").trim().toLowerCase();

    const statusCounts = {
      all: allItems.length,
      published: allItems.filter((x) => (x.status || "published") === "published").length,
      draft: allItems.filter((x) => x.status === "draft").length,
      hidden: allItems.filter((x) => x.status === "hidden").length
    };

    const filtered = allItems.filter((item) => {
      const st = item.status || "published";
      if (f.status && f.status !== "all" && st !== f.status) return false;
      if (filterPredicate && !filterPredicate(item, f)) return false;
      if (q) {
        const hay = `${store.getItemTitle(kind, item)} ${store.getItemSubtitle(kind, item)} ${item.address || ""} ${item.location || ""} ${item.text || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const isEditingThis = uiState.editing && uiState.editing.kind === kind;
    const editingItem = isEditingThis && uiState.editing.id
      ? allItems.find((x) => x.id === uiState.editing.id) || {}
      : {};

    const editorBlockHtml = isEditingThis ? `
      <div class="ep-adm-editor-panel" data-studio-editor>
        <div class="ep-adm-head" style="margin-bottom:12px;">
          <div class="ep-adm-head-copy">
            <h2 class="ep-adm-title" style="font-size:18px;">${uiState.editing.id ? `Редактирование: ${esc(store.getItemTitle(kind, editingItem))}` : `Новая запись · ${esc(store.KIND_META[kind]?.singular || "")}`}</h2>
          </div>
          <div class="ep-adm-head-actions">
            <button type="button" class="btn btn-sm" data-studio-cancel-edit>← К списку</button>
          </div>
        </div>
        <form class="form-stack" data-studio-entity-form data-entity-kind="${esc(kind)}" novalidate>
          ${renderEntityFormFields(kind, editingItem)}
          <p role="status" data-studio-form-status style="font-size:13px; color:var(--bad); margin:4px 0;"></p>
          <div class="ep-adm-drawer-foot">
            <div class="ep-adm-drawer-foot-group">
              <button type="submit" class="btn btn-primary">Сохранить</button>
              <button type="button" class="btn btn-sm" data-studio-cancel-edit>Отмена</button>
            </div>
            ${uiState.editing.id ? `<button type="button" class="btn btn-sm" data-studio-open-site="${esc(store.getItemHash(kind, uiState.editing.id))}">Открыть на сайте ↗</button>` : ""}
          </div>
        </form>
      </div>` : "";

    return `
      <div class="ep-adm-head">
        <div class="ep-adm-head-copy">
          <div class="ep-adm-title-row"><h1 class="ep-adm-title">${esc(title)}</h1></div>
          <p class="ep-adm-sub">${esc(subtitle)}</p>
        </div>
        <div class="ep-adm-head-actions">
          <button type="button" class="btn btn-primary btn-sm" data-studio-create="${esc(kind)}">+ Добавить</button>
        </div>
      </div>

      ${subTabsHtml}
      ${editorBlockHtml}

      <div class="ep-adm-toolbar">
        <div class="ep-adm-search">
          <input type="search" class="ep-adm-search-input" data-studio-search="${esc(section)}" placeholder="Поиск по названию, категории или адресу…" value="${esc(f.query || "")}">
        </div>
        <div class="ep-adm-filters">
          <div class="ep-adm-status-chips">
            ${[["all", `Все (${statusCounts.all})`], ["published", `Опубликовано (${statusCounts.published})`], ["draft", `Черновик (${statusCounts.draft})`], ["hidden", `Скрыто (${statusCounts.hidden})`]].map(([code, lbl]) => `
              <button type="button" class="ep-adm-chip${(f.status || "all") === code ? " is-active" : ""}" data-studio-status-filter="${esc(section)}" data-status-val="${esc(code)}">${esc(lbl)}</button>`).join("")}
          </div>
          ${extraFilterHtml}
        </div>
      </div>

      <div class="ep-adm-table-wrap">
        ${filtered.length ? `
        <table class="ep-adm-table">
          <thead>
            <tr>
              <th>Объект</th>
              <th>Статус</th>
              <th>Действия</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((item) => {
              const st = item.status || "published";
              const img = item.image || (Array.isArray(item.images) ? item.images[0] : "") || "";
              const itemTitle = store.getItemTitle(kind, item);
              const itemSub = store.getItemSubtitle(kind, item);
              const rowCls = [
                "ep-adm-row",
                st === "hidden" ? "is-hidden-entity" : "",
                st === "draft" ? "is-draft-entity" : "",
                justSavedId === item.id ? "is-just-saved" : ""
              ].filter(Boolean).join(" ");
              return `
                <tr class="${rowCls}" data-entity-row="${esc(item.id)}">
                  <td>
                    <div class="ep-adm-cell-main">
                      ${img ? `<img class="ep-adm-thumb" src="${esc(img)}" alt="" loading="lazy" onerror="this.style.display='none'">` : `<span class="ep-adm-thumb-fallback" aria-hidden="true">${esc(itemTitle.slice(0, 2).toUpperCase())}</span>`}
                      <div class="ep-adm-row-copy">
                        <div class="ep-adm-row-title">${esc(itemTitle)}</div>
                        ${itemSub ? `<div class="ep-adm-row-sub">${esc(itemSub)}</div>` : ""}
                      </div>
                    </div>
                  </td>
                  <td>
                    <select class="ep-adm-status-select" data-inline-status-kind="${esc(kind)}" data-inline-status-id="${esc(item.id)}" aria-label="Статус записи ${esc(itemTitle)}">
                      ${Object.entries(store.ENTITY_STATUSES).map(([k, v]) => `<option value="${esc(k)}"${st === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
                    </select>
                  </td>
                  <td>
                    <div class="ep-adm-row-actions">
                      <button type="button" class="ep-adm-action-btn is-primary" data-studio-edit-kind="${esc(kind)}" data-studio-edit-id="${esc(item.id)}">Редактировать</button>
                      <button type="button" class="ep-adm-action-btn" data-studio-dup-kind="${esc(kind)}" data-studio-dup-id="${esc(item.id)}">Дублировать</button>
                      <button type="button" class="ep-adm-action-btn" data-studio-open-site="${esc(store.getItemHash(kind, item.id))}">На сайт</button>
                      <button type="button" class="ep-adm-action-btn is-danger" data-studio-del-kind="${esc(kind)}" data-studio-del-id="${esc(item.id)}">Удалить</button>
                    </div>
                  </td>
                </tr>`;
            }).join("")}
          </tbody>
        </table>` : `<div class="ep-adm-empty">Записей по текущим фильтрам не найдено.</div>`}
      </div>`;
  }

  function renderOverviewSection(ctx) {
    const store = getStore();
    const DATA = ctx.DATA;
    const stats = [
      { sec: "reports", label: "Открытые жалобы", val: countOpenReports(DATA), meta: `Всего в очереди: ${getFormattedReports(DATA).length}`, alert: countOpenReports(DATA) > 0 },
      { sec: "news", label: "Новости", val: store.getAllItems("news", DATA).length, meta: `В очереди: ${store.getQueueItems(DATA).length}` },
      { sec: "events", label: "Прохваты и турниры", val: store.getAllItems("events", DATA).length, meta: `Опубликовано: ${store.getAllItems("events", DATA).filter((x) => (x.status || "published") === "published").length}` },
      { sec: "rentals", label: "Прокаты МО", val: store.getAllItems("rentals", DATA).length, meta: `С экипом: ${store.getAllItems("rentals", DATA).filter((x) => x.hasGear).length}` },
      { sec: "shops", label: "Магазины и товары", val: store.getAllItems("products", DATA).length, meta: `Позиций в каталоге` },
      { sec: "comments", label: "Комментарии и отзывы", val: store.getAllCommentsAndReviews(DATA).length, meta: `Источников: ${store.getAllItems("channels", DATA).length}` }
    ];

    const openReports = getFormattedReports(DATA).filter((r) => r.status.code === "new" || r.status.code === "progress").slice(0, 4);
    const coverLogHtml = typeof ctx.renderCoverLogHtml === "function" ? ctx.renderCoverLogHtml() : "";

    return `
      <div class="ep-adm-head">
        <div class="ep-adm-head-copy">
          <div class="ep-adm-title-row"><h1 class="ep-adm-title">Панель управления ENDURO.PULSE</h1></div>
          <p class="ep-adm-sub">Единый профиль администратора: <strong>${esc(getActiveNick(ctx))}</strong> · Все изменения сохраняются мгновенно.</p>
        </div>
        <div class="ep-adm-head-actions">
          <button type="button" class="btn btn-sm" data-studio-open-site="#/home">← На сайт</button>
        </div>
      </div>

      <div class="ep-adm-overview-grid">
        ${stats.map((st) => `
          <button type="button" class="ep-adm-stat-card${st.alert ? " is-alert" : ""}" data-studio-nav="${esc(st.sec)}">
            <span class="ep-adm-stat-label">${esc(st.label)}</span>
            <strong class="ep-adm-stat-value">${st.val}</strong>
            <span class="ep-adm-stat-meta">${esc(st.meta)}</span>
          </button>`).join("")}
      </div>

      <div class="ep-adm-quick-title">Быстрое создание</div>
      <div class="ep-adm-quick-grid">
        <button type="button" class="btn btn-sm" data-quick-create-sec="news" data-quick-create-kind="news">+ Новость</button>
        <button type="button" class="btn btn-sm" data-quick-create-sec="events" data-quick-create-kind="events">+ Событие</button>
        <button type="button" class="btn btn-sm" data-quick-create-sec="rentals" data-quick-create-kind="rentals">+ Прокат</button>
        <button type="button" class="btn btn-sm" data-quick-create-sec="shops" data-quick-create-kind="products">+ Товар</button>
        <button type="button" class="btn btn-sm" data-quick-create-sec="forum" data-quick-create-kind="forumPosts">+ Пост форума</button>
        <button type="button" class="btn btn-sm" data-quick-create-sec="forum" data-quick-create-kind="channels">+ Источник</button>
      </div>

      <div class="ep-adm-split">
        <div class="ep-adm-editor-panel">
          <div class="ep-adm-head" style="margin-bottom:10px;">
            <h2 class="ep-adm-title" style="font-size:17px;">Срочные жалобы</h2>
            <button type="button" class="link-btn" data-studio-nav="reports">Все жалобы →</button>
          </div>
          ${openReports.length ? openReports.map((rep) => `
            <div class="ep-adm-history-row">
              <div>
                <span class="ep-mod-type-pill">${esc(rep.typeLabel)}</span>
                <span class="ep-mod-reason-pill ${esc(rep.reason.pillClass)}">${esc(rep.reason.label)}</span>
                <div style="margin-top:4px; font-weight:600;">${esc(rep.title)}</div>
                <small>Автор: ${esc(rep.author)} · Пожаловался: ${esc(rep.reporter)}</small>
              </div>
              <button type="button" class="btn btn-sm" data-studio-nav="reports">Разобрать</button>
            </div>`).join("") : '<div class="ep-adm-empty">Открытых жалоб нет.</div>'}
        </div>

        <div class="ep-adm-editor-panel">
          <div class="ep-adm-head" style="margin-bottom:10px;">
            <h2 class="ep-adm-title" style="font-size:17px;">Последние правки</h2>
          </div>
          ${renderChangeLogHtml(DATA)}
        </div>
      </div>

      ${coverLogHtml ? `<div style="margin-top:16px;">${coverLogHtml}</div>` : ""}`;
  }

  function renderNewsSection(ctx) {
    const store = getStore();
    const DATA = ctx.DATA;
    const queue = store.getQueueItems(DATA);
    const subTabsHtml = `
      <div class="ep-adm-subtabs" role="tablist">
        <button type="button" class="ep-adm-subtab${uiState.newsSubTab === "all" ? " is-active" : ""}" data-news-subtab="all">Лента новостей (${store.getAllItems("news", DATA).length})</button>
        <button type="button" class="ep-adm-subtab${uiState.newsSubTab === "queue" ? " is-active" : ""}" data-news-subtab="queue">Входящая очередь (${queue.length})</button>
      </div>`;

    if (uiState.newsSubTab === "queue") {
      return `
        <div class="ep-adm-head">
          <div class="ep-adm-head-copy">
            <h1 class="ep-adm-title">Новости — входящая очередь</h1>
            <p class="ep-adm-sub">Материалы, готовые к публикации в основную ленту.</p>
          </div>
          <div class="ep-adm-head-actions">
            <button type="button" class="btn btn-primary btn-sm" data-studio-create="news">+ Создать новость</button>
          </div>
        </div>
        ${subTabsHtml}
        <div class="ep-adm-table-wrap">
          ${queue.length ? `
            <table class="ep-adm-table">
              <thead><tr><th>Новость из очереди</th><th>Рубрика</th><th>Действия</th></tr></thead>
              <tbody>
                ${queue.map((item) => `
                  <tr class="ep-adm-row">
                    <td>
                      <div class="ep-adm-cell-main">
                        ${item.image ? `<img class="ep-adm-thumb" src="${esc(item.image)}" alt="">` : ""}
                        <div class="ep-adm-row-copy">
                          <div class="ep-adm-row-title">${esc(item.title)}</div>
                          <div class="ep-adm-row-sub">${esc(item.region || "")} · ${esc(item.published || "")}</div>
                        </div>
                      </div>
                    </td>
                    <td>${esc(store.NEWS_CATEGORIES[item.category] || item.categoryLabel || "Новости")}</td>
                    <td>
                      <div class="ep-adm-row-actions">
                        <button type="button" class="ep-adm-action-btn is-ok" data-publish-queue-id="${esc(item.id)}">Опубликовать в ленту</button>
                      </div>
                    </td>
                  </tr>`).join("")}
              </tbody>
            </table>` : `<div class="ep-adm-empty">Входящая очередь пуста — все материалы опубликованы.</div>`}
        </div>`;
    }

    const f = uiState.filters.news;
    const extraFilterHtml = `
      <select class="ep-adm-select" data-studio-extra-filter="news:category" aria-label="Рубрика">
        <option value="all"${f.category === "all" ? " selected" : ""}>Все рубрики</option>
        ${Object.entries(store.NEWS_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${f.category === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
      </select>`;

    return renderCrudTableSection({
      section: "news",
      kind: "news",
      title: "Новости",
      subtitle: "Управление новостями, рубриками, обложками, тезисами и источниками.",
      DATA,
      subTabsHtml,
      extraFilterHtml,
      filterPredicate: (item, flt) => flt.category === "all" || item.category === flt.category
    });
  }

  function renderEventsSection(ctx) {
    const store = getStore();
    const f = uiState.filters.events;
    const extraFilterHtml = `
      <select class="ep-adm-select" data-studio-extra-filter="events:type" aria-label="Тип события">
        <option value="all"${f.type === "all" ? " selected" : ""}>Все типы</option>
        ${store.EVENT_TYPES.map((t) => `<option value="${esc(t)}"${f.type === t ? " selected" : ""}>${esc(t)}</option>`).join("")}
      </select>
      <select class="ep-adm-select" data-studio-extra-filter="events:level" aria-label="Уровень">
        <option value="all"${f.level === "all" ? " selected" : ""}>Все уровни</option>
        ${Object.entries(store.EVENT_LEVELS).map(([k, v]) => `<option value="${esc(k)}"${f.level === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
      </select>`;
    return renderCrudTableSection({
      section: "events",
      kind: "events",
      title: "Прохваты и турниры",
      subtitle: "Календарь гонок, прохватов МО, трассы, требования и ссылки на регистрацию.",
      DATA: ctx.DATA,
      extraFilterHtml,
      filterPredicate: (item, flt) => (flt.type === "all" || item.type === flt.type) && (flt.level === "all" || item.level === flt.level)
    });
  }

  function renderRentalsSection(ctx) {
    const store = getStore();
    const all = store.getAllItems("rentals", ctx.DATA);
    const districts = [...new Set(all.map((r) => r.district).filter(Boolean))];
    const f = uiState.filters.rentals;
    const extraFilterHtml = `
      <select class="ep-adm-select" data-studio-extra-filter="rentals:district" aria-label="Направление">
        <option value="all"${f.district === "all" ? " selected" : ""}>Все направления</option>
        ${districts.map((d) => `<option value="${esc(d)}"${f.district === d ? " selected" : ""}>${esc(d)}</option>`).join("")}
      </select>`;
    return renderCrudTableSection({
      section: "rentals",
      kind: "rentals",
      title: "Прокаты МО",
      subtitle: "Базы проката, тарифы, парк техники, экипировка, гиды, координаты и ссылки.",
      DATA: ctx.DATA,
      extraFilterHtml,
      filterPredicate: (item, flt) => flt.district === "all" || item.district === flt.district
    });
  }

  function renderShopsSection(ctx) {
    const store = getStore();
    const f = uiState.filters.shops;
    const extraFilterHtml = `
      <select class="ep-adm-select" data-studio-extra-filter="shops:category" aria-label="Категория">
        <option value="all"${f.category === "all" ? " selected" : ""}>Все категории</option>
        ${Object.entries(store.SHOP_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${f.category === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
      </select>`;
    return renderCrudTableSection({
      section: "shops",
      kind: "products",
      title: "Магазины и товары",
      subtitle: "Каталог экипировки, запчастей, брендов, вариантов и цен по магазинам.",
      DATA: ctx.DATA,
      extraFilterHtml,
      filterPredicate: (item, flt) => flt.category === "all" || item.category === flt.category
    });
  }

  function renderForumSection(ctx) {
    const store = getStore();
    const DATA = ctx.DATA;
    const postsCount = store.getAllItems("forumPosts", DATA).length;
    const chCount = store.getAllItems("channels", DATA).length;
    const subTabsHtml = `
      <div class="ep-adm-subtabs" role="tablist">
        <button type="button" class="ep-adm-subtab${uiState.forumSubTab === "posts" ? " is-active" : ""}" data-forum-subtab="posts">Посты форума (${postsCount})</button>
        <button type="button" class="ep-adm-subtab${uiState.forumSubTab === "channels" ? " is-active" : ""}" data-forum-subtab="channels">Каналы и источники (${chCount})</button>
      </div>`;

    const f = uiState.filters.forum;
    if (uiState.forumSubTab === "channels") {
      const extraFilterHtml = `
        <select class="ep-adm-select" data-studio-extra-filter="forum:platform" aria-label="Платформа">
          <option value="all"${f.platform === "all" ? " selected" : ""}>Все платформы</option>
          ${["Telegram", "VK", "Web"].map((p) => `<option value="${esc(p)}"${f.platform === p ? " selected" : ""}>${esc(p)}</option>`).join("")}
        </select>`;
      return renderCrudTableSection({
        section: "forum",
        kind: "channels",
        title: "Форум и источники",
        subtitle: "Telegram-каналы, VK-сообщества и сайты-источники для ленты.",
        DATA,
        subTabsHtml,
        extraFilterHtml,
        filterPredicate: (item, flt) => flt.platform === "all" || item.platform === flt.platform
      });
    }

    const extraFilterHtml = `
      <select class="ep-adm-select" data-studio-extra-filter="forum:tag" aria-label="Тег форума">
        <option value="all"${f.tag === "all" ? " selected" : ""}>Все теги</option>
        ${FORUM_TAGS.map((t) => `<option value="${esc(t)}"${f.tag === t ? " selected" : ""}>${esc(t)}</option>`).join("")}
      </select>`;
    return renderCrudTableSection({
      section: "forum",
      kind: "forumPosts",
      title: "Форум и источники",
      subtitle: "Управление публикациями сообщества, тегами, закреплением и видимостью.",
      DATA,
      subTabsHtml,
      extraFilterHtml,
      filterPredicate: (item, flt) => flt.tag === "all" || item.tag === flt.tag
    });
  }

  function renderCommentsSection(ctx) {
    const store = getStore();
    const f = uiState.filters.comments;
    const all = store.getAllCommentsAndReviews(ctx.DATA);
    const q = (f.query || "").trim().toLowerCase();
    const filtered = all.filter((item) => {
      if (f.status !== "all" && item.status !== f.status) return false;
      if (f.section !== "all" && item.section !== f.section) return false;
      if (q) {
        const hay = `${item.text} ${item.author} ${item.parentTitle} ${item.typeLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return `
      <div class="ep-adm-head">
        <div class="ep-adm-head-copy">
          <h1 class="ep-adm-title">Комментарии и отзывы</h1>
          <p class="ep-adm-sub">Сводная модерация комментариев новостей, ответов форума и отзывов (${all.length}).</p>
        </div>
      </div>

      <div class="ep-adm-toolbar">
        <div class="ep-adm-search">
          <input type="search" class="ep-adm-search-input" data-studio-search="comments" placeholder="Поиск по тексту, автору или объекту…" value="${esc(f.query)}">
        </div>
        <div class="ep-adm-filters">
          <div class="ep-adm-status-chips">
            ${[["all", "Все"], ["published", "Опубликовано"], ["hidden", "Скрыто"]].map(([code, lbl]) => `
              <button type="button" class="ep-adm-chip${f.status === code ? " is-active" : ""}" data-studio-status-filter="comments" data-status-val="${esc(code)}">${esc(lbl)}</button>`).join("")}
          </div>
          <select class="ep-adm-select" data-studio-extra-filter="comments:section" aria-label="Раздел">
            <option value="all"${f.section === "all" ? " selected" : ""}>Все разделы</option>
            <option value="news"${f.section === "news" ? " selected" : ""}>Новости</option>
            <option value="forum"${f.section === "forum" ? " selected" : ""}>Форум</option>
            <option value="rentals"${f.section === "rentals" ? " selected" : ""}>Прокаты МО</option>
            <option value="events"${f.section === "events" ? " selected" : ""}>Прохваты и турниры</option>
            <option value="shops"${f.section === "shops" ? " selected" : ""}>Магазины</option>
          </select>
        </div>
      </div>

      <div class="ep-adm-table-wrap">
        ${filtered.length ? `
          <table class="ep-adm-table">
            <thead><tr><th>Материал и текст</th><th>Автор</th><th>Статус</th><th>Действия</th></tr></thead>
            <tbody>
              ${filtered.map((item) => {
                const isEditing = f.editingKey === item.key;
                return `
                  <tr class="ep-adm-row${item.status === "hidden" ? " is-hidden-entity" : ""}">
                    <td>
                      <div class="ep-adm-row-copy">
                        <div class="ep-adm-row-meta">
                          <span class="ep-mod-type-pill">${esc(item.typeLabel)}</span>
                          ${item.rating ? `<span class="pill pill-warn">★ ${item.rating}/5</span>` : ""}
                        </div>
                        <div class="ep-adm-row-title">${esc(item.parentTitle)}</div>
                        ${isEditing ? `
                          <div class="ep-mod-note-editor" style="margin-top:6px;">
                            <textarea rows="2" data-comment-edit-input>${esc(item.text)}</textarea>
                            <div class="ep-mod-note-editor-actions">
                              <button type="button" class="btn btn-primary btn-sm" data-comment-save="${esc(item.key)}" data-comment-entry="${esc(item.entryId)}">Сохранить</button>
                              <button type="button" class="btn btn-sm" data-comment-cancel>Отмена</button>
                            </div>
                          </div>` : `<div class="ep-adm-row-sub" style="white-space:normal;">${esc(item.text || "Без текста")}</div>`}
                      </div>
                    </td>
                    <td><strong>${esc(item.author)}</strong><br><small>${esc(item.time)}</small></td>
                    <td><span class="ep-adm-status-pill is-${esc(item.status)}">${item.status === "hidden" ? "Скрыто" : "Опубликовано"}</span></td>
                    <td>
                      <div class="ep-adm-row-actions">
                        <button type="button" class="ep-adm-action-btn" data-comment-edit="${esc(item.key)}">Править текст</button>
                        ${item.status === "hidden"
                          ? `<button type="button" class="ep-adm-action-btn is-ok" data-comment-toggle="${esc(item.key)}" data-comment-entry="${esc(item.entryId)}" data-next-status="published">Опубликовать</button>`
                          : `<button type="button" class="ep-adm-action-btn is-warn" data-comment-toggle="${esc(item.key)}" data-comment-entry="${esc(item.entryId)}" data-next-status="hidden">Скрыть</button>`}
                        <button type="button" class="ep-adm-action-btn" data-studio-open-site="${esc(item.openHash)}">На сайт</button>
                        <button type="button" class="ep-adm-action-btn is-danger" data-comment-delete="${esc(item.key)}" data-comment-entry="${esc(item.entryId)}">Удалить</button>
                      </div>
                    </td>
                  </tr>`;
              }).join("")}
            </tbody>
          </table>` : `<div class="ep-adm-empty">Комментариев и отзывов по текущим фильтрам нет.</div>`}
      </div>`;
  }

  function renderSettingsSection(ctx) {
    const store = getStore();
    const s = store.loadStore().settings;
    const nick = getActiveNick(ctx);
    const liveProfile = (ctx.DATA?.users && ctx.DATA.users[nick]) || {};
    const prof = { ...liveProfile, ...s.ownerProfile, nick };
    const rentals = store.getAllItems("rentals", ctx.DATA);
    const featuredId = s.featuredRentalId || ctx.state?.featuredRentalId || "";
    const curTheme = s.defaultTheme || ctx.state?.theme || "dark";

    return `
      <div class="ep-adm-head">
        <div class="ep-adm-head-copy">
          <h1 class="ep-adm-title">Профиль и настройки сайта</h1>
          <p class="ep-adm-sub">Единый профиль администратора <strong>${esc(nick)}</strong>, глобальные параметры и резервные копии.</p>
        </div>
      </div>

      <div class="ep-adm-settings-grid">
        <form class="ep-adm-editor-panel form-stack" data-settings-profile-form>
          <h2 class="ep-adm-title" style="font-size:17px;">Профиль администратора (${esc(nick)})</h2>
          <div class="ep-adm-field"><label>Статус<input type="text" name="status" maxlength="120" value="${esc(prof.status || "")}" placeholder="Например: Основатель ENDURO.PULSE"></label></div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Мотоцикл<input type="text" name="bike" maxlength="120" value="${esc(prof.bike || "")}" placeholder="KTM 300 EXC"></label></div>
            <div class="ep-adm-field"><label>Город<input type="text" name="city" maxlength="120" value="${esc(prof.city || "")}" placeholder="Москва"></label></div>
          </div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Email<input type="email" name="email" maxlength="160" value="${esc(prof.email || "")}"></label></div>
            <div class="ep-adm-field"><label>Телефон<input type="tel" name="phone" maxlength="40" value="${esc(prof.phone || "")}"></label></div>
          </div>
          <div class="ep-adm-drawer-foot">
            <button type="submit" class="btn btn-primary btn-sm">Сохранить профиль</button>
            ${typeof ctx.openProfileSettings === "function" ? '<button type="button" class="btn btn-sm" data-open-avatar-studio>Студия аватара и баннера</button>' : ""}
          </div>
        </form>

        <form class="ep-adm-editor-panel form-stack" data-settings-site-form novalidate>
          <h2 class="ep-adm-title" style="font-size:17px;">Настройки сайта</h2>
          <div class="ep-adm-field">
            <label>Ссылка «Поддержать проект» (HTTPS)
              <input type="url" name="supportUrl" maxlength="500" value="${esc(s.supportUrl || "")}" placeholder="https://... (пусто = скрыть блок в футере)">
            </label>
          </div>
          <div class="ep-adm-field">
            <label>Рекомендуемый прокат на Главной
              <select name="featuredRentalId">
                <option value="">По умолчанию (автовыбор)</option>
                ${rentals.map((r) => `<option value="${esc(r.id)}"${featuredId === r.id ? " selected" : ""}>${esc(r.name)}${r.district ? " · " + esc(r.district) : ""}</option>`).join("")}
              </select>
            </label>
          </div>
          <div class="ep-adm-field">
            <label>Тема оформления по умолчанию
              <select name="defaultTheme">
                <option value="dark"${curTheme === "dark" ? " selected" : ""}>Тёмная (Тармак)</option>
                <option value="light"${curTheme === "light" ? " selected" : ""}>Светлая (Ралли)</option>
              </select>
            </label>
          </div>
          <p role="status" data-settings-site-status style="font-size:13px; color:var(--bad); margin:0;"></p>
          <div class="ep-adm-drawer-foot">
            <button type="submit" class="btn btn-primary btn-sm">Сохранить настройки</button>
          </div>
        </form>
      </div>

      <div class="ep-adm-danger-zone" style="margin-top:16px;">
        <h2 class="ep-adm-title" style="font-size:16px;">Резервное копирование и сброс</h2>
        <p class="ep-adm-sub" style="margin-bottom:10px;">Экспортируйте все локальные правки, созданные карточки и журнал модерации в JSON или восстановите из файла.</p>
        <div class="ep-adm-row-actions">
          <button type="button" class="btn btn-sm" data-settings-export>Экспорт JSON</button>
          <label class="btn btn-sm" style="cursor:pointer;">Импорт JSON<input type="file" accept="application/json,.json" data-settings-import hidden></label>
          <button type="button" class="btn btn-sm" data-settings-reset style="color:var(--bad);">Сбросить все локальные правки</button>
        </div>
      </div>`;
  }

  function rerenderStudio() {
    if (!studioCtx || !studioCtx.container) return;
    renderAdminPage(studioCtx);
  }

  function renderAdminPage(params = {}) {
    const store = getStore();
    const {
      container,
      section = "overview",
      itemId = "",
      DATA = getActiveData(),
      state = getActiveState(),
      onDataChange = () => {},
      navigateTo,
      showToast,
      openCoverLog,
      renderCoverLogHtml,
      openProfileSettings,
      request
    } = params;

    if (!container) return;
    const validSection = ADMIN_SECTIONS.some((s) => s.id === section) ? section : "overview";
    const sectionChanged = uiState.section !== validSection;
    uiState.section = validSection;

    if (itemId) {
      const kindMap = { news: "news", events: "events", rentals: "rentals", shops: "products", forum: "forumPosts" };
      if (kindMap[validSection]) {
        uiState.editing = { kind: kindMap[validSection], id: itemId === "new" ? null : itemId };
      }
    } else if (sectionChanged && uiState.editing && uiState.editing.id !== null) {
      uiState.editing = null;
    }

    studioCtx = {
      container,
      section: validSection,
      itemId: "",
      DATA,
      state,
      onDataChange,
      navigateTo: navigateTo || ownerCtx?.navigateTo,
      showToast: showToast || ownerCtx?.showToast,
      openCoverLog,
      renderCoverLogHtml,
      openProfileSettings,
      request: request || ownerCtx?.request
    };

    store.applyToData(DATA, state);
    if (typeof openCoverLog === "function" && validSection === "overview") {
      try { openCoverLog(); } catch {}
    }

    const openReportsCount = countOpenReports(DATA);
    const navCounts = {
      reports: openReportsCount,
      news: store.getAllItems("news", DATA).length,
      events: store.getAllItems("events", DATA).length,
      rentals: store.getAllItems("rentals", DATA).length,
      products: store.getAllItems("products", DATA).length,
      forum: store.getAllItems("forumPosts", DATA).length + store.getAllItems("channels", DATA).length,
      comments: store.getAllCommentsAndReviews(DATA).length
    };

    let mainHtml = "";
    if (validSection === "overview") mainHtml = renderOverviewSection(studioCtx);
    else if (validSection === "reports") {
      mainHtml = `
        <div class="ep-adm-head">
          <div class="ep-adm-head-copy">
            <h1 class="ep-adm-title">Модерация и жалобы</h1>
            <p class="ep-adm-sub">Человекочитаемая очередь обращений, заметки модератора и действия в 1 клик.</p>
          </div>
        </div>
        ${renderModerationQueueHtml(DATA)}`;
    } else if (validSection === "news") mainHtml = renderNewsSection(studioCtx);
    else if (validSection === "events") mainHtml = renderEventsSection(studioCtx);
    else if (validSection === "rentals") mainHtml = renderRentalsSection(studioCtx);
    else if (validSection === "shops") mainHtml = renderShopsSection(studioCtx);
    else if (validSection === "forum") mainHtml = renderForumSection(studioCtx);
    else if (validSection === "comments") mainHtml = renderCommentsSection(studioCtx);
    else if (validSection === "settings") mainHtml = renderSettingsSection(studioCtx);

    if (container.classList && !container.classList.contains("ep-adm-root")) {
      container.classList.add("ep-adm-root");
    }
    container.innerHTML = `
      <div class="ep-adm-shell">
        <aside class="ep-adm-sidebar" aria-label="Разделы панели управления">
          <div class="ep-adm-sidebar-head">
            <span class="ep-adm-kicker">Панель администратора</span>
            <strong class="ep-adm-sidebar-title">${esc(getActiveNick(studioCtx))}</strong>
          </div>
          <nav class="ep-adm-nav">
            ${ADMIN_SECTIONS.map((s) => {
              const count = s.badge ? navCounts[s.badge] : null;
              const isAlert = s.id === "reports" && count > 0;
              return `
                <button type="button" class="ep-adm-nav-btn${validSection === s.id ? " is-active" : ""}" data-studio-nav="${esc(s.id)}" ${validSection === s.id ? 'aria-current="page"' : ""}>
                  <span class="ep-adm-nav-btn-label">${esc(s.label)}</span>
                  ${count !== null ? `<span class="ep-adm-nav-count${isAlert ? " is-alert" : ""}">${count}</span>` : ""}
                </button>`;
            }).join("")}
          </nav>
        </aside>
        <section class="ep-adm-main">${mainHtml}</section>
      </div>`;

    bindStudioEvents(container, studioCtx);
    updateOwnerBarCounts();
  }

  function bindStudioEvents(container, ctx) {
    const store = getStore();
    const root = container;
    if (!root) return;

    const syncAfterChange = () => {
      ctx.onDataChange?.();
      if (container.isConnected !== false) rerenderStudio();
    };

    // Bind Moderation Queue if present
    if (uiState.section === "reports") {
      bindModerationQueue(root, { ...ctx, data: ctx.DATA, refresh: ctx.onDataChange }, rerenderStudio);
    }

    // Bind active CRUD form if open
    const entityForm = root.querySelector("[data-studio-entity-form]");
    if (entityForm) {
      bindFormInteractiveControls(entityForm);
      entityForm.onsubmit = async (e) => {
        e.preventDefault();
        const kind = entityForm.dataset.entityKind;
        const existing = uiState.editing?.id ? store.resolveEntity(kind, uiState.editing.id, ctx.DATA).entity : {};
        const extracted = extractEntityFormPayload(kind, entityForm, existing || {});
        const statusEl = entityForm.querySelector("[data-studio-form-status]");
        if (extracted.error) {
          if (statusEl) statusEl.textContent = extracted.error;
          return;
        }
        const saved = store.saveEntity(kind, extracted.data, ctx.DATA, getActiveNick(ctx));
        if (!saved) return;
        store.applyToData(ctx.DATA, ctx.state);
        void syncEntityToWorker({ request: ctx.request }, kind, existing, saved);
        justSavedId = saved.id;
        setTimeout(() => { if (justSavedId === saved.id) justSavedId = null; }, 3000);
        uiState.editing = null;
        notify("Сохранено", ctx);
        syncAfterChange();
      };
    }

    // Settings profile form
    const profForm = root.querySelector("[data-settings-profile-form]");
    if (profForm) {
      profForm.onsubmit = (e) => {
        e.preventDefault();
        const nick = getActiveNick(ctx);
        store.saveSettings({
          ownerProfile: {
            nick,
            status: profForm.elements.status.value.trim(),
            bike: profForm.elements.bike.value.trim(),
            city: profForm.elements.city.value.trim(),
            email: profForm.elements.email.value.trim(),
            phone: profForm.elements.phone.value.trim()
          }
        }, ctx.DATA, ctx.state);
        notify("Профиль администратора сохранён", ctx);
        syncAfterChange();
      };
    }

    // Settings site form
    const siteForm = root.querySelector("[data-settings-site-form]");
    if (siteForm) {
      siteForm.onsubmit = async (e) => {
        e.preventDefault();
        const errEl = siteForm.querySelector("[data-settings-site-status]");
        const supportUrl = siteForm.elements.supportUrl.value.trim();
        if (supportUrl && !store.isValidHttpsUrl(supportUrl)) {
          if (errEl) errEl.textContent = "Нужна корректная HTTPS-ссылка без логина и пароля.";
          return;
        }
        if (errEl) errEl.textContent = "";
        const featuredRentalId = siteForm.elements.featuredRentalId.value;
        const defaultTheme = siteForm.elements.defaultTheme.value;
        store.saveSettings({ supportUrl, featuredRentalId, defaultTheme }, ctx.DATA, ctx.state);
        if (defaultTheme && typeof document !== "undefined") {
          document.documentElement.setAttribute("data-theme", defaultTheme);
          try { localStorage.setItem("enduro_pulse_theme", defaultTheme); } catch {}
        }
        await runEditorChange({ ...ctx, data: ctx.DATA }, { kind: "support", target: "footer", field: "url", value: supportUrl || null });
        notify("Настройки сайта сохранены", ctx);
        syncAfterChange();
      };
    }

    // Backup import file input
    const importInput = root.querySelector("[data-settings-import]");
    if (importInput) {
      importInput.onchange = async () => {
        const file = importInput.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          store.importJson(text, ctx.DATA, ctx.state);
          notify("Резервная копия успешно импортирована", ctx);
          syncAfterChange();
        } catch {
          notify("Не удалось прочитать JSON-файл резервной копии", ctx);
        }
      };
    }

    // Search inputs (120ms debounce)
    let searchTimer = null;
    root.querySelectorAll("[data-studio-search]").forEach((inp) => {
      inp.oninput = () => {
        const sec = inp.dataset.studioSearch;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          if (uiState.filters[sec]) {
            uiState.filters[sec].query = inp.value;
            rerenderStudio();
          }
        }, 120);
      };
    });

    // Extra select filters
    root.querySelectorAll("[data-studio-extra-filter]").forEach((sel) => {
      sel.onchange = () => {
        const [sec, key] = sel.dataset.studioExtraFilter.split(":");
        if (uiState.filters[sec]) {
          uiState.filters[sec][key] = sel.value;
          rerenderStudio();
        }
      };
    });

    // Inline status selects
    root.querySelectorAll("[data-inline-status-kind]").forEach((sel) => {
      sel.onchange = () => {
        const kind = sel.dataset.inlineStatusKind;
        const id = sel.dataset.inlineStatusId;
        store.setEntityStatus(kind, id, sel.value, ctx.DATA, getActiveNick(ctx));
        store.applyToData(ctx.DATA, ctx.state);
        justSavedId = id;
        setTimeout(() => { if (justSavedId === id) justSavedId = null; }, 2500);
        notify("Статус обновлён", ctx);
        syncAfterChange();
      };
    });

    // Delegated click handlers (use onclick to avoid stacking duplicate listeners on same container!)
    root.onclick = (e) => {
      const navBtn = e.target.closest("[data-studio-nav]");
      if (navBtn) {
        uiState.editing = null;
        navigateHash(`#/admin/${navBtn.dataset.studioNav}`, ctx);
        return;
      }
      const openSite = e.target.closest("[data-studio-open-site]");
      if (openSite) {
        navigateHash(openSite.dataset.studioOpenSite, ctx);
        return;
      }
      const quickCreate = e.target.closest("[data-quick-create-sec]");
      if (quickCreate) {
        const sec = quickCreate.dataset.quickCreateSec;
        const kind = quickCreate.dataset.quickCreateKind;
        if (kind === "channels") uiState.forumSubTab = "channels";
        if (kind === "forumPosts") uiState.forumSubTab = "posts";
        if (kind === "news") uiState.newsSubTab = "all";
        uiState.editing = { kind, id: null };
        navigateHash(`#/admin/${sec}`, ctx);
        return;
      }
      const createBtn = e.target.closest("[data-studio-create]");
      if (createBtn) {
        uiState.editing = { kind: createBtn.dataset.studioCreate, id: null };
        if (createBtn.dataset.studioCreate === "news") uiState.newsSubTab = "all";
        rerenderStudio();
        return;
      }
      if (e.target.closest("[data-studio-cancel-edit]")) {
        uiState.editing = null;
        rerenderStudio();
        return;
      }
      const editBtn = e.target.closest("[data-studio-edit-kind]");
      if (editBtn) {
        uiState.editing = { kind: editBtn.dataset.studioEditKind, id: editBtn.dataset.studioEditId };
        rerenderStudio();
        return;
      }
      const dupBtn = e.target.closest("[data-studio-dup-kind]");
      if (dupBtn) {
        const copy = store.duplicateEntity(dupBtn.dataset.studioDupKind, dupBtn.dataset.studioDupId, ctx.DATA, getActiveNick(ctx));
        if (copy) {
          store.applyToData(ctx.DATA, ctx.state);
          justSavedId = copy.id;
          notify("Создана копия в статусе «Черновик»", ctx);
          syncAfterChange();
        }
        return;
      }
      const delBtn = e.target.closest("[data-studio-del-kind]");
      if (delBtn) {
        const removed = store.deleteEntity(delBtn.dataset.studioDelKind, delBtn.dataset.studioDelId, ctx.DATA, getActiveNick(ctx));
        if (removed) {
          store.applyToData(ctx.DATA, ctx.state);
          syncAfterChange();
          showUndoBar(`Удалено: ${removed.title}`, () => {
            store.restoreDeletedEntity(removed.kind, removed.id);
            store.applyToData(ctx.DATA, ctx.state);
            syncAfterChange();
          }, ctx);
        }
        return;
      }
      const statusChip = e.target.closest("[data-studio-status-filter]");
      if (statusChip) {
        const sec = statusChip.dataset.studioStatusFilter;
        if (uiState.filters[sec]) {
          uiState.filters[sec].status = statusChip.dataset.statusVal;
          rerenderStudio();
        }
        return;
      }
      const newsSub = e.target.closest("[data-news-subtab]");
      if (newsSub) {
        uiState.newsSubTab = newsSub.dataset.newsSubtab;
        uiState.editing = null;
        rerenderStudio();
        return;
      }
      const forumSub = e.target.closest("[data-forum-subtab]");
      if (forumSub) {
        uiState.forumSubTab = forumSub.dataset.forumSubtab;
        uiState.editing = null;
        rerenderStudio();
        return;
      }
      const pubQueue = e.target.closest("[data-publish-queue-id]");
      if (pubQueue) {
        const published = store.publishFromQueue(pubQueue.dataset.publishQueueId, ctx.DATA, getActiveNick(ctx));
        if (published) {
          store.applyToData(ctx.DATA, ctx.state);
          notify(`Опубликовано: ${published.title}`, ctx);
          syncAfterChange();
        }
        return;
      }
      // Comments & reviews actions
      const cEdit = e.target.closest("[data-comment-edit]");
      if (cEdit) {
        uiState.filters.comments.editingKey = cEdit.dataset.commentEdit;
        rerenderStudio();
        return;
      }
      if (e.target.closest("[data-comment-cancel]")) {
        uiState.filters.comments.editingKey = null;
        rerenderStudio();
        return;
      }
      const cSave = e.target.closest("[data-comment-save]");
      if (cSave) {
        const row = cSave.closest("tr");
        const nextText = row?.querySelector("[data-comment-edit-input]")?.value?.trim() || "";
        store.updateCommentItem(cSave.dataset.commentSave, { text: nextText }, cSave.dataset.commentEntry);
        store.applyToData(ctx.DATA, ctx.state);
        uiState.filters.comments.editingKey = null;
        notify("Текст обновлён", ctx);
        syncAfterChange();
        return;
      }
      const cToggle = e.target.closest("[data-comment-toggle]");
      if (cToggle) {
        const nextStatus = cToggle.dataset.nextStatus;
        store.updateCommentItem(cToggle.dataset.commentToggle, { status: nextStatus }, cToggle.dataset.commentEntry);
        store.applyToData(ctx.DATA, ctx.state);
        notify(nextStatus === "hidden" ? "Скрыто" : "Опубликовано", ctx);
        syncAfterChange();
        return;
      }
      const cDel = e.target.closest("[data-comment-delete]");
      if (cDel) {
        const key = cDel.dataset.commentDelete;
        const entryId = cDel.dataset.commentEntry;
        store.updateCommentItem(key, { deleted: true }, entryId);
        store.applyToData(ctx.DATA, ctx.state);
        syncAfterChange();
        showUndoBar("Комментарий удалён", () => {
          store.updateCommentItem(key, { deleted: false }, entryId);
          store.applyToData(ctx.DATA, ctx.state);
          syncAfterChange();
        }, ctx);
        return;
      }
      // Settings actions
      if (e.target.closest("[data-open-avatar-studio]")) {
        ctx.openProfileSettings?.();
        return;
      }
      if (e.target.closest("[data-settings-export]")) {
        const json = store.exportJson();
        if (typeof Blob !== "undefined" && typeof URL !== "undefined" && URL.createObjectURL) {
          const blob = new Blob([json], { type: "application/json;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `enduro-admin-backup-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        notify("Резервная копия выгружена в JSON", ctx);
        return;
      }
      if (e.target.closest("[data-settings-reset]")) {
        const ok = typeof confirm === "function" ? confirm("Сбросить все локальные правки, созданные карточки и настройки админки?") : true;
        if (!ok) return;
        store.resetStore();
        store.applyToData(ctx.DATA, ctx.state);
        notify("Локальные правки сброшены", ctx);
        syncAfterChange();
        return;
      }
      const undoBtn = e.target.closest("[data-undo-change]");
      if (undoBtn) {
        store.undoChange(undoBtn.dataset.undoChange, ctx.DATA);
        notify("Изменение отменено", ctx);
        syncAfterChange();
      }
    };
  }

  return {
    apply,
    open,
    mountOwner,
    unmountOwner,
    refreshReports,
    decorateCards,
    renderAdminPage,
    countOpenReports,
    getFormattedReports
  };
})();
