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
        "location", "lat", "lng", "mapUrl", "sourceName", "url", "image", "description", "route", "requirements", "schedule", "cost", "meetingPoint", "status"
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
      newsQueue: {
        loading: false, loaded: false, error: "", items: [],
        counts: { pending: 0, approved: 0, rejected: 0 },
        filter: "pending", editingId: null, highlightId: null,
        lastHashQueueId: "", busyId: null, topicBusy: false, telegramTopicReady: null
      },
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
        RENTAL_CLASSES: { pitbike: "Питбайк", soft_enduro: "Софт-эндуро", hard_enduro: "Хард-эндуро", adv_tour: "Турэндуро", kids: "Детская техника", electric: "Электро" },
        SHOP_CATEGORIES: { equip: "Экипировка", parts: "Запчасти и расходники", tires: "Резина и муссы", electronics: "Электроника и свет", luggage: "Багаж и туризм", tools: "Инструмент и химия" },
        SHOP_SUBCATEGORIES: { boots: "Мотоботы", helmets: "Шлемы", goggles: "Маски и очки", protection: "Защита тела и коленей" },
        SHOP_CATEGORY_SUBCATEGORIES: { equip: ["boots", "helmets", "goggles", "protection"] },
        ENTITY_STATUSES: { published: "Опубликовано", draft: "Черновик", hidden: "Скрыто" },
        REPORT_STATUSES: fallbackStatus,
        REASON_META: { spam: { code: "spam", label: "Спам", pillClass: "pill-warn" }, rules: { code: "rules", label: "Нарушение правил", pillClass: "pill-bad" } },
        DECISION_LABELS: fallbackDec,
        FIELD_LABELS: { name: "Название", title: "Заголовок", brand: "Бренд", address: "Адрес", location: "Локация", website: "Сайт", priceNote: "Примечание к тарифу", url: "HTTPS-ссылка", category: "Рубрика", blocked: "Блокировка" },
        loadStore: () => ({ changeLog: [], settings: { supportUrl: "", featuredRentalId: "", ownerProfileSaved: false, ownerProfile: { nick: "Dedwyshka" } }, reports: [], decisions: [] }),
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
        deleteReport: () => false,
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

    const ICON_PATHS = {
      flag: "M5 3v18M5 4h11l-2 4 2 4H5",
      "eye-off": "M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10.9 10.9 0 0 1 12 5c5 0 9 4.5 10 7-.5 1.2-1.5 2.7-3 4M6.6 6.6C4.4 8 2.9 10 2 12c1 2.5 5 7 10 7 1.6 0 3.1-.4 4.4-1.1",
      ban: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20ZM4.9 4.9l14.2 14.2",
      edit: "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z",
      settings: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm7.4 3.5 1.6-1-1.5-2.6-1.9.3a6.9 6.9 0 0 0-1.5-.9L15.6 5h-3l-.5 2.8c-.5.2-1 .5-1.5.9l-1.9-.3L7.2 11l1.6 1-.1 1 1.5 2.6 1.9-.3c.5.4 1 .7 1.5.9l.5 2.8h3l.5-2.8c.5-.2 1-.5 1.5-.9l1.9.3 1.5-2.6-1.6-1Z",
      check: "M4 12.5 9.5 18 20 6",
      "star-filled": "m12 2 3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1Z",
      trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
      pin: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 0 1 16 0Zm-8 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"
    };

    function renderIcon(name, size = 14) {
      if (typeof window !== "undefined" && typeof window.EP_ICONS?.render === "function") {
        return window.EP_ICONS.render(name, { size });
      }
      const d = ICON_PATHS[name];
      if (!d) return "";
      const fill = name === "star-filled" ? "currentColor" : "none";
      return `<svg class="ep-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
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
      renderIcon,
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
