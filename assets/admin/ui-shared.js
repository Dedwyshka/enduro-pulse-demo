"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiShared = function createUiShared() {
    const schema = {
      rentals: [
        "Прокаты МО", "name", "district", "address", "website", "vk", "telegram",
        "priceNote", "minPrice", "lat", "lng", "hasGear", "hasGuide", "freshUpdate", "image", "status"
      ],
      products: ["Магазины и товары", "name", "brand", "category", "subcategory", "image", "status"],
      news: ["Новости", "title", "category", "region", "published", "image", "summary", "fullText", "status"],
      events: [
        "Прохваты и турниры", "title", "type", "level", "day", "month", "startDate", "endDate",
        "location", "sourceName", "url", "image", "description", "route", "requirements", "schedule", "cost", "meetingPoint", "status"
      ],
      channels: ["Каналы и источники", "title", "platform", "region", "url", "autoParse", "status"],
      forumPosts: ["Форум", "tag", "text", "pinned", "status"],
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

    const rt = {
      original: new WeakMap(),
      active: [],
      ownerCtx: null,
      cardsEnabled: true,
      reportsState: { reports: [], decisions: [], loaded: false, pending: false, error: false, serverOnline: false },
      reportsReqId: 0,
      openReportByEntryId: new Map(),
      drawerApi: null,
      studioCtx: null,
      observer: null,
      ownerHashHandler: null,
      decorateScheduled: false,
      savedRentalBadges: new Map(),
      justSavedId: null,
      undoTimer: null
    };

    // Persistent UI state across re-renders of Admin Studio
    const uiState = {
      section: "overview",
      editing: null, // { kind, id (null = create), draft }
      lastRouteItemKey: "",
      newsSubTab: "all", // "all" | "queue"
      forumSubTab: "posts", // "posts" | "channels"
      filters: {
        reports: { status: "all", type: "all", reason: "all", query: "", selected: new Set(), showDecisions: false, editingNoteId: null },
        news: { status: "all", category: "all", query: "" },
        events: { status: "all", type: "all", level: "all", query: "" },
        rentals: { status: "all", district: "all", query: "" },
        shops: { status: "all", category: "all", query: "" },
        forum: { status: "all", tag: "all", query: "" },
        channels: { status: "all", platform: "all", query: "" },
        comments: { status: "all", section: "all", query: "", editingKey: null }
      }
    };

    function getStore() {
      if (typeof window !== "undefined" && window.EnduroAdminStore) return window.EnduroAdminStore;
      if (typeof globalThis !== "undefined" && globalThis.EnduroAdminStore) return globalThis.EnduroAdminStore;
      // Minimal safe fallback if admin-store.js wasn't loaded in an isolated unit test
      const fallbackStatus = {
        new: { code: "new", label: "Новая", className: "is-status-new" },
        resolved: { code: "resolved", label: "Решена", className: "is-status-resolved" },
        dismissed: { code: "dismissed", label: "Отклонена", className: "is-status-dismissed" },
        progress: { code: "progress", label: "В работе", className: "is-status-progress" }
      };
      const fallbackDec = {
        hide: "Скрыто", hideDirect: "Скрыто", restore: "Восстановлено",
        restoreDirect: "Восстановлено", dismiss: "Отклонено", resolve: "Решено"
      };
      return {
        KIND_META: {
          news: { plural: "Новости", singular: "Новость" },
          events: { plural: "Прохваты и турниры", singular: "Событие" },
          rentals: { plural: "Прокаты МО", singular: "Прокат" },
          products: { plural: "Магазины и товары", singular: "Товар" },
          forumPosts: { plural: "Форум", singular: "Пост форума" },
          channels: { plural: "Источники", singular: "Источник" }
        },
        NEWS_CATEGORIES: { new_bikes: "Новые байки", gear_parts: "Экип и запчасти", tournaments: "Турниры", ru_scene: "РФ-сцена", adv_tour: "Турэндуро" },
        EVENT_LEVELS: { novice: "Новичок", light: "Лайт", hard: "Хард", pro: "Pro", adv: "Турэндуро" },
        EVENT_TYPES: ["Турнир РФ", "Турнир Мир", "Прохват МО"],
        RENTAL_CLASSES: { pitbike: "Питбайки", soft_enduro: "Софт-эндуро", hard_enduro: "Хард-эндуро", adv: "Турэндуро", kids: "Детская техника", electric: "Электро" },
        SHOP_CATEGORIES: { equip: "Экипировка", parts: "Запчасти и расходники", tires: "Резина и муссы", electronics: "Электроника и свет", luggage: "Багаж и туризм", tools: "Инструмент и химия" },
        SHOP_SUBCATEGORIES: { boots: "Мотоботы", helmets: "Шлемы", goggles: "Маски и очки", protection: "Защита тела и коленей" },
        SHOP_CATEGORY_SUBCATEGORIES: { equip: ["boots", "helmets", "goggles", "protection"] },
        ENTITY_STATUSES: { published: "Опубликовано", draft: "Черновик", hidden: "Скрыто" },
        REPORT_STATUSES: fallbackStatus,
        REASON_META: { spam: { code: "spam", label: "Спам", pillClass: "pill-warn" }, rules: { code: "rules", label: "Нарушение правил", pillClass: "pill-bad" } },
        DECISION_LABELS: fallbackDec,
        FIELD_LABELS: { name: "Название", title: "Заголовок", brand: "Бренд", address: "Адрес", location: "Локация", website: "Сайт", priceNote: "Примечание к тарифу", url: "HTTPS-ссылка", category: "Рубрика", blocked: "Блокировка" },
        loadStore: () => ({ changeLog: [], settings: { supportUrl: "", featuredRentalId: "", defaultTheme: "", ownerProfileSaved: false, ownerProfile: { nick: "Dedwyshka" } }, reports: [], decisions: [] }),
        hasStorageWriteError: () => false,
        isValidHttpsUrl: (v) => { try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } },
        isValidImageUrl: (v) => { const s = String(v || "").trim(); if (s.startsWith("./assets/") && !s.includes("..")) return true; try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } },
        isBlockedImageUrl: () => false,
        getSafeImageUrl: (it) => it?.image || (Array.isArray(it?.images) ? it.images[0] : "") || "",
        getReviewId: (rv) => String(rv?.id || ""),
        getFieldLabel: (f) => ({ name: "Название", title: "Заголовок" }[f] || "Параметр"),
        formatFieldValue: (_k, _f, v) => String(v ?? ""),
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
        getMergedReports: (sr) => (sr || []).map((r, i) => ({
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
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function formatTime(ts) {
      return getStore().formatTime(ts);
    }

    function getActiveData(fallback) {
      return fallback || rt.studioCtx?.DATA || rt.ownerCtx?.data || (typeof window !== "undefined" ? window.ENDURO_DATA : {}) || {};
    }

    function getActiveState(fallback) {
      return fallback || rt.studioCtx?.state || rt.ownerCtx?.state || {};
    }

    function getActiveNick(ctx) {
      return ctx?.nick || ctx?.state?.session?.nick || rt.ownerCtx?.nick || rt.ownerCtx?.state?.session?.nick || "Dedwyshka";
    }

    function notify(msg, ctx) {
      const fn = ctx?.showToast || rt.studioCtx?.showToast || rt.ownerCtx?.showToast;
      if (typeof fn === "function") fn(msg);
    }

    function showUndoBar(message, onUndo, ctx) {
      if (typeof document === "undefined" || !document.body) {
        notify(message, ctx);
        return;
      }
      let bar = document.getElementById("epAdminUndoBar");
      if (!bar && typeof document.createElement === "function") {
        bar = document.createElement("div");
        bar.id = "epAdminUndoBar";
        bar.className = "bulk-undo hidden";
        bar.setAttribute("role", "status");
        bar.setAttribute("aria-live", "polite");
        bar.innerHTML = `<span data-ep-undo-status></span><button type="button" class="btn btn-sm" data-ep-undo-btn>Отменить</button>`;
        document.body.append(bar);
      }
      const status = bar?.querySelector?.("[data-ep-undo-status]");
      const btn = bar?.querySelector?.("[data-ep-undo-btn]");
      if (!bar || !status || !btn) {
        notify(message, ctx);
        return;
      }
      clearTimeout(rt.undoTimer);
      status.textContent = message;
      bar.classList.remove("hidden");
      const handleUndo = () => {
        clearTimeout(rt.undoTimer);
        bar.classList.add("hidden");
        btn.onclick = null;
        onUndo();
      };
      btn.onclick = handleUndo;
      rt.undoTimer = setTimeout(() => {
        bar.classList.add("hidden");
        btn.onclick = null;
      }, 8000);
    }

    function captureSearchFocus(rootEl, selector) {
      if (typeof document === "undefined" || !rootEl) return null;
      const active = document.activeElement;
      if (!active || !active.matches?.(selector)) return null;
      return {
        selector,
        attrVal: active.dataset?.studioSearch || "",
        start: typeof active.selectionStart === "number" ? active.selectionStart : active.value.length,
        end: typeof active.selectionEnd === "number" ? active.selectionEnd : active.value.length
      };
    }

    function restoreSearchFocus(rootEl, snap) {
      if (!snap || !rootEl) return;
      const sel = snap.attrVal ? `[data-studio-search="${snap.attrVal}"]` : snap.selector;
      const next = rootEl.querySelector?.(sel);
      if (!next) return;
      next.focus?.({ preventScroll: true });
      try { next.setSelectionRange?.(snap.start, snap.end); } catch {}
    }

    function navigateHash(hash, ctx) {
      const nav = ctx?.navigateTo || rt.studioCtx?.navigateTo || rt.ownerCtx?.navigateTo;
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
      const store = getStore();
      const revIdOf = (r) => (typeof store.getReviewId === "function" ? store.getReviewId(r) : String(r?.id || ""));
      if (Array.isArray(data.forumPosts)) {
        data.forumPosts = data.forumPosts.filter((p) => p.id !== entryId);
        for (const p of data.forumPosts) {
          if (Array.isArray(p.replies)) p.replies = p.replies.filter((r) => r.id !== entryId);
        }
      }
      if (Array.isArray(data.news)) {
        data.news = data.news.filter((n) => n.id !== entryId);
        for (const n of data.news) {
          if (Array.isArray(n.comments)) n.comments = n.comments.filter((c) => c.id !== entryId);
        }
      }
      for (const k of ["products", "events", "rentals"]) {
        if (!Array.isArray(data[k])) continue;
        data[k] = data[k].filter((item) => item.id !== entryId);
        for (const item of data[k]) {
          if (Array.isArray(item.reviews)) item.reviews = item.reviews.filter((r) => revIdOf(r) !== entryId);
        }
      }
    }

    return {
      schema,
      FORUM_TAGS,
      REPORT_PRESETS,
      ADMIN_SECTIONS,
      rt,
      uiState,
      getStore,
      esc,
      formatTime,
      getActiveData,
      getActiveState,
      getActiveNick,
      notify,
      showUndoBar,
      captureSearchFocus,
      restoreSearchFocus,
      navigateHash,
      pruneHiddenEntry
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
