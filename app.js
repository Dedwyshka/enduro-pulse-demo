(function () {
  "use strict";

  const DATA = window.ENDURO_DATA;
  if (!DATA) {
    throw new Error("ENDURO_DATA is not loaded");
  }
  const FALLBACK_EVENTS = Array.isArray(DATA.events) ? DATA.events.map((ev) => ({ ...ev })) : [];
  const FALLBACK_CHANNELS = Array.isArray(DATA.channels) ? DATA.channels.map((ch) => ({ ...ch })) : [];
  const publishedRacesFeed = document.querySelector('meta[name="enduro-races-feed"]')?.content;
  const publishedLocalsFeed = document.querySelector('meta[name="enduro-locals-feed"]')?.content;
  let racesFeedReady = !publishedRacesFeed;

  const verifiedCatalog = window.ENDURO_SHOP_CATALOG;
  if (verifiedCatalog) {
    const activeIds = new Set(verifiedCatalog.products.map((product) => product.id));
    const archived = DATA.products.filter((product) => !activeIds.has(product.id)).map((product) => ({
      ...product,
      archived: true,
      variants: product.variants.map((variant) => ({ ...variant, offers: [] }))
    }));
    DATA.products = verifiedCatalog.products.concat(archived);
  }
  const shopCatalogProducts = DATA.products.filter((product) => !product.archived);
  const SHOP_PAGE_SIZE = 24;
  const shopMonitor = verifiedCatalog?.monitor;
  const shopMonitorDate = new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "short", timeStyle: "short", timeZone: "Europe/Moscow",
  });

  const THEME_STORAGE_KEY = "enduro_pulse_theme";
  const SESSION_STORAGE_KEY = "enduro_pulse_session";
  const USERDATA_STORAGE_KEY = "enduro_pulse_userdata";
  const ACCOUNTS_STORAGE_KEY = "enduro_accounts_v1";

  function cloneInitialNotifications() {
    return (DATA.initialNotifications || []).map((n) => ({ ...n }));
  }

  const AVATAR_PRESETS = [
    { id: "helmet", label: "Шлем" },
    { id: "wheel", label: "Колесо" },
    { id: "mountain", label: "Горы" },
    { id: "flag", label: "Финиш" },
    { id: "spark", label: "Искра" }
  ];

  const BANNER_PRESETS = [
    { id: "rally", label: "Ралли", c1: "#FF5A1F", c2: "#1E2329" },
    { id: "forest", label: "Лес", c1: "#22C55E", c2: "#132119" },
    { id: "alpine", label: "Горы", c1: "#38BDF8", c2: "#14202B" },
    { id: "sunset", label: "Закат", c1: "#F59E0B", c2: "#261812" },
    { id: "tarmac", label: "Тармак", c1: "#A855F7", c2: "#1C1826" }
  ];

  const FORUM_TAGS = ["#ремонт", "#выборбайка", "#маршруты", "#экип", "#барахолка"];
  const NEWS_PER_PAGE = 15;

  const state = {
    activeTab: "home",
    featuredRentalId: "r2",
    searchQuery: "",
    globalSearchDraft: "",
    theme: loadSavedTheme(),
    session: loadSession(), // null => guest mode, or { nick }
    rememberMe: true,
    likedNewsIds: ["n4"],
    likedCommentKeys: ["n1:c101"],
    likedForumPostIds: ["fp1"],
    likedForumReplyKeys: [],
    likedReviewKeys: [],
    repostedNewsIds: [],
    repostedForumIds: [],
    reportedKeys: [],
    reports: {},
    pendingFocusSelector: null,
    expandedNewsId: null,
    openCommentsNewsIds: [],
    newsPhotoIndex: {},
    eventPhotoIndex: {},
    justSwipedAt: 0,
    replyingTo: { newsId: null, commentId: null, author: null },
    favorites: {
      shops: ["p1"],
      events: ["e1"],
      rentals: ["r1"]
    },
    wishlist: [
      {
        id: "wl-seed-1",
        productId: "p1",
        productName: "Мотоботы Alpinestars Tech 7 Enduro",
        variantLabel: "43 EU",
        mode: "instock",
        targetPrice: null,
        createdAt: "Сегодня"
      }
    ],
    notifications: cloneInitialNotifications(),
    channelsConfig: {
      telegram: true,
      email: true,
      site: true
    },
    lkOpen: false,
    lkTab: "favorites",
    lkFavCat: "shops",
    lkSelectedKeys: new Set(),
    profileSelectedKeys: new Set(),
    newsFilter: "all",
    newsPage: 1,
    newsRefreshing: false,
    rentalsFilter: {
      district: "all",
      bikeClass: "all",
      maxBudget: "all",
      onlyGear: false,
      onlyGuide: false,
      onlyFresh: false
    },
    rentalsMobileView: "list",
    rentalsFiltersOpen: false,
    rentalsMapMode: "yandex", // "yandex" | "schema"
    focusedRentalId: null,
    selectedRentalId: null,
    selectedFromMap: false,
    shopsMode: "catalog", // "catalog" | "wishlist"
    shopsSelectedId: null,
    shopVisibleCounts: new Map(),
    shopsFilter: {
      category: "all",
      subcategory: "all",
      productId: DATA.products[0] ? DATA.products[0].id : null,
      variantIdx: 0,
      galleryIdx: 0
    },
    openShopAlertKey: null,
    alertDraftMode: "discount",
    eventsTab: "races",
    eventsFilter: {
      region: "all",
      status: "upcoming",
      source: "all",
      query: ""
    },
    localsFilter: {
      category: "all",
      platform: "all",
      query: ""
    },
    racesRefreshing: false,
    racesLastCheckedAt: null,
    racesSources: [],
    racesUsingFallback: false,
    localsLastCheckedAt: null,
    pendingEventRouteId: null,
    expandedEventId: null,
    openEventReviewsIds: [],
    forumFilter: "all",
    openForumThreadIds: [],
    replyingForumTo: { postId: null, author: null },
    viewingProfileNick: null,
    profileTab: "posts", // "posts" | "reviews" | "liked"
    authModalTab: "login", // "login" | "register" | "forgot" | "telegram"
    authError: null,
    authDraftNick: "",
    authDraftPhone: "",
    tgStep: 1,
    tgDraftNick: "@enduro_pilot",
    showPass: { login: false, reg: false, regConfirm: false, forgot: false },
    authDraftAvatarPreset: "helmet",
    authDraftAvatarUrl: null,
    settingsDraftAvatarPreset: null,
    settingsDraftAvatarUrl: null,
    settingsDraftBannerPreset: null,
    settingsDraftBannerUrl: null,
    modal: {
      type: null, // "rental" | "auth" | "settings" | "report"
      id: null,
      meta: null
    }
  };

  loadAccounts();
  loadUserData();

  // DOM refs
  const viewRoot = document.getElementById("viewRoot");
  const globalSearchInput = document.getElementById("globalSearch");
  const globalSearchDropdown = document.getElementById("globalSearchDropdown");
  const notifToggle = document.getElementById("notifToggle");
  const notifBadge = document.getElementById("notifBadge");
  const notifDropdown = document.getElementById("notifDropdown");
  const notifList = document.getElementById("notifList");
  const markAllReadBtn = document.getElementById("markAllRead");
  const clearAllNotifsBtn = document.getElementById("clearAllNotifs");
  const themeToggleBtn = document.getElementById("themeToggle");
  const themeIconSun = document.getElementById("themeIconSun");
  const themeIconMoon = document.getElementById("themeIconMoon");
  const authOpenBtn = document.getElementById("authOpenBtn");
  const profileBtn = document.getElementById("profileBtn");
  const topbarAvatar = document.getElementById("topbarAvatar");
  const topbarNick = document.getElementById("topbarNick");
  const profileDropdown = document.getElementById("profileDropdown");
  const modalOverlay = document.getElementById("modalOverlay");
  const modalBody = document.getElementById("modalBody");
  const modalCloseBtn = document.getElementById("modalClose");
  const wishlistPopoverRoot = document.getElementById("wishlistPopoverRoot");
  const lightboxOverlay = document.getElementById("lightboxOverlay");
  const lightboxImg = document.getElementById("lightboxImg");
  const lightboxCaption = document.getElementById("lightboxCaption");
  const lightboxCloseBtn = document.getElementById("lightboxClose");
  const bikeTooltip = document.getElementById("bikeTooltip");
  const toastEl = document.getElementById("toast");
  const bulkUndo = document.getElementById("bulkUndo");
  const bulkUndoStatus = document.getElementById("bulkUndoStatus");
  const bulkUndoButton = document.getElementById("bulkUndoButton");

  let toastTimer = null;
  let svgCounter = 0;
  let yandexLeafletMap = null;
  let yandexMarkersLayer = null;
  let yandexMarkersById = {};
  let yandexMapContainer = null;
  let yandexLastFilterKey = "";

  // Storage Helpers
  function loadSavedTheme() {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch (_) {
      // ignore
    }
    return "dark";
  }

  function normalizePhone(raw) {
    let digits = String(raw || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("8") && digits.length === 11) {
      digits = "7" + digits.slice(1);
    } else if (digits.length === 10) {
      digits = "7" + digits;
    }
    return digits;
  }

  function formatRuPhone(raw) {
    let digits = String(raw || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("8")) digits = "7" + digits.slice(1);
    if (!digits.startsWith("7")) digits = "7" + digits;
    digits = digits.slice(0, 11);
    let out = "+7";
    if (digits.length > 1) out += " (" + digits.slice(1, 4);
    if (digits.length >= 4) out += ")";
    if (digits.length > 4) out += " " + digits.slice(4, 7);
    if (digits.length > 7) out += "-" + digits.slice(7, 9);
    if (digits.length > 9) out += "-" + digits.slice(9, 11);
    return out;
  }

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
  }

  function calcPasswordStrength(pass) {
    const val = String(pass || "");
    if (!val) return { score: 0, label: "", pct: 0, color: "var(--border-strong)" };
    let pts = 0;
    if (val.length >= 6) pts += 1;
    if (val.length >= 9) pts += 1;
    if (/[A-ZА-Я]/.test(val) && /[a-zа-я]/.test(val)) pts += 1;
    if (/\d/.test(val)) pts += 1;
    if (/[^A-Za-zА-Яа-я0-9]/.test(val)) pts += 1;
    if (val.length < 6 || pts <= 1) return { score: 1, label: "Слабый", pct: 33, color: "var(--bad)" };
    if (pts <= 3) return { score: 2, label: "Средний", pct: 66, color: "var(--warn)" };
    return { score: 3, label: "Надёжный", pct: 100, color: "var(--ok)" };
  }

  function getSeedDemoAccount() {
    const base = DATA.users["MotoRider_77"] || {};
    return {
      ...base,
      nick: "MotoRider_77",
      initials: "MR",
      phone: "+7 (916) 555-01-77",
      email: "rider77@enduro.ru",
      password: "enduro2026"
    };
  }

  function loadAccounts() {
    let list = [];
    try {
      const raw = window.localStorage.getItem(ACCOUNTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed;
      }
    } catch (_) {
      list = [];
    }
    if (list.length === 0) {
      list = [getSeedDemoAccount()];
      saveAccounts(list);
    }
    list.forEach((acc) => {
      if (acc && acc.nick) {
        DATA.users[acc.nick] = { ...(DATA.users[acc.nick] || {}), ...acc };
      }
    });
    return list;
  }

  function saveAccounts(list) {
    try {
      window.localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {
      // ignore
    }
  }

  function loadSession() {
    try {
      const raw = window.localStorage.getItem(SESSION_STORAGE_KEY) || window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.nick ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function saveSession() {
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      if (state.session) {
        const target = state.rememberMe ? window.localStorage : window.sessionStorage;
        target.setItem(SESSION_STORAGE_KEY, JSON.stringify(state.session));
      }
    } catch (_) {
      // ignore
    }
  }

  function loadUserData() {
    try {
      const raw = window.localStorage.getItem(USERDATA_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.users && typeof saved.users === "object") {
        Object.keys(saved.users).forEach((k) => {
          DATA.users[k] = { ...(DATA.users[k] || {}), ...saved.users[k] };
        });
      }
      if (Array.isArray(saved.wishlist)) state.wishlist = saved.wishlist;
      if (saved.favorites) state.favorites = { ...state.favorites, ...saved.favorites };
      if (Array.isArray(saved.likedNewsIds)) state.likedNewsIds = saved.likedNewsIds;
      if (Array.isArray(saved.likedCommentKeys)) state.likedCommentKeys = saved.likedCommentKeys;
      if (Array.isArray(saved.likedForumPostIds)) state.likedForumPostIds = saved.likedForumPostIds;
      if (Array.isArray(saved.repostedNewsIds)) state.repostedNewsIds = saved.repostedNewsIds;
      if (Array.isArray(saved.repostedForumIds)) state.repostedForumIds = saved.repostedForumIds;
      if (saved.channelsConfig) state.channelsConfig = { ...state.channelsConfig, ...saved.channelsConfig };
    } catch (_) {
      // ignore
    }
    sanitizeUserData();
  }

  function getValidFavorites() {
    const shopIds = new Set(DATA.products.map((p) => p.id));
    const eventIds = new Set(DATA.events.map((e) => e.id));
    const rentalIds = new Set(DATA.rentals.map((r) => r.id));
    const uniqValid = (arr, validSet) =>
      Array.from(new Set(Array.isArray(arr) ? arr : [])).filter((id) => validSet.has(id));
    const rawEvents = Array.from(new Set(Array.isArray(state.favorites && state.favorites.events) ? state.favorites.events : []));
    return {
      shops: uniqValid(state.favorites && state.favorites.shops, shopIds),
      events: racesFeedReady ? rawEvents.filter((id) => eventIds.has(id)) : rawEvents.filter(Boolean),
      rentals: uniqValid(state.favorites && state.favorites.rentals, rentalIds)
    };
  }

  function sanitizeUserData() {
    state.favorites = getValidFavorites();
    const newsIds = new Set(DATA.news.map((n) => n.id));
    const forumIds = new Set(DATA.forumPosts.map((fp) => fp.id));
    const validComments = new Set();
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => validComments.add(`${n.id}:${c.id}`));
    });
    const productIds = new Set(DATA.products.map((p) => p.id));

    state.likedNewsIds = Array.from(new Set(state.likedNewsIds || [])).filter((id) => newsIds.has(id));
    state.likedCommentKeys = Array.from(new Set(state.likedCommentKeys || [])).filter((k) => validComments.has(k));
    state.likedForumPostIds = Array.from(new Set(state.likedForumPostIds || [])).filter((id) => forumIds.has(id));
    state.wishlist = (state.wishlist || []).filter((w) => w && productIds.has(w.productId));
  }

  function saveUserData() {
    try {
      window.localStorage.setItem(
        USERDATA_STORAGE_KEY,
        JSON.stringify({
          users: DATA.users,
          wishlist: state.wishlist,
          favorites: state.favorites,
          likedNewsIds: state.likedNewsIds,
          likedCommentKeys: state.likedCommentKeys,
          likedForumPostIds: state.likedForumPostIds,
          repostedNewsIds: state.repostedNewsIds,
          repostedForumIds: state.repostedForumIds,
          channelsConfig: state.channelsConfig
        })
      );
    } catch (_) {
      // ignore
    }
  }

  function getCurrentUser() {
    if (!state.session) return null;
    return getUserProfile(state.session.nick);
  }

  function getInitials(nick) {
    const clean = String(nick || "EP").replace(/[^A-Za-zА-Яа-я0-9]/g, "");
    return clean.slice(0, 2).toUpperCase() || "EP";
  }

  function getUserProfile(nick) {
    if (DATA.users[nick]) return DATA.users[nick];
    return {
      nick,
      initials: getInitials(nick),
      avatarPreset: "helmet",
      avatarUrl: null,
      bannerPreset: "tarmac",
      bannerUrl: null,
      joinedAt: "Участник клуба",
      bike: "Эндуро 250–300",
      city: "Москва / МО",
      status: "На связи в ENDURO.PULSE",
      email: "",
      phone: "",
      birthday: "",
      privacy: { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true }
    };
  }

  function applyTheme(theme) {
    state.theme = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    if (state.theme === "dark") {
      themeIconSun.classList.remove("hidden");
      themeIconMoon.classList.add("hidden");
    } else {
      themeIconSun.classList.add("hidden");
      themeIconMoon.classList.remove("hidden");
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, state.theme);
    } catch (_) {
      // ignore
    }
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatPrice(value) {
    return Number(value).toLocaleString("ru-RU") + " ₽";
  }

  function matchesQuery(fields, query) {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return fields.some((item) => String(item || "").toLowerCase().includes(q));
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add("hidden");
    }, 2800);
  }

  function flashElement(el) {
    if (!el) return;
    if (typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    el.classList.remove("is-flash-target");
    void el.offsetWidth;
    el.classList.add("is-flash-target");
    setTimeout(() => {
      el.classList.remove("is-flash-target");
    }, 2000);
  }

  function renderEmptyState(title, subtitle) {
    return `
      <div class="empty-state">
        <p style="margin:0 0 6px; font-weight:700; font-size:16px;">${esc(title)}</p>
        <p style="margin:0 0 14px; color:var(--text-secondary); font-size:13px;">${esc(subtitle)}</p>
        <button class="btn btn-primary" type="button" data-action="reset-filters">Сбросить фильтры</button>
      </div>
    `;
  }

  function renderStars(rating, reviewsCount) {
    const rounded = Math.round(Number(rating) || 0);
    let starsHtml = "";
    for (let i = 1; i <= 5; i += 1) {
      starsHtml += `<span class="star-glyph ${i <= rounded ? "is-filled" : ""}" aria-hidden="true">★</span>`;
    }
    return `
      <span class="star-rating" aria-label="Рейтинг ${Number(rating).toFixed(1)} из 5">
        <span class="stars-row">${starsHtml}</span>
        <span>${Number(rating).toFixed(1)}</span>
        ${typeof reviewsCount === "number" ? `<span style="color:var(--text-muted);">(${reviewsCount})</span>` : ""}
      </span>
    `;
  }

  // SVG Icons
  function iconHeart(filled) {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" aria-hidden="true"><path d="M12 20.5C12 20.5 4 15.2 4 9.2C4 6.5 6.1 4.5 8.7 4.5C10.3 4.5 11.4 5.3 12 6.4C12.6 5.3 13.7 4.5 15.3 4.5C17.9 4.5 20 6.5 20 9.2C20 15.2 12 20.5 12 20.5Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
  }

  function iconComment() {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 6C4 4.9 4.9 4 6 4H18C19.1 4 20 4.9 20 6V15C20 16.1 19.1 17 18 17H9L4 21V6Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
  }

  function iconRepost() {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M17 2L21 6L17 10M3 11V9C3 7.3 4.3 6 6 6H21M7 22L3 18L7 14M21 13V15C21 16.7 19.7 18 18 18H3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function iconEye() {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2 12C4.5 7.5 8 5.5 12 5.5C16 5.5 19.5 7.5 22 12C19.5 16.5 16 18.5 12 18.5C8 18.5 4.5 16.5 2 12Z" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2"/></svg>`;
  }

  function iconBell() {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 17H5.5C4.67 17 4.2 16.05 4.7 15.4L6 13.7V10C6 6.69 8.69 4 12 4C15.31 4 18 6.69 18 10V13.7L19.3 15.4C19.8 16.05 19.33 17 18.5 17H15ZM15 17V18C15 19.66 13.66 21 12 21C10.34 21 9 19.66 9 18V17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function iconTelegram() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M21 4L3 11.2L9.6 13.6L17.6 7.8L11.4 14.8L11.2 19.8L14.5 16.5L18.4 19.3L21 4Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  }

  function iconEmail() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 6.5L12 13L20.5 6.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  }

  function iconGear() {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" stroke="currentColor" stroke-width="1.6"/></svg>`;
  }

  function iconEye(visible) {
    if (visible) {
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20C5 20 1 12 1 12a21.8 21.8 0 0 1 5.06-6.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-3.17 4.73M14.12 14.12a3 3 0 1 1-4.24-4.24M1 1l22 22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/></svg>`;
  }

  function renderAvatarInner(user) {
    if (user && user.avatarUrl) {
      return `<img src="${esc(user.avatarUrl)}" alt="${esc(user.nick)}">`;
    }
    const preset = user && user.avatarPreset;
    if (preset === "wheel") {
      return `<svg width="65%" height="65%" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 4V9.5M12 14.5V20M4 12H9.5M14.5 12H20" stroke="currentColor" stroke-width="1.6"/></svg>`;
    }
    if (preset === "mountain") {
      return `<svg width="65%" height="65%" viewBox="0 0 24 24" fill="none"><path d="M3 18L9 8L14 14L17 10L21 18H3Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
    }
    if (preset === "flag") {
      return `<svg width="65%" height="65%" viewBox="0 0 24 24" fill="none"><path d="M5 4V20M5 5H18L15 9.5L18 14H5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
    if (preset === "spark") {
      return `<svg width="65%" height="65%" viewBox="0 0 24 24" fill="none"><path d="M13 2L5 14H12L11 22L19 10H12L13 2Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
    }
    return esc((user && user.initials) || getInitials(user && user.nick));
  }

  function renderBannerArtwork(user) {
    if (user && user.bannerUrl) {
      return `<img src="${esc(user.bannerUrl)}" alt="Баннер ${esc(user.nick)}">`;
    }
    const preset = BANNER_PRESETS.find((b) => b.id === (user && user.bannerPreset)) || BANNER_PRESETS[0];
    const pid = `bn-${++svgCounter}`;
    return `
      <svg viewBox="0 0 960 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <linearGradient id="${pid}-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${preset.c2}"/>
            <stop offset="100%" stop-color="#0E1012"/>
          </linearGradient>
          <pattern id="${pid}-p" width="28" height="28" patternUnits="userSpaceOnUse">
            <path d="M 28 0 L 0 0 0 28" fill="none" stroke="${preset.c1}" stroke-opacity="0.14" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="960" height="180" fill="url(#${pid}-g)"/>
        <rect width="960" height="180" fill="url(#${pid}-p)"/>
        <path d="M0 160 L180 78 L330 132 L520 52 L710 128 L850 66 L960 120 L960 180 L0 180 Z" fill="${preset.c1}" fill-opacity="0.18"/>
        <path d="M0 154 C240 112, 460 158, 720 104 T960 128" fill="none" stroke="${preset.c1}" stroke-width="2.5" stroke-opacity="0.65"/>
      </svg>
    `;
  }

  function renderAuthorInline(nick) {
    const profile = getUserProfile(nick);
    return `
      <button class="author-link" type="button" data-open-profile="${esc(profile.nick)}">
        <span class="avatar-sm">${renderAvatarInner(profile)}</span>
        <span>${esc(profile.nick)}</span>
      </button>
    `;
  }

  function renderReportBtn(reportKey, targetLabel) {
    const reported = state.reportedKeys.includes(reportKey);
    return `
      <button class="report-btn ${reported ? "is-reported" : ""}" type="button" data-report-key="${esc(reportKey)}" data-report-label="${esc(targetLabel)}" ${reported ? "disabled" : ""} title="${reported ? "Жалоба отправлена" : "Пожаловаться"}">
        <span>⚑</span>
        <span>${reported ? "Жалоба отправлена" : "Пожаловаться"}</span>
      </button>
    `;
  }

  // Thematic SVG Artwork
  function renderMotifSvg(motif, accent) {
    const color = accent || "#FF5A1F";
    const patternId = `grid-${++svgCounter}`;
    const grid = `
      <defs>
        <pattern id="${patternId}" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="currentColor" stroke-opacity="0.08" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="800" height="220" fill="url(#${patternId})"/>
      <path d="M-20 180 Q 170 125, 360 162 T 820 132" fill="none" stroke="${esc(color)}" stroke-opacity="0.26" stroke-width="2"/>
      <path d="M-20 202 Q 220 155, 440 186 T 820 164" fill="none" stroke="currentColor" stroke-opacity="0.14" stroke-width="1.2"/>
    `;

    let artwork = "";
    if (motif === "bike") {
      artwork = `
        <g transform="translate(200, 18)">
          <circle cx="118" cy="122" r="34" fill="none" stroke="currentColor" stroke-opacity="0.7" stroke-width="4.5"/>
          <circle cx="118" cy="122" r="10" fill="none" stroke="${esc(color)}" stroke-width="2.5"/>
          <circle cx="282" cy="122" r="34" fill="none" stroke="currentColor" stroke-opacity="0.7" stroke-width="4.5"/>
          <circle cx="282" cy="122" r="10" fill="none" stroke="${esc(color)}" stroke-width="2.5"/>
          <path d="M118 122 L176 82 L226 82 L254 54 L274 54" fill="none" stroke="${esc(color)}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M254 54 L282 122 M176 82 L198 122 L248 112" fill="none" stroke="currentColor" stroke-opacity="0.85" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M148 76 L205 72" stroke="${esc(color)}" stroke-width="6.5" stroke-linecap="round"/>
        </g>
      `;
    } else if (motif === "gear") {
      artwork = `
        <g transform="translate(200, 18)">
          <path d="M154 34 L208 34 L218 110 L256 122 C264 125 268 134 264 142 L144 142 L144 122 L154 34 Z" fill="${esc(color)}" fill-opacity="0.18" stroke="currentColor" stroke-opacity="0.85" stroke-width="3" stroke-linejoin="round"/>
          <path d="M142 142 L266 142 L262 152 L142 152 Z" fill="${esc(color)}"/>
          <rect x="164" y="54" width="38" height="8" rx="3" fill="${esc(color)}"/>
          <rect x="166" y="76" width="40" height="8" rx="3" fill="${esc(color)}"/>
          <rect x="168" y="98" width="42" height="8" rx="3" fill="${esc(color)}"/>
        </g>
      `;
    } else if (motif === "race") {
      artwork = `
        <g transform="translate(200, 18)">
          <path d="M42 142 L128 84 L182 114 L242 54 L358 142" fill="none" stroke="${esc(color)}" stroke-width="4" stroke-linejoin="round"/>
          <circle cx="242" cy="54" r="6.5" fill="${esc(color)}"/>
          <line x1="242" y1="22" x2="242" y2="54" stroke="currentColor" stroke-width="2.5"/>
          <rect x="244" y="22" width="36" height="22" rx="2" fill="none" stroke="currentColor" stroke-width="2"/>
          <rect x="244" y="22" width="12" height="11" fill="currentColor" fill-opacity="0.8"/>
          <rect x="268" y="22" width="12" height="11" fill="${esc(color)}"/>
          <rect x="256" y="33" width="12" height="11" fill="currentColor" fill-opacity="0.8"/>
        </g>
      `;
    } else if (motif === "adv") {
      artwork = `
        <g transform="translate(200, 18)">
          <path d="M32 144 L126 52 L190 112 L248 42 L368 144 Z" fill="${esc(color)}" fill-opacity="0.16" stroke="currentColor" stroke-opacity="0.7" stroke-width="2.5" stroke-linejoin="round"/>
          <circle cx="320" cy="52" r="20" fill="none" stroke="${esc(color)}" stroke-width="2"/>
          <path d="M320 28 V76 M296 52 H344" stroke="${esc(color)}" stroke-opacity="0.55" stroke-width="1.5"/>
        </g>
      `;
    } else {
      artwork = `
        <g transform="translate(200, 18)">
          <circle cx="200" cy="90" r="60" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="2" stroke-dasharray="5 5"/>
          <circle cx="200" cy="90" r="32" fill="none" stroke="currentColor" stroke-opacity="0.4" stroke-width="2"/>
          <path d="M86 130 C144 106, 174 68, 224 88 S286 112, 332 58" fill="none" stroke="${esc(color)}" stroke-width="3.5" stroke-linecap="round"/>
          <circle cx="148" cy="100" r="6" fill="${esc(color)}"/>
          <circle cx="224" cy="88" r="6" fill="${esc(color)}"/>
          <circle cx="304" cy="76" r="6" fill="currentColor"/>
        </g>
      `;
    }

    return `
      <svg viewBox="0 0 800 220" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="color: var(--text-primary);">
        ${grid}
        ${artwork}
      </svg>
    `;
  }

  function renderBikePreviewSvg(bike) {
    const color = (bike.spec && bike.spec.color) || "#FF5A1F";
    const patternId = `bgrid-${++svgCounter}`;
    const isAdv = bike.spec && bike.spec.cls.includes("Турэндуро");
    return `
      <svg viewBox="0 0 300 130" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="color:var(--text-primary);">
        <defs>
          <pattern id="${patternId}" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="currentColor" stroke-opacity="0.08" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="300" height="130" fill="url(#${patternId})"/>
        <line x1="20" y1="108" x2="280" y2="108" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.5"/>
        <circle cx="80" cy="86" r="24" fill="none" stroke="currentColor" stroke-width="4.5" stroke-dasharray="6 3"/>
        <circle cx="80" cy="86" r="15" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.5"/>
        <circle cx="80" cy="86" r="4" fill="${esc(color)}"/>
        <circle cx="222" cy="86" r="24" fill="none" stroke="currentColor" stroke-width="4.5" stroke-dasharray="6 3"/>
        <circle cx="222" cy="86" r="15" fill="none" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.5"/>
        <circle cx="222" cy="86" r="4" fill="${esc(color)}"/>
        <path d="M80 86 L138 78 L175 48 L196 34 L222 86" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M138 78 L126 52 L175 48" fill="none" stroke="currentColor" stroke-opacity="0.8" stroke-width="3" stroke-linejoin="round"/>
        <path d="M98 52 L148 52 L176 42 L192 48 L162 64 L118 58 Z" fill="${esc(color)}" fill-opacity="0.85"/>
        <path d="M150 76 L112 64 L88 58" fill="none" stroke="currentColor" stroke-opacity="0.7" stroke-width="3.5" stroke-linecap="round"/>
        ${
          isAdv
            ? `<path d="M192 36 L212 24 L218 46 Z" fill="${esc(color)}" fill-opacity="0.4" stroke="${esc(color)}" stroke-width="2"/>`
            : `<path d="M194 40 Q218 36 236 44" fill="none" stroke="${esc(color)}" stroke-width="4" stroke-linecap="round"/>`
        }
        <text x="12" y="20" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" fill="${esc(color)}">${esc((bike.spec && bike.spec.livery) || "ENDURO")}</text>
      </svg>
    `;
  }

  function renderProductGallerySvg(product, view) {
    const pid = `pg-${++svgCounter}`;
    const cat = (product && (product.svgKind || product.category)) || "protection";
    const isHandguard = product && (product.id === "p6" || /рук|cycra/i.test(product.name || ""));
    const accent =
      cat === "boots"
        ? "#FF5A1F"
        : cat === "tires"
        ? "#22C55E"
        : cat === "helmets"
        ? "#38BDF8"
        : cat === "drivetrain"
        ? "#A855F7"
        : cat === "consumables"
        ? "#EAB308"
        : cat === "chemistry"
        ? "#10B981"
        : cat === "parts"
        ? "#EF4444"
        : cat === "accessories"
        ? "#06B6D4"
        : "#F59E0B";

    let shape = "";
    if (cat === "boots") {
      if (view === "sole") {
        shape = `
          <path d="M98 64 C98 42, 136 36, 174 44 C202 50, 224 46, 256 44 C294 42, 316 58, 316 90 C316 122, 294 138, 256 136 C224 134, 202 130, 174 136 C136 144, 98 138, 98 116 Z" fill="${accent}" fill-opacity="0.14" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
          <path d="M118 66 H158 M118 90 H164 M118 114 H158 M206 62 H242 M206 90 H248 M206 118 H242 M268 68 H296 M268 90 H298 M268 112 H296" stroke="${accent}" stroke-width="6" stroke-linecap="round"/>
          <path d="M186 52 V128" stroke="currentColor" stroke-opacity="0.4" stroke-width="2" stroke-dasharray="4 4"/>
        `;
      } else if (view === "detail") {
        shape = `
          <path d="M168 28 L232 28 L240 152 L160 152 Z" fill="currentColor" fill-opacity="0.08" stroke="currentColor" stroke-opacity="0.55" stroke-width="2.5"/>
          <circle cx="200" cy="94" r="32" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-width="3"/>
          <rect x="134" y="54" width="132" height="14" rx="5" fill="currentColor" fill-opacity="0.88"/>
          <rect x="142" y="118" width="116" height="14" rx="5" fill="${accent}"/>
          <circle cx="200" cy="94" r="10" fill="var(--bg-surface)" stroke="currentColor" stroke-width="3"/>
        `;
      } else {
        shape = `
          <path d="M148 26 L206 26 L216 110 L264 122 C274 126 276 136 272 146 L136 146 L136 122 L148 26 Z" fill="${accent}" fill-opacity="0.18" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
          <path d="M134 146 L274 146 L268 156 L134 156 Z" fill="${accent}"/>
          <rect x="158" y="46" width="42" height="8" rx="3" fill="${accent}"/>
          <rect x="160" y="69" width="44" height="8" rx="3" fill="${accent}"/>
          <rect x="162" y="92" width="46" height="8" rx="3" fill="${accent}"/>
          <circle cx="198" cy="126" r="7" fill="var(--bg-surface)" stroke="currentColor" stroke-width="2.5"/>
        `;
      }
    } else if (cat === "tires") {
      if (view === "sole") {
        shape = `
          <rect x="96" y="28" width="208" height="124" rx="18" fill="${accent}" fill-opacity="0.08" stroke="currentColor" stroke-width="3"/>
          <line x1="184" y1="30" x2="184" y2="150" stroke="${accent}" stroke-width="6"/>
          <line x1="216" y1="30" x2="216" y2="150" stroke="${accent}" stroke-width="6"/>
          <rect x="114" y="44" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="248" y="44" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="114" y="81" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="248" y="81" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="114" y="118" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
          <rect x="248" y="118" width="38" height="18" rx="4" fill="currentColor" fill-opacity="0.72"/>
        `;
      } else {
        shape = `
          <circle cx="200" cy="90" r="62" fill="none" stroke="currentColor" stroke-width="16" stroke-dasharray="12 5"/>
          <circle cx="200" cy="90" r="46" fill="none" stroke="${accent}" stroke-width="3"/>
          <circle cx="200" cy="90" r="32" fill="none" stroke="currentColor" stroke-opacity="0.45" stroke-width="2"/>
          <circle cx="200" cy="90" r="10" fill="${accent}"/>
        `;
      }
    } else if (cat === "helmets") {
      shape = `
        <path d="M118 122 C118 56, 170 32, 224 46 L282 40 L254 74 L272 112 L214 136 L130 132 Z" fill="${accent}" fill-opacity="0.18" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
        <path d="M214 78 L262 78 L254 108 L210 110 Z" fill="var(--bg-surface)" stroke="${accent}" stroke-width="2.5"/>
        <path d="M150 62 Q190 50 226 64" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>
      `;
    } else if (isHandguard) {
      shape = `
        <path d="M96 112 C96 58, 162 42, 244 48 L296 76 C306 84, 304 104, 290 112 L252 126" fill="none" stroke="currentColor" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M112 104 C122 64, 174 52, 240 58 L284 80 L274 110 L132 114 Z" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="3" stroke-linejoin="round"/>
        <circle cx="96" cy="112" r="8" fill="${accent}"/>
        <circle cx="252" cy="126" r="8" fill="${accent}"/>
      `;
    } else if (cat === "drivetrain") {
      shape = `
        <circle cx="200" cy="90" r="56" fill="${accent}" fill-opacity="0.14" stroke="currentColor" stroke-width="4" stroke-dasharray="10 6"/>
        <circle cx="200" cy="90" r="24" fill="var(--bg-surface)" stroke="${accent}" stroke-width="3"/>
        <path d="M126 90 H274 M200 16 V164" stroke="currentColor" stroke-opacity="0.28" stroke-width="2"/>
        <rect x="82" y="76" width="60" height="28" rx="14" fill="none" stroke="${accent}" stroke-width="4"/>
      `;
    } else if (cat === "consumables" || cat === "chemistry") {
      shape = `
        <path d="M156 42 H244 L256 68 V146 C256 152 251 156 244 156 H156 C149 156 144 152 144 146 V68 Z" fill="${accent}" fill-opacity="0.18" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
        <rect x="182" y="24" width="36" height="18" rx="4" fill="${accent}"/>
        <rect x="164" y="84" width="72" height="44" rx="6" fill="var(--bg-surface)" stroke="${accent}" stroke-width="2.5"/>
        <circle cx="200" cy="106" r="10" fill="${accent}"/>
      `;
    } else if (cat === "parts" || cat === "accessories") {
      shape = `
        <rect x="116" y="74" width="168" height="32" rx="10" fill="${accent}" fill-opacity="0.18" stroke="currentColor" stroke-width="3"/>
        <circle cx="148" cy="90" r="10" fill="var(--bg-surface)" stroke="${accent}" stroke-width="3"/>
        <path d="M168 90 H268" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
        <rect x="188" y="42" width="44" height="32" rx="6" fill="${accent}" fill-opacity="0.25" stroke="currentColor" stroke-width="2.5"/>
      `;
    } else {
      shape = `
        <path d="M146 28 L254 28 L236 152 L164 152 Z" fill="${accent}" fill-opacity="0.16" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
        <circle cx="200" cy="90" r="22" fill="var(--bg-surface)" stroke="${accent}" stroke-width="3.5"/>
        <path d="M160 52 H240 M168 128 H232" stroke="${accent}" stroke-width="4" stroke-linecap="round"/>
      `;
    }

    return `
      <svg viewBox="0 0 400 180" preserveAspectRatio="xMidYMid meet" aria-hidden="true" style="color: var(--text-primary);">
        <defs>
          <pattern id="${pid}" width="22" height="22" patternUnits="userSpaceOnUse">
            <path d="M 22 0 L 0 0 0 22" fill="none" stroke="currentColor" stroke-opacity="0.07" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="400" height="180" fill="url(#${pid})"/>
        ${shape}
      </svg>
    `;
  }

  function productHasRealPhotos(product) {
    return Boolean(product && Array.isArray(product.images) && product.images.some(Boolean));
  }

  function renderProductPhotoFallback(product, view) {
    if (!verifiedCatalog || product.archived) return renderProductGallerySvg(product, view);
    return '<span style="background:#f1f5f9;color:#334155;padding:6px 10px;border-radius:6px;font-size:13px;font-weight:600;text-align:center;">Фото недоступно</span>';
  }

  function renderProductPhotoHtml(product, photoIdx, fallbackView) {
    if (!product) return "";
    const imgs = Array.isArray(product.images) ? product.images.filter(Boolean) : [];
    const view = fallbackView || "side";
    if (imgs.length === 0) {
      return renderProductPhotoFallback(product, view);
    }
    const idx = Math.max(0, Number(photoIdx || 0));
    const src = imgs[Math.min(idx, imgs.length - 1)];
    return `<img src="${esc(src)}" alt="${esc(product.name)}" loading="lazy" decoding="async" data-fallback-product="${esc(product.id)}" data-fallback-view="${esc(view)}">`;
  }

  function renderEventCoverSvg(ev) {
    const color = ev.accent || "#FF5A1F";
    const pid = `evc-${++svgCounter}`;
    let extra = "";
    if (ev.motif === "stadium") {
      extra = `
        <rect x="70" y="96" width="52" height="16" rx="8" fill="currentColor" fill-opacity="0.5"/>
        <rect x="148" y="88" width="58" height="22" rx="10" fill="${esc(color)}" fill-opacity="0.7"/>
        <circle cx="256" cy="92" r="20" fill="none" stroke="currentColor" stroke-width="6"/>
        <circle cx="308" cy="92" r="20" fill="none" stroke="${esc(color)}" stroke-width="6"/>
      `;
    } else if (ev.motif === "night") {
      extra = `
        <circle cx="320" cy="36" r="14" fill="${esc(color)}" fill-opacity="0.85"/>
        <path d="M120 96 L280 56 L280 124 Z" fill="${esc(color)}" fill-opacity="0.18"/>
        <path d="M40 112 Q140 70 240 100 T390 82" fill="none" stroke="${esc(color)}" stroke-width="3"/>
      `;
    } else if (ev.motif === "race") {
      extra = `
        <path d="M30 112 L120 56 L195 92 L268 38 L370 112" fill="none" stroke="${esc(color)}" stroke-width="3.5" stroke-linejoin="round"/>
        <circle cx="268" cy="38" r="6" fill="${esc(color)}"/>
      `;
    } else if (ev.motif === "adv") {
      extra = `
        <path d="M20 118 L110 42 L176 96 L246 34 L380 118 Z" fill="${esc(color)}" fill-opacity="0.16" stroke="currentColor" stroke-opacity="0.55" stroke-width="2"/>
        <path d="M40 118 Q180 96 360 114" fill="none" stroke="${esc(color)}" stroke-width="3" stroke-dasharray="8 5"/>
      `;
    } else {
      extra = `
        <path d="M15 110 C95 66, 175 116, 255 68 S345 92, 390 48" fill="none" stroke="${esc(color)}" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="95" cy="86" r="5" fill="${esc(color)}"/>
        <circle cx="255" cy="68" r="5" fill="currentColor"/>
      `;
    }
    return `
      <svg viewBox="0 0 400 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="color:var(--text-primary);">
        <defs>
          <pattern id="${pid}" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="currentColor" stroke-opacity="0.07" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="400" height="120" fill="url(#${pid})"/>
        ${extra}
      </svg>
    `;
  }

  // Hash Routing & Browser History
  function flashElement(el) {
    if (!el) return;
    if (typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    el.classList.remove("is-flash-target");
    void el.offsetWidth;
    el.classList.add("is-flash-target");
  }

  function navigateTo(hash) {
    const normalized = hash.startsWith("#") ? hash : "#" + hash;
    if (window.location.hash === normalized) {
      syncFromHash();
    } else {
      window.location.hash = normalized;
    }
  }

  function syncFromHash() {
    const rawHash = (window.location.hash || "#/home").replace(/^#\/?/, "");
    const qIdx = rawHash.indexOf("?");
    const rawPath = qIdx === -1 ? rawHash : rawHash.slice(0, qIdx);
    const rawQuery = qIdx === -1 ? "" : rawHash.slice(qIdx + 1);
    const parts = rawPath.split("/").filter(Boolean);
    const route = parts[0] || "home";
    const sub = parts[1] ? decodeURIComponent(parts[1]) : null;
    const sub2 = parts[2] ? decodeURIComponent(parts[2]) : null;

    hideBikeTooltip();
    closeWishlistPopover();
    toggleNotifDropdown(false);
    toggleLkPanel(false);
    closeGlobalSearchDropdown();
    if (state.modal.type === "rental" && route !== "rentals") {
      closeModal(true);
    }

    if (route === "search") {
      const params = new URLSearchParams(rawQuery);
      const q = (params.get("q") || "").trim();
      state.activeTab = "search";
      state.searchQuery = q;
      state.globalSearchDraft = q;
      if (globalSearchInput) globalSearchInput.value = q;
    } else {
      state.searchQuery = "";
      if (route === "profile" && sub) {
        state.activeTab = "profile";
        state.viewingProfileNick = sub;
        state.profileTab = "posts";
      } else if (route === "news") {
        state.activeTab = "news";
        if (sub && DATA.news.some((n) => n.id === sub)) {
          if (state.expandedNewsId !== sub) {
            const item = DATA.news.find((n) => n.id === sub);
            if (item) item.views += 1;
          }
          state.expandedNewsId = sub;
          let listForPage = getSortedNews().filter((n) => {
            if (state.newsFilter === "liked") return state.likedNewsIds.includes(n.id);
            return state.newsFilter === "all" || n.category === state.newsFilter;
          });
          let targetIdx = listForPage.findIndex((n) => n.id === sub);
          if (targetIdx === -1) {
            state.newsFilter = "all";
            listForPage = getSortedNews();
            targetIdx = listForPage.findIndex((n) => n.id === sub);
          }
          if (targetIdx >= 0) {
            state.newsPage = Math.floor(targetIdx / NEWS_PER_PAGE) + 1;
          }
        } else {
          state.expandedNewsId = null;
        }
      } else if (route === "rentals") {
        state.activeTab = "rentals";
        if (sub && DATA.rentals.some((r) => r.id === sub)) {
          state.selectedRentalId = sub;
          openModal("rental", sub);
        } else if (state.modal.type === "rental") {
          closeModal(true);
        }
      } else if (route === "shops") {
        state.activeTab = "shops";
        if (sub === "wishlist") {
          state.shopsMode = "wishlist";
          state.shopsSelectedId = null;
        } else if (sub === "item" && sub2 && DATA.products.some((p) => p.id === sub2)) {
          state.shopsMode = "catalog";
          state.shopsSelectedId = sub2;
          state.shopsFilter.productId = sub2;
        } else {
          state.shopsMode = "catalog";
          state.shopsSelectedId = null;
        }
      } else if (route === "events") {
        state.activeTab = "events";
        if (sub === "locals") {
          state.eventsTab = "locals";
        } else if (sub) {
          state.eventsTab = "races";
          const targetEv = DATA.events.find((e) => e.id === sub);
          if (targetEv) {
            state.expandedEventId = sub;
            state.pendingEventRouteId = null;
            ensureEventVisibleInFilters(targetEv);
          } else if (!racesFeedReady) {
            state.pendingEventRouteId = sub;
          }
        }
      } else if (route === "forum") {
        state.activeTab = "forum";
        if (sub && DATA.forumPosts.some((fp) => fp.id === sub)) {
          if (!state.openForumThreadIds.includes(sub)) {
            state.openForumThreadIds.push(sub);
          }
        }
      } else {
        state.activeTab = "home";
      }
    }

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      const active = btn.dataset.nav === state.activeTab;
      btn.classList.toggle("is-active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });

    renderActiveView();

    if (state.pendingScrollSelector) {
      const sel = state.pendingScrollSelector;
      state.pendingScrollSelector = null;
      requestAnimationFrame(() => {
        flashElement(document.querySelector(sel));
      });
    } else if (route === "news" && sub) {
      requestAnimationFrame(() => {
        flashElement(viewRoot.querySelector(`[data-news-id="${CSS.escape(sub)}"]`));
      });
    } else if (route === "events" && sub) {
      requestAnimationFrame(() => {
        flashElement(viewRoot.querySelector(`[data-event-id="${CSS.escape(sub)}"]`));
      });
    } else if (route === "forum" && sub) {
      requestAnimationFrame(() => {
        flashElement(viewRoot.querySelector(`[data-forum-id="${CSS.escape(sub)}"]`));
      });
    }
  }

  // Auth Guard & Account Topbar
  function updateAuthTopbar() {
    const user = getCurrentUser();
    if (!user) {
      authOpenBtn.classList.remove("hidden");
      profileBtn.classList.add("hidden");
      toggleLkPanel(false);
    } else {
      authOpenBtn.classList.add("hidden");
      profileBtn.classList.remove("hidden");
      topbarAvatar.innerHTML = renderAvatarInner(user);
      topbarNick.textContent = user.nick;
    }
    renderNotifications();
  }

  function requireAuth(hintText) {
    if (state.session) return true;
    state.authModalTab = "login";
    openModal("auth", null, hintText || "Войдите или зарегистрируйтесь, чтобы сохранять, лайкать и писать сообщения.");
    return false;
  }

  function resetActiveFilters() {
    state.searchQuery = "";
    state.globalSearchDraft = "";
    if (globalSearchInput) globalSearchInput.value = "";
    closeGlobalSearchDropdown();
    if (state.activeTab === "search") {
      navigateTo("#/home");
      return;
    }
    if (state.activeTab === "news") {
      state.newsFilter = "all";
      state.newsPage = 1;
    } else if (state.activeTab === "rentals") {
      state.rentalsFilter = {
        district: "all",
        bikeClass: "all",
        maxBudget: "all",
        onlyGear: false,
        onlyGuide: false,
        onlyFresh: false
      };
      state.selectedRentalId = null;
      state.focusedRentalId = null;
      state.selectedFromMap = false;
    } else if (state.activeTab === "shops") {
      state.shopsFilter.category = "all";
      state.shopsFilter.subcategory = "all";
      state.shopsSelectedId = null;
      state.shopsFilter.productId = DATA.products[0] ? DATA.products[0].id : null;
      state.shopsFilter.variantIdx = 0;
      state.shopsFilter.galleryIdx = 0;
    } else if (state.activeTab === "events") {
      if (state.eventsTab === "locals") {
        state.localsFilter = { category: "all", platform: "all", query: "" };
      } else {
        state.eventsFilter = { region: "all", status: getDefaultRaceStatus(), source: "all", query: "" };
      }
    } else if (state.activeTab === "forum") {
      state.forumFilter = "all";
    }
    renderActiveView();
  }

  // Notifications
  function renderNotifications() {
    if (!state.session) {
      notifBadge.textContent = "0";
      notifBadge.classList.add("hidden");
      notifList.innerHTML = `
        <div style="padding:18px 16px; text-align:center;">
          <p style="margin:0 0 10px; color:var(--text-secondary); font-size:13px;">Войдите, чтобы получать ответы на комментарии и оповещения по товарам.</p>
          <button class="btn btn-primary btn-sm" type="button" data-open-auth="login">Войти / Регистрация</button>
        </div>
      `;
      return;
    }

    const unreadCount = state.notifications.filter((n) => n.unread).length;
    notifBadge.textContent = String(unreadCount);
    notifBadge.classList.toggle("hidden", unreadCount === 0);

    if (state.notifications.length === 0) {
      notifList.innerHTML = `<div style="padding:20px 16px; text-align:center; color:var(--text-muted); font-size:13px;">Уведомлений пока нет</div>`;
      return;
    }

    notifList.innerHTML = state.notifications
      .map(
        (item) => `
          <div class="notif-item ${item.unread ? "is-unread" : ""}" data-notif-id="${esc(item.id)}" role="button" tabindex="0">
            <div class="notif-item-body">
              <div class="notif-item-title">${esc(item.title)}</div>
              <div class="notif-item-meta">${esc(item.meta)}</div>
              <div class="notif-item-time">${esc(item.time)}</div>
            </div>
            <button class="notif-delete" type="button" data-delete-notif="${esc(item.id)}" aria-label="Удалить уведомление" title="Удалить">✕</button>
          </div>
        `
      )
      .join("");
  }

  function toggleNotifDropdown(forceOpen) {
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : notifDropdown.classList.contains("hidden");
    if (shouldOpen) toggleLkPanel(false);
    notifDropdown.classList.toggle("hidden", !shouldOpen);
    notifToggle.setAttribute("aria-expanded", String(shouldOpen));
  }

  function pluralRu(n, one, few, many) {
    const abs = Math.abs(Number(n) || 0) % 100;
    const mod10 = abs % 10;
    if (abs >= 11 && abs <= 19) return many;
    if (mod10 === 1) return one;
    if (mod10 >= 2 && mod10 <= 4) return few;
    return many;
  }

  function getLkVisibleKeys() {
    if (state.lkTab === "favorites") {
      const vf = getValidFavorites();
      if (state.lkFavCat === "shops") return DATA.products.filter((p) => vf.shops.includes(p.id)).map((p) => `fav:shops:${p.id}`);
      if (state.lkFavCat === "events") return DATA.events.filter((e) => vf.events.includes(e.id)).map((e) => `fav:events:${e.id}`);
      return DATA.rentals.filter((r) => vf.rentals.includes(r.id)).map((r) => `fav:rentals:${r.id}`);
    }
    const keys = [];
    DATA.news.forEach((n) => {
      if (state.likedNewsIds.includes(n.id)) keys.push(`like:news:${n.id}`);
    });
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => {
        const ck = `${n.id}:${c.id}`;
        if (state.likedCommentKeys.includes(ck)) keys.push(`like:comment:${ck}`);
      });
    });
    DATA.forumPosts.forEach((fp) => {
      if (state.likedForumPostIds.includes(fp.id)) keys.push(`like:forum:${fp.id}`);
    });
    return keys;
  }

  function getProfileLikedVisibleKeys() {
    const keys = [];
    DATA.news.forEach((n) => {
      if (state.likedNewsIds.includes(n.id)) keys.push(`like:news:${n.id}`);
    });
    const vf = getValidFavorites();
    DATA.products.filter((p) => vf.shops.includes(p.id)).forEach((p) => keys.push(`fav:shops:${p.id}`));
    DATA.events.filter((e) => vf.events.includes(e.id)).forEach((e) => keys.push(`fav:events:${e.id}`));
    DATA.rentals.filter((r) => vf.rentals.includes(r.id)).forEach((r) => keys.push(`fav:rentals:${r.id}`));
    return keys;
  }

  function renderBulkBar(scope, visibleKeys, selectedSet) {
    if (!visibleKeys || visibleKeys.length === 0) return "";
    const selectedCount = visibleKeys.filter((k) => selectedSet.has(k)).length;
    const allSelected = selectedCount > 0 && selectedCount === visibleKeys.length;
    return `
      <div class="lk-bulk-bar" data-bulk-scope="${esc(scope)}">
        <label class="lk-bulk-all">
          <input type="checkbox" class="lk-select-check" data-bulk-toggle-all="${esc(scope)}" ${allSelected ? "checked" : ""}>
          <span>${allSelected ? "Снять выбор" : "Выбрать все"}</span>
        </label>
        <button class="btn btn-sm lk-bulk-delete" type="button" data-bulk-delete="${esc(scope)}" ${selectedCount === 0 ? "disabled" : ""}>
          Удалить выбранные (${selectedCount})
        </button>
      </div>
    `;
  }

  const pendingBulkUndo = new Map();
  let bulkUndoTimer;
  let bulkUndoScope;

  function getBulkEntry(key) {
    const [type, kind, ...parts] = key.split(":");
    const id = parts.join(":");
    if (type === "fav") return { list: state.favorites[kind], id };
    if (kind === "news") {
      return { list: state.likedNewsIds, id, item: DATA.news.find((news) => news.id === id) };
    }
    if (kind === "comment") {
      const [newsId, commentId] = parts;
      const news = DATA.news.find((entry) => entry.id === newsId);
      return { list: state.likedCommentKeys, id, item: news?.comments?.find((comment) => comment.id === commentId) };
    }
    return { list: state.likedForumPostIds, id, item: DATA.forumPosts.find((post) => post.id === id) };
  }

  function renderBulkChanges() {
    state.favorites = getValidFavorites();
    saveUserData();
    renderActiveView();
    renderModalContent();
    renderLkPanel();
  }

  function clearBulkUndo() {
    clearTimeout(bulkUndoTimer);
    pendingBulkUndo.clear();
    bulkUndo.classList.add("hidden");
  }

  function scheduleBulkUndoExpiry() {
    clearTimeout(bulkUndoTimer);
    if (pendingBulkUndo.size && !bulkUndo.matches(":hover, :focus-within")) {
      bulkUndoTimer = setTimeout(clearBulkUndo, 12000);
    }
  }

  function deleteBulkKeys(keys, scope, fromKeyboard) {
    if (!requireAuth("Войдите, чтобы управлять избранным и понравившимися.")) return;
    let removed = 0;
    for (const key of keys) {
      const { list, id, item } = getBulkEntry(key);
      const index = list.indexOf(id);
      if (index === -1) continue;

      list.splice(index, 1);
      const before = item?.likes;
      const after = Math.max(0, (before || 1) - 1);
      if (item) item.likes = after;
      pendingBulkUndo.delete(key);
      pendingBulkUndo.set(key, { index, before, after });
      removed += 1;
    }
    (scope === "lk" ? state.lkSelectedKeys : state.profileSelectedKeys).clear();
    if (!removed) return;

    renderBulkChanges();
    bulkUndoScope = scope;
    bulkUndoStatus.textContent = "Удалено: " + pendingBulkUndo.size;
    bulkUndo.classList.remove("hidden");
    if (fromKeyboard) bulkUndoButton.focus({ preventScroll: true });
    scheduleBulkUndoExpiry();
  }

  bulkUndoButton.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!state.session || !pendingBulkUndo.size) return;
    let restored = 0;
    for (const [key, { index, before, after }] of Array.from(pendingBulkUndo).reverse()) {
      const { list, id, item } = getBulkEntry(key);
      if (list.includes(id)) continue;

      list.splice(index, 0, id);
      if (item) {
        item.likes = item.likes === after ? before : Math.max(0, (item.likes || 0) + (before || 0) - after);
      }
      restored += 1;
    }

    const restoreFocus = document.activeElement === bulkUndoButton;
    clearBulkUndo();
    renderBulkChanges();
    if (restoreFocus) {
      const source = bulkUndoScope === "lk" && state.lkOpen ? profileDropdown : viewRoot;
      const selectAll = source.querySelector("[data-bulk-toggle-all]");
      const next = selectAll || (bulkUndoScope === "lk" ? profileBtn : viewRoot);
      next.focus({ preventScroll: true });
    }
    showToast(restored ? "Восстановлено: " + restored : "Все позиции уже восстановлены");
  });

  bulkUndo.addEventListener("pointerenter", scheduleBulkUndoExpiry);
  bulkUndo.addEventListener("pointerleave", scheduleBulkUndoExpiry);
  bulkUndo.addEventListener("focusin", scheduleBulkUndoExpiry);
  bulkUndo.addEventListener("focusout", () => queueMicrotask(scheduleBulkUndoExpiry));

  // LK Top Dropdown Panel (without Alerts; Liked renamed to Понравившиеся; Settings ⚙ + Logout + Profile link)
  function toggleLkPanel(forceOpen) {
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : !state.lkOpen;
    if (shouldOpen) {
      if (!state.session) return;
      toggleNotifDropdown(false);
    } else {
      state.lkSelectedKeys.clear();
    }
    state.lkOpen = shouldOpen;
    profileDropdown.classList.toggle("hidden", !shouldOpen);
    profileBtn.setAttribute("aria-expanded", String(shouldOpen));
    if (shouldOpen) renderLkPanel();
  }

  function getTotalLikesCount() {
    const newsIds = new Set(DATA.news.map((n) => n.id));
    const forumIds = new Set(DATA.forumPosts.map((fp) => fp.id));
    const validComments = new Set();
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => validComments.add(`${n.id}:${c.id}`));
    });
    const newsCount = state.likedNewsIds.filter((id) => newsIds.has(id)).length;
    const commentCount = state.likedCommentKeys.filter((k) => validComments.has(k)).length;
    const forumCount = state.likedForumPostIds.filter((id) => forumIds.has(id)).length;
    return newsCount + commentCount + forumCount;
  }

  function getTotalFavoritesCount() {
    const vf = getValidFavorites();
    return vf.shops.length + vf.events.length + vf.rentals.length;
  }

  function renderLkPanel() {
    if (!state.lkOpen) return;
    const user = getCurrentUser();
    if (!user) return;

    const likedNews = DATA.news.filter((n) => state.likedNewsIds.includes(n.id));
    const likedComments = [];
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => {
        const key = `${n.id}:${c.id}`;
        if (state.likedCommentKeys.includes(key)) {
          likedComments.push({ key, newsId: n.id, newsTitle: n.title, comment: c });
        }
      });
    });
    const likedForum = DATA.forumPosts.filter((fp) => state.likedForumPostIds.includes(fp.id));

    const vf = getValidFavorites();
    const favShops = DATA.products.filter((p) => vf.shops.includes(p.id));
    const favEvents = DATA.events.filter((e) => vf.events.includes(e.id));
    const favRentals = DATA.rentals.filter((r) => vf.rentals.includes(r.id));

    const visibleKeys = getLkVisibleKeys();
    const visibleKeySet = new Set(visibleKeys);
    state.lkSelectedKeys.forEach((k) => {
      if (!visibleKeySet.has(k)) state.lkSelectedKeys.delete(k);
    });
    const bulkBarHtml = renderBulkBar("lk", visibleKeys, state.lkSelectedKeys);

    let bodyHtml = "";
    if (state.lkTab === "favorites") {
      let listHtml = "";
      if (state.lkFavCat === "shops") {
        listHtml =
          favShops.length === 0
            ? `<p style="color:var(--text-muted); font-size:12px; margin:6px 0;">В избранном магазинов пока пусто.</p>`
            : favShops
                .map((p) => {
                  const bk = `fav:shops:${p.id}`;
                  return `
                <div class="garage-row">
                  <div class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(p.name)}">
                    <div style="min-width:0;">
                      <div style="font-weight:700; font-size:13px;">${esc(p.name)}</div>
                      <div style="font-size:11px; color:var(--text-muted);">${esc(p.categoryLabel)} · ${esc(p.brand)}</div>
                    </div>
                  </div>
                  <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button class="btn btn-sm" type="button" data-lk-open-shop="${esc(p.id)}">Открыть</button>
                    <button class="btn btn-sm" type="button" data-fav-shop="${esc(p.id)}">✕</button>
                  </div>
                </div>
              `;
                })
                .join("");
      } else if (state.lkFavCat === "events") {
        listHtml =
          favEvents.length === 0
            ? `<p style="color:var(--text-muted); font-size:12px; margin:6px 0;">Избранных прохватов пока нет.</p>`
            : favEvents
                .map((ev) => {
                  const bk = `fav:events:${ev.id}`;
                  return `
                <div class="garage-row">
                  <div class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(ev.title)}">
                    <div style="min-width:0;">
                      <div style="font-weight:700; font-size:13px;">${esc(ev.title)}</div>
                      <div style="font-size:11px; color:var(--text-muted);">${esc(ev.day)} ${esc(ev.month)} · ${esc(ev.levelLabel)}</div>
                    </div>
                  </div>
                  <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button class="btn btn-sm" type="button" data-lk-open-event="${esc(ev.id)}">Открыть</button>
                    <button class="btn btn-sm" type="button" data-fav-event="${esc(ev.id)}">✕</button>
                  </div>
                </div>
              `;
                })
                .join("");
      } else {
        listHtml =
          favRentals.length === 0
            ? `<p style="color:var(--text-muted); font-size:12px; margin:6px 0;">Избранных прокатов пока нет.</p>`
            : favRentals
                .map((r) => {
                  const bk = `fav:rentals:${r.id}`;
                  return `
                <div class="garage-row">
                  <div class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(r.name)}">
                    <div style="min-width:0;">
                      <div style="font-weight:700; font-size:13px;">${esc(r.name)}</div>
                      <div style="font-size:11px; color:var(--text-muted);">${esc(r.district)} · от ${formatPrice(r.minPrice)}</div>
                    </div>
                  </div>
                  <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button class="btn btn-sm" type="button" data-lk-open-rental="${esc(r.id)}">Открыть</button>
                    <button class="btn btn-sm" type="button" data-fav-rental="${esc(r.id)}">✕</button>
                  </div>
                </div>
              `;
                })
                .join("");
      }

      bodyHtml = `
        <div class="lk-subtabs">
          <button class="chip ${state.lkFavCat === "shops" ? "is-active" : ""}" type="button" data-lk-fav-cat="shops">Магазины (${favShops.length})</button>
          <button class="chip ${state.lkFavCat === "events" ? "is-active" : ""}" type="button" data-lk-fav-cat="events">Прохваты и турниры (${favEvents.length})</button>
          <button class="chip ${state.lkFavCat === "rentals" ? "is-active" : ""}" type="button" data-lk-fav-cat="rentals">Прокаты (${favRentals.length})</button>
        </div>
        ${bulkBarHtml}
        <div class="garage-list">${listHtml}</div>
      `;
    } else {
      bodyHtml = `
        ${bulkBarHtml}
        <div style="font-size:11px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:6px;">Понравившиеся новости (${likedNews.length})</div>
        <div class="garage-list" style="margin-bottom:10px;">
          ${
            likedNews.length === 0
              ? `<p style="color:var(--text-muted); font-size:12px; margin:4px 0;">Пока нет понравившихся новостей.</p>`
              : likedNews
                  .map((n) => {
                    const bk = `like:news:${n.id}`;
                    return `
                <div class="garage-row">
                  <div class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(n.title)}">
                    <div style="min-width:0;">
                      <div style="font-weight:700; font-size:12.5px;">${esc(n.title)}</div>
                      <div style="font-size:11px; color:var(--text-muted);">${esc(n.categoryLabel)} · ♥ ${n.likes}</div>
                    </div>
                  </div>
                  <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button class="btn btn-sm" type="button" data-jump-news="${esc(n.id)}">Открыть</button>
                    <button class="btn btn-sm" type="button" data-like-news="${esc(n.id)}">✕</button>
                  </div>
                </div>
              `;
                  })
                  .join("")
          }
        </div>
        <div style="font-size:11px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:6px;">Понравившиеся комментарии и посты (${likedComments.length + likedForum.length})</div>
        <div class="garage-list">
          ${
            likedComments.length + likedForum.length === 0
              ? `<p style="color:var(--text-muted); font-size:12px; margin:4px 0;">Пока нет понравившихся комментариев.</p>`
              : `
                ${likedComments
                  .map((item) => {
                    const bk = `like:comment:${item.key}`;
                    return `
                  <div class="garage-row">
                    <div class="garage-row-left">
                      <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать комментарий">
                      <div style="min-width:0;">
                        <div style="font-weight:700; font-size:12px;">${esc(item.comment.author)}: «${esc(item.comment.text)}»</div>
                        <div style="font-size:11px; color:var(--text-muted);">${esc(item.newsTitle)}</div>
                      </div>
                    </div>
                    <div style="display:flex; gap:6px; flex-shrink:0;">
                      <button class="btn btn-sm" type="button" data-jump-news="${esc(item.newsId)}" data-open-comments="1">К ветке</button>
                      <button class="btn btn-sm" type="button" data-like-comment="${esc(item.key)}">✕</button>
                    </div>
                  </div>
                `;
                  })
                  .join("")}
                ${likedForum
                  .map((fp) => {
                    const bk = `like:forum:${fp.id}`;
                    return `
                  <div class="garage-row">
                    <div class="garage-row-left">
                      <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать пост форума">
                      <div style="min-width:0;">
                        <div style="font-weight:700; font-size:12px;">Форум · ${esc(fp.author)}</div>
                        <div style="font-size:11px; color:var(--text-muted);">${esc(fp.text.slice(0, 64))}...</div>
                      </div>
                    </div>
                    <div style="display:flex; gap:6px; flex-shrink:0;">
                      <button class="btn btn-sm" type="button" data-jump-forum="${esc(fp.id)}">Открыть</button>
                      <button class="btn btn-sm" type="button" data-like-forum="${esc(fp.id)}">✕</button>
                    </div>
                  </div>
                `;
                  })
                  .join("")}
              `
          }
        </div>
      `;
    }

    profileDropdown.innerHTML = `
      <div class="lk-head">
        <button class="lk-identity" type="button" data-open-profile="${esc(user.nick)}" style="background:none; border:0; padding:0; text-align:left; cursor:pointer;" title="Открыть профиль">
          <div class="profile-avatar-lg">${renderAvatarInner(user)}</div>
          <div style="min-width:0;">
            <div class="lk-nick">${esc(user.nick)}</div>
            <div class="lk-email">${esc(user.email || "Почта не указана")}</div>
          </div>
        </button>
        <div class="lk-channels" aria-label="Управление аккаунтом и каналами">
          <button class="channel-icon-btn ${state.channelsConfig.telegram ? "is-on" : ""}" type="button" data-lk-channel="telegram" title="Уведомления в Telegram" aria-label="Telegram уведомления" aria-pressed="${state.channelsConfig.telegram}">
            ${iconTelegram()}
          </button>
          <button class="channel-icon-btn ${state.channelsConfig.email ? "is-on" : ""}" type="button" data-lk-channel="email" title="Уведомления на Email" aria-label="Email уведомления" aria-pressed="${state.channelsConfig.email}">
            ${iconEmail()}
          </button>
          <button class="channel-icon-btn ${state.channelsConfig.site ? "is-on" : ""}" type="button" data-lk-channel="site" title="Уведомления на сайте" aria-label="Уведомления на сайте" aria-pressed="${state.channelsConfig.site}">
            ${iconBell()}
          </button>
          <button class="channel-icon-btn" type="button" data-open-settings="1" title="Настройки аккаунта" aria-label="Настройки аккаунта">
            ${iconGear()}
          </button>
        </div>
      </div>

      <div class="lk-stats">
        <div class="lk-stat-box">
          <strong>${esc(user.joinedAt || "Сегодня")}</strong>
          <span>На сайте</span>
        </div>
        <div class="lk-stat-box">
          <strong>${getTotalFavoritesCount()}</strong>
          <span>В избранном</span>
        </div>
        <div class="lk-stat-box">
          <strong>${getTotalLikesCount()}</strong>
          <span>Понравившиеся</span>
        </div>
      </div>

      <div class="lk-tabs" role="tablist">
        <button class="lk-tab-btn ${state.lkTab === "favorites" ? "is-active" : ""}" type="button" data-lk-tab="favorites">Избранное (${getTotalFavoritesCount()})</button>
        <button class="lk-tab-btn ${state.lkTab === "likes" ? "is-active" : ""}" type="button" data-lk-tab="likes">Понравившиеся (${getTotalLikesCount()})</button>
      </div>

      ${bodyHtml}

      <div style="margin-top:12px; padding-top:10px; border-top:1px solid var(--border-subtle); display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <button class="btn btn-sm" type="button" data-open-profile="${esc(user.nick)}">Мой профиль →</button>
        <button class="btn btn-sm" type="button" data-logout="1" style="color:var(--bad);">Выйти</button>
      </div>
    `;
  }

  // View 1: Главная — Roadbook Cover + Editorial & Scrollable Pulse Lists & Global Search
  const HOME_SECTIONS = ["Прокаты", "Магазины", "Прохваты и турниры", "Новости", "Форум"];

  function uiIcon(name) {
    return `<svg class="ui-icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  }

  function getSearchSectionDefs() {
    return [
      {
        id: "rentals",
        label: "Прокаты",
        cta: `Перейти в раздел «Прокаты» (${DATA.rentals.length} баз)`,
        keywords: ["прокат", "прокаты", "прокатов", "аренда", "база", "базы", "мотопрокат"]
      },
      {
        id: "shops",
        label: "Магазины",
        cta: `Перейти в раздел «Магазины» (${shopCatalogProducts.length} товаров)`,
        keywords: ["магазин", "магазины", "купить", "экип", "экипировка", "запчасти", "расходники", "аксессуары", "химия", "резина", "шины"]
      },
      {
        id: "events",
        label: "Прохваты и турниры",
        cta: `Перейти в раздел «Прохваты и турниры» (${DATA.events.length} гонок)`,
        keywords: ["прохват", "прохваты", "турнир", "турниры", "гонка", "гонки", "календарь", "выезд", "выезды", "локалка", "локалки", "споты"]
      },
      {
        id: "forum",
        label: "Форум",
        cta: `Перейти в раздел «Форум» (${DATA.forumPosts.length} тем)`,
        keywords: ["форум", "чат", "обсуждение", "посты", "темы"]
      },
      {
        id: "news",
        label: "Новости",
        cta: `Перейти в раздел «Новости» (${DATA.news.length})`,
        keywords: ["новости", "новость", "статьи", "дайджест"]
      }
    ];
  }

  function matchSearchSections(query) {
    const q = (query || "").trim().toLowerCase();
    if (q.length < 2) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return getSearchSectionDefs().filter((sec) =>
      sec.keywords.some((kw) => kw.startsWith(q) || q.includes(kw) || tokens.some((t) => t.length >= 3 && (kw.startsWith(t) || t.startsWith(kw))))
    );
  }

  function getExplicitSectionMatch(query) {
    const q = (query || "").trim().toLowerCase();
    if (q.length < 2) return null;
    const cleaned = q.replace(/[«»"'.,!?]/g, "").trim();
    const defs = getSearchSectionDefs();
    // Exact or single-intent keyword match (e.g. "прокат", "прокаты", "прокат мото", "магазины", "форум")
    for (const sec of defs) {
      if (sec.keywords.some((kw) => cleaned === kw || cleaned === sec.label.toLowerCase())) {
        return sec;
      }
    }
    const words = cleaned.split(/\s+/).filter(Boolean);
    const genericWords = new Set(["мото", "эндуро", "байк", "байки", "мотоцикл", "мотоциклы", "москва", "мо", "подмосковье", "раздел", "все"]);
    for (const sec of defs) {
      const hasKw = words.some((w) => sec.keywords.some((kw) => w === kw || (w.length >= 4 && kw.startsWith(w))));
      const restAreGeneric = words.every(
        (w) => genericWords.has(w) || sec.keywords.some((kw) => w === kw || (w.length >= 4 && kw.startsWith(w)))
      );
      if (hasKw && restAreGeneric) return sec;
    }
    return null;
  }

  function getBestProductPrice(p) {
    let best = Infinity;
    (p.variants || []).forEach((v) => {
      (v.offers || []).forEach((o) => {
        if (o.inStock && Number.isFinite(o.price) && o.price < best) best = o.price;
      });
    });
    return Number.isFinite(best) ? `от ${formatPrice(best)}` : "";
  }

  function collectGlobalSearchMatches(query) {
    const q = (query || "").trim();
    if (!q) return { rentals: [], products: [], events: [], news: [], forum: [] };
    return {
      rentals: DATA.rentals
        .filter((r) => matchesQuery([r.name, r.district, r.address, ...(r.fleet || []), ...(r.classLabels || [])], q))
        .map((r) => ({ title: r.name, detail: r.district, meta: `от ${formatPrice(r.minPrice)}`, action: "data-open-rental", id: r.id })),
      products: shopCatalogProducts
        .filter((p) =>
          matchesQuery(
            [
              p.name,
              p.brand,
              p.categoryLabel,
              ...(p.variants || []).map((v) => v.label),
              ...(p.variants || []).flatMap((v) => (v.offers || []).map((o) => o.store))
            ],
            q
          )
        )
        .map((p) => ({ title: p.name, detail: p.categoryLabel, meta: getBestProductPrice(p), action: "data-open-shop-product", id: p.id })),
      events: DATA.events
        .filter((ev) =>
          matchesQuery(
            [ev.title, ev.city, ev.region, ev.location, ev.locationText, ev.sourceLabel, ev.sourceName, ev.discipline, ev.type, ev.summary, ...(ev.classes || [])],
            q
          )
        )
        .map((ev) => ({
          title: ev.title,
          detail: [ev.isMskMo ? "МСК/МО" : "", ev.city || ev.location, ev.sourceLabel || ev.sourceName].filter(Boolean).join(" · "),
          meta: `${ev.day} ${ev.month}`,
          action: "data-lk-open-event",
          id: ev.id
        })),
      news: getSortedNews()
        .filter((n) => matchesQuery([n.title, n.categoryLabel, n.region, ...(n.summary || []), ...(n.fullText || [])], q))
        .map((n) => ({ title: n.title, detail: n.categoryLabel, meta: n.published, action: "data-jump-news", id: n.id })),
      forum: DATA.forumPosts
        .filter((p) => matchesQuery([p.author, p.tag, p.text, ...(p.replies || []).map((r) => r.text)], q))
        .map((p) => ({ title: p.text, detail: `${p.author} · ${p.tag}`, meta: p.time, action: "data-jump-forum", id: p.id }))
    };
  }

  function closeGlobalSearchDropdown() {
    if (!globalSearchDropdown) return;
    globalSearchDropdown.classList.add("hidden");
    globalSearchDropdown.innerHTML = "";
    if (globalSearchInput) globalSearchInput.setAttribute("aria-expanded", "false");
  }

  function renderGlobalSearchDropdown(query) {
    if (!globalSearchDropdown) return;
    const q = (query || "").trim();
    if (q.length < 2) {
      closeGlobalSearchDropdown();
      return;
    }
    const secMatches = matchSearchSections(q);
    const res = collectGlobalSearchMatches(q);
    const sections = [
      { title: "Прокаты", items: res.rentals.slice(0, 3) },
      { title: "Магазины", items: res.products.slice(0, 3) },
      { title: "Новости", items: res.news.slice(0, 3) },
      { title: "Прохваты и турниры", items: res.events.slice(0, 3) },
      { title: "Форум", items: res.forum.slice(0, 3) }
    ].filter((s) => s.items.length > 0);
    const totalCount = res.rentals.length + res.products.length + res.news.length + res.events.length + res.forum.length;

    let html = "";
    if (secMatches.length > 0) {
      html += `<div class="search-dd-quick-wrap">${secMatches
        .map(
          (sec) =>
            `<button class="search-dd-quick" type="button" data-search-nav="${esc(sec.id)}" data-search-nav-label="${esc(sec.label)}"><span>${esc(sec.cta)}</span><span>→</span></button>`
        )
        .join("")}</div>`;
    }

    if (sections.length > 0) {
      html += sections
        .map(
          (g) => `
          <div class="search-dd-group-title">${esc(g.title)}</div>
          ${g.items
            .map(
              (item) => `
            <button class="search-dd-item" type="button" ${item.action}="${esc(item.id)}">
              <span class="search-dd-item-main">
                <span class="search-dd-item-title">${esc(item.title)}</span>
                <span class="search-dd-item-sub">${esc(item.detail)}</span>
              </span>
              ${item.meta ? `<span class="search-dd-meta">${esc(item.meta)}</span>` : ""}
            </button>
          `
            )
            .join("")}
        `
        )
        .join("");
      html += `<button class="search-dd-footer" type="button" data-search-all="${esc(q)}">Показать все результаты («${esc(q)}» · ${totalCount})</button>`;
    } else if (secMatches.length === 0) {
      html += `<div class="search-dd-empty">Ничего не найдено по запросу «${esc(q)}»</div>`;
    }

    globalSearchDropdown.innerHTML = html;
    globalSearchDropdown.classList.remove("hidden");
    if (globalSearchInput) globalSearchInput.setAttribute("aria-expanded", "true");
  }

  function renderGlobalSearchView(query) {
    const q = (query || "").trim();
    const secMatches = matchSearchSections(q);
    const res = collectGlobalSearchMatches(q);
    const groups = [res.rentals, res.products, res.events, res.news, res.forum];
    const count = groups.reduce((total, group) => total + group.length, 0);

    return `
      <div class="section-head">
        <div>
          <h1>Глобальный поиск${q ? `: «${esc(q)}»` : ""}</h1>
          <p class="section-sub" role="status">${q ? `Найдено по всем разделам: ${count}` : "Введите запрос в строке поиска сверху."}</p>
        </div>
        <button class="btn" type="button" data-action="reset-filters">На главную</button>
      </div>
      ${
        secMatches.length > 0
          ? `<div class="chips-row">${secMatches
              .map(
                (sec) =>
                  `<button class="btn btn-primary btn-sm" type="button" data-search-nav="${esc(sec.id)}" data-search-nav-label="${esc(sec.label)}">${esc(sec.cta)} →</button>`
              )
              .join("")}</div>`
          : ""
      }
      ${
        count
          ? `<div class="home-secondary-grid">
        ${groups
          .map((group, index) =>
            group.length
              ? `
          <section class="panel home-list-panel">
            <div class="panel-head"><h2 class="panel-title search-section-title">${HOME_SECTIONS[index]} (${group.length})</h2></div>
            <div class="home-secondary-scroll">${group.map(renderHomeRow).join("")}</div>
          </section>`
              : ""
          )
          .join("")}
      </div>`
          : renderEmptyState("Ничего не найдено", "Попробуйте название мотоцикла, магазина, бренда экипировки или населённого пункта.")
      }
    `;
  }

  function renderHomeRow({ title, detail, action, id, aside = "" }) {
    return `
      <button class="home-row" type="button" ${action}="${esc(id)}">
        ${aside}
        <span class="home-row-copy"><strong>${esc(title)}</strong><small>${esc(detail)}</small></span>
        ${uiIcon("chevron")}
      </button>`;
  }

  const coverLocations = [
    { id: "r2", city: "Истра" },
    { id: "r4", city: "Домодедово" },
    { id: "r12", city: "Звенигород" }
  ];

  function renderCoverCaption() {
    const rental = DATA.rentals.find((item) => item.id === state.featuredRentalId) || DATA.rentals[0];
    if (!rental) return "";
    return `
      <button class="cover-caption" type="button" data-open-rental="${esc(rental.id)}">
        <span><strong>${esc(rental.name)}</strong><small>${esc(rental.district)}</small></span>
        <span class="cover-price">от ${esc(formatPrice(rental.minPrice))}<u>Цены и отзывы</u></span>
      </button>`;
  }

  function renderHomeView() {
    const [leadNews, ...otherNews] = initialPublishedNewsPending ? [] : getSortedNews();
    const events = getHomeEvents(6);
    const rentals = DATA.rentals.filter((r) => r.freshUpdate).slice(0, 6);
    const products = shopCatalogProducts.slice(0, 6);
    const discussions = DATA.forumPosts.slice(0, 6);

    return `
      <section class="roadbook" aria-labelledby="heroTitle">
        <div class="cover-intro">
          <p class="cover-region">${uiIcon("pin")} Московская область</p>
          <h1 id="heroTitle">Где катать <br>эндуро?</h1>
          <div class="cover-bottom">
            <p>Мотопрокаты Подмосковья, сравнение цен в магазинах, новости сцены и календарь прохватов.</p>
            <div class="cover-actions">
              <button class="btn" type="button" data-nav-jump="rentals">Найти прокат</button>
              <button class="link-btn" type="button" data-nav-jump="events">Прохваты и турниры</button>
            </div>
          </div>
        </div>
        <div class="cover-locations">
          <div class="cover-photo" id="coverLocation">
            ${coverLocations
              .map(({ id }) => {
                const rental = DATA.rentals.find((item) => item.id === id);
                if (!rental) return "";
                const selected = id === state.featuredRentalId;
                return `<img class="location-image${selected ? " is-current" : ""}" data-location-image="${esc(id)}" src="${esc(rental.photo)}" alt="" width="900" height="600" fetchpriority="${selected ? "high" : "low"}">`;
              })
              .join("")}
            <div class="location-details" aria-live="polite">${renderCoverCaption()}</div>
          </div>
          <div class="location-picker" role="group" aria-label="Выберите направление">
            ${coverLocations
              .map(
                ({ id, city }) =>
                  `<button type="button" aria-controls="coverLocation" aria-pressed="${state.featuredRentalId === id}" data-cover-location="${esc(id)}">${esc(city)}</button>`
              )
              .join("")}
          </div>
        </div>
      </section>

      <div class="home-editorial-grid">
        <section aria-labelledby="homeNewsTitle">
          <div class="home-section-head">
            <h2 id="homeNewsTitle" class="home-section-title">Новости</h2>
            <button class="link-btn" type="button" data-nav-jump="news">Все новости</button>
          </div>
          ${
            initialPublishedNewsPending
              ? '<p class="section-sub" role="status">Загружаем свежие новости…</p>'
              : leadNews
              ? `<button class="home-news-feature ${getEntityImages(leadNews).length > 0 ? "" : "is-no-media"}" type="button" data-jump-news="${esc(leadNews.id)}">
            ${getEntityImages(leadNews).length > 0 ? `<img src="${esc(getEntityImages(leadNews)[0])}" alt="" loading="lazy" decoding="async" data-fallback-news="${esc(leadNews.id)}">` : ""}
            <span class="home-news-copy">
              <small>${esc(leadNews.categoryLabel)} · ${esc(leadNews.published)}</small>
              <strong>${esc(leadNews.title)}</strong>
            </span>
          </button>`
              : ""
          }
          <div class="home-list-panel home-news-list">
            ${otherNews
              .slice(0, 3)
              .map((n) => renderHomeRow({ title: n.title, detail: `${n.categoryLabel} · ${n.published}`, action: "data-jump-news", id: n.id }))
              .join("")}
          </div>
        </section>

        <section aria-labelledby="homeEventsTitle">
          <div class="home-section-head">
            <h2 id="homeEventsTitle" class="home-section-title">Прохваты и турниры</h2>
            <button class="link-btn" type="button" data-nav-jump="events">Календарь</button>
          </div>
          <div class="home-list-panel home-events-list">
            ${events
              .map((ev) => {
                const homeDetail = [
                  ev.isMskMo ? "МСК/МО" : "",
                  ev.city || ev.location,
                  ev.registrationLabel || ev.sourceLabel || ""
                ]
                  .filter(Boolean)
                  .join(" · ");
                return renderHomeRow({
                  title: ev.title,
                  detail: homeDetail,
                  action: "data-lk-open-event",
                  id: ev.id,
                  aside: `<span class="home-date"><strong>${esc(ev.day)}</strong><small>${esc(ev.month)}</small></span>`
                });
              })
              .join("")}
          </div>
        </section>
      </div>

      <div class="home-secondary-grid">
        <section class="home-list-panel">
          <div class="panel-head">
            <h2 class="panel-title">Обновления прокатов</h2>
            <button class="link-btn" type="button" data-nav-jump="rentals">Карта</button>
          </div>
          <div class="home-secondary-scroll">
            ${rentals
              .map((r) => renderHomeRow({ title: r.name, detail: r.freshUpdate.text, action: "data-open-rental", id: r.id }))
              .join("")}
          </div>
        </section>
        <section class="home-list-panel">
          <div class="panel-head">
            <h2 class="panel-title">Магазины</h2>
            <button class="link-btn" type="button" data-nav-jump="shops">Каталог</button>
          </div>
          <div class="home-secondary-scroll">
            ${products
              .map((p) => renderHomeRow({ title: p.name, detail: p.categoryLabel, action: "data-open-shop-product", id: p.id }))
              .join("")}
          </div>
        </section>
        <section class="home-list-panel">
          <div class="panel-head">
            <h2 class="panel-title">Форум</h2>
            <button class="link-btn" type="button" data-nav-jump="forum">На форум</button>
          </div>
          <div class="home-secondary-scroll">
            ${discussions
              .map((p) => renderHomeRow({ title: p.text, detail: `${p.author} · ${p.tag}`, action: "data-jump-forum", id: p.id }))
              .join("")}
          </div>
        </section>
      </div>`;
  }

  // Multi-photo Media Carousel Helpers
  function getEntityImages(entity) {
    if (!entity) return [];
    if (Array.isArray(entity.images) && entity.images.length > 0) {
      return entity.images.filter(Boolean);
    }
    return entity.image ? [entity.image] : [];
  }

  function renderEntityCarousel(kind, entity, imgClass, fallbackHtml, fallbackAttr) {
    const imgs = getEntityImages(entity);
    if (imgs.length === 0) return fallbackHtml;
    const indexMap = kind === "news" ? state.newsPhotoIndex : state.eventPhotoIndex;
    const rawIdx = Number(indexMap[entity.id] || 0);
    const curIdx = ((rawIdx % imgs.length) + imgs.length) % imgs.length;
    const curSrc = imgs[curIdx];
    const imgTag = `<img class="${imgClass}" src="${esc(curSrc)}" alt="${esc(entity.title)}" loading="lazy" decoding="async" ${fallbackAttr}>`;
    if (imgs.length === 1) return imgTag;
    return `
      ${imgTag}
      <button class="media-nav-btn is-prev" type="button" data-slide-kind="${esc(kind)}" data-slide-id="${esc(entity.id)}" data-slide-dir="-1" aria-label="Предыдущее фото">‹</button>
      <button class="media-nav-btn is-next" type="button" data-slide-kind="${esc(kind)}" data-slide-id="${esc(entity.id)}" data-slide-dir="1" aria-label="Следующее фото">›</button>
      <div class="media-dots" role="tablist" aria-label="Фотографии">
        ${imgs
          .map(
            (_, idx) => `
          <button class="media-dot ${idx === curIdx ? "is-active" : ""}" type="button" data-slide-kind="${esc(kind)}" data-slide-id="${esc(entity.id)}" data-slide-to="${idx}" aria-label="Фото ${idx + 1} из ${imgs.length}"></button>
        `
          )
          .join("")}
      </div>
      <span class="media-counter mono">${curIdx + 1} / ${imgs.length}</span>
    `;
  }

  function stepEntitySlide(kind, id, dir, exactIdx) {
    const list = kind === "news" ? DATA.news : DATA.events;
    const entity = list.find((x) => x.id === id);
    const imgs = getEntityImages(entity);
    if (imgs.length <= 1) return;
    const indexMap = kind === "news" ? state.newsPhotoIndex : state.eventPhotoIndex;
    const cur = Number(indexMap[id] || 0);
    const nextIdx =
      typeof exactIdx === "number" && Number.isFinite(exactIdx)
        ? ((exactIdx % imgs.length) + imgs.length) % imgs.length
        : (((cur + Number(dir || 1)) % imgs.length) + imgs.length) % imgs.length;
    indexMap[id] = nextIdx;

    const cardSel = kind === "news" ? `[data-news-id="${CSS.escape(id)}"]` : `[data-event-id="${CSS.escape(id)}"]`;
    const card = viewRoot.querySelector(cardSel);
    if (!card) return;
    const imgEl = card.querySelector(kind === "news" ? ".news-photo" : ".event-cover-photo");
    if (imgEl) imgEl.src = imgs[nextIdx];
    card.querySelectorAll(".media-dot").forEach((dot, dIdx) => {
      dot.classList.toggle("is-active", dIdx === nextIdx);
    });
    const counterEl = card.querySelector(".media-counter");
    if (counterEl) counterEl.textContent = `${nextIdx + 1} / ${imgs.length}`;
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

  function getNewsTimestamp(item) {
    if (!item) return 0;
    const isoRaw = item.publishedIso || item.publishedAt;
    if (isoRaw) {
      const parsed = Date.parse(isoRaw);
      if (Number.isFinite(parsed)) return parsed;
    }
    const pub = String(item.published || "").trim().toLowerCase();
    if (!pub) return 0;
    if (pub.includes("только что") || pub.includes("сегодня")) {
      return Date.now();
    }
    if (pub.includes("вчера")) {
      return Date.now() - 86400000;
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

  const CYRILLIC_RE = /[А-Яа-яЁё]/;

  function normalizeLiveNewsItem(item, idx) {
    if (!item || typeof item !== "object") return null;
    const title = String(item.title || "").trim();
    if (!title || !CYRILLIC_RE.test(title)) return null;
    const rawImgs = Array.isArray(item.images) && item.images.length ? item.images : item.image ? [item.image] : [];
    const imgs = rawImgs.map((u) => String(u || "").trim()).filter(Boolean);

    const rawSummary = Array.isArray(item.summary) ? item.summary.map((s) => String(s || "").trim()).filter((s) => CYRILLIC_RE.test(s)) : [];
    const rawFull = Array.isArray(item.fullText) ? item.fullText.map((s) => String(s || "").trim()).filter((s) => CYRILLIC_RE.test(s)) : [];
    return {
      id: item.id || `live-${Date.now()}-${idx}`,
      image: imgs[0] || "",
      images: imgs,
      title,
      category: item.category || "new_bikes",
      categoryLabel: item.categoryLabel || "Новые байки",
      region: item.region || "Мир",
      published: item.published || "Сегодня",
      publishedIso: item.publishedIso || item.publishedAt || "",
      accent: item.accent || "#ff5449",
      motif: item.motif || "bike",
      clusterCount: (item.sources && item.sources.length) || 1,
      likes: 1,
      reposts: 0,
      views: 1,
      isNew: true,
      summary: rawSummary.length ? rawSummary : [title],
      fullText: rawFull.length ? rawFull : rawSummary.length ? rawSummary : [title],
      sources: Array.isArray(item.sources) ? item.sources : [],
      comments: []
    };
  }

  const publishedNewsFeed = document.querySelector('meta[name="enduro-news-feed"]')?.content;


  let initialPublishedNewsPending = Boolean(publishedNewsFeed);
  let nextPagesNewsCheckAt = 0;
  const publishedNewsCacheKey = "enduro-pulse-published-news-v1";
  const pagesNewsSources = [
    { name: "Enduro.de", rss: "https://www.enduro.de/feed/", slug: "endurode", category: "tournaments", label: "Турниры", postLookup: "include", language: "de" },
    { name: "ADV Pulse", rss: "https://www.advpulse.com/category/adv-news/feed/", slug: "advpulse", category: "adv_tour", label: "Турэндуро", postLookup: "slug", language: "en" },
    {
      name: "Мотосалон №1", rss: "https://news.msn1.ru/rss.xml", slug: "1", category: "ru_scene", label: "РФ-сцена", language: "ru",
      topic: /эндуро|мотокросс|суперкросс|supercross|motocross|\benduro\b|(?<![\p{L}\p{N}_])дакк?ар(?:а|у|ом|е)?(?![\p{L}\p{N}_])/iu
    }
  ];

  function feedText(html) {
    const decoder = document.createElement("textarea");
    decoder.innerHTML = String(html || "").replace(/<[^>]*>/g, " ");
    return decoder.value.replace(/\s+/g, " ").trim();
  }

  function feedUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  async function getNewsJson(url, timeout = 6500) {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  }

  let motoGlossaryPromise;

  function loadMotoGlossary() {
    if (!motoGlossaryPromise) {
      motoGlossaryPromise = getNewsJson("./assets/news-glossary.json").then((rules) => ({
        titleOverrides: rules.titleOverrides || {},
        motorcycleContext: new RegExp(rules.motorcycleContext, "iu"),
        bicycleContext: new RegExp(rules.bicycleContext, "iu"),
        replacements: rules.replacements.map(([pattern, replacement]) => [new RegExp(pattern, "giu"), replacement])
      })).catch((error) => {
        motoGlossaryPromise = null;
        throw error;
      });
    }
    return motoGlossaryPromise;
  }

  function prepareMotoTranslation(text, headline, glossary) {
    const context = headline + " " + text;
    if (!glossary.motorcycleContext.test(context) || glossary.bicycleContext.test(context)) return text;
    return glossary.replacements.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text);
  }

  async function translateFeedText(text, language) {
    if (!text || CYRILLIC_RE.test(text)) return text;
    const endpoint = new URL("https://translate.googleapis.com/translate_a/single");
    endpoint.search = new URLSearchParams({ client: "gtx", sl: "auto", tl: "ru", dt: "t", q: text });
    try {
      const [parts] = await getNewsJson(endpoint);
      const translated = parts.map((part) => part[0] || "").join("").trim();
      if (CYRILLIC_RE.test(translated)) return translated;
    } catch (_) {
      // Try the backup when the primary service is unavailable.
    }
    const backup = new URL("https://api.mymemory.translated.net/get");
    const shortText = new TextDecoder().decode(new TextEncoder().encode(text).slice(0, 475)).replace(/�$/, "");
    backup.search = new URLSearchParams({ langpair: language + "|ru", q: shortText });
    const data = await getNewsJson(backup);
    if (Number(data.responseStatus) !== 200) throw new Error("Russian translation unavailable");
    return feedText(data.responseData?.translatedText);
  }

  function publisherApi(source, resource) {
    const origin = new URL(source.rss).origin;
    if (source.postLookup === "slug") {
      const url = new URL("/", origin);
      url.searchParams.set("rest_route", "/wp/v2/" + resource);
      return url;
    }
    return new URL("/wp-json/wp/v2/" + resource, origin);
  }

  async function fetchPublisherCovers(source, links) {
    const endpoint = publisherApi(source, "posts");
    const keys = new Map();
    for (const link of links) {
      const article = new URL(link);
      if (article.origin !== endpoint.origin) continue;
      const slug = article.pathname.split("/").filter(Boolean).at(-1) || "";
      const key = source.postLookup === "include" ? slug.match(/-(\d+)$/)?.[1] : slug;
      if (key && /^[a-z0-9-]+$/i.test(key)) keys.set(key, link);
    }
    if (!keys.size) return new Map();

    endpoint.searchParams.set(source.postLookup, [...keys.keys()].join(","));
    endpoint.searchParams.set("_fields", "id,slug,featured_media,yoast_head_json.og_image,jetpack_featured_media_url");
    const posts = await getNewsJson(endpoint, 9000);
    const covers = new Map();
    const mediaLinks = new Map();
    for (const post of posts) {
      const link = keys.get(String(source.postLookup === "include" ? post.id : post.slug));
      if (!link) continue;
      const cover = feedUrl(post.yoast_head_json?.og_image?.[0]?.url) || feedUrl(post.jetpack_featured_media_url);
      if (cover) covers.set(link, cover);
      else if (Number.isSafeInteger(post.featured_media) && post.featured_media > 0) {
        const articles = mediaLinks.get(post.featured_media) || [];
        articles.push(link);
        mediaLinks.set(post.featured_media, articles);
      }
    }

    if (mediaLinks.size) {
      const media = publisherApi(source, "media");
      media.searchParams.set("include", [...mediaLinks.keys()].join(","));
      media.searchParams.set("_fields", "id,source_url");
      const images = await getNewsJson(media).catch(() => []);
      for (const image of images) {
        const url = feedUrl(image.source_url);
        if (url) for (const link of mediaLinks.get(image.id) || []) covers.set(link, url);
      }
    }
    return covers;
  }

  async function fetchPublisherItems(source) {
    async function fetchRssItems() {
      const endpoint = new URL("https://api.rss2json.com/v1/api.json");
      endpoint.searchParams.set("rss_url", source.rss);
      const feed = await getNewsJson(endpoint);
      if (feed.status !== "ok" || !Array.isArray(feed.items)) throw new Error("RSS unavailable");
      return feed.items.filter((item) => !source.topic || source.topic.test(feedText(`${item.title || ""} ${item.content || item.description || ""}`))).slice(0, 5);
    }

    if (!source.postLookup) return fetchRssItems();
    const direct = publisherApi(source, "posts");
    direct.searchParams.set("per_page", "8");
    direct.searchParams.set("_fields", "date_gmt,link,title,excerpt,yoast_head_json.og_image,jetpack_featured_media_url");

    try {
      const posts = await getNewsJson(direct);
      if (!Array.isArray(posts) || !posts.length) throw new Error("Publisher feed unavailable");
      return posts.map((post) => ({
        title: post.title?.rendered,
        description: post.excerpt?.rendered,
        pubDate: post.date_gmt,
        link: post.link,
        thumbnail: post.yoast_head_json?.og_image?.[0]?.url || post.jetpack_featured_media_url
      }));
    } catch (_) {
      return fetchRssItems();
    }
  }

  async function fetchPagesNews(source, knownByUrl) {
    const [posts, glossary] = await Promise.all([fetchPublisherItems(source), loadMotoGlossary()]);
    const entries = posts.map((item) => ({
      item,
      link: feedUrl(item.link),
      image: feedUrl(item.enclosure?.link) || feedUrl(item.thumbnail)
    })).filter(({ link }) => {
      const known = knownByUrl.get(link);
      return link && (!known || !getEntityImages(known).length);
    });
    const coversRequest = source.postLookup
      ? fetchPublisherCovers(source, entries.filter(({ image }) => !image).map(({ link }) => link)).catch(() => new Map())
      : Promise.resolve(new Map());
    const items = await Promise.allSettled(entries.map(async ({ item, link, image }) => {
      const known = knownByUrl.get(link);
      if (known) {
        const cover = image || (await coversRequest).get(link);
        return cover ? { id: known.id, title: known.title, image: cover, sources: known.sources } : null;
      }
      const rawTitle = feedText(item.title);
      const rawDate = String(item.pubDate || "").replace(" ", "T");
      const date = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(rawDate) ? rawDate : rawDate + "Z");
      if (!rawTitle || !Number.isFinite(+date)) return null;

      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(item.link));
      const key = Array.from(new Uint8Array(digest).slice(0, 10), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const id = "live_" + source.slug + "_" + key;
      const originalRussian = source.language === "ru";
      const title = glossary.titleOverrides[id] || (originalRussian ? rawTitle : await translateFeedText(prepareMotoTranslation(rawTitle.slice(0, 260), rawTitle, glossary), source.language));
      if (!CYRILLIC_RE.test(title)) throw new Error("Russian translation unavailable");
      const description = feedText(item.description).slice(0, 300);
      const summary = originalRussian ? description : await translateFeedText(prepareMotoTranslation(description, rawTitle, glossary), source.language).catch(() => "");
      const cover = image || (await coversRequest).get(link);
      return {
        id,
        title,
        image: cover,
        publishedIso: date.toISOString(),
        published: new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium" }).format(date),
        summary: summary ? [summary] : [title],
        category: source.category,
        categoryLabel: source.label,
        sources: [{ name: source.name, url: link }]
      };
    }));
    return {
      items: items.flatMap((item) => item.status === "fulfilled" && item.value ? [item.value] : []),
      incomplete: items.some((item) => item.status === "rejected")
    };
  }

  async function refreshNewsFeed(manual) {
    if (state.newsRefreshing) {
      if (manual) showToast("Лента уже обновляется…");
      return;
    }
    state.newsRefreshing = true;
    const initialLoad = initialPublishedNewsPending;
    const button = viewRoot.querySelector("[data-refresh-news]");
    if (button) button.setAttribute("aria-busy", "true");
    let addedCount = 0;
    let updatedCovers = 0;
    let snapshotAvailable = false;
    let checkedSources = 0;
    let incomplete = false;
    const existingById = new Map(DATA.news.map((item) => [item.id, item]));
    const existingTitles = new Set(DATA.news.map((item) => (item.title || "").trim().toLowerCase()));
    const existingByUrl = new Map(DATA.news.flatMap((item) => (item.sources || [])
      .map((source) => [feedUrl(source.url), item]).filter(([url]) => url)));

    const snapshotRequest = getNewsJson(publishedNewsFeed || "./api/live-news", publishedNewsFeed ? 6500 : 30000).catch(() => null);
    const glossary = publishedNewsFeed ? await loadMotoGlossary().catch(() => null) : null;

    function add(item) {
      item.title = glossary?.titleOverrides[item.id] || item.title;
      const title = item.title.trim().toLowerCase();
      const urls = (item.sources || []).map((source) => feedUrl(source.url)).filter(Boolean);
      const existing = existingById.get(item.id) || urls.map((url) => existingByUrl.get(url)).find(Boolean);
      if (existing) {
        if (glossary?.titleOverrides[existing.id]) existing.title = glossary.titleOverrides[existing.id];
        if (!getEntityImages(existing).length && getEntityImages(item).length) {
          existing.image = item.image;
          existing.images = item.images || [item.image];
          updatedCovers += 1;
        }
        return;
      }
      if (existingTitles.has(title)) return;
      DATA.news.unshift(item);
      existingById.set(item.id, item);
      existingTitles.add(title);
      urls.forEach((url) => existingByUrl.set(url, item));
      addedCount += 1;
    }

    try {
      const { items } = (await snapshotRequest) || {};
      if (Array.isArray(items)) {
        snapshotAvailable = true;
        for (const [index, raw] of items.entries()) {
          const item = normalizeLiveNewsItem(raw, index);
          if (item) {
            add(item);
          }
          if (!publishedNewsFeed && addedCount >= 3) break;
        }
      }
    } catch (_) {
      // Keep the current feed visible when its snapshot is unavailable.
    }

    if (publishedNewsFeed && initialLoad) {
      try {
        const cached = JSON.parse(localStorage.getItem(publishedNewsCacheKey) || "[]");
        if (Array.isArray(cached)) for (const [index, raw] of cached.entries()) {
          const item = normalizeLiveNewsItem(raw, index);
          if (item) add(item);
        }
      } catch (_) {
        // Storage can be disabled or cleared.
      }
    }

    if (publishedNewsFeed && (manual || initialLoad || (!document.hidden && Date.now() >= nextPagesNewsCheckAt))) {
      nextPagesNewsCheckAt = Date.now() + 20 * 60 * 1000;
      const results = await Promise.allSettled(pagesNewsSources.map((source) => fetchPagesNews(source, existingByUrl)));
      for (const result of results) {
        if (result.status === "rejected") {
          incomplete = true;
          continue;
        }
        checkedSources += 1;
        incomplete ||= result.value.incomplete;
        result.value.items.forEach((raw, index) => {
          const item = normalizeLiveNewsItem(raw, index);
          if (item) add(item);
        });
      }
    } else if (!publishedNewsFeed && Array.isArray(DATA.newsIncomingQueue)) {
      const batchSize = manual ? DATA.newsIncomingQueue.length : 2;
      for (const item of DATA.newsIncomingQueue.splice(0, batchSize)) {
        item.isNew = true;
        add(item);
      }
    }

    if (publishedNewsFeed && (addedCount || updatedCovers)) {
      try {
        const recent = getSortedNews().filter((item) => /^live_[a-z0-9_]+$/.test(item.id)).slice(0, 40);
        localStorage.setItem(publishedNewsCacheKey, JSON.stringify(recent));
      } catch (_) {
        // A storage error does not interrupt the live feed.
      }
    }

    state.newsRefreshing = false;
    button?.removeAttribute("aria-busy");
    if (initialLoad) initialPublishedNewsPending = false;
    if (initialLoad || addedCount > 0 || updatedCovers > 0) {
      const refocus = button && document.activeElement === button;
      if (manual && addedCount > 0 && state.activeTab === "news") {
        state.newsFilter = "all";
        state.newsPage = 1;
      }
      if (["news", "home", "search"].includes(state.activeTab)) renderActiveView();
      if (refocus) viewRoot.querySelector("[data-refresh-news]")?.focus({ preventScroll: true });
      if ((addedCount || updatedCovers) && (manual || !publishedNewsFeed)) {
        showToast(addedCount > 0 ? "Лента обновлена. Добавлено: " + addedCount : "Обновлены обложки: " + updatedCovers);
      }
    } else if (manual) {
      if (publishedNewsFeed && (incomplete || !checkedSources)) {
        showToast(checkedSources
          ? "Часть источников недоступна. Из проверенных пока нет новых новостей."
          : "Не удалось проверить RSS. Показана сохранённая лента.");
      } else {
        showToast(snapshotAvailable || checkedSources
          ? "Новых публикаций у источников пока нет"
          : "Не удалось обновить ленту. Попробуйте ещё раз.");
      }
    }
  }

  // Live Races & Locals Feed (Enduro Club, MarshalOne, TG @raceenduro + MSK/MO locals)
  const RACES_CACHE_KEY = "enduro_pulse_live_races_v1";
  const LOCALS_CACHE_KEY = "enduro_pulse_locals_v1";
  const RACES_REFRESH_MS = 10 * 60 * 1000;
  const RU_MONTH_SHORT = ["ЯНВ", "ФЕВ", "МАР", "АПР", "МАЙ", "ИЮН", "ИЮЛ", "АВГ", "СЕН", "ОКТ", "НОЯ", "ДЕК"];
  const RU_MONTH_SHORT_LOWER = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
  const RACE_SOURCE_LABELS = {
    "enduro-club": "Enduro Club",
    marshalone: "MarshalOne",
    "tg-raceenduro": "TG @raceenduro"
  };
  const LOCAL_CAT_LABELS = {
    community: "Чаты и комьюнити",
    spot: "Споты и прокаты",
    organizer: "Орги и календари"
  };
  const LOCAL_PLATFORM_LABELS = {
    telegram: "Telegram",
    vk: "VK",
    web: "Сайт"
  };

  let lastRacesRefreshAt = 0;
  const localsState = { directory: [], feed: [], checkedAt: null, isLive: false };

  function safeExternalUrl(value) {
    try {
      const url = new URL(String(value || "").trim());
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function safeAssetOrExternalUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    if (/^(?:\.\/|\/)?assets\/[A-Za-z0-9._/-]+$/.test(raw)) return raw;
    return safeExternalUrl(raw);
  }

  function getTodayIsoMsk() {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/Moscow",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(new Date());
      const get = (type) => parts.find((p) => p.type === type)?.value || "";
      const iso = `${get("year")}-${get("month")}-${get("day")}`;
      if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    } catch (_) {
      // fallback below
    }
    return new Date().toISOString().slice(0, 10);
  }

  function parseIsoDate(iso) {
    const match = String(iso || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const year = Number(match[1]);
    const monthIdx = Number(match[2]) - 1;
    const day = Number(match[3]);
    if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
    return {
      iso: `${match[1]}-${match[2]}-${match[3]}`,
      year,
      monthIdx,
      day,
      dayStr: String(day).padStart(2, "0"),
      monthShort: RU_MONTH_SHORT[monthIdx],
      monthLower: RU_MONTH_SHORT_LOWER[monthIdx]
    };
  }

  function formatRaceDateBadge(startIso, endIso) {
    const start = parseIsoDate(startIso);
    if (!start) return { day: "—", month: "ДАТА", year: "", rangeText: "Дата уточняется" };
    const end = parseIsoDate(endIso);
    if (!end || end.iso === start.iso || end.iso < start.iso) {
      return {
        day: start.dayStr,
        month: start.monthShort,
        year: String(start.year),
        rangeText: `${start.day} ${RU_MONTH_GENITIVE[start.monthIdx]} ${start.year}`
      };
    }
    if (start.monthIdx === end.monthIdx && start.year === end.year) {
      return {
        day: `${start.day}–${end.day}`,
        month: start.monthShort,
        year: String(start.year),
        rangeText: `${start.day}–${end.day} ${RU_MONTH_GENITIVE[start.monthIdx]} ${start.year}`
      };
    }
    return {
      day: start.dayStr,
      month: `${start.monthShort}–${end.monthShort}`,
      year: String(start.year),
      rangeText: `${start.day} ${start.monthLower} – ${end.day} ${end.monthLower} ${end.year}`
    };
  }

  function formatCheckedClock(iso) {
    const ts = Date.parse(String(iso || ""));
    if (!Number.isFinite(ts)) return "";
    try {
      return new Intl.DateTimeFormat("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Moscow"
      }).format(new Date(ts));
    } catch (_) {
      return new Date(ts).toTimeString().slice(0, 5);
    }
  }

  function formatLocalFeedDate(iso) {
    const ts = Date.parse(String(iso || ""));
    if (!Number.isFinite(ts)) return "";
    try {
      return new Intl.DateTimeFormat("ru-RU", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Moscow"
      }).format(new Date(ts));
    } catch (_) {
      return "";
    }
  }

  function normalizeRaceSource(raw) {
    const val = String(raw || "").trim().toLowerCase();
    if (val === "enduro-club" || val === "enduroclub" || val === "ec") return "enduro-club";
    if (val === "marshalone" || val === "marshal-one" || val === "mo") return "marshalone";
    if (val === "tg-raceenduro" || val === "raceenduro" || val === "telegram" || val === "tg") return "tg-raceenduro";
    return val || "other";
  }

  function normalizeExtraUrls(rawList, primaryUrl) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set(primaryUrl ? [primaryUrl] : []);
    const result = [];
    rawList.forEach((entry) => {
      const url = safeExternalUrl(typeof entry === "string" ? entry : entry && entry.url);
      if (!url || seen.has(url)) return;
      seen.add(url);
      let label = typeof entry === "object" && entry ? String(entry.label || entry.title || entry.name || "").trim() : "";
      if (!label) {
        try {
          const parsed = new URL(url);
          label = parsed.hostname.replace(/^www\./, "") + (parsed.hostname === "t.me" ? parsed.pathname.slice(0, 28) : "");
        } catch (_) {
          label = "Ссылка";
        }
      }
      result.push({ label, url });
    });
    return result;
  }

  function normalizeCoords(raw) {
    if (!raw) return null;
    if (Array.isArray(raw) && raw.length >= 2) {
      const lat = Number(raw[0]);
      const lng = Number(raw[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    } else if (typeof raw === "object") {
      const lat = Number(raw.lat ?? raw.latitude);
      const lng = Number(raw.lng ?? raw.lon ?? raw.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }
    return null;
  }

  function defaultRegLabel(status) {
    if (status === "open") return "Регистрация открыта";
    if (status === "closed") return "Регистрация закрыта";
    if (status === "finished") return "Завершена";
    return "Анонс";
  }

  function cleanFeedSummary(raw) {
    return String(raw || "")
      .replace(/^id=["'][^"']*["']>\s*[\s\S]*?-->\s*/i, "")
      .trim();
  }

  function normalizeLiveRaceItem(raw, prevById, todayIso) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(raw.id || "").trim();
    const title = String(raw.title || "").trim();
    if (!id || !title) return null;

    const source = normalizeRaceSource(raw.source);
    const sourceLabel = String(raw.sourceLabel || RACE_SOURCE_LABELS[source] || raw.source || "Источник").trim();
    const startDate = String(raw.startDate || "").trim().slice(0, 10);
    const endDate = String(raw.endDate || startDate).trim().slice(0, 10);
    const badge = formatRaceDateBadge(startDate, endDate);
    const compareIso = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : startDate;
    const rawStatus = String(raw.registrationStatus || "").trim().toLowerCase();
    const isPast = rawStatus === "finished" || (/^\d{4}-\d{2}-\d{2}$/.test(compareIso) && compareIso < todayIso);
    const registrationStatus = isPast
      ? "finished"
      : rawStatus === "open" || rawStatus === "closed" || rawStatus === "announced"
      ? rawStatus
      : "announced";
    const registrationLabel = String(raw.registrationLabel || defaultRegLabel(registrationStatus)).trim();
    const city = String(raw.city || "").trim();
    const region = String(raw.region || "").trim();
    const locationText = String(raw.locationText || [city, region].filter(Boolean).join(", ") || "Локация уточняется").trim();
    const isMskMo = Boolean(raw.isMskMo);
    const classes = Array.isArray(raw.classes)
      ? Array.from(
          new Set(
            raw.classes
              .map((c) => String(c || "").trim())
              .filter((c) => /[A-Za-zА-Яа-яЁё0-9]/.test(c))
          )
        )
      : [];
    const competitorsCount = raw.competitorsCount != null && Number.isFinite(Number(raw.competitorsCount))
      ? Number(raw.competitorsCount)
      : null;
    const maxCompetitors = raw.maxCompetitors != null && Number.isFinite(Number(raw.maxCompetitors)) && Number(raw.maxCompetitors) > 0
      ? Number(raw.maxCompetitors)
      : null;
    const url = safeExternalUrl(raw.url);
    const poster = safeAssetOrExternalUrl(raw.poster || raw.image);
    const extraUrls = normalizeExtraUrls(raw.extraUrls, url);
    const coords = normalizeCoords(raw.coords);
    const prev = prevById.get(id);
    const reviews = prev && Array.isArray(prev.reviews) ? prev.reviews : [];
    const reviewsCount = reviews.length;
    const rating = reviewsCount > 0 ? prev.rating : null;

    return {
      id,
      isLive: true,
      source,
      sourceLabel,
      sourceName: sourceLabel,
      title,
      startDate,
      endDate,
      day: badge.day,
      month: badge.month,
      year: badge.year,
      dateRangeText: badge.rangeText,
      isPast,
      city,
      region,
      locationText,
      location: locationText,
      isMskMo,
      discipline: String(raw.discipline || "").trim(),
      classes,
      levelLabel: classes.length ? classes.slice(0, 3).join(", ") : String(raw.discipline || sourceLabel),
      type: String(raw.discipline || (isMskMo ? "МСК и МО" : "РФ")).trim(),
      registrationStatus,
      registrationLabel,
      competitorsCount,
      maxCompetitors,
      feeText: String(raw.feeText || "").trim(),
      summary: cleanFeedSummary(raw.summary),
      url,
      extraUrls,
      poster,
      image: poster,
      images: poster ? [poster] : [],
      coords,
      motif: "race",
      accent: registrationStatus === "open" ? "#22C55E" : "#FF5A1F",
      rating,
      reviewsCount,
      reviews,
      details: null
    };
  }

  function normalizeFallbackEvent(ev) {
    const loc = String(ev.location || "").trim();
    const isMskMo = /москв|мо\b|подмосков|дмитров|истр|домодедов|егорьевск|балаших|подольск|тучков|ерино/i.test(
      `${ev.type || ""} ${loc} ${ev.title || ""}`
    );
    return {
      ...ev,
      isLive: false,
      source: "other",
      sourceLabel: ev.sourceName || "Архив",
      startDate: "",
      endDate: "",
      dateRangeText: `${ev.day || ""} ${ev.month || ""}`.trim(),
      isPast: false,
      city: "",
      region: isMskMo ? "Московская область" : "",
      locationText: loc,
      isMskMo,
      discipline: ev.type || "",
      classes: ev.levelLabel ? [ev.levelLabel] : [],
      registrationStatus: "announced",
      registrationLabel: "Анонс",
      competitorsCount: null,
      maxCompetitors: null,
      feeText: (ev.details && ev.details.cost) || "",
      summary: (ev.details && ev.details.description) || "",
      url: safeExternalUrl(ev.url),
      extraUrls: [],
      poster: safeAssetOrExternalUrl(ev.image),
      coords: null,
      reviews: Array.isArray(ev.reviews) ? ev.reviews : [],
      reviewsCount: Number(ev.reviewsCount || (Array.isArray(ev.reviews) ? ev.reviews.length : 0))
    };
  }

  function sortNormalizedRaces(items) {
    const upcoming = items.filter((ev) => !ev.isPast);
    const past = items.filter((ev) => ev.isPast);
    upcoming.sort((a, b) => {
      if (a.startDate && b.startDate && a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
      if (a.startDate && !b.startDate) return -1;
      if (!a.startDate && b.startDate) return 1;
      return a.title.localeCompare(b.title, "ru");
    });
    past.sort((a, b) => {
      if (a.startDate && b.startDate && a.startDate !== b.startDate) return b.startDate.localeCompare(a.startDate);
      return a.title.localeCompare(b.title, "ru");
    });
    return upcoming.concat(past);
  }

  function normalizeLocalPlatform(raw) {
    const val = String(raw || "").trim().toLowerCase();
    if (val === "telegram" || val === "tg") return "telegram";
    if (val === "vk" || val === "вк") return "vk";
    return "web";
  }

  function normalizeLocalCategory(raw) {
    const val = String(raw || "").trim().toLowerCase();
    if (val === "community" || val === "spot" || val === "organizer") return val;
    return "community";
  }

  function normalizeLocalDirItem(raw, idx) {
    if (!raw || typeof raw !== "object") return null;
    const name = String(raw.name || raw.title || "").trim();
    const url = safeExternalUrl(raw.url);
    if (!name || !url) return null;
    const platform = normalizeLocalPlatform(raw.platform);
    const category = normalizeLocalCategory(raw.category);
    return {
      id: String(raw.id || `loc-${idx}`),
      name,
      category,
      categoryLabel: LOCAL_CAT_LABELS[category] || "Комьюнити",
      platform,
      platformLabel: LOCAL_PLATFORM_LABELS[platform] || "Сайт",
      area: String(raw.area || raw.region || "МСК и МО").trim(),
      description: String(raw.description || "").trim(),
      url,
      extraUrls: normalizeExtraUrls(raw.extraUrls, url),
      tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t || "").trim()).filter(Boolean) : []
    };
  }

  function normalizeLocalFeedItem(raw, idx) {
    if (!raw || typeof raw !== "object") return null;
    const title = String(raw.title || "").trim();
    const url = safeExternalUrl(raw.url);
    if (!title || !url) return null;
    const publishedAt = String(raw.publishedAt || "").trim();
    return {
      id: String(raw.id || `loc-feed-${idx}`),
      source: String(raw.source || "").trim(),
      sourceLabel: String(raw.sourceLabel || raw.source || "Канал МО").trim(),
      publishedAt,
      publishedText: formatLocalFeedDate(publishedAt),
      title,
      summary: cleanFeedSummary(raw.summary),
      url,
      area: String(raw.area || "").trim(),
      image: safeAssetOrExternalUrl(raw.image)
    };
  }

  function buildFallbackLocals() {
    return {
      directory: FALLBACK_CHANNELS.map((ch, idx) =>
        normalizeLocalDirItem(
          {
            id: ch.id || `ch-${idx}`,
            name: ch.title,
            category: ch.platform === "Web" ? "organizer" : "community",
            platform: ch.platform,
            area: ch.region || "МСК и МО",
            description: (ch.tags || []).join(" · "),
            url: ch.url,
            tags: ch.tags || []
          },
          idx
        )
      ).filter(Boolean),
      feed: [],
      checkedAt: null,
      isLive: false
    };
  }

  function applyRacesPayload(payload) {
    if (!payload || !Array.isArray(payload.items) || payload.items.length === 0) return false;
    const prevById = new Map(DATA.events.map((ev) => [ev.id, ev]));
    const todayIso = getTodayIsoMsk();
    const normalized = payload.items
      .map((item) => normalizeLiveRaceItem(item, prevById, todayIso))
      .filter(Boolean);
    if (normalized.length === 0) return false;

    DATA.events = sortNormalizedRaces(normalized);
    state.racesLastCheckedAt = payload.checkedAt || new Date().toISOString();
    state.racesSources = Array.isArray(payload.sources)
      ? payload.sources.map((s) => normalizeRaceSource(s))
      : Array.from(new Set(normalized.map((item) => item.source)));
    state.racesUsingFallback = false;
    racesFeedReady = true;
    return true;
  }

  function applyLocalsPayload(payload) {
    if (!payload || typeof payload !== "object") return false;
    const dir = Array.isArray(payload.directory)
      ? payload.directory.map((item, idx) => normalizeLocalDirItem(item, idx)).filter(Boolean)
      : [];
    const feed = Array.isArray(payload.feed)
      ? payload.feed.map((item, idx) => normalizeLocalFeedItem(item, idx)).filter(Boolean)
      : [];
    if (dir.length === 0 && feed.length === 0) return false;

    localsState.directory = dir;
    localsState.feed = feed.sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
    localsState.checkedAt = payload.checkedAt || new Date().toISOString();
    localsState.isLive = true;
    state.localsLastCheckedAt = localsState.checkedAt;
    return true;
  }

  function hydrateRacesAndLocalsFromCache() {
    let hydratedRaces = false;
    try {
      const rawRaces = window.localStorage.getItem(RACES_CACHE_KEY);
      if (rawRaces) hydratedRaces = applyRacesPayload(JSON.parse(rawRaces));
    } catch (_) {
      // ignore storage errors
    }
    if (!hydratedRaces) {
      DATA.events = FALLBACK_EVENTS.map(normalizeFallbackEvent);
      state.racesUsingFallback = true;
    }

    let hydratedLocals = false;
    try {
      const rawLocals = window.localStorage.getItem(LOCALS_CACHE_KEY);
      if (rawLocals) hydratedLocals = applyLocalsPayload(JSON.parse(rawLocals));
    } catch (_) {
      // ignore storage errors
    }
    if (!hydratedLocals) {
      Object.assign(localsState, buildFallbackLocals());
    }
  }

  function getDefaultRaceStatus() {
    return DATA.events.some((ev) => !ev.isPast) ? "upcoming" : "all";
  }

  function ensureEventVisibleInFilters(ev) {
    if (!ev) return;
    const f = state.eventsFilter;
    if (f.region === "msk_mo" && !ev.isMskMo) f.region = "all";
    if (f.status === "upcoming" && ev.isPast) f.status = "all";
    if (f.status === "past" && !ev.isPast) f.status = "all";
    if (f.status === "open" && (ev.isPast || ev.registrationStatus !== "open")) f.status = "all";
    if (f.source !== "all" && ev.source !== f.source) f.source = "all";
    if (f.query && !matchesQuery([ev.title, ev.city, ev.region, ev.locationText, ev.sourceLabel, ...(ev.classes || [])], f.query)) {
      f.query = "";
    }
  }

  function getHomeEvents(limit) {
    const upcoming = DATA.events.filter((ev) => !ev.isPast).slice().sort((a, b) => {
      if (a.isMskMo !== b.isMskMo) return a.isMskMo ? -1 : 1;
      if (a.startDate && b.startDate && a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
      return a.title.localeCompare(b.title, "ru");
    });
    const past = DATA.events.filter((ev) => ev.isPast);
    return upcoming.concat(past).slice(0, limit || 6);
  }

  function getRacesFreshnessText() {
    if (state.racesUsingFallback && !state.racesLastCheckedAt) {
      return "Резервные данные · нажмите «Обновить»";
    }
    const clock = formatCheckedClock(state.racesLastCheckedAt || state.localsLastCheckedAt);
    const activeSources = new Set(state.racesSources.length ? state.racesSources : DATA.events.map((e) => e.source));
    const labels = [];
    if (activeSources.has("enduro-club")) labels.push("Enduro Club");
    if (activeSources.has("marshalone")) labels.push("MarshalOne");
    if (activeSources.has("tg-raceenduro")) labels.push("TG");
    const sourceStr = labels.length ? labels.join(", ") : "Enduro Club, MarshalOne, TG";
    return clock ? `Обновлено ${clock} · ${sourceStr}` : sourceStr;
  }

  async function refreshRacesAndLocals(manual) {
    if (state.racesRefreshing) {
      if (manual) showToast("Данные уже обновляются…");
      return;
    }
    state.racesRefreshing = true;
    lastRacesRefreshAt = Date.now();
    const activeBtn = viewRoot.querySelector("[data-refresh-races]");
    if (activeBtn) {
      activeBtn.setAttribute("aria-busy", "true");
      activeBtn.disabled = true;
      activeBtn.textContent = "Обновляем…";
    }

    const [racesRes, localsRes] = await Promise.allSettled([
      publishedRacesFeed ? getNewsJson(publishedRacesFeed, 7500) : Promise.reject(new Error("No races feed")),
      publishedLocalsFeed ? getNewsJson(publishedLocalsFeed, 7500) : Promise.reject(new Error("No locals feed"))
    ]);

    let racesOk = false;
    if (racesRes.status === "fulfilled" && applyRacesPayload(racesRes.value)) {
      racesOk = true;
      try {
        window.localStorage.setItem(RACES_CACHE_KEY, JSON.stringify(racesRes.value));
      } catch (_) {
        // ignore quota errors
      }
    } else if (!racesFeedReady) {
      racesFeedReady = true;
    }

    let localsOk = false;
    if (localsRes.status === "fulfilled" && applyLocalsPayload(localsRes.value)) {
      localsOk = true;
      try {
        window.localStorage.setItem(LOCALS_CACHE_KEY, JSON.stringify(localsRes.value));
      } catch (_) {
        // ignore quota errors
      }
    }

    state.racesRefreshing = false;
    state.favorites = getValidFavorites();

    let scrollToEventId = null;
    if (state.pendingEventRouteId) {
      const found = DATA.events.find((e) => e.id === state.pendingEventRouteId);
      if (found) {
        state.eventsTab = "races";
        state.expandedEventId = found.id;
        ensureEventVisibleInFilters(found);
        scrollToEventId = found.id;
      }
      state.pendingEventRouteId = null;
    }

    const shouldRefocus = Boolean(activeBtn && document.activeElement === activeBtn);
    if (["events", "home", "search", "profile"].includes(state.activeTab)) {
      renderActiveView();
    }
    if (state.lkOpen) renderLkPanel();
    if (shouldRefocus) {
      viewRoot.querySelector("[data-refresh-races]")?.focus({ preventScroll: true });
    }
    if (scrollToEventId && state.activeTab === "events") {
      requestAnimationFrame(() => {
        flashElement(viewRoot.querySelector(`[data-event-id="${CSS.escape(scrollToEventId)}"]`));
      });
    }

    if (manual) {
      if (racesOk || localsOk) {
        showToast(`Обновлено · гонок: ${DATA.events.length}, локалок: ${localsState.directory.length}`);
      } else {
        showToast("Не удалось обновить данные — показана сохранённая копия");
      }
    }
  }

  // View 2: News (Editorial 2-column + Accordion + Multi-photo Carousel + Pagination)
  function renderNewsView() {
    if (initialPublishedNewsPending) {
      return '<div class="section-head"><div><h1>Новости и дайджесты</h1><p class="section-sub" role="status">Загружаем свежие новости…</p></div></div>';
    }
    const chips = [
      { id: "all", label: "Все" },
      { id: "new_bikes", label: "Новые байки" },
      { id: "gear_parts", label: "Экип и запчасти" },
      { id: "tournaments", label: "Турниры" },
      { id: "ru_scene", label: "РФ-сцена" },
      { id: "adv_tour", label: "Турэндуро" },
      { id: "liked", label: `Понравившиеся (${state.likedNewsIds.length})` }
    ];

    const filtered = getSortedNews().filter((n) => {
      if (state.newsFilter === "liked") {
        if (!state.likedNewsIds.includes(n.id)) return false;
      } else if (state.newsFilter !== "all" && n.category !== state.newsFilter) {
        return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / NEWS_PER_PAGE));
    const currentPage = Math.min(Math.max(1, state.newsPage || 1), totalPages);
    state.newsPage = currentPage;
    const startIdx = (currentPage - 1) * NEWS_PER_PAGE;
    const endIdx = Math.min(startIdx + NEWS_PER_PAGE, filtered.length);
    const pageItems = filtered.slice(startIdx, endIdx);

    const paginationHtml =
      filtered.length > NEWS_PER_PAGE
        ? `
      <nav class="pagination-bar" aria-label="Страницы новостей">
        <div class="pagination-controls">
          <button class="pagination-btn" type="button" data-news-page="${currentPage - 1}" ${currentPage <= 1 ? "disabled" : ""}>← Назад</button>
          ${Array.from({ length: totalPages }, (_, idx) => {
            const p = idx + 1;
            return `<button class="pagination-btn ${p === currentPage ? "is-active" : ""}" type="button" data-news-page="${p}" ${p === currentPage ? 'aria-current="page"' : ""}>${p}</button>`;
          }).join("")}
          <button class="pagination-btn" type="button" data-news-page="${currentPage + 1}" ${currentPage >= totalPages ? "disabled" : ""}>Вперёд →</button>
        </div>
        <div class="pagination-info">Страница ${currentPage} из ${totalPages} · показано ${startIdx + 1}–${endIdx} из ${filtered.length}</div>
      </nav>
    `
        : "";

    return `
      <div class="section-head">
        <div>
          <h1>Новости и дайджесты</h1>
          <p class="section-sub">Ключевые факты, автопополнение ленты и прямые ссылки на первоисточники.</p>
        </div>
        <button class="btn btn-sm" type="button" data-refresh-news="1">↻ Обновить ленту</button>
      </div>

      <div class="chips-row" role="tablist" aria-label="Категории новостей">
        ${chips
          .map(
            (c) => `
          <button class="chip ${state.newsFilter === c.id ? "is-active" : ""}" type="button" data-news-chip="${esc(c.id)}">
            ${esc(c.label)}
          </button>
        `
          )
          .join("")}
      </div>

      ${
        filtered.length === 0
          ? renderEmptyState(
              state.newsFilter === "liked" ? "Понравившихся новостей пока нет" : "Новости не найдены",
              state.newsFilter === "liked"
                ? "Ставьте сердечко на интересные новости, чтобы быстро возвращаться к ним позже."
                : "Попробуйте выбрать другую категорию."
            )
          : `
      <div class="news-feed">
        ${(() => {
          let lastDateGroup = "";
          return pageItems
            .map((n) => {
              const isExpanded = state.expandedNewsId === n.id;
              const commentsOpen = state.openCommentsNewsIds.includes(n.id);
              const isLiked = state.likedNewsIds.includes(n.id);
              const replyTarget = state.replyingTo.newsId === n.id ? state.replyingTo : null;
              const hasMedia = getEntityImages(n).length > 0;
              const dateGroup = getNewsDateGroupLabel(n);
              const dateDividerHtml =
                dateGroup !== lastDateGroup
                  ? `<div class="news-date-divider" role="heading" aria-level="2"><span>${esc(dateGroup)}</span></div>`
                  : "";
              lastDateGroup = dateGroup;

              return `
            ${dateDividerHtml}
            <article class="news-card-feed ${isExpanded ? "is-expanded" : ""} ${hasMedia ? "" : "is-no-media"}" data-news-id="${esc(n.id)}">
              <div class="news-vk-head">
                <div class="news-kicker">${esc(n.categoryLabel)} <span>· ${esc(n.region)}</span>${n.isNew ? ` <span class="pill pill-ok" style="margin-left:6px;">Новое</span>` : ""}</div>
                <div class="news-meta">
                  <span>${esc(n.published)}</span>
                </div>
              </div>

              <div class="news-vk-body">
                <h2 class="news-title" data-toggle-news-expand="${esc(n.id)}">${esc(n.title)}</h2>
                ${
                  isExpanded
                    ? `
                  <ul class="news-excerpt-list">
                    ${n.summary.map((bullet) => `<li>${esc(bullet)}</li>`).join("")}
                  </ul>
                  <div class="news-expanded-panel">
                    ${(n.fullText || []).map((para) => `<p>${esc(para)}</p>`).join("")}
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; padding-top:4px;">
                      <div class="sources-row">
                        ${n.sources
                          .map((s) => `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)} ↗</a>`)
                          .join("")}
                      </div>
                      <button class="btn btn-sm" type="button" data-toggle-news-expand="${esc(n.id)}">Свернуть ↑</button>
                    </div>
                  </div>
                `
                    : `
                  <p class="news-excerpt">${esc(n.summary[0] || "")}</p>
                  <div><button class="link-btn" type="button" data-toggle-news-expand="${esc(n.id)}">Читать полностью</button></div>
                `
                }
              </div>

              ${
                hasMedia
                  ? `<div class="news-vk-media" data-toggle-news-expand="${esc(n.id)}" data-swipe-kind="news" data-swipe-id="${esc(n.id)}" role="button" tabindex="0" aria-label="Открыть или свернуть новость ${esc(n.title)}">
                ${renderEntityCarousel("news", n, "news-photo", "", `data-fallback-news="${esc(n.id)}"`)}
              </div>`
                  : ""
              }

              <div class="news-actions-bar">
                <div class="news-actions-left">
                  <button class="action-stat-btn ${isLiked ? "is-liked" : ""}" type="button" data-like-news="${esc(n.id)}" aria-label="Нравится">
                    ${iconHeart(isLiked)}
                    <span>${n.likes}</span>
                  </button>
                  <button class="action-stat-btn ${commentsOpen ? "is-active" : ""}" type="button" data-toggle-comments="${esc(n.id)}" aria-label="Комментарии">
                    ${iconComment()}
                    <span>${n.comments.length}</span>
                  </button>
                  <button class="action-stat-btn ${state.repostedNewsIds.includes(n.id) ? "is-reposted" : ""}" type="button" data-repost-news="${esc(n.id)}" aria-label="Репост">
                    ${iconRepost()}
                    <span>${n.reposts}</span>
                  </button>
                </div>
                <div class="news-views" title="Просмотры">
                  ${iconEye()}
                  <span>${n.views}</span>
                </div>
              </div>

              ${
                commentsOpen
                  ? `
                <div id="news-comments-${esc(n.id)}" class="news-comments-drawer">
                  <div class="comments-scroll">
                    ${
                      n.comments.length === 0
                        ? `<p style="color:var(--text-muted); font-size:13px; margin:0 0 8px;">Комментариев пока нет — оставьте первый.</p>`
                        : n.comments
                            .map((c) => {
                              const cKey = `${n.id}:${c.id}`;
                              const cLiked = state.likedCommentKeys.includes(cKey);
                              return `
                              <div class="comment-box" data-comment-id="${esc(c.id)}">
                                <div class="comment-head">
                                  ${renderAuthorInline(c.author)}
                                  <span class="mono">${esc(c.time)}</span>
                                </div>
                                <div style="font-size:13.5px; margin:6px 0;">
                                  ${c.replyTo ? `<button class="mention-tag" type="button" data-open-profile="${esc(c.replyTo)}" style="border:0; cursor:pointer;">@${esc(c.replyTo)}</button>` : ""}
                                  <span>${esc(c.text)}</span>
                                </div>
                                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                                  <div style="display:flex; align-items:center; gap:10px;">
                                    <button class="action-stat-btn ${cLiked ? "is-liked" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-like-comment="${esc(cKey)}">
                                      ${iconHeart(cLiked)}
                                      <span>${c.likes || 0}</span>
                                    </button>
                                    <button class="link-btn" type="button" data-reply-comment="${esc(c.id)}" data-reply-news="${esc(n.id)}" data-reply-author="${esc(c.author)}">Ответить</button>
                                  </div>
                                  ${renderReportBtn(`comment:${cKey}`, c.author)}
                                </div>
                              </div>
                            `;
                            })
                            .join("")
                    }
                  </div>

                  ${
                    replyTarget
                      ? `
                    <div class="reply-banner">
                      <span>Ответ для <strong>@${esc(replyTarget.author)}</strong></span>
                      <button class="link-btn" type="button" data-cancel-reply="1">Отмена</button>
                    </div>
                  `
                      : ""
                  }

                  <form class="news-comment-form form-stack" data-news-id="${esc(n.id)}">
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                      <input class="comment-text-input" type="text" placeholder="${replyTarget ? `Ответить @${esc(replyTarget.author)}...` : "Напишите комментарий..."}" style="flex:1; min-width:200px; padding:8px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-surface); font-size:13px;" required>
                      <button class="btn btn-primary" type="submit">Отправить</button>
                    </div>
                  </form>
                </div>
              `
                  : ""
              }
            </article>
          `;
            })
            .join("");
        })()}
      </div>
      ${paginationHtml}
      `
      }
    `;
  }

  // View 3: Rentals
  function getFilteredRentals() {
    const f = state.rentalsFilter;
    return DATA.rentals.filter((r) => {
      if (f.district !== "all" && r.district !== f.district) return false;
      if (f.bikeClass !== "all" && !r.classes.includes(f.bikeClass)) return false;
      if (f.maxBudget !== "all" && r.minPrice > Number(f.maxBudget)) return false;
      if (f.onlyGear && !r.hasGear) return false;
      if (f.onlyGuide && !r.hasGuide) return false;
      if (f.onlyFresh && !r.freshUpdate) return false;
      return matchesQuery(
        [r.name, r.district, r.address, ...r.classLabels, ...r.fleet, r.freshUpdate ? r.freshUpdate.text : ""],
        state.searchQuery
      );
    });
  }

  function renderMoMapSvg(rentals) {
    const w = 400;
    const h = 340;
    const cx = 200;
    const cy = 175;

    const pins = rentals
      .map((r) => {
        const px = Math.round((r.mapX / 100) * w);
        const py = Math.round((r.mapY / 100) * h);
        const isActive = state.selectedRentalId === r.id;
        const hasFresh = Boolean(r.freshUpdate);
        const coreColor = hasFresh ? "var(--accent)" : "var(--text-primary)";
        const shortPrice = `${(r.minPrice / 1000).toFixed(1).replace(".0", "")}к ₽`;

        return `
          <g class="map-pin ${isActive ? "is-active" : ""}" data-pin-id="${esc(r.id)}" tabindex="0" role="button" aria-label="${esc(r.name)} — от ${formatPrice(r.minPrice)}">
            <circle class="pin-ring" cx="${px}" cy="${py}" r="${isActive ? 15 : 12}" fill="var(--bg-surface)" stroke="${isActive ? "var(--accent)" : "var(--border-strong)"}" stroke-width="${isActive ? 2.5 : 1.5}"/>
            <circle class="pin-core" cx="${px}" cy="${py}" r="6.5" fill="${coreColor}"/>
            <g transform="translate(${px > 290 ? px - 74 : px + 14}, ${py - 11})">
              <rect width="60" height="20" rx="5" fill="var(--bg-elevated)" stroke="${isActive ? "var(--accent)" : "var(--border-strong)"}" stroke-width="1"/>
              <text x="30" y="13.5" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" font-weight="700" fill="var(--text-primary)">${esc(shortPrice)}</text>
            </g>
          </g>
        `;
      })
      .join("");

    return `
      <svg class="mo-map" viewBox="0 0 ${w} ${h}" role="img" aria-label="Интерактивная карта прокатов">
        <defs>
          <pattern id="mo-grid" width="25" height="25" patternUnits="userSpaceOnUse">
            <path d="M 25 0 L 0 0 0 25" fill="none" stroke="var(--border-subtle)" stroke-opacity="0.45" stroke-width="0.8"/>
          </pattern>
        </defs>
        <rect width="${w}" height="${h}" fill="url(#mo-grid)"/>
        <g stroke="var(--map-road)" stroke-width="2" stroke-linecap="round">
          <line x1="${cx}" y1="${cy}" x2="215" y2="12"/>
          <line x1="${cx}" y1="${cy}" x2="310" y2="28"/>
          <line x1="${cx}" y1="${cy}" x2="386" y2="165"/>
          <line x1="${cx}" y1="${cy}" x2="345" y2="295"/>
          <line x1="${cx}" y1="${cy}" x2="225" y2="332"/>
          <line x1="${cx}" y1="${cy}" x2="115" y2="325"/>
          <line x1="${cx}" y1="${cy}" x2="18" y2="185"/>
          <line x1="${cx}" y1="${cy}" x2="55" y2="62"/>
          <line x1="${cx}" y1="${cy}" x2="128" y2="16"/>
        </g>
        <ellipse cx="${cx}" cy="${cy}" rx="154" ry="132" fill="none" stroke="var(--map-ring)" stroke-width="1.6" stroke-dasharray="6 4"/>
        <ellipse cx="${cx}" cy="${cy}" rx="64" ry="54" fill="var(--bg-surface)" fill-opacity="0.45" stroke="var(--map-ring)" stroke-width="2.2"/>
        <g font-family="JetBrains Mono, monospace" font-size="9" fill="var(--text-muted)">
          <text x="${cx}" y="16" text-anchor="middle">С · Дмитров</text>
          <text x="${cx}" y="${h - 8}" text-anchor="middle">Ю · Домодедово</text>
          <text x="10" y="${cy - 4}">З · Новая Рига</text>
          <text x="${w - 10}" y="${cy - 4}" text-anchor="end">В · Лыткарино</text>
          <text x="${cx}" y="${cy - 59}" text-anchor="middle" font-weight="700">МКАД</text>
          <text x="${cx}" y="${cy - 137}" text-anchor="middle" font-weight="700">ЦКАД</text>
        </g>
        <circle cx="${cx}" cy="${cy}" r="7" fill="var(--bg-elevated)" stroke="var(--border-strong)" stroke-width="1.5"/>
        <text x="${cx}" y="${cy + 18}" text-anchor="middle" font-family="Manrope, sans-serif" font-size="10" font-weight="800" fill="var(--text-secondary)">МОСКВА</text>
        ${pins}
      </svg>
    `;
  }

  function getRentalNum(rental) {
    if (!rental) return 1;
    if (typeof rental.mapNum === "number") return rental.mapNum;
    const idx = DATA.rentals.findIndex((r) => r.id === rental.id);
    return idx >= 0 ? idx + 1 : 1;
  }

  function renderRentalAvatarHtml(rental, isModal) {
    const cls = `rental-avatar-wrap${isModal ? " is-modal" : ""}`;
    if (rental && rental.photo) {
      return `
        <div class="${cls}" data-lightbox-src="${esc(rental.photo)}" data-lightbox-caption="${esc(rental.name)}">
          <img class="rental-avatar" src="${esc(rental.photo)}" alt="${esc(rental.name)}" loading="lazy" decoding="async" data-fallback-rental-avatar="${esc(rental.id)}">
        </div>
      `;
    }
    return `
      <div class="${cls}" style="cursor:default;">
        <div class="rental-avatar-fallback">${esc(getInitials(rental && rental.name))}</div>
      </div>
    `;
  }

  function buildYandexMapUrls(filteredRentals, focusedRental) {
    const withCoords = (filteredRentals || []).filter(
      (r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))
    );
    const pts = withCoords.map((r) => {
      const num = getRentalNum(r);
      const marker = focusedRental && focusedRental.id === r.id ? `pm2rdl${num}` : `pm2orl${num}`;
      return `${r.lng},${r.lat},${marker}`;
    });
    const ptParam = pts.length ? `&pt=${pts.join("~")}` : "";
    const hasFocused = focusedRental && Number.isFinite(Number(focusedRental.lat)) && Number.isFinite(Number(focusedRental.lng));
    const widgetUrl = hasFocused
      ? `https://yandex.ru/map-widget/v1/?ll=${focusedRental.lng},${focusedRental.lat}&z=13${ptParam}`
      : `https://yandex.ru/map-widget/v1/?ll=37.6176,55.7558&z=9${ptParam}`;
    const externalUrl = hasFocused
      ? `https://yandex.ru/maps/?pt=${focusedRental.lng},${focusedRental.lat}&z=13&l=map`
      : `https://yandex.ru/maps/?ll=37.6176,55.7558&z=9&l=map`;
    return { widgetUrl, externalUrl };
  }

  function renderRentalsView() {
    const districts = Array.from(new Set(DATA.rentals.map((r) => r.district)));
    const filtered = getFilteredRentals();
    const f = state.rentalsFilter;
    const filterCount = [f.district !== "all", f.bikeClass !== "all", f.maxBudget !== "all", f.onlyGear, f.onlyGuide, f.onlyFresh]
      .filter(Boolean).length;

    if (state.selectedRentalId && !filtered.some((r) => r.id === state.selectedRentalId)) {
      state.selectedRentalId = null;
    }
    if (state.focusedRentalId && !filtered.some((r) => r.id === state.focusedRentalId)) {
      state.focusedRentalId = null;
    }
    const focusedRental = filtered.find((r) => r.id === state.focusedRentalId) || null;
    const selectedRental = filtered.find((r) => r.id === state.selectedRentalId) || filtered[0] || null;
    const { widgetUrl, externalUrl } = buildYandexMapUrls(filtered, focusedRental);

    return `
      <div class="section-head rentals-heading">
        <div>
          <h1>Прокаты эндуро</h1>
          <p class="section-sub">Карта баз Москвы и МО, фото локаций, актуальные завозы техники и реальные фото байков при наведении.</p>
        </div>
        <span class="pill pill-neutral mono rentals-total" role="status">НАЙДЕНО БАЗ: ${filtered.length}</span>
      </div>

      <div class="rentals-mobile-controls">
        <div class="mobile-view-switch" aria-label="Вид результатов" role="group">
          <button class="btn" type="button" data-rentals-mobile="list" aria-pressed="${state.rentalsMobileView === "list" || filtered.length === 0}">Список (${filtered.length})</button>
          <button class="btn" type="button" data-rentals-mobile="map" aria-pressed="${state.rentalsMobileView === "map" && filtered.length > 0}" ${filtered.length === 0 ? "disabled" : ""}>${uiIcon("pin")} Карта</button>
        </div>
        <button class="btn" type="button" data-toggle-rental-filters="1" aria-controls="rentalFilters" aria-expanded="${state.rentalsFiltersOpen}">
          ${uiIcon("filters")} Фильтры${filterCount ? ` (${filterCount})` : ""}
        </button>
      </div>

      <div id="rentalFilters" class="rentals-toolbar ${state.rentalsFiltersOpen ? "is-open" : ""}">
        <div class="field">
          <label for="rentalDistrict">Направление</label>
          <select id="rentalDistrict">
            <option value="all" ${f.district === "all" ? "selected" : ""}>Все направления</option>
            ${districts.map((d) => `<option value="${esc(d)}" ${f.district === d ? "selected" : ""}>${esc(d)}</option>`).join("")}
          </select>
        </div>

        <div class="field">
          <label for="rentalClass">Класс байков</label>
          <select id="rentalClass">
            <option value="all" ${f.bikeClass === "all" ? "selected" : ""}>Все классы</option>
            <option value="pitbike" ${f.bikeClass === "pitbike" ? "selected" : ""}>Питбайк</option>
            <option value="soft_enduro" ${f.bikeClass === "soft_enduro" ? "selected" : ""}>Софт-эндуро</option>
            <option value="hard_enduro" ${f.bikeClass === "hard_enduro" ? "selected" : ""}>Хард-эндуро</option>
            <option value="adv_tour" ${f.bikeClass === "adv_tour" ? "selected" : ""}>Турэндуро</option>
          </select>
        </div>

        <div class="field">
          <label for="rentalBudget">Бюджет за выезд</label>
          <select id="rentalBudget">
            <option value="all" ${f.maxBudget === "all" ? "selected" : ""}>Любой бюджет</option>
            <option value="4000" ${f.maxBudget === "4000" ? "selected" : ""}>до 4 000 ₽</option>
            <option value="5000" ${f.maxBudget === "5000" ? "selected" : ""}>до 5 000 ₽</option>
            <option value="6000" ${f.maxBudget === "6000" ? "selected" : ""}>до 6 000 ₽</option>
            <option value="8000" ${f.maxBudget === "8000" ? "selected" : ""}>до 8 000 ₽</option>
            <option value="12000" ${f.maxBudget === "12000" ? "selected" : ""}>до 12 000 ₽</option>
          </select>
        </div>

        <div class="check-group">
          <label class="check-label">
            <input id="rentalOnlyGear" type="checkbox" ${f.onlyGear ? "checked" : ""}>
            <span>С экипом</span>
          </label>
          <label class="check-label">
            <input id="rentalOnlyGuide" type="checkbox" ${f.onlyGuide ? "checked" : ""}>
            <span>С гидом</span>
          </label>
          <label class="check-label">
            <input id="rentalOnlyFresh" type="checkbox" ${f.onlyFresh ? "checked" : ""}>
            <span>Свежие завозы</span>
          </label>
        </div>
      </div>

      ${
        filtered.length === 0
          ? renderEmptyState("Подходящих прокатов не найдено", "Ослабьте фильтры по бюджету, направлению или свежести завоза.")
          : `
      <div class="rentals-split">
        <div class="rentals-list ${state.rentalsMobileView === "map" ? "mobile-hidden" : ""}">
          ${filtered
            .map((r) => {
              const isFav = state.favorites.rentals.includes(r.id);
              const num = getRentalNum(r);
              const isSelected = state.selectedRentalId === r.id;
              return `
            <article class="rental-card ${isSelected ? "is-highlighted is-selected" : ""}" data-rental-card="${esc(r.id)}" data-select-rental="${esc(r.id)}" tabindex="0" role="button">
              <div class="rental-top">
                <div class="rental-head-left">
                  ${renderRentalAvatarHtml(r, false)}
                  <div style="min-width:0; flex:1;">
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:2px;">
                      <span class="rental-num-badge">#${num}</span>
                      <h3>${esc(r.name)}</h3>
                      ${isSelected ? `<span class="pill pill-accent mono">${state.selectedFromMap ? "Выбрано на карте" : "На карте"}</span>` : ""}
                    </div>
                    <div class="rental-loc">${esc(r.district)} · ${esc(r.address)}</div>
                  </div>
                </div>
                <div style="text-align:right; display:flex; flex-direction:column; align-items:flex-end; gap:4px; flex-shrink:0;">
                  <div class="rental-price price-num">от ${formatPrice(r.minPrice)}</div>
                  ${renderStars(r.rating, r.reviewsCount)}
                </div>
              </div>

              <div class="rental-tags">
                ${r.classLabels.map((lbl) => `<span class="pill pill-neutral">${esc(lbl)}</span>`).join("")}
                ${r.hasGear ? `<span class="pill pill-ok">Экип включён</span>` : ""}
                ${r.hasGuide ? `<span class="pill pill-neutral">Гид</span>` : `<span class="pill pill-warn">Без гида / стадион</span>`}
                <div style="margin-left:auto; display:flex; align-items:center; gap:6px;">
                  <button class="btn btn-sm" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-focus-rental-map="${esc(r.id)}">На карте</button>
                  <button class="fav-btn ${isFav ? "is-fav" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-fav-rental="${esc(r.id)}">
                    ${isFav ? "★ В избранном" : "☆ В избранное"}
                  </button>
                </div>
              </div>

              <div class="bike-list-compact" aria-label="Мотоциклы парка">
                ${(r.bikes || [])
                  .map(
                    (b, bIdx) => `
                  <span class="bike-chip" data-bike-hover="1" data-rental-id="${esc(r.id)}" data-bike-idx="${bIdx}" tabindex="0">
                    <span>${esc(b.name)}</span>
                    ${b.isNew ? `<span class="pill pill-accent" style="padding:1px 5px; font-size:10px;">NEW</span>` : ""}
                  </span>
                `
                  )
                  .join("")}
              </div>

              ${
                r.freshUpdate
                  ? `<div class="rental-fresh"><strong style="color:var(--accent);">NEW · ${esc(r.freshUpdate.date)}:</strong> ${esc(r.freshUpdate.text)}</div>`
                  : ""
              }

              ${
                isSelected
                  ? `
                <div class="rental-inline-details">
                  <div style="font-size:12px; color:var(--text-secondary);">
                    <strong>Тариф и парк:</strong> <span class="price-num">${esc(r.priceNote)}</span> · Наведите на любой байк выше, чтобы увидеть фото и ТТХ.
                  </div>
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                    <div class="sources-row">
                      ${(r.sources || [])
                        .map((s) => `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`)
                        .join("")}
                    </div>
                    <button class="btn btn-primary btn-sm" type="button" data-open-rental="${esc(r.id)}">Отзывы и прайс (${r.reviewsCount})</button>
                  </div>
                </div>
              `
                  : ""
              }
            </article>
          `;
            })
            .join("")}
        </div>

        <aside class="map-panel ${state.rentalsMobileView === "list" ? "mobile-hidden" : ""}">
          <div class="map-caption">
            <div class="map-mode-tabs">
              <button class="btn btn-sm ${state.rentalsMapMode === "yandex" ? "btn-primary" : ""}" type="button" data-map-mode="yandex">Яндекс.Карта</button>
              <button class="btn btn-sm ${state.rentalsMapMode === "schema" ? "btn-primary" : ""}" type="button" data-map-mode="schema">Схема</button>
              <button class="btn btn-sm" type="button" data-focus-rental-map="all">Все базы (${filtered.length})</button>
            </div>
            <a class="link-btn" href="${esc(externalUrl)}" target="_blank" rel="noopener noreferrer">Открыть в Яндекс.Картах ↗</a>
          </div>
          ${
            state.rentalsMapMode === "yandex"
              ? `<div id="yandexLeafletSlot"></div>`
              : `${renderMoMapSvg(filtered)}
                 <div class="map-legend">
                   <span><span class="legend-dot" style="background:var(--accent);"></span>Есть свежий завоз</span>
                   <span><span class="legend-dot" style="background:var(--text-primary);"></span>Обычный статус</span>
                 </div>`
          }
          ${
            selectedRental
              ? `
            <div class="map-selected-card">
              <div>
                <div style="font-weight:800; font-size:14px;"><span class="mono" style="color:var(--accent);">#${getRentalNum(selectedRental)}</span> ${esc(selectedRental.name)}</div>
                <div style="font-size:12px; color:var(--text-secondary); margin:2px 0;">${esc(selectedRental.district)} · <span class="price-num">от ${formatPrice(selectedRental.minPrice)}</span></div>
                ${renderStars(selectedRental.rating, selectedRental.reviewsCount)}
              </div>
              <div style="display:flex; gap:6px; flex-shrink:0;">
                <button class="btn btn-sm" type="button" data-focus-rental-map="${esc(selectedRental.id)}">На карте</button>
                <button class="btn btn-primary btn-sm" type="button" data-open-rental="${esc(selectedRental.id)}">Открыть</button>
              </div>
            </div>
          `
              : ""
          }
        </aside>
      </div>
      `
      }
    `;
  }

  // Floating Bike Tooltip
  function resolveBikePhoto(bikeName) {
    const map = DATA.bikePhotos || {};
    const lower = String(bikeName || "").toLowerCase();
    if (!lower) return null;
    for (const key of Object.keys(map)) {
      const entry = map[key];
      if (typeof entry === "string") {
        if (key.toLowerCase() === lower) return entry;
      } else if (entry && entry.photo && Array.isArray(entry.keywords)) {
        if (entry.keywords.some((kw) => lower.includes(String(kw).toLowerCase()))) {
          return entry.photo;
        }
      }
    }
    return null;
  }

  function showBikeTooltip(targetEl) {
    const rId = targetEl.dataset.rentalId;
    const bIdx = Number(targetEl.dataset.bikeIdx);
    const rental = DATA.rentals.find((r) => r.id === rId);
    const bike = rental && rental.bikes ? rental.bikes[bIdx] : null;
    if (!bike) return;

    const sp = bike.spec || {};
    const photoUrl = bike.photo || resolveBikePhoto(bike.name);
    bikeTooltip.innerHTML = `
      <div class="bike-tooltip-svg">
        ${
          photoUrl
            ? `<img class="bike-tooltip-photo" src="${esc(photoUrl)}" alt="${esc(bike.name)}" data-fallback-bike-rental="${esc(rId)}" data-fallback-bike-idx="${bIdx}">`
            : renderBikePreviewSvg(bike)
        }
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <strong style="font-size:13.5px;">${esc(bike.name)}</strong>
        <span class="price-num" style="font-size:12px; color:var(--accent); font-weight:700;">${esc(bike.price)}</span>
      </div>
      <div class="bike-specs-grid">
        <div class="bike-spec-cell"><span>Класс</span><strong>${esc(sp.cls || "Эндуро")}</strong></div>
        <div class="bike-spec-cell"><span>Двигатель</span><strong>${esc(sp.engine || "—")}</strong></div>
        <div class="bike-spec-cell"><span>Мощность / Вес</span><strong>${esc(sp.power || "—")} · ${esc(sp.weight || "—")}</strong></div>
        <div class="bike-spec-cell"><span>Подвеска</span><strong>${esc(sp.suspension || "—")}</strong></div>
      </div>
    `;

    bikeTooltip.classList.remove("hidden");
    bikeTooltip.setAttribute("aria-hidden", "false");

    const rect = targetEl.getBoundingClientRect();
    const tipRect = bikeTooltip.getBoundingClientRect();
    const margin = 12;

    let left = rect.left;
    if (left + tipRect.width > window.innerWidth - margin) left = window.innerWidth - tipRect.width - margin;
    if (left < margin) left = margin;

    let top = rect.bottom + 8;
    if (top + tipRect.height > window.innerHeight - margin) top = rect.top - tipRect.height - 8;
    if (top < margin) top = margin;

    bikeTooltip.style.left = `${Math.round(left)}px`;
    bikeTooltip.style.top = `${Math.round(top)}px`;
  }

  function hideBikeTooltip() {
    bikeTooltip.classList.add("hidden");
    bikeTooltip.setAttribute("aria-hidden", "true");
  }

  // View 4: Shops + Wishlist (#/shops & #/shops/wishlist)
  function getProductMinInStock(product, variantLabel) {
    let min = Infinity;
    product.variants.forEach((v) => {
      if (variantLabel && v.label !== variantLabel) return;
      v.offers.forEach((o) => {
        if (o.inStock && Number.isFinite(o.price) && o.price < min) min = o.price;
      });
    });
    return Number.isFinite(min) ? min : null;
  }

  function closeWishlistPopover() {
    state.openShopAlertKey = null;
    if (wishlistPopoverRoot) {
      wishlistPopoverRoot.classList.add("hidden");
      wishlistPopoverRoot.innerHTML = "";
    }
  }

  function openWishlistPopover(triggerEl, product, variantLabel, alertKey, bestInStockPrice) {
    if (!wishlistPopoverRoot || !triggerEl || !product) return;
    state.openShopAlertKey = alertKey;
    const suggestedPrice = Number.isFinite(bestInStockPrice) ? Math.max(1000, bestInStockPrice - 2000) : 35000;
    wishlistPopoverRoot.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
        <strong style="font-size:12.5px;">В желаемое: ${esc(product.brand)} (${esc(variantLabel)})</strong>
        <button class="link-btn" type="button" data-close-alert-menu="1" aria-label="Закрыть">✕</button>
      </div>
      <form class="shop-alert-inline-form form-stack" data-product-id="${esc(product.id)}" data-variant-label="${esc(variantLabel)}">
        <label class="alert-option ${state.alertDraftMode === "discount" ? "is-selected" : ""}">
          <input type="radio" name="alertMode" value="discount" ${state.alertDraftMode === "discount" ? "checked" : ""}>
          <span>Оповещение о скидке</span>
        </label>
        <label class="alert-option ${state.alertDraftMode === "below" ? "is-selected" : ""}">
          <input type="radio" name="alertMode" value="below" ${state.alertDraftMode === "below" ? "checked" : ""}>
          <span>Снижение цены ниже порога</span>
        </label>
        <div class="field ${state.alertDraftMode === "below" ? "" : "hidden"}" data-threshold-field="1">
          <label for="inlineAlertPrice">Порог цены (₽)</label>
          <input id="inlineAlertPrice" type="number" min="500" step="100" value="${suggestedPrice}">
        </div>
        <label class="alert-option ${state.alertDraftMode === "instock" ? "is-selected" : ""}">
          <input type="radio" name="alertMode" value="instock" ${state.alertDraftMode === "instock" ? "checked" : ""}>
          <span>Появление в наличии</span>
        </label>
        <button class="btn btn-primary btn-sm" type="submit">Сохранить в желаемое</button>
      </form>
    `;

    wishlistPopoverRoot.classList.remove("hidden");
    const rect = triggerEl.getBoundingClientRect();
    const popRect = wishlistPopoverRoot.getBoundingClientRect();
    const margin = 12;

    let left = rect.right - popRect.width;
    if (left + popRect.width > window.innerWidth - margin) left = window.innerWidth - popRect.width - margin;
    if (left < margin) left = margin;

    let top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - margin && rect.top - popRect.height - 6 >= margin) {
      top = rect.top - popRect.height - 6;
    } else if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - popRect.height - margin);
    }

    wishlistPopoverRoot.style.left = `${Math.round(left)}px`;
    wishlistPopoverRoot.style.top = `${Math.round(top)}px`;
  }

  function renderShopsWishlistSubView() {
    const filtered = state.wishlist.filter((w) =>
      matchesQuery([w.productName, w.variantLabel], state.searchQuery)
    );
    const modeNames = {
      discount: "Оповещение о скидке",
      below: "Снижение ниже порога",
      instock: "Появление в наличии"
    };

    if (filtered.length === 0) {
      return renderEmptyState(
        state.wishlist.length === 0 ? "Список желаемого пока пуст" : "Совпадений в списке желаемого нет",
        state.wishlist.length === 0
          ? "Нажмите кнопку «В желаемое» у любого товара в каталоге, чтобы отслеживать скидки и наличие."
          : "Попробуйте очистить поисковый запрос."
      );
    }

    return `
      <div class="wishlist-grid">
        ${filtered
          .map((w) => {
            const product = DATA.products.find((p) => p.id === w.productId);
            const curMin = product ? getProductMinInStock(product, w.variantLabel) : null;
            return `
            <article class="wishlist-card">
              <div style="display:flex; gap:12px; align-items:center;">
                <div class="wishlist-thumb-frame">${product ? renderProductPhotoHtml(product, 0, "side") : ""}</div>
                <div style="min-width:0; flex:1;">
                  <div style="font-weight:800; font-size:15px;">${esc(w.productName)}</div>
                  <div style="font-size:12px; color:var(--text-secondary);">Размер / версия: <strong class="mono">${esc(w.variantLabel)}</strong></div>
                  <div style="margin-top:4px; display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="pill ${curMin ? "pill-ok" : "pill-bad"} price-num">${curMin ? `В наличии от ${formatPrice(curMin)}` : "Сейчас нет в наличии"}</span>
                    <span class="pill pill-accent">${esc(modeNames[w.mode] || "Оповещение")}${w.mode === "below" && w.targetPrice ? `: до ${formatPrice(w.targetPrice)}` : ""}</span>
                  </div>
                </div>
              </div>

              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding-top:8px; border-top:1px solid var(--border-subtle);">
                <select class="wishlist-mode-select" data-wl-mode-id="${esc(w.id)}" style="padding:5px 8px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:12px;">
                  <option value="discount" ${w.mode === "discount" ? "selected" : ""}>Оповещение о скидке</option>
                  <option value="below" ${w.mode === "below" ? "selected" : ""}>Снижение ниже порога</option>
                  <option value="instock" ${w.mode === "instock" ? "selected" : ""}>Появление в наличии</option>
                </select>
                <div style="display:flex; gap:6px;">
                  <button class="btn btn-sm" type="button" data-open-shop-product="${esc(w.productId)}">К товару</button>
                  <button class="btn btn-sm" type="button" data-remove-wishlist="${esc(w.id)}" style="color:var(--bad);">Удалить</button>
                </div>
              </div>
            </article>
          `;
          })
          .join("")}
      </div>
    `;
  }

  function getSubcategoryLabel(catId, subId) {
    const list = (DATA.shopSubcategories && DATA.shopSubcategories[catId]) || [];
    const found = list.find((s) => s.id === subId);
    return found ? found.label : "";
  }

  function renderShopsView() {
    const categories = [{ id: "all", label: "Все категории" }, ...(DATA.shopCategories || [])];
    const activeCat = state.shopsFilter.category;
    const subcats = (DATA.shopSubcategories && DATA.shopSubcategories[activeCat]) || [];
    if (subcats.length === 0 && state.shopsFilter.subcategory !== "all") {
      state.shopsFilter.subcategory = "all";
    }
    const activeSubcat = state.shopsFilter.subcategory || "all";

    const categoryProducts = shopCatalogProducts.filter((p) => {
      if (activeCat !== "all" && p.category !== activeCat) return false;
      return true;
    });

    const filteredProducts = categoryProducts.filter((p) => {
      if (subcats.length > 0 && activeSubcat !== "all" && p.subcategory !== activeSubcat) return false;
      return true;
    });

    const activeProduct = state.shopsSelectedId
      ? DATA.products.find((p) => p.id === state.shopsSelectedId) || null
      : null;

    let detailHtml = "";
    if (activeProduct) {
      const safeVariantIdx = Math.min(state.shopsFilter.variantIdx, Math.max(0, activeProduct.variants.length - 1));
      const activeVariant = activeProduct.variants[safeVariantIdx] || activeProduct.variants[0];
      const imgs = Array.isArray(activeProduct.images) ? activeProduct.images.filter(Boolean) : [];
      const hasPhotos = imgs.length > 0;
      const galleryItems = hasPhotos
        ? imgs.map((src, idx) => ({
            photoIdx: idx,
            view: "side"
          }))
        : (activeProduct.gallery || [{ view: "side" }]).map((g, idx) => ({
            photoIdx: idx,
            view: g.view
          }));

      const safeGalleryIdx = Math.min(state.shopsFilter.galleryIdx, Math.max(0, galleryItems.length - 1));
      const curGalleryItem = galleryItems[safeGalleryIdx];

      let bestInStockPrice = Infinity;
      let bestOffer = null;
      let inStockCount = 0;
      const totalOffersCount = activeVariant ? activeVariant.offers.length : 0;
      const stockUnconfirmed = activeVariant?.offers.some((offer) => offer.inStock == null);
      if (activeVariant) {
        activeVariant.offers.forEach((o) => {
          if (o.inStock) {
            inStockCount += 1;
            if (Number.isFinite(o.price) && o.price < bestInStockPrice) {
              bestInStockPrice = o.price;
              bestOffer = o;
            }
          }
        });
      }
      const bestDropPct =
        bestOffer && bestOffer.oldPrice && bestOffer.oldPrice > bestOffer.price
          ? Math.round(((bestOffer.oldPrice - bestOffer.price) / bestOffer.oldPrice) * 100)
          : 0;

      const similarProducts = (activeProduct.similarIds || [])
        .map((sid) => DATA.products.find((p) => p.id === sid))
        .filter(Boolean);
      const curPhotoSrc = hasPhotos ? imgs[Math.min(curGalleryItem.photoIdx, imgs.length - 1)] : null;

      const activeSubcatLabel = activeProduct.subcategory
        ? getSubcategoryLabel(activeProduct.category, activeProduct.subcategory)
        : "";

      detailHtml = `
        <div class="shop-breadcrumb-bar">
          <button class="btn btn-sm" type="button" data-shop-back-catalog="1">← Ко всем категориям</button>
          <nav class="shop-breadcrumb" aria-label="Навигация по каталогу">
            <button class="link-btn" type="button" data-shop-back-catalog="1">Магазины</button>
            <span>/</span>
            <button class="link-btn" type="button" data-shop-cat="${esc(activeProduct.category)}">${esc(activeProduct.categoryLabel)}</button>
            ${
              activeSubcatLabel
                ? `<span>/</span>
            <button class="link-btn" type="button" data-shop-cat="${esc(activeProduct.category)}" data-shop-subcat-jump="${esc(activeProduct.subcategory)}">${esc(activeSubcatLabel)}</button>`
                : ""
            }
            <span>/</span>
            <span class="shop-breadcrumb-current">${esc(activeProduct.name)}</span>
          </nav>
        </div>

        <div id="shopDetailPanel" class="panel">
          <div class="shop-product-hero">
            <div class="shop-gallery-col">
              <div class="shop-gallery-stage ${hasPhotos ? "is-photo" : ""}">
                ${
                  curPhotoSrc
                    ? `<img class="shop-gallery-photo" src="${esc(curPhotoSrc)}" alt="${esc(activeProduct.name)}" loading="lazy" decoding="async" data-fallback-product="${esc(activeProduct.id)}" data-fallback-view="${esc(curGalleryItem.view)}" data-lightbox-src="${esc(curPhotoSrc)}" data-lightbox-caption="${esc(activeProduct.name)}">`
                    : renderProductPhotoHtml(activeProduct, curGalleryItem.photoIdx, curGalleryItem.view)
                }
              </div>
              ${
                galleryItems.length > 1
                  ? `<div class="shop-gallery-thumbs-row">
                ${galleryItems
                  .map(
                    (g, gIdx) => `
                  <button class="shop-thumb-square ${gIdx === safeGalleryIdx ? "is-active" : ""}" type="button" data-shop-gallery="${gIdx}" aria-label="${esc(activeProduct.name)} — фото ${gIdx + 1}">
                    ${renderProductPhotoHtml(activeProduct, g.photoIdx, g.view)}
                  </button>
                `
                  )
                  .join("")}
              </div>`
                  : ""
              }
            </div>

            <div class="shop-info-col">
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <span class="pill pill-neutral">${esc(activeProduct.categoryLabel)}${activeProduct.brand ? " · " + esc(activeProduct.brand) : ""}</span>
                ${activeProduct.reviewsCount ? renderStars(activeProduct.rating, activeProduct.reviewsCount) : ""}
              </div>

              <h2 class="shop-info-title">${esc(activeProduct.name)}</h2>

              <div class="shop-price-box">
                <div class="shop-best-price-row">
                  <span class="shop-best-price-val price-num">
                    ${bestOffer ? `от ${formatPrice(bestInStockPrice)}` : (stockUnconfirmed || inStockCount ? "Уточнить у продавца" : totalOffersCount ? "Нет в наличии" : "Нет подтверждённых предложений")}
                  </span>
                  ${bestOffer ? `<span class="pill pill-ok">Лучшая цена · ${esc(bestOffer.store)}</span>` : ""}
                  ${bestDropPct > 0 ? `<span class="pill pill-ok mono">−${bestDropPct}%</span>` : ""}
                </div>
                <div style="font-size:12.5px; color:var(--text-secondary);">
                  ${
                    inStockCount > 0
                      ? `В наличии в ${inStockCount} из ${totalOffersCount} магазинов`
                      : stockUnconfirmed ? "Наличие уточняется у продавца" : ""
                  }
                </div>
              </div>

              <div>
                <div style="font-size:11px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:6px;">Выберите размер / версию</div>
                <div class="chips-row" style="margin-bottom:0;">
                  ${activeProduct.variants
                    .map(
                      (v, idx) => `
                    <button class="chip ${idx === safeVariantIdx ? "is-active" : ""}" type="button" data-select-variant="${idx}">
                      ${esc(v.label)}
                    </button>
                  `
                    )
                    .join("")}
                </div>
              </div>

              <div class="shop-actions-row">
                <button class="fav-btn ${state.favorites.shops.includes(activeProduct.id) ? "is-fav" : ""}" type="button" data-fav-shop="${esc(activeProduct.id)}">
                  ${state.favorites.shops.includes(activeProduct.id) ? "★ В избранном" : "☆ В избранное"}
                </button>
                <div class="shop-alert-wrap">
                  <button class="fav-btn bell-btn ${state.wishlist.some((w) => w.productId === activeProduct.id) ? "has-alert" : ""}" type="button" data-open-alert-menu="detail:${esc(activeProduct.id)}" data-alert-product="${esc(activeProduct.id)}" data-alert-variant="${esc(activeVariant.label)}" data-alert-best="${Number.isFinite(bestInStockPrice) ? bestInStockPrice : ""}">
                    ${iconBell()}
                    <span>${state.wishlist.some((w) => w.productId === activeProduct.id) ? "В желаемом ✓" : "В желаемое"}</span>
                  </button>
                </div>
              </div>

              ${
                similarProducts.length > 0
                  ? `<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding-top:4px; border-top:1px solid var(--border-subtle);">
                      <span style="font-size:12px; color:var(--text-muted);">Аналоги:</span>
                      ${similarProducts
                        .map(
                          (sp) =>
                            `<button class="btn btn-sm" type="button" data-select-product="${esc(sp.id)}">${esc(sp.name)}</button>`
                        )
                        .join("")}
                    </div>`
                  : ""
              }
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Магазин</th>
                  <th>Наличие</th>
                  <th>Цена</th>
                  <th>Динамика</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                ${!totalOffersCount ? '<tr><td colspan="5">Нет актуальных предложений для этой версии.</td></tr>' : ""}
                ${activeVariant.offers
                  .map((o) => {
                    const isBest = o.inStock && o.price === bestInStockPrice;
                    const dropPct = o.oldPrice && o.oldPrice > o.price ? Math.round(((o.oldPrice - o.price) / o.oldPrice) * 100) : 0;
                    return `
                    <tr class="${isBest ? "offer-best" : ""}">
                      <td>
                        <strong>${esc(o.store)}</strong>
                        ${isBest ? `<span class="pill pill-ok" style="margin-left:6px;">Лучшая цена</span>` : ""}
                      </td>
                      <td>
                        ${o.inStock === true ? '<span class="pill pill-ok">В наличии</span>'
                          : o.inStock === false ? '<span class="pill pill-bad">Нет в наличии</span>'
                          : '<span class="pill pill-neutral">Уточнить в магазине</span>'}
                        ${o.inStock != null && o.lastAttemptedAt && o.stockCheckedAt !== o.lastAttemptedAt ? '<small style="display:block;color:var(--text-muted);">Наличие с прошлой сверки</small>' : ""}
                      </td>
                      <td class="price-num" style="font-weight:700;">
                        ${o.oldPrice ? `<span class="old-price">${formatPrice(o.oldPrice)}</span>` : ""}
                        ${Number.isFinite(o.price) ? formatPrice(o.price) : "По запросу"}
                        ${Number.isFinite(o.price) && o.lastAttemptedAt && o.priceCheckedAt !== o.lastAttemptedAt ? '<small style="display:block;color:var(--text-muted);">Цена с прошлой сверки</small>' : ""}
                      </td>
                      <td>
                        ${dropPct > 0 ? `<span class="pill pill-ok mono">−${dropPct}%</span>` : `<span style="color:var(--text-muted);">—</span>`}
                      </td>
                      <td style="text-align:right;">
                        <a class="btn btn-sm" href="${esc(o.url)}" target="_blank" rel="noopener noreferrer">В магазин ↗</a>
                      </td>
                    </tr>
                  `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>

          <div class="modal-section">
            <h3>Отзывы покупателей (${activeProduct.reviews.length})</h3>
            ${
              activeProduct.reviews.length === 0
                ? `<p style="color:var(--text-muted); font-size:13px; margin:0 0 10px;">Отзывов пока нет — поделитесь опытом использования.</p>`
                : activeProduct.reviews
                    .map((rv) => {
                      const rk = `shop:${activeProduct.id}:${rv.id}`;
                      const rLiked = state.likedReviewKeys.includes(rk);
                      return `
                      <div class="comment-box">
                        <div class="comment-head">
                          ${renderAuthorInline(rv.author)}
                          <div style="display:flex; align-items:center; gap:8px;">
                            ${renderStars(rv.rating)}
                            <span class="mono">${esc(rv.time)}</span>
                          </div>
                        </div>
                        ${rv.text ? `<div style="font-size:13.5px; margin:6px 0;">${esc(rv.text)}</div>` : ""}
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; ${rv.text ? "" : "margin-top:6px;"}">
                          <button class="action-stat-btn ${rLiked ? "is-liked" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-like-review="${esc(rk)}">
                            ${iconHeart(rLiked)}
                            <span>${rv.likes || 0}</span>
                          </button>
                          ${renderReportBtn(`review:${rk}`, rv.author)}
                        </div>
                      </div>
                    `;
                    })
                    .join("")
            }

            <form id="shopReviewForm" class="form-stack" data-product-id="${esc(activeProduct.id)}" style="margin-top:12px;">
              <div class="form-grid">
                <div class="field">
                  <label for="shopReviewRating">Оценка</label>
                  <select id="shopReviewRating">
                    <option value="5">5 — Отлично</option>
                    <option value="4">4 — Хорошо</option>
                    <option value="3">3 — Нормально</option>
                    <option value="2">2 — Слабо</option>
                    <option value="1">1 — Плохо</option>
                  </select>
                </div>
                <div class="field">
                  <label for="shopReviewText">Описание отзыва (необязательно)</label>
                  <input id="shopReviewText" type="text" placeholder="Как по размеру и защите? (необязательно)">
                </div>
              </div>
              <div>
                <button class="btn btn-primary btn-sm" type="submit">Оставить отзыв</button>
              </div>
            </form>
          </div>
        </div>
      `;
    }

    const catSectionsHtml = (DATA.shopCategories || [])
      .map((cat) => {
        const items = filteredProducts.filter((p) => p.category === cat.id);
        if (items.length === 0) return "";
        const limit = state.shopVisibleCounts.get(`${cat.id}:${activeSubcat}`) || SHOP_PAGE_SIZE;
        return `
          <section class="shop-cat-section" data-shop-section="${esc(cat.id)}">
            <div class="shop-cat-head">
              <h2>${esc(cat.label)}</h2>
              <span class="pill pill-neutral mono">${items.length}</span>
            </div>
            <div class="shop-cat-grid">
              ${items.slice(0, limit)
                .map((p) => {
                  const minPrice = getProductMinInStock(p);
                  const offers = p.variants.flatMap((variant) => variant.offers);
                  const hasUnclearPrice = offers.some((offer) => offer.inStock == null || (offer.inStock && !Number.isFinite(offer.price)));
                  const sellers = [...new Set(offers.map((offer) => offer.store))];
                  const isFav = state.favorites.shops.includes(p.id);
                  const inWishlist = state.wishlist.some((w) => w.productId === p.id);
                  const firstVariantLabel = p.variants[0] ? p.variants[0].label : "";
                  const cardAlertKey = `card:${p.id}`;
                  const hasDiscount = p.variants.some((v) => v.offers.some((o) => o.inStock && o.oldPrice && o.oldPrice > o.price));
                  return `
                  <article class="shop-item-card" data-select-product="${esc(p.id)}" role="button" tabindex="0">
                    <div class="shop-photo-frame">
                      ${renderProductPhotoHtml(p, 0, "side")}
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
                      <span style="font-size:11px; color:var(--text-muted); font-weight:700; text-transform:uppercase;">${esc(p.brand)}</span>
                      ${p.reviewsCount ? renderStars(p.rating, p.reviewsCount) : ""}
                    </div>
                    <div style="font-weight:800; font-size:14.5px; line-height:1.3;">${esc(p.name)}</div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:auto;">
                      <span class="price-num" style="font-size:15px; font-weight:800; color:${minPrice ? "var(--ok)" : "var(--text-secondary)"};">
                        ${minPrice ? `от ${formatPrice(minPrice)}` : hasUnclearPrice ? "Уточнить у продавца" : "Нет в наличии"}
                      </span>
                      ${hasDiscount ? `<span class="pill pill-ok mono">Скидка</span>` : `<span class="pill pill-neutral mono">${sellers.length === 1 ? esc(sellers[0]) : p.variants.length + " вар."}</span>`}
                    </div>
                    <div class="product-pick-actions">
                      <button class="fav-btn ${isFav ? "is-fav" : ""}" style="height:28px; padding:0 8px; font-size:11px;" type="button" data-fav-shop="${esc(p.id)}">
                        ${isFav ? "★ Избранное" : "☆ Избранное"}
                      </button>
                      <div class="shop-alert-wrap" style="margin-left:auto;">
                        <button class="fav-btn bell-btn ${inWishlist ? "has-alert" : ""}" style="height:28px; padding:0 8px; font-size:11px;" type="button" data-open-alert-menu="${esc(cardAlertKey)}" data-alert-product="${esc(p.id)}" data-alert-variant="${esc(firstVariantLabel)}" data-alert-best="${minPrice || ""}">
                          ${iconBell()}
                          <span>${inWishlist ? "В желаемом ✓" : "В желаемое"}</span>
                        </button>
                      </div>
                    </div>
                  </article>
                `;
                })
                .join("")}
            </div>
            ${items.length > limit ? `<button class="btn btn-sm shop-more-btn" type="button" data-shop-show-more="${esc(cat.id)}">Показать ещё ${Math.min(SHOP_PAGE_SIZE, items.length - limit)}</button>` : ""}
          </section>
        `;
      })
      .join("");

    return `
      <div class="section-head">
        <div>
          <h1>Мотомагазины — сравнение цен</h1>
          <p class="section-sub">${shopMonitor
            ? `Автопроверка ${shopMonitorDate.format(new Date(shopMonitor.checkedAt))} МСК · Из ${shopMonitor.total} проверенных предложений цены подтверждены у ${shopMonitor.prices}, наличие у ${shopMonitor.stocks}`
            : verifiedCatalog ? `Цены и наличие сверены с витринами магазинов ${new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" }).format(new Date(verifiedCatalog.checkedOn + "T00:00:00Z"))}` : "Сравнение цен по размерам, список желаемого и отзывы покупателей."}</p>
        </div>
        <div class="chips-row" style="margin-bottom:0;">
          <button class="chip ${state.shopsMode === "catalog" ? "is-active" : ""}" type="button" data-shop-mode="catalog">Каталог (${shopCatalogProducts.length})</button>
          <button class="chip ${state.shopsMode === "wishlist" ? "is-active" : ""}" type="button" data-shop-mode="wishlist">Список желаемого (${state.wishlist.length})</button>
        </div>
      </div>

      ${
        state.shopsMode === "wishlist"
          ? renderShopsWishlistSubView()
          : `
      <div class="chips-row">
        ${categories
          .map(
            (c) => `
          <button class="chip ${state.shopsFilter.category === c.id ? "is-active" : ""}" type="button" data-shop-cat="${esc(c.id)}">
            ${esc(c.label)}
          </button>
        `
          )
          .join("")}
      </div>

      ${
        subcats.length > 0 && !activeProduct
          ? `
      <div class="subcat-chips-row" role="tablist" aria-label="Подразделы категории">
        <button class="subcat-chip ${activeSubcat === "all" ? "is-active" : ""}" type="button" data-shop-subcat="all">
          Все<span class="subcat-chip-count">(${categoryProducts.length})</span>
        </button>
        ${subcats
          .map((sc) => {
            const cnt = categoryProducts.filter((p) => p.subcategory === sc.id).length;
            return `
          <button class="subcat-chip ${activeSubcat === sc.id ? "is-active" : ""}" type="button" data-shop-subcat="${esc(sc.id)}">
            ${esc(sc.label)}${cnt > 0 ? `<span class="subcat-chip-count">(${cnt})</span>` : ""}
          </button>
        `;
          })
          .join("")}
      </div>
      `
          : ""
      }

      ${
        activeProduct
          ? detailHtml
          : filteredProducts.length === 0
          ? activeSubcat !== "all" && subcats.length > 0
            ? `
            <div class="empty-state">
              <h3>В подразделе пока нет позиций в наличии</h3>
              <p>Подберите товар в соседнем подразделе или откройте всю категорию «${esc((DATA.shopCategories.find((c) => c.id === activeCat) || {}).label || "")}».</p>
              <button class="btn btn-primary" type="button" data-shop-subcat="all">Показать всю категорию</button>
            </div>
            `
            : renderEmptyState("Товары не найдены", "Сбросьте категорию, чтобы увидеть каталог магазинов.")
          : `<div class="shop-category-blocks">${catSectionsHtml}</div>`
      }
      `
      }
    `;
  }

  // View 5: Events & Locals (Live Races + MSK/MO Locals)
  function renderRaceCard(ev) {
    const isFav = state.favorites.events.includes(ev.id);
    const isExpanded = state.expandedEventId === ev.id;
    const reviewsOpen = state.openEventReviewsIds.includes(ev.id);
    const hasPoster = Boolean(ev.poster);
    const regStatusClass =
      ev.registrationStatus === "open"
        ? "is-open"
        : ev.registrationStatus === "closed"
        ? "is-closed"
        : ev.registrationStatus === "finished"
        ? "is-finished"
        : "is-announced";
    const visibleClasses = isExpanded ? ev.classes : ev.classes.slice(0, 6);
    const hiddenClassesCount = isExpanded ? 0 : Math.max(0, ev.classes.length - visibleClasses.length);
    const competitorsText =
      ev.competitorsCount != null
        ? ev.maxCompetitors
          ? `${ev.competitorsCount} / ${ev.maxCompetitors}`
          : String(ev.competitorsCount)
        : "";
    const ctaLabel = ev.registrationStatus === "open" ? "Регистрация ↗" : "Страница гонки ↗";
    const yandexMapUrl = ev.coords
      ? `https://yandex.ru/maps/?pt=${encodeURIComponent(`${ev.coords.lng},${ev.coords.lat}`)}&z=13&l=map`
      : "";

    return `
      <article class="race-card ${isExpanded ? "is-expanded" : ""} ${hasPoster ? "" : "is-no-poster"} ${ev.isPast ? "is-past" : ""}" data-event-id="${esc(ev.id)}">
        <div class="race-card-main">
          <div class="race-date-rail ${regStatusClass}">
            <strong class="mono">${esc(ev.day)}</strong>
            <span class="mono">${esc(ev.month)}</span>
            ${ev.year ? `<small class="mono">${esc(ev.year)}</small>` : ""}
          </div>

          <div class="race-body">
            <div class="race-top-meta">
              <span class="race-status-badge ${regStatusClass}">${esc(ev.registrationLabel)}</span>
              ${ev.isMskMo ? `<span class="pill pill-accent">МСК/МО</span>` : ""}
              <span class="race-source-tag mono">${esc(ev.sourceLabel)}</span>
              ${ev.discipline ? `<span class="race-discipline">· ${esc(ev.discipline)}</span>` : ""}
            </div>

            <h3 class="race-title">
              <button class="race-title-btn" type="button" data-toggle-event-expand="${esc(ev.id)}" aria-expanded="${isExpanded}">
                ${esc(ev.title)}
              </button>
            </h3>

            <div class="race-location">
              ${uiIcon("pin")}
              <span>${esc(ev.locationText)}</span>
            </div>

            ${
              visibleClasses.length > 0
                ? `<div class="race-classes" aria-label="Классы участников">
                    ${visibleClasses.map((cls) => `<span class="race-class-tag">${esc(cls)}</span>`).join("")}
                    ${hiddenClassesCount > 0 ? `<span class="race-class-tag is-more mono">+${hiddenClassesCount}</span>` : ""}
                  </div>`
                : ""
            }

            ${
              ev.feeText || competitorsText || ev.reviewsCount > 0
                ? `<div class="race-facts mono">
                    ${ev.feeText ? `<span>Взнос: <strong>${esc(ev.feeText)}</strong></span>` : ""}
                    ${competitorsText ? `<span>Участников: <strong>${esc(competitorsText)}</strong></span>` : ""}
                    ${ev.reviewsCount > 0 && ev.rating ? `<span>${renderStars(ev.rating, ev.reviewsCount)}</span>` : ""}
                  </div>`
                : ""
            }

            <div class="race-actions">
              ${
                ev.url
                  ? `<a class="btn btn-primary btn-sm race-cta-link" href="${esc(ev.url)}" target="_blank" rel="noopener noreferrer">${esc(ctaLabel)}</a>`
                  : ""
              }
              <button class="btn btn-sm" type="button" data-toggle-event-expand="${esc(ev.id)}" aria-expanded="${isExpanded}">
                ${isExpanded ? "Свернуть ↑" : "Подробнее"}
              </button>
              <button class="btn btn-sm ${reviewsOpen ? "is-active-soft" : ""}" type="button" data-toggle-event-reviews="${esc(ev.id)}" aria-expanded="${reviewsOpen}">
                Отзывы${ev.reviews.length ? ` (${ev.reviews.length})` : ""}
              </button>
              <button class="fav-btn race-fav-btn ${isFav ? "is-fav" : ""}" type="button" data-fav-event="${esc(ev.id)}" aria-pressed="${isFav}">
                ${isFav ? "★ В избранном" : "☆ В избранное"}
              </button>
            </div>
          </div>

          ${
            hasPoster
              ? `<div class="race-poster-wrap">
                  <img class="race-poster-img" src="${esc(ev.poster)}" alt="${esc(ev.title)}" loading="lazy" decoding="async" data-fallback-race-poster="${esc(ev.id)}" data-lightbox-src="${esc(ev.poster)}" data-lightbox-caption="${esc(ev.title)}">
                </div>`
              : ""
          }
        </div>

        ${
          isExpanded
            ? `
          <div class="race-details">
            ${ev.summary ? `<p class="race-summary">${esc(ev.summary)}</p>` : ""}
            <dl class="race-meta-dl">
              <div class="race-meta-item">
                <dt>Дата</dt>
                <dd class="mono">${esc(ev.dateRangeText || `${ev.day} ${ev.month}`)}</dd>
              </div>
              <div class="race-meta-item">
                <dt>Локация</dt>
                <dd>${esc(ev.locationText)}</dd>
              </div>
              ${
                ev.coords
                  ? `<div class="race-meta-item">
                      <dt>Координаты</dt>
                      <dd class="mono">
                        <a href="${esc(yandexMapUrl)}" target="_blank" rel="noopener noreferrer">
                          ${ev.coords.lat.toFixed(5)}, ${ev.coords.lng.toFixed(5)} ↗
                        </a>
                      </dd>
                    </div>`
                  : ""
              }
              ${
                ev.feeText
                  ? `<div class="race-meta-item">
                      <dt>Стартовый взнос</dt>
                      <dd class="mono">${esc(ev.feeText)}</dd>
                    </div>`
                  : ""
              }
              ${
                competitorsText
                  ? `<div class="race-meta-item">
                      <dt>Заявились</dt>
                      <dd class="mono">${esc(competitorsText)}</dd>
                    </div>`
                  : ""
              }
              ${
                ev.details && ev.details.route
                  ? `<div class="race-meta-item">
                      <dt>Маршрут</dt>
                      <dd>${esc(ev.details.route)}</dd>
                    </div>`
                  : ""
              }
              ${
                ev.details && ev.details.requirements
                  ? `<div class="race-meta-item">
                      <dt>Требования</dt>
                      <dd>${esc(ev.details.requirements)}</dd>
                    </div>`
                  : ""
              }
              ${
                ev.details && ev.details.schedule
                  ? `<div class="race-meta-item">
                      <dt>Тайминг</dt>
                      <dd>${esc(ev.details.schedule)}</dd>
                    </div>`
                  : ""
              }
            </dl>

            <div class="race-links-row">
              ${
                ev.url
                  ? `<a class="source-link" href="${esc(ev.url)}" target="_blank" rel="noopener noreferrer">Оригинал (${esc(ev.sourceLabel)}) ↗</a>`
                  : ""
              }
              ${ev.extraUrls
                .map(
                  (link) =>
                    `<a class="source-link" href="${esc(link.url)}" target="_blank" rel="noopener noreferrer">${esc(link.label)} ↗</a>`
                )
                .join("")}
            </div>
          </div>
        `
            : ""
        }

        ${
          reviewsOpen
            ? `
          <div class="event-reviews-box">
            ${
              ev.reviews.length === 0
                ? `<p style="color:var(--text-muted); font-size:12.5px; margin:0 0 10px;">Отзывов участников пока нет — оставьте первый.</p>`
                : ev.reviews
                    .map((rv) => {
                      const rk = `event:${ev.id}:${rv.id}`;
                      const rLiked = state.likedReviewKeys.includes(rk);
                      return `
                      <div class="comment-box">
                        <div class="comment-head">
                          ${renderAuthorInline(rv.author)}
                          <div style="display:flex; align-items:center; gap:8px;">
                            ${renderStars(rv.rating)}
                            <span class="mono">${esc(rv.time)}</span>
                          </div>
                        </div>
                        ${rv.text ? `<div style="font-size:13px; margin:6px 0;">${esc(rv.text)}</div>` : ""}
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; ${rv.text ? "" : "margin-top:6px;"}">
                          <button class="action-stat-btn ${rLiked ? "is-liked" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-like-review="${esc(rk)}">
                            ${iconHeart(rLiked)}
                            <span>${rv.likes || 0}</span>
                          </button>
                          ${renderReportBtn(`review:${rk}`, rv.author)}
                        </div>
                      </div>
                    `;
                    })
                    .join("")
            }
            <form class="event-review-form form-stack" data-event-id="${esc(ev.id)}" style="margin-top:8px;">
              <div class="form-grid">
                <div class="field">
                  <label>Рейтинг</label>
                  <select class="event-review-rating">
                    <option value="5">5 — Топ выезд</option>
                    <option value="4">4 — Хорошо</option>
                    <option value="3">3 — Нормально</option>
                    <option value="2">2 — Были накладки</option>
                    <option value="1">1 — Плохо</option>
                  </select>
                </div>
                <div class="field">
                  <label>Описание (необязательно)</label>
                  <input class="event-review-text" type="text" placeholder="Как трек, организация и компания? (необязательно)">
                </div>
              </div>
              <div>
                <button class="btn btn-primary btn-sm" type="submit">Добавить отзыв</button>
              </div>
            </form>
          </div>
        `
            : ""
        }
      </article>
    `;
  }

  function renderRacesTabPanel() {
    const f = state.eventsFilter;
    const regions = [
      { id: "all", label: "Все регионы" },
      { id: "msk_mo", label: "МСК и МО" }
    ];
    const statuses = [
      { id: "upcoming", label: "Предстоящие" },
      { id: "open", label: "Регистрация открыта" },
      { id: "all", label: "Все" },
      { id: "past", label: "Прошедшие" }
    ];
    const sources = [
      { id: "all", label: "Все" },
      { id: "enduro-club", label: "Enduro Club" },
      { id: "marshalone", label: "MarshalOne" },
      { id: "tg-raceenduro", label: "TG" }
    ];

    const queryCombined = (f.query || state.searchQuery || "").trim();
    const filteredRaces = DATA.events.filter((ev) => {
      if (f.region === "msk_mo" && !ev.isMskMo) return false;
      if (f.status === "upcoming" && ev.isPast) return false;
      if (f.status === "open" && (ev.isPast || ev.registrationStatus !== "open")) return false;
      if (f.status === "past" && !ev.isPast) return false;
      if (f.source !== "all" && ev.source !== f.source) return false;
      return matchesQuery(
        [ev.title, ev.city, ev.region, ev.locationText, ev.sourceLabel, ev.discipline, ev.summary, ...(ev.classes || [])],
        queryCombined
      );
    });

    const hasNonDefaultFilters =
      f.region !== "all" || f.status !== getDefaultRaceStatus() || f.source !== "all" || Boolean(f.query);

    return `
      <div id="panel-events-races" class="events-tabpanel" role="tabpanel" aria-labelledby="tab-events-races">
        <div class="events-filter-bar" aria-label="Фильтры анонсов гонок">
          <div class="events-filter-group">
            <span class="events-filter-label">Регион</span>
            <div class="events-filter-chips">
              ${regions
                .map(
                  (r) =>
                    `<button class="chip chip-compact ${f.region === r.id ? "is-active" : ""}" type="button" data-race-region="${esc(r.id)}" aria-pressed="${f.region === r.id}">${esc(r.label)}</button>`
                )
                .join("")}
            </div>
          </div>

          <div class="events-filter-group">
            <span class="events-filter-label">Статус</span>
            <div class="events-filter-chips">
              ${statuses
                .map(
                  (s) =>
                    `<button class="chip chip-compact ${f.status === s.id ? "is-active" : ""}" type="button" data-race-status="${esc(s.id)}" aria-pressed="${f.status === s.id}">${esc(s.label)}</button>`
                )
                .join("")}
            </div>
          </div>

          <div class="events-filter-group">
            <span class="events-filter-label">Источник</span>
            <div class="events-filter-chips">
              ${sources
                .map(
                  (src) =>
                    `<button class="chip chip-compact ${f.source === src.id ? "is-active" : ""}" type="button" data-race-source="${esc(src.id)}" aria-pressed="${f.source === src.id}">${esc(src.label)}</button>`
                )
                .join("")}
            </div>
          </div>

          <div class="events-filter-search-wrap">
            <label class="sr-only" for="racesInlineSearch">Поиск гонок по названию, городу или классу</label>
            <input id="racesInlineSearch" class="events-inline-search" type="search" data-races-search="1" placeholder="Поиск: гонка, город, класс…" value="${esc(f.query)}" autocomplete="off">
            ${f.query ? `<button class="events-search-clear" type="button" data-clear-races-search="1" aria-label="Очистить поиск">✕</button>` : ""}
          </div>
        </div>

        <div class="events-results-bar">
          <span class="mono" role="status">Показано ${filteredRaces.length} из ${DATA.events.length}</span>
          ${hasNonDefaultFilters ? `<button class="link-btn" type="button" data-action="reset-races-filters">Сбросить фильтры</button>` : ""}
        </div>

        ${
          filteredRaces.length === 0
            ? `
          <div class="empty-state">
            <p style="margin:0 0 6px; font-weight:700; font-size:16px;">Подходящих гонок нет</p>
            <p style="margin:0 0 14px; color:var(--text-secondary); font-size:13px;">Измените регион, статус, источник или сбросьте фильтры, чтобы увидеть весь календарь.</p>
            <button class="btn btn-primary" type="button" data-action="reset-races-filters">Сбросить фильтры</button>
          </div>
        `
            : `<div class="races-list">${filteredRaces.map(renderRaceCard).join("")}</div>`
        }
      </div>
    `;
  }

  function renderLocalsTabPanel() {
    const lf = state.localsFilter;
    const dirAll = localsState.directory;
    const feedAll = localsState.feed;
    const queryCombined = (lf.query || state.searchQuery || "").trim();

    const catCounts = {
      all: dirAll.length,
      community: dirAll.filter((d) => d.category === "community").length,
      spot: dirAll.filter((d) => d.category === "spot").length,
      organizer: dirAll.filter((d) => d.category === "organizer").length
    };
    const categories = [
      { id: "all", label: `Все (${catCounts.all})` },
      { id: "community", label: `Чаты и комьюнити (${catCounts.community})` },
      { id: "spot", label: `Споты и прокаты (${catCounts.spot})` },
      { id: "organizer", label: `Орги и календари (${catCounts.organizer})` }
    ];
    const platforms = [
      { id: "all", label: "Все" },
      { id: "telegram", label: "Telegram" },
      { id: "vk", label: "VK" },
      { id: "web", label: "Сайт" }
    ];

    const filteredDir = dirAll.filter((item) => {
      if (lf.category !== "all" && item.category !== lf.category) return false;
      if (lf.platform !== "all" && item.platform !== lf.platform) return false;
      return matchesQuery([item.name, item.area, item.description, item.platformLabel, item.categoryLabel, ...(item.tags || [])], queryCombined);
    });

    const filteredFeed = feedAll.filter((post) =>
      matchesQuery([post.title, post.summary, post.area, post.sourceLabel], queryCombined)
    );
    const hasLocalFilters = lf.category !== "all" || lf.platform !== "all" || Boolean(lf.query);

    return `
      <div id="panel-events-locals" class="events-tabpanel" role="tabpanel" aria-labelledby="tab-events-locals">
        <section class="locals-section" aria-labelledby="localsFeedHeading">
          <div class="locals-section-head">
            <h2 id="localsFeedHeading" class="locals-section-title">Свежие локальные движухи</h2>
            <span class="locals-section-note mono">@vseenduro и локальные анонсы МО · ${filteredFeed.length}</span>
          </div>

          ${
            filteredFeed.length === 0
              ? `<div class="locals-feed-empty">
                  <span>${
                    feedAll.length === 0
                      ? "Свежие посты из локальных каналов подтянутся при следующем обновлении — ниже полный каталог проверенных чатов и спотов МСК/МО."
                      : "По текущему запросу свежих локальных постов нет."
                  }</span>
                </div>`
              : `<div class="locals-feed-grid">
                  ${filteredFeed
                    .slice(0, 16)
                    .map(
                      (post) => `
                    <article class="local-feed-item">
                      <div class="local-feed-meta">
                        <span class="pill pill-accent">${esc(post.sourceLabel)}</span>
                        ${post.area ? `<span class="pill pill-neutral">${esc(post.area)}</span>` : ""}
                        ${post.publishedText ? `<span class="local-feed-time mono">${esc(post.publishedText)}</span>` : ""}
                      </div>
                      <div class="local-feed-body">
                        <div class="local-feed-copy">
                          <h3 class="local-feed-title">${esc(post.title)}</h3>
                          ${
                            post.summary && post.summary.toLowerCase() !== post.title.toLowerCase()
                              ? `<p class="local-feed-summary">${esc(post.summary)}</p>`
                              : ""
                          }
                        </div>
                        ${
                          post.image
                            ? `<div class="local-feed-thumb">
                                <img src="${esc(post.image)}" alt="" loading="lazy" decoding="async" data-fallback-local-img="1" data-lightbox-src="${esc(post.image)}" data-lightbox-caption="${esc(post.title)}">
                              </div>`
                            : ""
                        }
                      </div>
                      <div class="local-feed-foot">
                        <a class="link-btn" href="${esc(post.url)}" target="_blank" rel="noopener noreferrer">Открыть оригинал ↗</a>
                      </div>
                    </article>
                  `
                    )
                    .join("")}
                </div>`
          }
        </section>

        <section class="locals-section" aria-labelledby="localsDirHeading">
          <div class="locals-section-head">
            <h2 id="localsDirHeading" class="locals-section-title">Каталог локалок, чатов и спотов МСК/МО</h2>
            <span class="locals-section-note mono">Показано ${filteredDir.length} из ${dirAll.length}</span>
          </div>

          <div class="events-filter-bar" aria-label="Фильтры каталога локалок">
            <div class="events-filter-group">
              <span class="events-filter-label">Категория</span>
              <div class="events-filter-chips">
                ${categories
                  .map(
                    (cat) =>
                      `<button class="chip chip-compact ${lf.category === cat.id ? "is-active" : ""}" type="button" data-local-cat="${esc(cat.id)}" aria-pressed="${lf.category === cat.id}">${esc(cat.label)}</button>`
                  )
                  .join("")}
              </div>
            </div>

            <div class="events-filter-group">
              <span class="events-filter-label">Платформа</span>
              <div class="events-filter-chips">
                ${platforms
                  .map(
                    (pl) =>
                      `<button class="chip chip-compact ${lf.platform === pl.id ? "is-active" : ""}" type="button" data-local-platform="${esc(pl.id)}" aria-pressed="${lf.platform === pl.id}">${esc(pl.label)}</button>`
                  )
                  .join("")}
              </div>
            </div>

            <div class="events-filter-search-wrap">
              <label class="sr-only" for="localsInlineSearch">Поиск по каталогу локалок МСК и МО</label>
              <input id="localsInlineSearch" class="events-inline-search" type="search" data-locals-search="1" placeholder="Поиск: район, спот, чат, тег…" value="${esc(lf.query)}" autocomplete="off">
              ${lf.query ? `<button class="events-search-clear" type="button" data-clear-locals-search="1" aria-label="Очистить поиск">✕</button>` : ""}
            </div>
          </div>

          ${
            hasLocalFilters
              ? `<div class="events-results-bar">
                  <span class="mono" role="status">Найдено записей: ${filteredDir.length}</span>
                  <button class="link-btn" type="button" data-action="reset-locals-filters">Сбросить фильтры</button>
                </div>`
              : ""
          }

          ${
            filteredDir.length === 0
              ? `
            <div class="empty-state">
              <p style="margin:0 0 6px; font-weight:700; font-size:16px;">Ничего не найдено в каталоге локалок</p>
              <p style="margin:0 0 14px; color:var(--text-secondary); font-size:13px;">Сбросьте категорию, платформу или поисковый запрос.</p>
              <button class="btn btn-primary" type="button" data-action="reset-locals-filters">Сбросить фильтры</button>
            </div>
          `
              : `<div class="locals-dir-list">
                  ${filteredDir
                    .map((item) => {
                      const platformClass =
                        item.platform === "telegram" ? "pill-accent" : item.platform === "vk" ? "pill-ok" : "pill-neutral";
                      return `
                    <article class="local-dir-row">
                      <div class="local-dir-main">
                        <div class="local-dir-head">
                          <h3 class="local-dir-name">${esc(item.name)}</h3>
                          <span class="pill ${platformClass}">${esc(item.platformLabel)}</span>
                          <span class="local-dir-cat">${esc(item.categoryLabel)}</span>
                        </div>
                        <div class="local-dir-area">
                          ${uiIcon("pin")}
                          <span>${esc(item.area)}</span>
                        </div>
                        ${item.description ? `<p class="local-dir-desc">${esc(item.description)}</p>` : ""}
                        ${
                          item.tags.length > 0
                            ? `<div class="local-dir-tags">${item.tags.map((t) => `<span class="race-class-tag">${esc(t)}</span>`).join("")}</div>`
                            : ""
                        }
                      </div>
                      <div class="local-dir-action">
                        <a class="btn btn-sm" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Открыть ↗</a>
                        ${
                          item.extraUrls && item.extraUrls.length > 0
                            ? `<div class="local-dir-extras">
                                ${item.extraUrls
                                  .map(
                                    (ex) =>
                                      `<a class="link-btn" href="${esc(ex.url)}" target="_blank" rel="noopener noreferrer">${esc(ex.label)} ↗</a>`
                                  )
                                  .join("")}
                              </div>`
                            : ""
                        }
                      </div>
                    </article>
                  `;
                    })
                    .join("")}
                </div>`
          }
        </section>
      </div>
    `;
  }

  function renderEventsView() {
    const upcomingCount = DATA.events.filter((ev) => !ev.isPast).length;
    const racesCount = upcomingCount > 0 ? upcomingCount : DATA.events.length;
    const localsCount = localsState.directory.length + localsState.feed.length;
    const isRaces = state.eventsTab !== "locals";

    return `
      <div class="section-head events-head">
        <div>
          <h1>Прохваты и турниры</h1>
          <p class="section-sub">Актуальные анонсы гонок по РФ и живые локалки, чаты и споты Москвы и Подмосковья.</p>
        </div>
        <div class="events-head-meta">
          <span class="events-freshness mono" role="status">${esc(getRacesFreshnessText())}</span>
          <button class="btn btn-sm events-refresh-btn" type="button" data-refresh-races="1" ${state.racesRefreshing ? 'disabled aria-busy="true"' : ""}>
            ${state.racesRefreshing ? "Обновляем…" : "↻ Обновить"}
          </button>
        </div>
      </div>

      <div class="events-tablist" role="tablist" aria-label="Разделы прохватов и локалок">
        <button
          id="tab-events-races"
          class="events-tab-btn ${isRaces ? "is-active" : ""}"
          type="button"
          role="tab"
          aria-selected="${isRaces}"
          aria-controls="panel-events-races"
          tabindex="${isRaces ? "0" : "-1"}"
          data-events-tab="races"
        >
          <span>Анонсы гонок</span>
          <span class="events-tab-count mono">${racesCount}</span>
        </button>
        <button
          id="tab-events-locals"
          class="events-tab-btn ${!isRaces ? "is-active" : ""}"
          type="button"
          role="tab"
          aria-selected="${!isRaces}"
          aria-controls="panel-events-locals"
          tabindex="${!isRaces ? "0" : "-1"}"
          data-events-tab="locals"
        >
          <span>Локалки МСК и МО</span>
          <span class="events-tab-count mono">${localsCount}</span>
        </button>
      </div>

      ${isRaces ? renderRacesTabPanel() : renderLocalsTabPanel()}
    `;
  }

  // View 6: Forum (Twitter / X style)
  function formatForumText(text) {
    const escaped = esc(text);
    return escaped
      .replace(/(#[A-Za-zА-Яа-я0-9_]+)/g, (tag) => `<button class="forum-tag-link" type="button" data-forum-filter="${tag}">${tag}</button>`)
      .replace(/(@[A-Za-zА-Яа-я0-9_.-]+)/g, (mention) => {
        const nick = mention.slice(1);
        return `<button class="forum-mention-link" type="button" data-open-profile="${nick}">${mention}</button>`;
      });
  }

  function renderForumView() {
    const tabs = [
      { id: "all", label: "Все" },
      { id: "popular", label: "Популярное" },
      ...FORUM_TAGS.map((t) => ({ id: t, label: t }))
    ];

    let posts = DATA.forumPosts.slice();
    if (state.forumFilter === "popular") {
      posts.sort((a, b) => b.likes - a.likes);
    } else if (state.forumFilter !== "all") {
      posts = posts.filter((p) => p.tag === state.forumFilter || p.text.toLowerCase().includes(state.forumFilter.toLowerCase()));
    }

    posts = posts.filter((p) =>
      matchesQuery([p.author, p.handle, p.tag, p.text, ...(p.replies || []).map((r) => r.text)], state.searchQuery)
    );

    const user = getCurrentUser();

    return `
      <div class="section-head">
        <div>
          <h1>Форум райдеров</h1>
          <p class="section-sub">Быстрые заметки из гаража, вопросы по ремонту, поиск компании и барахолка.</p>
        </div>
      </div>

      <div class="chips-row">
        ${tabs
          .map(
            (t) => `
          <button class="chip ${state.forumFilter === t.id ? "is-active" : ""}" type="button" data-forum-filter="${esc(t.id)}">
            ${esc(t.label)}
          </button>
        `
          )
          .join("")}
      </div>

      <div class="forum-layout">
        <form id="forumComposerForm" class="forum-composer">
          <div style="display:flex; gap:10px; align-items:flex-start;">
            <div class="forum-avatar" style="cursor:default;">${user ? renderAvatarInner(user) : "Г"}</div>
            <div style="flex:1; display:flex; flex-direction:column; gap:8px;">
              <textarea id="forumPostText" rows="3" placeholder="Что нового на треке или в гараже? Используйте #теги и @упоминания..." style="width:100%; padding:9px 11px; border-radius:8px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:14px;"></textarea>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <select id="forumPostTag" style="padding:6px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:12.5px;">
                    ${FORUM_TAGS.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}
                  </select>
                  <select id="forumPostMotif" style="padding:6px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:12.5px;">
                    <option value="">Без картинки</option>
                    <option value="bike">Схема байка</option>
                    <option value="gear">Экип / детали</option>
                    <option value="map">Трек / маршрут</option>
                  </select>
                </div>
                <button class="btn btn-primary btn-sm" type="submit">Опубликовать</button>
              </div>
            </div>
          </div>
        </form>

        ${
          posts.length === 0
            ? renderEmptyState("Постов по фильтру нет", "Сбросьте тег или поиск, чтобы увидеть всю ленту форума.")
            : posts
                .map((fp) => {
                  const authorProfile = getUserProfile(fp.author);
                  const isLiked = state.likedForumPostIds.includes(fp.id);
                  const threadOpen = state.openForumThreadIds.includes(fp.id);
                  const replyTarget = state.replyingForumTo.postId === fp.id ? state.replyingForumTo : null;

                  return `
                  <article class="forum-post" data-forum-id="${esc(fp.id)}">
                    <button class="forum-avatar" type="button" data-open-profile="${esc(fp.author)}" aria-label="Профиль ${esc(fp.author)}">
                      ${renderAvatarInner(authorProfile)}
                    </button>

                    <div style="min-width:0;">
                      <div class="forum-post-head">
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                          <button class="author-link" type="button" data-open-profile="${esc(fp.author)}">${esc(fp.author)}</button>
                          <span class="mono" style="font-size:11.5px; color:var(--text-muted);">${esc(fp.handle)} · ${esc(fp.time)}</span>
                          <span class="pill pill-accent">${esc(fp.tag)}</span>
                        </div>
                        ${renderReportBtn(`forum:${fp.id}`, fp.author)}
                      </div>

                      <div class="forum-post-text">${formatForumText(fp.text)}</div>

                      ${fp.motif ? `<div class="forum-media">${renderMotifSvg(fp.motif, fp.accent)}</div>` : ""}

                      <div class="news-actions-bar" style="padding:8px 0 0; border-top:1px solid var(--border-subtle);">
                        <div class="news-actions-left">
                          <button class="action-stat-btn ${threadOpen ? "is-active" : ""}" type="button" data-toggle-forum-thread="${esc(fp.id)}">
                            ${iconComment()}
                            <span>${(fp.replies || []).length}</span>
                          </button>
                          <button class="action-stat-btn ${state.repostedForumIds.includes(fp.id) ? "is-reposted" : ""}" type="button" data-repost-forum="${esc(fp.id)}">
                            ${iconRepost()}
                            <span>${fp.reposts}</span>
                          </button>
                          <button class="action-stat-btn ${isLiked ? "is-liked" : ""}" type="button" data-like-forum="${esc(fp.id)}">
                            ${iconHeart(isLiked)}
                            <span>${fp.likes}</span>
                          </button>
                        </div>
                        <div class="news-views">
                          ${iconEye()}
                          <span>${fp.views}</span>
                        </div>
                      </div>

                      ${
                        threadOpen
                          ? `
                        <div class="forum-thread">
                          ${
                            (fp.replies || []).length === 0
                              ? `<p style="color:var(--text-muted); font-size:12.5px; margin:0 0 8px;">Ответов пока нет — начните ветку.</p>`
                              : (fp.replies || [])
                                  .map((r) => {
                                    const rk = `${fp.id}:${r.id}`;
                                    const rLiked = state.likedForumReplyKeys.includes(rk);
                                    return `
                                    <div class="comment-box">
                                      <div class="comment-head">
                                        ${renderAuthorInline(r.author)}
                                        <span class="mono">${esc(r.time)}</span>
                                      </div>
                                      <div style="font-size:13px; margin:6px 0;">
                                        ${r.replyTo ? `<button class="mention-tag" type="button" data-open-profile="${esc(r.replyTo)}" style="border:0; cursor:pointer;">@${esc(r.replyTo)}</button>` : ""}
                                        <span>${esc(r.text)}</span>
                                      </div>
                                      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                                        <div style="display:flex; align-items:center; gap:10px;">
                                          <button class="action-stat-btn ${rLiked ? "is-liked" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-like-forum-reply="${esc(rk)}">
                                            ${iconHeart(rLiked)}
                                            <span>${r.likes || 0}</span>
                                          </button>
                                          <button class="link-btn" type="button" data-reply-forum="${esc(fp.id)}" data-reply-author="${esc(r.author)}">Ответить</button>
                                        </div>
                                        ${renderReportBtn(`freply:${rk}`, r.author)}
                                      </div>
                                    </div>
                                  `;
                                  })
                                  .join("")
                          }

                          ${
                            replyTarget
                              ? `<div class="reply-banner"><span>Ответ для <strong>@${esc(replyTarget.author)}</strong></span><button class="link-btn" type="button" data-cancel-forum-reply="1">Отмена</button></div>`
                              : ""
                          }

                          <form class="forum-reply-form" data-forum-id="${esc(fp.id)}" style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
                            <input class="forum-reply-input" type="text" placeholder="${replyTarget ? `Ответить @${esc(replyTarget.author)}...` : `Ответить ${esc(fp.author)}...`}" style="flex:1; min-width:180px; padding:7px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:13px;" required>
                            <button class="btn btn-primary btn-sm" type="submit">Ответить</button>
                          </form>
                        </div>
                      `
                          : ""
                      }
                    </div>
                  </article>
                `;
                })
                .join("")
        }
      </div>
    `;
  }

  // View 7: Full User Profile Page (#/profile/<nick>)
  function collectUserReviews(nick) {
    const out = [];
    DATA.rentals.forEach((r) => {
      (r.reviews || []).forEach((rv) => {
        if (rv.author === nick) {
          out.push({ kind: "Прокат", title: r.name, rating: rv.rating, text: rv.text, hash: `#/rentals/${r.id}` });
        }
      });
    });
    DATA.products.forEach((p) => {
      (p.reviews || []).forEach((rv) => {
        if (rv.author === nick) {
          out.push({ kind: "Магазин", title: p.name, rating: rv.rating, text: rv.text, hash: "#/shops" });
        }
      });
    });
    DATA.events.forEach((ev) => {
      (ev.reviews || []).forEach((rv) => {
        if (rv.author === nick) {
          out.push({ kind: "Прохват", title: ev.title, rating: rv.rating, text: rv.text, hash: `#/events/${ev.id}` });
        }
      });
    });
    return out;
  }

  function renderProfileView() {
    const nick = state.viewingProfileNick || (state.session && state.session.nick) || "MotoRider_77";
    const profile = getUserProfile(nick);
    const isOwn = Boolean(state.session && state.session.nick === profile.nick);
    const priv = profile.privacy || { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true };

    if (!isOwn && priv.profilePublic === false) {
      return `
        <div class="profile-page">
          <div><button class="btn btn-sm" type="button" data-history-back="1">← Назад</button></div>
          <div class="empty-state">
            <p style="margin:0 0 6px; font-weight:800; font-size:18px;">${esc(profile.nick)}</p>
            <p style="margin:0; color:var(--text-secondary);">Пользователь ограничил доступ к своему профилю в настройках конфиденциальности.</p>
          </div>
        </div>
      `;
    }

    const userPosts = DATA.forumPosts.filter((fp) => fp.author === profile.nick);
    const userReviews = collectUserReviews(profile.nick);

    let tabBody = "";
    if (state.profileTab === "posts") {
      tabBody =
        userPosts.length === 0
          ? `<p style="color:var(--text-muted); font-size:13px;">Постов на форуме пока нет.</p>`
          : `
        <div class="garage-list">
          ${userPosts
            .map(
              (fp) => `
            <div class="garage-row" style="align-items:flex-start;">
              <div style="min-width:0;">
                <div style="display:flex; gap:6px; align-items:center; margin-bottom:4px;">
                  <span class="pill pill-accent">${esc(fp.tag)}</span>
                  <span class="mono" style="font-size:11px; color:var(--text-muted);">${esc(fp.time)}</span>
                </div>
                <div style="font-size:13.5px;">${esc(fp.text)}</div>
              </div>
              <button class="btn btn-sm" type="button" data-jump-forum="${esc(fp.id)}" style="flex-shrink:0;">К посту →</button>
            </div>
          `
            )
            .join("")}
        </div>
      `;
    } else if (state.profileTab === "reviews") {
      tabBody =
        userReviews.length === 0
          ? `<p style="color:var(--text-muted); font-size:13px;">Отзывов пока нет.</p>`
          : `
        <div class="garage-list">
          ${userReviews
            .map(
              (rv) => `
            <div class="garage-row" style="align-items:flex-start;">
              <div style="min-width:0;">
                <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
                  <span class="pill pill-neutral">${esc(rv.kind)}</span>
                  <strong>${esc(rv.title)}</strong>
                  ${renderStars(rv.rating)}
                </div>
                ${rv.text ? `<div style="font-size:13px; color:var(--text-secondary);">${esc(rv.text)}</div>` : ""}
              </div>
              <a class="btn btn-sm" href="${esc(rv.hash)}" style="flex-shrink:0;">Открыть</a>
            </div>
          `
            )
            .join("")}
        </div>
      `;
    } else {
      if (!isOwn && priv.showLiked === false) {
        tabBody = `<p style="color:var(--text-muted); font-size:13px;">Пользователь скрыл понравившиеся и избранное в настройках приватности.</p>`;
      } else if (isOwn) {
        const likedNews = DATA.news.filter((n) => state.likedNewsIds.includes(n.id));
        const vf = getValidFavorites();
        const favShops = DATA.products.filter((p) => vf.shops.includes(p.id));
        const favEvents = DATA.events.filter((e) => vf.events.includes(e.id));
        const favRentals = DATA.rentals.filter((r) => vf.rentals.includes(r.id));
        const profVisKeys = getProfileLikedVisibleKeys();
        const profVisSet = new Set(profVisKeys);
        state.profileSelectedKeys.forEach((k) => {
          if (!profVisSet.has(k)) state.profileSelectedKeys.delete(k);
        });
        const profBulkBar = renderBulkBar("profile", profVisKeys, state.profileSelectedKeys);
        tabBody = `
          ${profBulkBar}
          <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:6px;">Понравившиеся новости (${likedNews.length})</div>
          <div class="garage-list" style="margin-bottom:12px;">
            ${
              likedNews.length === 0
                ? `<p style="color:var(--text-muted); font-size:12.5px;">Нет понравившихся новостей.</p>`
                : likedNews
                    .map((n) => {
                      const bk = `like:news:${n.id}`;
                      return `<div class="garage-row"><div class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(n.title)}"><span>${esc(n.title)}</span></div><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-jump-news="${esc(n.id)}">Открыть</button><button class="btn btn-sm" type="button" data-like-news="${esc(n.id)}">✕</button></div></div>`;
                    })
                    .join("")
            }
          </div>
          <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:6px;">В избранном (${favShops.length + favEvents.length + favRentals.length})</div>
          <div class="garage-list">
            ${
              favShops.length + favEvents.length + favRentals.length === 0
                ? `<p style="color:var(--text-muted); font-size:12.5px;">В избранном пока пусто.</p>`
                : [
                    ...favShops.map((p) => {
                      const bk = `fav:shops:${p.id}`;
                      return `<div class="garage-row"><div class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(p.name)}"><span>🛒 ${esc(p.name)}</span></div><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-open-shop-product="${esc(p.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-shop="${esc(p.id)}">✕</button></div></div>`;
                    }),
                    ...favEvents.map((ev) => {
                      const bk = `fav:events:${ev.id}`;
                      return `<div class="garage-row"><div class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(ev.title)}"><span>🏁 ${esc(ev.title)}</span></div><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-lk-open-event="${esc(ev.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-event="${esc(ev.id)}">✕</button></div></div>`;
                    }),
                    ...favRentals.map((r) => {
                      const bk = `fav:rentals:${r.id}`;
                      return `<div class="garage-row"><div class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(r.name)}"><span>📍 ${esc(r.name)}</span></div><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-open-rental="${esc(r.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-rental="${esc(r.id)}">✕</button></div></div>`;
                    })
                  ].join("")
            }
          </div>
        `;
      } else {
        tabBody = `<p style="color:var(--text-secondary); font-size:13px;">Публичная активность открыта: ${userPosts.length} постов и ${userReviews.length} отзывов в клубе.</p>`;
      }
    }

    return `
      <div class="profile-page">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <button class="btn btn-sm" type="button" data-history-back="1">← Назад</button>
          ${isOwn ? `<span class="pill pill-accent">Ваш профиль</span>` : `<span class="pill pill-neutral">Профиль участника</span>`}
        </div>

        <section class="profile-card">
          <div class="profile-banner">
            ${renderBannerArtwork(profile)}
            ${
              isOwn
                ? `
              <div class="profile-banner-actions">
                <label class="btn btn-sm" style="cursor:pointer;">
                  <span>Загрузить фон</span>
                  <input id="profileBannerFile" type="file" accept="image/*" class="hidden">
                </label>
              </div>
            `
                : ""
            }
          </div>

          <div class="profile-identity-bar">
            <div style="display:flex; align-items:flex-end; gap:14px; flex-wrap:wrap;">
              <div class="profile-avatar-xl">${renderAvatarInner(profile)}</div>
              <div style="padding-top:8px;">
                <h1 style="margin:0; font-size:24px; font-weight:800;">${esc(profile.nick)}</h1>
                <div style="font-size:13px; color:var(--text-secondary);">${esc(profile.status || "Райдер ENDURO.PULSE")}</div>
              </div>
            </div>

            ${
              isOwn
                ? `
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <label class="btn btn-sm" style="cursor:pointer;">
                  <span>Сменить фото</span>
                  <input id="profileAvatarFile" type="file" accept="image/*" class="hidden">
                </label>
                <button class="btn btn-sm" type="button" data-open-settings="1">${iconGear()} <span>Настройки</span></button>
                <button class="btn btn-sm" type="button" data-logout="1" style="color:var(--bad);">Выйти</button>
              </div>
            `
                : ""
            }
          </div>

          <div style="padding:0 20px 18px; display:flex; flex-direction:column; gap:10px;">
            ${
              isOwn
                ? `
              <div class="preset-row" aria-label="Быстрый выбор фона">
                <span style="font-size:12px; color:var(--text-muted); align-self:center;">Фон профиля:</span>
                ${BANNER_PRESETS.map(
                  (bp) => `<button class="preset-swatch ${!profile.bannerUrl && profile.bannerPreset === bp.id ? "is-active" : ""}" type="button" data-set-banner-preset="${esc(bp.id)}">${esc(bp.label)}</button>`
                ).join("")}
              </div>
            `
                : ""
            }

            <div style="display:flex; flex-wrap:wrap; gap:8px;">
              <span class="pill pill-neutral">🏍 ${esc(profile.bike || "Эндуро")}</span>
              <span class="pill pill-neutral">📍 ${esc(profile.city || "Москва / МО")}</span>
              <span class="pill pill-neutral mono">На сайте: ${esc(profile.joinedAt || "2026")}</span>
              ${(isOwn || priv.showEmail) && profile.email ? `<span class="pill pill-neutral mono">✉ ${esc(profile.email)}</span>` : ""}
              ${(isOwn || priv.showPhone) && profile.phone ? `<span class="pill pill-neutral mono">📞 ${esc(profile.phone)}</span>` : ""}
              ${(isOwn || priv.showBirthday) && profile.birthday ? `<span class="pill pill-neutral mono">🎂 ${esc(profile.birthday)}</span>` : ""}
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="chips-row">
            <button class="chip ${state.profileTab === "posts" ? "is-active" : ""}" type="button" data-profile-tab="posts">Посты на форуме (${userPosts.length})</button>
            <button class="chip ${state.profileTab === "reviews" ? "is-active" : ""}" type="button" data-profile-tab="reviews">Отзывы (${userReviews.length})</button>
            <button class="chip ${state.profileTab === "liked" ? "is-active" : ""}" type="button" data-profile-tab="liked">Понравившиеся и избранное</button>
          </div>
          ${tabBody}
        </section>
      </div>
    `;
  }

  function setOverlayState() {
    const imageOpen = Boolean(lightboxOverlay && !lightboxOverlay.classList.contains("hidden"));
    const dialogOpen = Boolean(modalOverlay && !modalOverlay.classList.contains("hidden"));
    document.body.classList.toggle("overlay-open", imageOpen || dialogOpen);
  }

  let authReturnFocus = null;
  let authInertElements = [];

  function focusAuthField() {
    const field = modalBody.querySelector("#loginIdentifier, #regNick, #forgotPhone, #tgHandleInput, #tgBackStepBtn");
    (field || modalCloseBtn).focus({ preventScroll: true });
  }

  function endAuthFocus() {
    for (const element of authInertElements) element.inert = false;
    authInertElements = [];
    const trigger = state.session ? profileBtn : authReturnFocus;
    const target = trigger?.isConnected && trigger.getClientRects().length ? trigger : authOpenBtn;
    target.focus({ preventScroll: true });
    authReturnFocus = null;
  }

  // Modals (Rental Detail, Auth Login/Register, Account Settings, Report)
  function openModal(type, id, meta, trigger = document.activeElement) {
    if (state.modal.type === "auth" && type !== "auth") endAuthFocus();
    state.modal = { type, id: id || null, meta: meta || null };
    if (type === "auth") {
      if (!authReturnFocus) {
        authReturnFocus = trigger instanceof HTMLElement && trigger !== document.body && !modalOverlay.contains(trigger)
          ? trigger
          : authOpenBtn;
      }
      state.authError = "";
      state.tgStep = 1;
      state.showPass = { login: false, reg: false, regConfirm: false, forgot: false };
    } else if (type === "settings") {
      const u = getCurrentUser();
      if (u) {
        state.settingsDraftAvatarPreset = u.avatarPreset || "helmet";
        state.settingsDraftAvatarUrl = u.avatarUrl || null;
        state.settingsDraftBannerPreset = u.bannerPreset || "rally";
        state.settingsDraftBannerUrl = u.bannerUrl || null;
      }
    }
    renderModalContent();
    modalOverlay.classList.remove("hidden");
    if (type === "auth") {
      authInertElements.push(...Array.from(document.body.children).filter((element) =>
        element instanceof HTMLElement && element !== modalOverlay && !element.inert && !element.matches("script, #toast")
      ));
      for (const element of authInertElements) element.inert = true;
      focusAuthField();
    }
    setOverlayState();
  }

  function closeModal(skipHashReset) {
    hideBikeTooltip();
    const wasRental = state.modal.type === "rental";
    const wasAuth = state.modal.type === "auth";
    state.modal = { type: null, id: null, meta: null };
    modalOverlay.classList.add("hidden");
    modalBody.innerHTML = "";
    if (wasAuth) endAuthFocus();
    setOverlayState();
    if (!skipHashReset && wasRental && window.location.hash.startsWith("#/rentals/")) {
      navigateTo("#/rentals");
    }
  }

  function renderModalContent() {
    if (state.modal.type === "rental") {
      const rental = DATA.rentals.find((r) => r.id === state.modal.id);
      if (!rental) return;
      const isFav = state.favorites.rentals.includes(rental.id);

      modalBody.innerHTML = `
        <div class="modal-meta-row">
          <span class="rental-num-badge">#${getRentalNum(rental)}</span>
          <span class="pill pill-neutral">${esc(rental.district)}</span>
          ${renderStars(rental.rating, rental.reviewsCount)}
        </div>
        <div class="rental-head-left" style="margin:6px 0 8px; align-items:center;">
          ${renderRentalAvatarHtml(rental, true)}
          <div style="min-width:0; flex:1;">
            <h2 id="modalTitle" class="modal-title" style="margin:0 0 4px;">${esc(rental.name)}</h2>
            <p style="margin:0; color:var(--text-secondary); font-size:13px;">${esc(rental.address)} · <span class="price-num" style="color:var(--accent); font-weight:700;">${esc(rental.priceNote)}</span></p>
          </div>
        </div>

        <div class="rental-tags">
          ${rental.classLabels.map((lbl) => `<span class="pill pill-neutral">${esc(lbl)}</span>`).join("")}
          ${rental.hasGear ? `<span class="pill pill-ok">Экип включён</span>` : ""}
          ${rental.hasGuide ? `<span class="pill pill-neutral">Выезд с гидом</span>` : `<span class="pill pill-warn">Без гида / стадион</span>`}
          <div style="margin-left:auto; display:flex; align-items:center; gap:6px;">
            <button class="btn btn-sm" type="button" data-focus-rental-map="${esc(rental.id)}">На карте</button>
            <button class="fav-btn ${isFav ? "is-fav" : ""}" type="button" data-fav-rental="${esc(rental.id)}">
              ${isFav ? "★ В избранном" : "☆ В избранное"}
            </button>
          </div>
        </div>

        ${
          rental.freshUpdate
            ? `<div class="rental-fresh" style="margin-top:12px;"><strong style="color:var(--accent);">Свежий завоз (${esc(rental.freshUpdate.date)}):</strong> ${esc(rental.freshUpdate.text)}</div>`
            : ""
        }

        <div class="modal-section">
          <h3>Парк техники и тарифы (наведите на байк)</h3>
          <ul class="fleet-list">
            ${(rental.bikes || [])
              .map(
                (b, bIdx) => `
              <li class="fleet-item bike-chip" style="border-radius:7px;" data-bike-hover="1" data-rental-id="${esc(rental.id)}" data-bike-idx="${bIdx}" tabindex="0">
                <span>
                  <strong>${esc(b.name)}</strong>
                  ${b.isNew ? `<span class="pill pill-accent" style="margin-left:6px;">NEW</span>` : ""}
                </span>
                <span class="price-num" style="font-weight:700; color:var(--accent);">${esc(b.price)}</span>
              </li>
            `
              )
              .join("")}
          </ul>
        </div>

        <div class="modal-section">
          <h3>Ссылки и запись</h3>
          <div class="sources-row">
            ${rental.sources
              .map((s) => `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`)
              .join("")}
          </div>
        </div>

        <div id="rentalReviewsSection" class="modal-section">
          <h3>Отзывы райдеров (${rental.reviews.length})</h3>
          ${
            rental.reviews.length === 0
              ? `<p style="color:var(--text-muted); font-size:13px; margin:0 0 12px;">Текстовых отзывов пока нет — оставьте первый.</p>`
              : rental.reviews
                  .map(
                    (rv, idx) => `
                  <div class="comment-box">
                    <div class="comment-head">
                      ${renderAuthorInline(rv.author)}
                      ${renderStars(rv.rating)}
                    </div>
                    ${rv.text ? `<div style="margin:6px 0;">${esc(rv.text)}</div>` : ""}
                    <div style="display:flex; justify-content:flex-end; ${rv.text ? "" : "margin-top:6px;"}">
                      ${renderReportBtn(`rental:${rental.id}:${idx}`, rv.author)}
                    </div>
                  </div>
                `
                  )
                  .join("")
          }

          <form id="rentalReviewForm" class="form-stack" data-rental-id="${esc(rental.id)}" style="margin-top:12px;">
            <div class="form-grid">
              <div class="field">
                <label for="reviewRating">Оценка</label>
                <select id="reviewRating">
                  <option value="5">5 — Отлично</option>
                  <option value="4">4 — Хорошо</option>
                  <option value="3">3 — Нормально</option>
                  <option value="2">2 — Есть вопросы</option>
                  <option value="1">1 — Плохо</option>
                </select>
              </div>
              <div class="field">
                <label for="reviewText">Описание (необязательно)</label>
                <input id="reviewText" type="text" placeholder="Как состояние резины, тормозов и маршрута? (необязательно)">
              </div>
            </div>
            <div>
              <button class="btn btn-primary" type="submit">Опубликовать отзыв</button>
            </div>
          </form>
        </div>
      `;
    } else if (state.modal.type === "auth") {
      const hint = state.modal.meta;
      const tab = state.authModalTab || "login";
      const isLogin = tab === "login";
      const isReg = tab === "register";
      const isForgot = tab === "forgot";
      const isTg = tab === "telegram";

      const titleMap = {
        login: "Вход в ENDURO.PULSE",
        register: "Регистрация райдера",
        forgot: "Восстановление пароля",
        telegram: "Вход через Telegram"
      };

      const renderPassField = (inputId, passKey, placeholder, minLen, isRequired, valueAttr) => {
        const visible = Boolean(state.showPass[passKey]);
        return `
          <div class="pass-wrap">
            <input id="${esc(inputId)}" type="${visible ? "text" : "password"}" placeholder="${esc(placeholder)}" ${minLen ? `minlength="${minLen}"` : ""} ${isRequired ? "required" : ""} ${valueAttr ? `value="${esc(valueAttr)}"` : ""}>
            <button class="pass-toggle-btn" type="button" data-toggle-pass="${esc(passKey)}" aria-label="${visible ? "Скрыть пароль" : "Показать пароль"}" title="${visible ? "Скрыть пароль" : "Показать пароль"}">
              ${iconEye(visible)}
            </button>
          </div>
        `;
      };

      let bodyAuthHtml = "";
      if (isLogin) {
        bodyAuthHtml = `
          <form id="authLoginForm" class="form-stack" novalidate>
            <div class="field">
              <label for="loginIdentifier">Телефон или Email</label>
              <input id="loginIdentifier" type="text" value="${esc(state.authDraftPhone || "")}" placeholder="+7 (916) 555-01-77 или rider77@enduro.ru" autocomplete="username" required>
            </div>

            <div class="field">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <label for="loginPassword">Пароль</label>
                <button class="link-btn" type="button" data-auth-tab="forgot">Забыли пароль?</button>
              </div>
              ${renderPassField("loginPassword", "login", "Введите пароль", 0, true)}
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <label class="check-pill" style="border:0; padding:2px 0; background:transparent;">
                <input id="loginRemember" type="checkbox" ${state.rememberMe ? "checked" : ""}>
                <span>Запомнить меня</span>
              </label>
              <span class="field-hint mono">Демо: +7 (916) 555-01-77 · enduro2026</span>
            </div>

            <button class="btn btn-primary" type="submit">Войти</button>

            <div style="text-align:center; font-size:12px; color:var(--text-muted);">или быстрый вход в 2 шага</div>

            <button class="btn" type="button" data-auth-tab="telegram" style="justify-content:center;">
              ${iconTelegram()}
              <span>Войти через Telegram</span>
            </button>
          </form>
        `;
      } else if (isReg) {
        bodyAuthHtml = `
          <form id="authRegisterForm" class="form-stack" novalidate>
            <div class="form-grid">
              <div class="field">
                <label for="regNick">Никнейм *</label>
                <input id="regNick" type="text" value="${esc(state.authDraftNick || "")}" placeholder="Например, EnduroPro_99" maxlength="32" required>
                <div id="regNickError" class="field-error hidden"></div>
              </div>
              <div class="field">
                <label for="regPhone">Номер телефона *</label>
                <input id="regPhone" type="tel" value="${esc(state.authDraftPhone || "")}" placeholder="+7 (900) 123-45-67" required>
                <div id="regPhoneError" class="field-error hidden"></div>
              </div>
            </div>

            <div class="form-grid">
              <div class="field">
                <label for="regPassword">Пароль *</label>
                ${renderPassField("regPassword", "reg", "Минимум 6 символов", 6, true)}
                <div id="regStrengthMeter" class="strength-meter hidden">
                  <div class="strength-track"><div id="regStrengthFill" class="strength-fill"></div></div>
                  <span id="regStrengthLabel" class="mono" style="font-size:11px; color:var(--text-muted);"></span>
                </div>
                <div id="regPassError" class="field-error hidden"></div>
              </div>
              <div class="field">
                <label for="regPasswordConfirm">Повторите пароль *</label>
                ${renderPassField("regPasswordConfirm", "regConfirm", "Повтор пароля", 6, true)}
                <div id="regConfirmError" class="field-error hidden"></div>
              </div>
            </div>

            <div class="field">
              <label for="regEmail">Почта для уведомлений (необязательно)</label>
              <input id="regEmail" type="email" placeholder="rider@example.ru">
              <div id="regEmailError" class="field-error hidden"></div>
            </div>

            <div class="field">
              <label>Аватар (пресет или своя фотка)</label>
              <div class="preset-row" style="align-items:center;">
                ${AVATAR_PRESETS.map(
                  (ap) => `<button class="preset-swatch ${!state.authDraftAvatarUrl && state.authDraftAvatarPreset === ap.id ? "is-active" : ""}" type="button" data-reg-avatar-preset="${esc(ap.id)}">${esc(ap.label)}</button>`
                ).join("")}
                <label class="btn btn-sm" style="cursor:pointer;">
                  <span>${state.authDraftAvatarUrl ? "Фото загружено ✓" : "Загрузить фото"}</span>
                  <input id="regAvatarFile" type="file" accept="image/*" class="hidden">
                </label>
              </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-top:4px;">
              <button class="btn" type="button" data-auth-tab="telegram">${iconTelegram()} <span>Создать через Telegram</span></button>
              <button class="btn btn-primary" type="submit">Зарегистрироваться</button>
            </div>
          </form>
        `;
      } else if (isForgot) {
        bodyAuthHtml = `
          <form id="forgotPasswordForm" class="form-stack" novalidate>
            <p style="margin:0; font-size:13px; color:var(--text-secondary);">Укажите привязанный номер телефона и введите код подтверждения из SMS.</p>
            <div class="field">
              <label for="forgotPhone">Номер телефона</label>
              <input id="forgotPhone" type="tel" value="${esc(state.authDraftPhone || "+7 (916) 555-01-77")}" placeholder="+7 (916) 555-01-77" required>
            </div>
            <div class="form-grid">
              <div class="field">
                <label for="forgotCode">Код подтверждения</label>
                <input id="forgotCode" type="text" placeholder="1234" maxlength="6" required>
                <span class="field-hint">Демо-код: <strong class="mono">1234</strong></span>
              </div>
              <div class="field">
                <label for="forgotNewPass">Новый пароль</label>
                ${renderPassField("forgotNewPass", "forgot", "Минимум 6 символов", 6, true)}
              </div>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <button class="btn" type="button" data-auth-tab="login">← Ко входу</button>
              <button class="btn btn-primary" type="submit">Сохранить новый пароль</button>
            </div>
          </form>
        `;
      } else if (isTg) {
        bodyAuthHtml =
          state.tgStep === 1
            ? `
          <div class="form-stack">
            <p style="margin:0; font-size:13px; color:var(--text-secondary);">Шаг 1 из 2: укажите ваш Telegram-никнейм для связки с профилем ENDURO.PULSE.</p>
            <div class="field">
              <label for="tgHandleInput">Никнейм в Telegram</label>
              <input id="tgHandleInput" type="text" value="${esc(state.tgDraftNick || "@enduro_pilot")}" placeholder="@enduro_pilot">
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <button class="btn" type="button" data-auth-tab="login">← Ко входу</button>
              <button id="tgNextStepBtn" class="btn btn-primary" type="button">Продолжить →</button>
            </div>
          </div>
        `
            : `
          <div class="form-stack">
            <div style="padding:14px; border-radius:9px; background:var(--bg-canvas); border:1px solid var(--border-subtle);">
              <div style="font-size:12px; color:var(--text-muted); margin-bottom:4px;">Шаг 2 из 2 · Подтверждение Telegram</div>
              <strong style="font-size:15px;">Разрешить вход от имени <span class="mono" style="color:var(--accent);">${esc(state.tgDraftNick)}</span>?</strong>
              <p style="margin:6px 0 0; font-size:13px; color:var(--text-secondary);">Если профиля с таким ником ещё нет, мы создадим новый аккаунт автоматически.</p>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
              <button id="tgBackStepBtn" class="btn" type="button">← Назад</button>
              <button id="tgConfirmBtn" class="btn btn-primary" type="button">${iconTelegram()} <span>Подтвердить и войти</span></button>
            </div>
          </div>
        `;
      }

      modalBody.innerHTML = `
        <div class="modal-meta-row">
          <span class="pill pill-accent">ENDURO.PULSE ID</span>
        </div>
        <h2 id="modalTitle" class="modal-title">${esc(titleMap[tab] || "Вход в ENDURO.PULSE")}</h2>
        ${hint ? `<p style="margin:0 0 12px; padding:9px 12px; border-radius:8px; background:var(--accent-soft); border:1px solid rgba(255,90,31,0.3); font-size:13px;">${esc(hint)}</p>` : ""}

        ${
          isLogin || isReg
            ? `<div class="auth-tabs">
                <button class="lk-tab-btn ${isLogin ? "is-active" : ""}" type="button" data-auth-tab="login">Вход</button>
                <button class="lk-tab-btn ${isReg ? "is-active" : ""}" type="button" data-auth-tab="register">Регистрация</button>
              </div>`
            : ""
        }

        ${state.authError ? `<div id="authErrorBox" class="auth-error-box" style="margin-bottom:12px;">${esc(state.authError)}</div>` : `<div id="authErrorBox" class="auth-error-box hidden" style="margin-bottom:12px;"></div>`}

        ${bodyAuthHtml}
      `;
      if (!modalOverlay.classList.contains("hidden")) focusAuthField();
    } else if (state.modal.type === "settings") {
      const user = getCurrentUser();
      if (!user) return;
      const priv = user.privacy || { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true };
      modalBody.innerHTML = `
        <div class="modal-meta-row">
          <span class="pill pill-neutral">Аккаунт и приватность</span>
        </div>
        <h2 id="modalTitle" class="modal-title">Настройки профиля</h2>

        <form id="accountSettingsForm" class="form-stack">
          <div class="form-grid">
            <div class="field">
              <label for="setNick">Никнейм</label>
              <input id="setNick" type="text" value="${esc(user.nick)}" maxlength="32" required>
            </div>
            <div class="field">
              <label for="setEmail">Почта (Email)</label>
              <input id="setEmail" type="email" value="${esc(user.email || "")}" placeholder="rider@enduro.ru">
            </div>
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="setPhone">Номер телефона</label>
              <input id="setPhone" type="tel" value="${esc(user.phone || "")}" placeholder="+7 916 000-00-00">
            </div>
            <div class="field">
              <label for="setBirthday">Дата рождения</label>
              <input id="setBirthday" type="date" value="${esc(user.birthday || "")}">
            </div>
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="setBike">Мотоцикл</label>
              <input id="setBike" type="text" value="${esc(user.bike || "")}" placeholder="Например, KTM 300 EXC">
            </div>
            <div class="field">
              <label for="setCity">Город / Локация</label>
              <input id="setCity" type="text" value="${esc(user.city || "")}" placeholder="Москва / МО">
            </div>
          </div>

          <div class="field">
            <label>Аватар</label>
            <div class="preset-row" style="align-items:center;">
              ${AVATAR_PRESETS.map(
                (ap) => `<button class="preset-swatch ${!state.settingsDraftAvatarUrl && state.settingsDraftAvatarPreset === ap.id ? "is-active" : ""}" type="button" data-set-avatar-preset="${esc(ap.id)}">${esc(ap.label)}</button>`
              ).join("")}
              <label class="btn btn-sm" style="cursor:pointer;">
                <span>${state.settingsDraftAvatarUrl ? "Своё фото ✓" : "Загрузить фото"}</span>
                <input id="setAvatarFile" type="file" accept="image/*" class="hidden">
              </label>
            </div>
          </div>

          <div class="field">
            <label>Фон (баннер) профиля</label>
            <div class="preset-row" style="align-items:center;">
              ${BANNER_PRESETS.map(
                (bp) => `<button class="preset-swatch ${!state.settingsDraftBannerUrl && state.settingsDraftBannerPreset === bp.id ? "is-active" : ""}" type="button" data-set-banner-draft="${esc(bp.id)}">${esc(bp.label)}</button>`
              ).join("")}
              <label class="btn btn-sm" style="cursor:pointer;">
                <span>${state.settingsDraftBannerUrl ? "Свой фон ✓" : "Загрузить фон"}</span>
                <input id="setBannerFile" type="file" accept="image/*" class="hidden">
              </label>
            </div>
          </div>

          <div class="modal-section" style="margin-top:6px;">
            <h3>Конфиденциальность</h3>
            <div class="form-stack">
              <label class="check-label">
                <input id="privPublic" type="checkbox" ${priv.profilePublic !== false ? "checked" : ""}>
                <span>Профиль виден другим участникам клуба</span>
              </label>
              <label class="check-label">
                <input id="privEmail" type="checkbox" ${priv.showEmail ? "checked" : ""}>
                <span>Показывать почту в профиле</span>
              </label>
              <label class="check-label">
                <input id="privPhone" type="checkbox" ${priv.showPhone ? "checked" : ""}>
                <span>Показывать номер телефона в профиле</span>
              </label>
              <label class="check-label">
                <input id="privBirthday" type="checkbox" ${priv.showBirthday ? "checked" : ""}>
                <span>Показывать дату рождения в профиле</span>
              </label>
              <label class="check-label">
                <input id="privLiked" type="checkbox" ${priv.showLiked !== false ? "checked" : ""}>
                <span>Показывать понравившиеся и избранное</span>
              </label>
            </div>
          </div>

          <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:6px;">
            <button class="btn" type="button" data-close-modal="1">Отмена</button>
            <button class="btn btn-primary" type="submit">Сохранить настройки</button>
          </div>
        </form>
      `;
    } else if (state.modal.type === "report") {
      const reportKey = state.modal.id;
      const targetNick = String(state.modal.meta || "участника").replace(/^(Комментарий|Отзыв|Пост|Ответ)\s+/i, "").trim();
      modalBody.innerHTML = `
        <div class="modal-meta-row">
          <span class="pill pill-bad">Модерация</span>
        </div>
        <h2 id="modalTitle" class="modal-title">Пожаловаться на комментарий · @${esc(targetNick)}</h2>

        <form id="reportForm" class="form-stack" data-submit-report-key="${esc(reportKey)}">
          <label class="alert-option is-selected">
            <input type="radio" name="reportReason" value="Спам / реклама" checked>
            <span>Спам / реклама</span>
          </label>
          <label class="alert-option">
            <input type="radio" name="reportReason" value="Оскорбления / токсичность">
            <span>Оскорбления / токсичность</span>
          </label>
          <label class="alert-option">
            <input type="radio" name="reportReason" value="Дезинформация / фейк">
            <span>Дезинформация / фейк</span>
          </label>
          <label class="alert-option">
            <input type="radio" name="reportReason" value="Мошенничество">
            <span>Мошенничество</span>
          </label>
          <label class="alert-option">
            <input type="radio" name="reportReason" value="Другое">
            <span>Другое</span>
          </label>

          <div class="field">
            <label for="reportDetails">Детали жалобы (необязательно)</label>
            <textarea id="reportDetails" rows="3" placeholder="Опишите нарушение..." style="min-height:76px; resize:vertical;"></textarea>
          </div>

          <div style="display:flex; justify-content:flex-end; gap:8px;">
            <button class="btn" type="button" data-close-modal="1">Отмена</button>
            <button class="btn btn-primary" type="submit">Отправить жалобу</button>
          </div>
        </form>
      `;
    }
  }

  // Fullscreen Lightbox
  function openLightbox(src, caption) {
    if (!lightboxOverlay || !lightboxImg || !src) return;
    lightboxImg.src = src;
    lightboxImg.alt = caption || "";
    if (lightboxCaption) lightboxCaption.textContent = caption || "";
    lightboxOverlay.classList.remove("hidden");
    setOverlayState();
  }

  function closeLightbox() {
    if (!lightboxOverlay) return;
    lightboxOverlay.classList.add("hidden");
    if (lightboxImg) lightboxImg.removeAttribute("src");
    if (lightboxCaption) lightboxCaption.textContent = "";
    setOverlayState();
  }

  // Leaflet Yandex Map Singleton (CRS.EPSG3395)
  function destroyYandexMap() {
    if (yandexLeafletMap) {
      try {
        yandexLeafletMap.remove();
      } catch (_) {
        // ignore
      }
    }
    yandexLeafletMap = null;
    yandexMarkersLayer = null;
    yandexMarkersById = {};
    yandexMapContainer = null;
    yandexLastFilterKey = "";
  }

  function buildYandexPopupHtml(r) {
    const num = getRentalNum(r);
    const imgHtml = r.photo
      ? `<img class="ymap-popup-img" src="${esc(r.photo)}" alt="${esc(r.name)}">`
      : "";
    return `
      <div class="ymap-popup">
        <div class="ymap-popup-head">
          ${imgHtml}
          <div style="min-width:0; flex:1;">
            <div style="font-weight:800; font-size:13.5px; line-height:1.25;">#${num} ${esc(r.name)}</div>
            <div style="font-size:11.5px; color:var(--text-secondary); margin-top:2px;">${esc(r.address)}</div>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <span class="price-num" style="font-weight:800; color:var(--accent); font-size:13px;">от ${formatPrice(r.minPrice)}</span>
          <span style="font-size:12px; font-weight:700;">★ ${Number(r.rating || 5).toFixed(1)}</span>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-primary btn-sm" type="button" data-popup-open-rental="${esc(r.id)}">Парк и отзывы</button>
          <a class="btn btn-sm" href="https://yandex.ru/maps/?rtext=~${encodeURIComponent(r.lat)},${encodeURIComponent(r.lng)}" target="_blank" rel="noopener noreferrer">Маршрут ↗</a>
        </div>
      </div>
    `;
  }

  function selectRentalFromMap(rentalId) {
    state.selectedRentalId = rentalId;
    state.focusedRentalId = rentalId;
    state.selectedFromMap = true;
    renderActiveView({ openPopupId: rentalId });
    const card = viewRoot.querySelector(`[data-rental-card="${CSS.escape(rentalId)}"]`);
    if (card && typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function makeYandexPinIcon(r, isSel) {
    const num = getRentalNum(r);
    return L.divIcon({
      className: "ymap-div-icon",
      html: `<div class="ymap-pin ${r.freshUpdate ? "is-fresh" : ""} ${isSel ? "is-selected" : ""}">#${num}</div>`,
      iconSize: [34, 28],
      iconAnchor: [17, 14]
    });
  }

  function syncYandexLeafletMap(filtered, options) {
    const opts = options || {};
    const slot = viewRoot.querySelector("#yandexLeafletSlot");
    if (!slot) {
      destroyYandexMap();
      return;
    }
    if (typeof L === "undefined") {
      slot.innerHTML = `<div style="padding:18px; text-align:center; color:var(--text-muted); font-size:13px;">Карта загружается... Используйте вкладку «Схема».</div>`;
      return;
    }

    if (yandexLeafletMap && yandexMapContainer) {
      slot.replaceWith(yandexMapContainer);
    } else {
      yandexMapContainer = document.createElement("div");
      yandexMapContainer.id = "yandexLeafletMap";
      yandexMapContainer.className = "yandex-leaflet-map";
      slot.replaceWith(yandexMapContainer);

      yandexLeafletMap = L.map(yandexMapContainer, {
        crs: L.CRS.EPSG3395,
        center: [55.7558, 37.6176],
        zoom: 9,
        zoomControl: true,
        attributionControl: false
      });

      L.tileLayer("https://core-renderer-tiles.maps.yandex.net/tiles?l=map&x={x}&y={y}&z={z}&scale=1&lang=ru_RU", {
        maxZoom: 18,
        minZoom: 4,
        tileSize: 256
      }).addTo(yandexLeafletMap);

      yandexMarkersLayer = L.layerGroup().addTo(yandexLeafletMap);
      yandexMapContainer.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-popup-open-rental]");
        if (btn) {
          e.stopPropagation();
          navigateTo(`#/rentals/${btn.dataset.popupOpenRental}`);
        }
      });
    }

    const withCoords = (filtered || []).filter(
      (r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))
    );
    const filterKey = withCoords.map((r) => r.id).join(",");

    if (filterKey !== yandexLastFilterKey) {
      yandexMarkersLayer.clearLayers();
      yandexMarkersById = {};
      withCoords.forEach((r) => {
        const isSel = state.selectedRentalId === r.id;
        const marker = L.marker([Number(r.lat), Number(r.lng)], {
          icon: makeYandexPinIcon(r, isSel),
          zIndexOffset: isSel ? 500 : 0
        });
        marker.bindTooltip(`${r.name} · от ${formatPrice(r.minPrice)}`, { direction: "top", offset: [0, -14] });
        marker.bindPopup(buildYandexPopupHtml(r), { maxWidth: 280 });
        marker.on("click", () => selectRentalFromMap(r.id));
        marker.addTo(yandexMarkersLayer);
        yandexMarkersById[r.id] = marker;
      });
      yandexLastFilterKey = filterKey;
      if (!opts.flyToId && !opts.fitAll && withCoords.length > 0 && !state.selectedRentalId) {
        const bounds = L.latLngBounds(withCoords.map((r) => [Number(r.lat), Number(r.lng)]));
        yandexLeafletMap.fitBounds(bounds, { padding: [28, 28], maxZoom: 11 });
      }
    } else {
      withCoords.forEach((r) => {
        const marker = yandexMarkersById[r.id];
        if (marker) {
          const isSel = state.selectedRentalId === r.id;
          marker.setIcon(makeYandexPinIcon(r, isSel));
          marker.setZIndexOffset(isSel ? 500 : 0);
        }
      });
    }

    if (opts.fitAll && withCoords.length > 0) {
      yandexLeafletMap.closePopup();
      const bounds = L.latLngBounds(withCoords.map((r) => [Number(r.lat), Number(r.lng)]));
      yandexLeafletMap.fitBounds(bounds, { padding: [28, 28], maxZoom: 11 });
    } else if (opts.flyToId && yandexMarkersById[opts.flyToId]) {
      const target = withCoords.find((r) => r.id === opts.flyToId);
      if (target) {
        yandexLeafletMap.flyTo([Number(target.lat), Number(target.lng)], 12, { duration: 0.5 });
        yandexMarkersById[target.id].openPopup();
      }
    } else if (opts.openPopupId && yandexMarkersById[opts.openPopupId]) {
      yandexMarkersById[opts.openPopupId].openPopup();
    }

    setTimeout(() => {
      if (yandexLeafletMap) yandexLeafletMap.invalidateSize();
    }, 60);
  }

  // Main View Switch
  function renderActiveView(mapOpts) {
    hideBikeTooltip();
    closeWishlistPopover();
    if (state.activeTab !== "rentals") {
      destroyYandexMap();
    }
    if (state.activeTab === "home" || state.activeTab === "pulse") {
      viewRoot.innerHTML = renderHomeView();
    } else if (state.activeTab === "search") {
      viewRoot.innerHTML = renderGlobalSearchView(state.searchQuery);
    } else if (state.activeTab === "news") {
      viewRoot.innerHTML = renderNewsView();
    } else if (state.activeTab === "rentals") {
      viewRoot.innerHTML = renderRentalsView();
      syncYandexLeafletMap(getFilteredRentals(), mapOpts);
    } else if (state.activeTab === "shops") {
      viewRoot.innerHTML = renderShopsView();
    } else if (state.activeTab === "events") {
      viewRoot.innerHTML = renderEventsView();
    } else if (state.activeTab === "forum") {
      viewRoot.innerHTML = renderForumView();
    } else if (state.activeTab === "profile") {
      viewRoot.innerHTML = renderProfileView();
    }
  }

  // Toggle Actions (guarded by Auth!)
  function toggleNewsLike(newsId) {
    if (!requireAuth("Войдите, чтобы ставить лайки новостям.")) return;
    const item = DATA.news.find((n) => n.id === newsId);
    if (!item) return;
    const idx = state.likedNewsIds.indexOf(newsId);
    if (idx === -1) {
      state.likedNewsIds.push(newsId);
      item.likes += 1;
      showToast("Добавлено в понравившиеся");
    } else {
      state.likedNewsIds.splice(idx, 1);
      item.likes = Math.max(0, item.likes - 1);
    }
    saveUserData();
    renderActiveView();
    renderLkPanel();
  }

  function toggleCommentLike(commentKey) {
    if (!requireAuth("Войдите, чтобы оценивать комментарии.")) return;
    const [newsId, commentId] = commentKey.split(":");
    const item = DATA.news.find((n) => n.id === newsId);
    const comment = item && item.comments ? item.comments.find((c) => c.id === commentId) : null;
    if (!comment) return;

    const idx = state.likedCommentKeys.indexOf(commentKey);
    if (idx === -1) {
      state.likedCommentKeys.push(commentKey);
      comment.likes = (comment.likes || 0) + 1;
      showToast("Добавлено в понравившиеся");
    } else {
      state.likedCommentKeys.splice(idx, 1);
      comment.likes = Math.max(0, (comment.likes || 1) - 1);
    }
    saveUserData();
    renderActiveView();
    renderLkPanel();
  }

  function toggleForumLike(postId) {
    if (!requireAuth("Войдите, чтобы оценивать посты на форуме.")) return;
    const fp = DATA.forumPosts.find((p) => p.id === postId);
    if (!fp) return;
    const idx = state.likedForumPostIds.indexOf(postId);
    if (idx === -1) {
      state.likedForumPostIds.push(postId);
      fp.likes += 1;
    } else {
      state.likedForumPostIds.splice(idx, 1);
      fp.likes = Math.max(0, fp.likes - 1);
    }
    saveUserData();
    renderActiveView();
    renderLkPanel();
  }

  function toggleForumReplyLike(replyKey) {
    if (!requireAuth("Войдите, чтобы оценивать ответы на форуме.")) return;
    const [postId, replyId] = replyKey.split(":");
    const fp = DATA.forumPosts.find((p) => p.id === postId);
    const rep = fp && fp.replies ? fp.replies.find((r) => r.id === replyId) : null;
    if (!rep) return;

    const idx = state.likedForumReplyKeys.indexOf(replyKey);
    if (idx === -1) {
      state.likedForumReplyKeys.push(replyKey);
      rep.likes = (rep.likes || 0) + 1;
    } else {
      state.likedForumReplyKeys.splice(idx, 1);
      rep.likes = Math.max(0, (rep.likes || 1) - 1);
    }
    renderActiveView();
  }

  function toggleReviewLike(reviewKey) {
    if (!requireAuth("Войдите, чтобы оценивать отзывы.")) return;
    const [kind, parentId, reviewId] = reviewKey.split(":");
    const list = kind === "shop" ? DATA.products : DATA.events;
    const entity = list.find((x) => x.id === parentId);
    const rev = entity && entity.reviews ? entity.reviews.find((r) => r.id === reviewId) : null;
    if (!rev) return;

    const idx = state.likedReviewKeys.indexOf(reviewKey);
    if (idx === -1) {
      state.likedReviewKeys.push(reviewKey);
      rev.likes = (rev.likes || 0) + 1;
    } else {
      state.likedReviewKeys.splice(idx, 1);
      rev.likes = Math.max(0, (rev.likes || 1) - 1);
    }
    renderActiveView();
  }

  function toggleFavorite(kind, id) {
    if (!requireAuth("Войдите, чтобы сохранять объекты в избранное.")) return;
    const arr = state.favorites[kind];
    if (!arr) return;
    const idx = arr.indexOf(id);
    if (idx === -1) {
      arr.push(id);
      showToast("Добавлено в избранное");
    } else {
      arr.splice(idx, 1);
      showToast("Убрано из избранного");
    }
    state.favorites = getValidFavorites();
    saveUserData();
    renderActiveView();
    renderModalContent();
    renderLkPanel();
  }

  function jumpToLikedTarget(opts) {
    toggleLkPanel(false);
    state.searchQuery = "";
    if (globalSearchInput) globalSearchInput.value = "";
    if (opts.kind === "news" && opts.id) {
      state.newsFilter = "all";
      state.expandedNewsId = opts.id;
      if (opts.openComments && !state.openCommentsNewsIds.includes(opts.id)) {
        state.openCommentsNewsIds.push(opts.id);
      }
      state.pendingScrollSelector = opts.openComments
        ? `#news-comments-${CSS.escape(opts.id)}`
        : `[data-news-id="${CSS.escape(opts.id)}"]`;
      navigateTo(`#/news/${encodeURIComponent(opts.id)}`);
    } else if (opts.kind === "forum" && opts.id) {
      state.forumFilter = "all";
      if (!state.openForumThreadIds.includes(opts.id)) {
        state.openForumThreadIds.push(opts.id);
      }
      state.pendingScrollSelector = `[data-forum-id="${CSS.escape(opts.id)}"]`;
      navigateTo(`#/forum/${encodeURIComponent(opts.id)}`);
    }
  }

  function completeLogin(userProfile, toastMsg) {
    DATA.users[userProfile.nick] = userProfile;
    state.session = { nick: userProfile.nick };
    saveSession();
    saveUserData();
    updateAuthTopbar();
    closeModal(true);
    renderActiveView();
    showToast(toastMsg || `Добро пожаловать, ${userProfile.nick}`);
  }

  function readImageFile(file, callback) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") callback(reader.result);
    };
    reader.readAsDataURL(file);
  }

  // Mobile Menu & Topbar Listeners
  const menuButton = document.getElementById("menuButton");
  const topbarEl = document.querySelector(".topbar");
  function setMobileMenu(open) {
    if (!topbarEl || !menuButton) return;
    topbarEl.classList.toggle("menu-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
  }
  if (menuButton && topbarEl) {
    menuButton.addEventListener("click", () => setMobileMenu(!topbarEl.classList.contains("menu-open")));
    topbarEl.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && topbarEl.classList.contains("menu-open")) {
        setMobileMenu(false);
        menuButton.focus();
      }
    });
  }

  const skipLinkEl = document.querySelector(".skip-link");
  if (skipLinkEl) {
    skipLinkEl.addEventListener("click", (event) => {
      event.preventDefault();
      viewRoot.focus();
    });
  }

  function jumpToSearchSection(secId, secLabel) {
    closeGlobalSearchDropdown();
    state.searchQuery = "";
    state.globalSearchDraft = "";
    if (globalSearchInput) globalSearchInput.value = "";
    setMobileMenu(false);
    if (secId === "rentals") {
      state.rentalsFilter = { district: "all", bikeClass: "all", maxBudget: "all", onlyGear: false, onlyGuide: false, onlyFresh: false };
    } else if (secId === "shops") {
      state.shopsMode = "catalog";
      state.shopsSelectedId = null;
      state.shopsFilter.category = "all";
      state.shopsFilter.subcategory = "all";
    } else if (secId === "news") {
      state.newsFilter = "all";
      state.newsPage = 1;
    } else if (secId === "events") {
      state.eventsTab = "races";
      state.eventsFilter = { region: "all", status: "upcoming", source: "all", query: "" };
    } else if (secId === "forum") {
      state.forumFilter = "all";
    }
    navigateTo(`#/${secId}`);
    if (secLabel) showToast(`Переход в раздел «${secLabel}»`);
  }

  const globalSearchForm = document.getElementById("globalSearchForm");
  if (globalSearchForm) {
    globalSearchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const q = (globalSearchInput ? globalSearchInput.value : "").trim();
      closeGlobalSearchDropdown();
      if (!q) return;
      const explicitSec = getExplicitSectionMatch(q);
      if (explicitSec) {
        jumpToSearchSection(explicitSec.id, explicitSec.label);
        return;
      }
      state.searchQuery = q;
      state.globalSearchDraft = q;
      setMobileMenu(false);
      navigateTo(`#/search?q=${encodeURIComponent(q)}`);
      viewRoot.focus();
    });
  }

  // Topbar & Global Event Listeners
  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.addEventListener("click", () => {
      state.searchQuery = "";
      state.globalSearchDraft = "";
      if (globalSearchInput) globalSearchInput.value = "";
      closeGlobalSearchDropdown();
      setMobileMenu(false);
      navigateTo(`#/${el.dataset.nav}`);
    });
  });

  if (globalSearchInput) {
    globalSearchInput.addEventListener("input", (e) => {
      state.globalSearchDraft = e.target.value;
      renderGlobalSearchDropdown(state.globalSearchDraft);
    });
    globalSearchInput.addEventListener("focus", () => {
      if ((globalSearchInput.value || "").trim().length >= 2) {
        renderGlobalSearchDropdown(globalSearchInput.value);
      }
    });
  }

  if (globalSearchDropdown) {
    globalSearchDropdown.addEventListener("click", (e) => {
      e.stopPropagation();
      const quickSec = e.target.closest("[data-search-nav]");
      if (quickSec) {
        jumpToSearchSection(quickSec.dataset.searchNav, quickSec.dataset.searchNavLabel);
        return;
      }
      const showAll = e.target.closest("[data-search-all]");
      if (showAll) {
        const q = showAll.dataset.searchAll;
        closeGlobalSearchDropdown();
        state.searchQuery = q;
        state.globalSearchDraft = q;
        navigateTo(`#/search?q=${encodeURIComponent(q)}`);
        return;
      }
      const openRental = e.target.closest("[data-open-rental]");
      if (openRental) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        navigateTo(`#/rentals/${encodeURIComponent(openRental.dataset.openRental)}`);
        return;
      }
      const openShop = e.target.closest("[data-open-shop-product]");
      if (openShop) {
        const targetId = openShop.dataset.openShopProduct;
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        state.shopsFilter.category = "all";
        state.shopsFilter.subcategory = "all";
        state.shopsSelectedId = targetId;
        state.shopsFilter.productId = targetId;
        state.shopsFilter.variantIdx = 0;
        state.shopsFilter.galleryIdx = 0;
        navigateTo(`#/shops/item/${encodeURIComponent(targetId)}`);
        return;
      }
      const openEvent = e.target.closest("[data-lk-open-event]");
      if (openEvent) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        navigateTo(`#/events/${encodeURIComponent(openEvent.dataset.lkOpenEvent)}`);
        return;
      }
      const jumpNews = e.target.closest("[data-jump-news]");
      if (jumpNews) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        jumpToLikedTarget({ kind: "news", id: jumpNews.dataset.jumpNews, openComments: false });
        return;
      }
      const jumpForum = e.target.closest("[data-jump-forum]");
      if (jumpForum) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        jumpToLikedTarget({ kind: "forum", id: jumpForum.dataset.jumpForum });
      }
    });
  }

  themeToggleBtn.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
    showToast(state.theme === "dark" ? "Включена тёмная тема" : "Включена светлая тема");
  });

  authOpenBtn.addEventListener("click", () => {
    state.authModalTab = "login";
    openModal("auth", null, null, authOpenBtn);
  });

  notifToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleNotifDropdown();
  });

  markAllReadBtn.addEventListener("click", () => {
    if (!requireAuth()) return;
    state.notifications.forEach((n) => {
      n.unread = false;
    });
    renderNotifications();
    showToast("Все уведомления прочитаны");
  });

  clearAllNotifsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!requireAuth()) return;
    state.notifications = [];
    renderNotifications();
    showToast("Все уведомления очищены");
  });

  notifList.addEventListener("click", (e) => {
    const openAuth = e.target.closest("[data-open-auth]");
    if (openAuth) {
      toggleNotifDropdown(false);
      state.authModalTab = openAuth.dataset.openAuth || "login";
      openModal("auth");
      return;
    }

    const deleteBtn = e.target.closest("[data-delete-notif]");
    if (deleteBtn) {
      e.stopPropagation();
      const delId = deleteBtn.dataset.deleteNotif;
      state.notifications = state.notifications.filter((n) => n.id !== delId);
      renderNotifications();
      showToast("Уведомление удалено");
      return;
    }

    const itemEl = e.target.closest("[data-notif-id]");
    if (!itemEl) return;
    const notif = state.notifications.find((n) => n.id === itemEl.dataset.notifId);
    if (!notif) return;
    notif.unread = false;
    renderNotifications();
    toggleNotifDropdown(false);

    state.searchQuery = "";
    globalSearchInput.value = "";
    if (state.modal.type && state.modal.type !== "rental") {
      closeModal(true);
    }

    if (notif.nav === "news" && notif.targetId) {
      state.newsFilter = "all";
      if (notif.openComments && !state.openCommentsNewsIds.includes(notif.targetId)) {
        state.openCommentsNewsIds.push(notif.targetId);
      }
      state.pendingScrollSelector = notif.openComments
        ? `#news-comments-${CSS.escape(notif.targetId)}`
        : `[data-news-id="${CSS.escape(notif.targetId)}"]`;
      navigateTo(`#/news/${notif.targetId}`);
    } else if (notif.nav === "rentals" && notif.targetId) {
      state.rentalsFilter = {
        district: "all",
        bikeClass: "all",
        maxBudget: "all",
        onlyGear: false,
        onlyGuide: false,
        onlyFresh: false
      };
      state.pendingScrollSelector = notif.scrollTo === "reviews" ? "#rentalReviewsSection" : null;
      navigateTo(`#/rentals/${notif.targetId}`);
    } else if (notif.nav === "shops" && notif.targetId) {
      state.shopsMode = "catalog";
      state.shopsFilter.category = "all";
      state.shopsSelectedId = notif.targetId;
      state.shopsFilter.productId = notif.targetId;
      state.shopsFilter.variantIdx = typeof notif.variantIdx === "number" ? notif.variantIdx : 0;
      state.shopsFilter.galleryIdx = 0;
      state.pendingScrollSelector = "#shopDetailPanel";
      navigateTo(`#/shops/item/${encodeURIComponent(notif.targetId)}`);
    } else if (notif.nav === "events" && notif.targetId) {
      state.eventsTab = "races";
      state.eventsFilter = { region: "all", status: "all", source: "all", query: "" };
      if (notif.openReviews && !state.openEventReviewsIds.includes(notif.targetId)) {
        state.openEventReviewsIds.push(notif.targetId);
      }
      state.pendingScrollSelector = `[data-event-id="${CSS.escape(notif.targetId)}"]`;
      navigateTo(`#/events/${notif.targetId}`);
    } else if (notif.nav === "forum" && notif.targetId) {
      state.forumFilter = "all";
      if (notif.openThread && !state.openForumThreadIds.includes(notif.targetId)) {
        state.openForumThreadIds.push(notif.targetId);
      }
      state.pendingScrollSelector = `[data-forum-id="${CSS.escape(notif.targetId)}"]`;
      navigateTo(`#/forum/${notif.targetId}`);
    } else if (notif.nav) {
      navigateTo(`#/${notif.nav}`);
    }
  });

  profileBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleLkPanel();
  });

  profileDropdown.addEventListener("click", (e) => {
    e.stopPropagation();

    const openProfile = e.target.closest("[data-open-profile]");
    if (openProfile) {
      navigateTo(`#/profile/${encodeURIComponent(openProfile.dataset.openProfile)}`);
      return;
    }

    if (e.target.closest("[data-open-settings]")) {
      toggleLkPanel(false);
      openModal("settings");
      return;
    }

    if (e.target.closest("[data-logout]")) {
      clearBulkUndo();
      state.session = null;
      saveSession();
      toggleLkPanel(false);
      updateAuthTopbar();
      renderActiveView();
      showToast("Вы вышли из аккаунта");
      return;
    }

    const chBtn = e.target.closest("[data-lk-channel]");
    if (chBtn) {
      const key = chBtn.dataset.lkChannel;
      if (Object.prototype.hasOwnProperty.call(state.channelsConfig, key)) {
        state.channelsConfig[key] = !state.channelsConfig[key];
        saveUserData();
        renderLkPanel();
        showToast("Настройки каналов обновлены");
      }
      return;
    }

    const tabBtn = e.target.closest("[data-lk-tab]");
    if (tabBtn) {
      state.lkTab = tabBtn.dataset.lkTab;
      state.lkSelectedKeys.clear();
      renderLkPanel();
      return;
    }

    const favCatBtn = e.target.closest("[data-lk-fav-cat]");
    if (favCatBtn) {
      state.lkFavCat = favCatBtn.dataset.lkFavCat;
      state.lkSelectedKeys.clear();
      renderLkPanel();
      return;
    }

    const bulkDelBtn = e.target.closest("[data-bulk-delete='lk']");
    if (bulkDelBtn) {
      const visibleSet = new Set(getLkVisibleKeys());
      const toDelete = Array.from(state.lkSelectedKeys).filter((k) => visibleSet.has(k));
      if (toDelete.length > 0) deleteBulkKeys(toDelete, "lk", e.detail === 0);
      return;
    }

    const openShopBtn = e.target.closest("[data-lk-open-shop]");
    if (openShopBtn) {
      const targetId = openShopBtn.dataset.lkOpenShop;
      state.shopsFilter.category = "all";
      state.shopsSelectedId = targetId;
      state.shopsFilter.productId = targetId;
      state.shopsFilter.variantIdx = 0;
      state.shopsFilter.galleryIdx = 0;
      navigateTo(`#/shops/item/${encodeURIComponent(targetId)}`);
      return;
    }

    const openEventBtn = e.target.closest("[data-lk-open-event]");
    if (openEventBtn) {
      navigateTo(`#/events/${openEventBtn.dataset.lkOpenEvent}`);
      return;
    }

    const openRentalBtn = e.target.closest("[data-lk-open-rental]");
    if (openRentalBtn) {
      navigateTo(`#/rentals/${openRentalBtn.dataset.lkOpenRental}`);
      return;
    }

    const jumpNewsBtn = e.target.closest("[data-jump-news]");
    if (jumpNewsBtn) {
      jumpToLikedTarget({
        kind: "news",
        id: jumpNewsBtn.dataset.jumpNews,
        openComments: jumpNewsBtn.dataset.openComments === "1"
      });
      return;
    }

    const jumpForumBtn = e.target.closest("[data-jump-forum]");
    if (jumpForumBtn) {
      jumpToLikedTarget({ kind: "forum", id: jumpForumBtn.dataset.jumpForum });
      return;
    }

    const favShop = e.target.closest("[data-fav-shop]");
    if (favShop) return toggleFavorite("shops", favShop.dataset.favShop);
    const favEvent = e.target.closest("[data-fav-event]");
    if (favEvent) return toggleFavorite("events", favEvent.dataset.favEvent);
    const favRental = e.target.closest("[data-fav-rental]");
    if (favRental) return toggleFavorite("rentals", favRental.dataset.favRental);
    const likeNews = e.target.closest("[data-like-news]");
    if (likeNews) return toggleNewsLike(likeNews.dataset.likeNews);
    const likeComment = e.target.closest("[data-like-comment]");
    if (likeComment) return toggleCommentLike(likeComment.dataset.likeComment);
    const likeForum = e.target.closest("[data-like-forum]");
    if (likeForum) return toggleForumLike(likeForum.dataset.likeForum);
  });

  profileDropdown.addEventListener("change", (e) => {
    e.stopPropagation();
    const toggleAll = e.target.closest("[data-bulk-toggle-all='lk']");
    if (toggleAll) {
      const visible = getLkVisibleKeys();
      if (toggleAll.checked) {
        visible.forEach((k) => state.lkSelectedKeys.add(k));
      } else {
        visible.forEach((k) => state.lkSelectedKeys.delete(k));
      }
      renderLkPanel();
      profileDropdown.querySelector("[data-bulk-toggle-all]")?.focus({ preventScroll: true });
      return;
    }
    const itemChk = e.target.closest("[data-bulk-item='lk']");
    if (itemChk) {
      const key = itemChk.dataset.bulkKey;
      if (itemChk.checked) state.lkSelectedKeys.add(key);
      else state.lkSelectedKeys.delete(key);
      renderLkPanel();
      profileDropdown.querySelector(`[data-bulk-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    }
  });

  let modalBackdropMouseDown = false;
  modalCloseBtn.addEventListener("click", () => closeModal());
  modalOverlay.addEventListener("mousedown", (e) => {
    modalBackdropMouseDown = e.target === modalOverlay;
  });
  modalOverlay.addEventListener("click", (e) => {
    if (modalBackdropMouseDown && e.target === modalOverlay) closeModal();
    modalBackdropMouseDown = false;
  });

  if (lightboxCloseBtn) {
    lightboxCloseBtn.addEventListener("click", () => closeLightbox());
  }
  if (lightboxOverlay) {
    lightboxOverlay.addEventListener("click", (e) => {
      if (e.target === lightboxOverlay) closeLightbox();
    });
  }

  document.addEventListener("click", (e) => {
    if (!notifDropdown.classList.contains("hidden") && !e.target.closest(".notif-wrap")) {
      toggleNotifDropdown(false);
    }
    if (state.lkOpen && !e.target.closest(".profile-wrap")) {
      toggleLkPanel(false);
    }
    if (state.openShopAlertKey && !e.target.closest("#wishlistPopoverRoot") && !e.target.closest("[data-open-alert-menu]")) {
      closeWishlistPopover();
    }
    if (globalSearchDropdown && !globalSearchDropdown.classList.contains("hidden") && !e.target.closest(".search-box")) {
      closeGlobalSearchDropdown();
    }
    if (!e.target.closest("[data-bike-hover]") && !e.target.closest("#bikeTooltip")) {
      hideBikeTooltip();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab" && state.modal.type === "auth") {
      const controls = Array.from(modalOverlay.querySelectorAll("button, input, select, textarea, a[href], [tabindex]"))
        .filter((control) => control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (first && (!controls.includes(document.activeElement) || document.activeElement === (e.shiftKey ? first : last))) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
      return;
    }
    if (e.key === "Escape") {
      if (lightboxOverlay && !lightboxOverlay.classList.contains("hidden")) {
        closeLightbox();
        return;
      }
      if (!modalOverlay.classList.contains("hidden")) closeModal();
      if (!notifDropdown.classList.contains("hidden")) toggleNotifDropdown(false);
      if (state.lkOpen) toggleLkPanel(false);
      if (state.openShopAlertKey) closeWishlistPopover();
      closeGlobalSearchDropdown();
      hideBikeTooltip();
    }
  });

  window.addEventListener("resize", () => {
    if (state.openShopAlertKey) closeWishlistPopover();
    if (yandexLeafletMap) yandexLeafletMap.invalidateSize();
  });

  window.addEventListener("hashchange", syncFromHash);

  // Delegated interactions inside viewRoot
  viewRoot.addEventListener("click", (e) => {
    const coverLocBtn = e.target.closest("[data-cover-location]");
    if (coverLocBtn) {
      if (state.featuredRentalId === coverLocBtn.dataset.coverLocation) return;
      state.featuredRentalId = coverLocBtn.dataset.coverLocation;
      viewRoot.querySelectorAll("[data-location-image]").forEach((photo) => {
        photo.classList.toggle("is-current", photo.dataset.locationImage === state.featuredRentalId);
      });
      const detailsBox = viewRoot.querySelector(".location-details");
      if (detailsBox) detailsBox.innerHTML = renderCoverCaption();
      viewRoot.querySelectorAll("[data-cover-location]").forEach((button) => {
        button.setAttribute("aria-pressed", String(button === coverLocBtn));
      });
      return;
    }

    const rentalFilterToggle = e.target.closest("[data-toggle-rental-filters]");
    if (rentalFilterToggle) {
      state.rentalsFiltersOpen = !state.rentalsFiltersOpen;
      rentalFilterToggle.setAttribute("aria-expanded", String(state.rentalsFiltersOpen));
      const rf = document.getElementById("rentalFilters");
      if (rf) rf.classList.toggle("is-open", state.rentalsFiltersOpen);
      return;
    }

    const lbTarget = e.target.closest("[data-lightbox-src]");
    if (lbTarget) {
      e.stopPropagation();
      openLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxCaption || lbTarget.getAttribute("alt") || "");
      return;
    }

    const openProfile = e.target.closest("[data-open-profile]");
    if (openProfile) {
      e.stopPropagation();
      navigateTo(`#/profile/${encodeURIComponent(openProfile.dataset.openProfile)}`);
      return;
    }

    const reportBtn = e.target.closest("button[data-report-key]");
    if (reportBtn) {
      e.stopPropagation();
      openModal("report", reportBtn.dataset.reportKey, reportBtn.dataset.reportLabel);
      return;
    }

    if (e.target.closest("[data-history-back]")) {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        navigateTo("#/pulse");
      }
      return;
    }

    if (e.target.closest("[data-open-settings]")) {
      openModal("settings");
      return;
    }

    if (e.target.closest("[data-logout]")) {
      clearBulkUndo();
      state.session = null;
      saveSession();
      updateAuthTopbar();
      renderActiveView();
      showToast("Вы вышли из аккаунта");
      return;
    }

    const bannerPresetBtn = e.target.closest("[data-set-banner-preset]");
    if (bannerPresetBtn) {
      const u = getCurrentUser();
      if (u) {
        u.bannerPreset = bannerPresetBtn.dataset.setBannerPreset;
        u.bannerUrl = null;
        saveUserData();
        renderActiveView();
        showToast("Фон профиля обновлён");
      }
      return;
    }

    const profileTabBtn = e.target.closest("[data-profile-tab]");
    if (profileTabBtn) {
      state.profileTab = profileTabBtn.dataset.profileTab;
      state.profileSelectedKeys.clear();
      renderActiveView();
      return;
    }

    const profileBulkDel = e.target.closest("[data-bulk-delete='profile']");
    if (profileBulkDel) {
      const visibleSet = new Set(getProfileLikedVisibleKeys());
      const toDelete = Array.from(state.profileSelectedKeys).filter((k) => visibleSet.has(k));
      if (toDelete.length > 0) deleteBulkKeys(toDelete, "profile", e.detail === 0);
      return;
    }

    const resetBtn = e.target.closest("[data-action='reset-filters']");
    if (resetBtn) {
      resetActiveFilters();
      return;
    }

    const navJump = e.target.closest("[data-nav-jump]");
    if (navJump) {
      navigateTo(`#/${navJump.dataset.navJump}`);
      return;
    }

    const searchNavBtn = e.target.closest("[data-search-nav]");
    if (searchNavBtn) {
      jumpToSearchSection(searchNavBtn.dataset.searchNav, searchNavBtn.dataset.searchNavLabel);
      return;
    }

    const refreshNewsBtn = e.target.closest("[data-refresh-news]");
    if (refreshNewsBtn) {
      refreshNewsFeed(true);
      return;
    }

    const refreshRacesBtn = e.target.closest("[data-refresh-races]");
    if (refreshRacesBtn) {
      refreshRacesAndLocals(true);
      return;
    }

    if (e.target.closest("[data-action='reset-races-filters']")) {
      state.eventsFilter = { region: "all", status: getDefaultRaceStatus(), source: "all", query: "" };
      renderActiveView();
      return;
    }

    if (e.target.closest("[data-action='reset-locals-filters']")) {
      state.localsFilter = { category: "all", platform: "all", query: "" };
      renderActiveView();
      return;
    }

    const newsPageBtn = e.target.closest("[data-news-page]");
    if (newsPageBtn && !newsPageBtn.disabled) {
      const targetPage = Number(newsPageBtn.dataset.newsPage);
      if (Number.isFinite(targetPage) && targetPage >= 1 && targetPage !== state.newsPage) {
        state.newsPage = targetPage;
        renderActiveView();
        const feedTop = viewRoot.querySelector(".news-feed") || viewRoot;
        if (feedTop && typeof feedTop.scrollIntoView === "function") {
          feedTop.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
      return;
    }

    const jumpNewsBtn = e.target.closest("[data-jump-news]");
    if (jumpNewsBtn) {
      jumpToLikedTarget({
        kind: "news",
        id: jumpNewsBtn.dataset.jumpNews,
        openComments: jumpNewsBtn.dataset.openComments === "1"
      });
      return;
    }

    const jumpForumBtn = e.target.closest("[data-jump-forum]");
    if (jumpForumBtn) {
      jumpToLikedTarget({ kind: "forum", id: jumpForumBtn.dataset.jumpForum });
      return;
    }

    const lkOpenEvent = e.target.closest("[data-lk-open-event]");
    if (lkOpenEvent) {
      navigateTo(`#/events/${lkOpenEvent.dataset.lkOpenEvent}`);
      return;
    }

    const slideBtn = e.target.closest("[data-slide-kind]");
    if (slideBtn) {
      e.stopPropagation();
      const kind = slideBtn.dataset.slideKind;
      const id = slideBtn.dataset.slideId;
      const exact = slideBtn.dataset.slideTo !== undefined ? Number(slideBtn.dataset.slideTo) : undefined;
      const dir = slideBtn.dataset.slideDir !== undefined ? Number(slideBtn.dataset.slideDir) : 1;
      stepEntitySlide(kind, id, dir, exact);
      return;
    }

    // News Accordion Expand / Collapse
    const toggleExpand = e.target.closest("[data-toggle-news-expand]");
    if (toggleExpand) {
      if (Date.now() - state.justSwipedAt < 250) return;
      const newsId = toggleExpand.dataset.toggleNewsExpand;
      if (state.expandedNewsId === newsId) {
        state.expandedNewsId = null;
        navigateTo("#/news");
      } else {
        navigateTo(`#/news/${newsId}`);
      }
      return;
    }

    const likeNewsBtn = e.target.closest("[data-like-news]");
    if (likeNewsBtn) return toggleNewsLike(likeNewsBtn.dataset.likeNews);

    const toggleCommentsBtn = e.target.closest("[data-toggle-comments]");
    if (toggleCommentsBtn) {
      const newsId = toggleCommentsBtn.dataset.toggleComments;
      const idx = state.openCommentsNewsIds.indexOf(newsId);
      if (idx === -1) state.openCommentsNewsIds.push(newsId);
      else state.openCommentsNewsIds.splice(idx, 1);
      renderActiveView();
      return;
    }

    const repostBtn = e.target.closest("[data-repost-news]");
    if (repostBtn) {
      const item = DATA.news.find((n) => n.id === repostBtn.dataset.repostNews);
      if (item) {
        const idx = state.repostedNewsIds.indexOf(item.id);
        if (idx === -1) {
          state.repostedNewsIds.push(item.id);
          item.reposts += 1;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(`${window.location.href.split("#")[0]}#/news/${item.id}`).catch(() => {});
            }
          } catch (_) {
            // ignore
          }
          saveUserData();
          renderActiveView();
          showToast("Ссылка скопирована");
        } else {
          state.repostedNewsIds.splice(idx, 1);
          item.reposts = Math.max(0, item.reposts - 1);
          saveUserData();
          renderActiveView();
          showToast("Репост отменён");
        }
      }
      return;
    }

    const likeCommentBtn = e.target.closest("[data-like-comment]");
    if (likeCommentBtn) return toggleCommentLike(likeCommentBtn.dataset.likeComment);

    const replyBtn = e.target.closest("[data-reply-comment]");
    if (replyBtn) {
      if (!requireAuth("Войдите, чтобы отвечать на комментарии.")) return;
      state.replyingTo = {
        newsId: replyBtn.dataset.replyNews,
        commentId: replyBtn.dataset.replyComment,
        author: replyBtn.dataset.replyAuthor
      };
      renderActiveView();
      const card = viewRoot.querySelector(`[data-news-id="${CSS.escape(state.replyingTo.newsId)}"]`);
      const input = card && card.querySelector(".comment-text-input");
      if (input) {
        input.value = `@${state.replyingTo.author} `;
        input.focus();
      }
      return;
    }

    if (e.target.closest("[data-cancel-reply]")) {
      state.replyingTo = { newsId: null, commentId: null, author: null };
      renderActiveView();
      return;
    }

    const newsChip = e.target.closest("[data-news-chip]");
    if (newsChip) {
      state.newsFilter = newsChip.dataset.newsChip;
      state.newsPage = 1;
      renderActiveView();
      return;
    }

    // Bike tooltip tap
    const bikeChip = e.target.closest("[data-bike-hover]");
    if (bikeChip) {
      e.stopPropagation();
      showBikeTooltip(bikeChip);
      return;
    }

    // Favorites
    const favRental = e.target.closest("[data-fav-rental]");
    if (favRental) {
      e.stopPropagation();
      return toggleFavorite("rentals", favRental.dataset.favRental);
    }
    const favShop = e.target.closest("[data-fav-shop]");
    if (favShop) {
      e.stopPropagation();
      return toggleFavorite("shops", favShop.dataset.favShop);
    }
    const favEvent = e.target.closest("[data-fav-event]");
    if (favEvent) {
      e.stopPropagation();
      return toggleFavorite("events", favEvent.dataset.favEvent);
    }

    // Rentals
    const mapModeBtn = e.target.closest("[data-map-mode]");
    if (mapModeBtn) {
      state.rentalsMapMode = mapModeBtn.dataset.mapMode;
      renderActiveView();
      return;
    }

    const focusMapBtn = e.target.closest("[data-focus-rental-map]");
    if (focusMapBtn) {
      e.stopPropagation();
      const targetId = focusMapBtn.dataset.focusRentalMap;
      if (targetId === "all") {
        state.focusedRentalId = null;
        state.selectedRentalId = null;
        state.selectedFromMap = false;
        renderActiveView({ fitAll: true });
      } else {
        state.focusedRentalId = targetId;
        state.selectedRentalId = targetId;
        state.selectedFromMap = false;
        state.rentalsMapMode = "yandex";
        state.rentalsMobileView = "map";
        renderActiveView({ flyToId: targetId, openPopupId: targetId });
        const mapEl = viewRoot.querySelector(".map-panel");
        if (mapEl && typeof mapEl.scrollIntoView === "function") {
          mapEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      }
      return;
    }

    const rentalsMobileBtn = e.target.closest("[data-rentals-mobile]");
    if (rentalsMobileBtn) {
      state.rentalsMobileView = rentalsMobileBtn.dataset.rentalsMobile;
      renderActiveView();
      if (state.rentalsMobileView === "map" && yandexLeafletMap) {
        setTimeout(() => yandexLeafletMap.invalidateSize(), 60);
      }
      return;
    }

    const mapPin = e.target.closest("[data-pin-id]");
    if (mapPin) {
      state.selectedRentalId = mapPin.dataset.pinId;
      state.selectedFromMap = true;
      renderActiveView();
      const card = viewRoot.querySelector(`[data-rental-card="${CSS.escape(state.selectedRentalId)}"]`);
      if (card && typeof card.scrollIntoView === "function") {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    const openRentalEl = e.target.closest("[data-open-rental]");
    if (openRentalEl) {
      e.stopPropagation();
      navigateTo(`#/rentals/${openRentalEl.dataset.openRental}`);
      return;
    }

    const selectRentalCard = e.target.closest("[data-select-rental]");
    if (selectRentalCard) {
      if (e.target.closest("a, button")) return;
      const rId = selectRentalCard.dataset.selectRental;
      state.selectedRentalId = rId;
      state.focusedRentalId = rId;
      state.selectedFromMap = false;
      renderActiveView({ flyToId: rId, openPopupId: rId });
      return;
    }

    // Shops & Wishlist
    const shopModeBtn = e.target.closest("[data-shop-mode]");
    if (shopModeBtn) {
      navigateTo(shopModeBtn.dataset.shopMode === "wishlist" ? "#/shops/wishlist" : "#/shops");
      return;
    }

    const removeWlBtn = e.target.closest("[data-remove-wishlist]");
    if (removeWlBtn) {
      if (!requireAuth()) return;
      state.wishlist = state.wishlist.filter((w) => w.id !== removeWlBtn.dataset.removeWishlist);
      saveUserData();
      renderActiveView();
      showToast("Удалено из списка желаемого");
      return;
    }

    const openAlertBtn = e.target.closest("[data-open-alert-menu]");
    if (openAlertBtn) {
      e.stopPropagation();
      if (!requireAuth("Войдите, чтобы добавлять товары в список желаемого.")) return;
      const key = openAlertBtn.dataset.openAlertMenu;
      if (state.openShopAlertKey === key) {
        closeWishlistPopover();
        return;
      }
      const prod = DATA.products.find((p) => p.id === openAlertBtn.dataset.alertProduct);
      const variantLabel = openAlertBtn.dataset.alertVariant || (prod && prod.variants[0] ? prod.variants[0].label : "");
      const bestRaw = openAlertBtn.dataset.alertBest;
      const bestPrice = bestRaw ? Number(bestRaw) : Infinity;
      state.alertDraftMode = "discount";
      openWishlistPopover(openAlertBtn, prod, variantLabel, key, bestPrice);
      return;
    }

    const openShopProductEl = e.target.closest("[data-open-shop-product]");
    if (openShopProductEl) {
      const targetId = openShopProductEl.dataset.openShopProduct;
      state.shopsFilter.category = "all";
      state.shopsSelectedId = targetId;
      state.shopsFilter.productId = targetId;
      state.shopsFilter.variantIdx = Number(openShopProductEl.dataset.variantIdx || 0);
      state.shopsFilter.galleryIdx = 0;
      navigateTo(`#/shops/item/${encodeURIComponent(targetId)}`);
      return;
    }

    if (e.target.closest("[data-shop-back-catalog]")) {
      state.openShopAlertKey = null;
      navigateTo("#/shops");
      return;
    }

    const shopCatBtn = e.target.closest("[data-shop-cat]");
    if (shopCatBtn) {
      state.shopsFilter.category = shopCatBtn.dataset.shopCat;
      state.shopsFilter.subcategory = shopCatBtn.dataset.shopSubcatJump || "all";
      state.shopsFilter.variantIdx = 0;
      state.shopsFilter.galleryIdx = 0;
      state.openShopAlertKey = null;
      if (state.shopsSelectedId) {
        navigateTo("#/shops");
      } else {
        renderActiveView();
      }
      return;
    }

    const shopMoreBtn = e.target.closest("[data-shop-show-more]");
    if (shopMoreBtn) {
      const category = shopMoreBtn.dataset.shopShowMore;
      const group = `${category}:${state.shopsFilter.subcategory || "all"}`;
      const previous = state.shopVisibleCounts.get(group) || SHOP_PAGE_SIZE;
      state.shopVisibleCounts.set(group, previous + SHOP_PAGE_SIZE);
      renderActiveView();
      const section = viewRoot.querySelector(`[data-shop-section="${CSS.escape(category)}"]`);
      section?.querySelectorAll("[data-select-product]")[previous]?.focus({ preventScroll: true });
      return;
    }

    const shopSubcatBtn = e.target.closest("[data-shop-subcat]");
    if (shopSubcatBtn) {
      state.shopsFilter.subcategory = shopSubcatBtn.dataset.shopSubcat || "all";
      state.shopsFilter.variantIdx = 0;
      state.shopsFilter.galleryIdx = 0;
      state.openShopAlertKey = null;
      renderActiveView();
      return;
    }

    const selectProductBtn = e.target.closest("[data-select-product]");
    if (selectProductBtn) {
      const targetId = selectProductBtn.dataset.selectProduct;
      state.shopsSelectedId = targetId;
      state.shopsFilter.productId = targetId;
      state.shopsFilter.variantIdx = 0;
      state.shopsFilter.galleryIdx = 0;
      state.openShopAlertKey = null;
      navigateTo(`#/shops/item/${encodeURIComponent(targetId)}`);
      return;
    }

    const galleryThumb = e.target.closest("[data-shop-gallery]");
    if (galleryThumb) {
      state.shopsFilter.galleryIdx = Number(galleryThumb.dataset.shopGallery);
      renderActiveView();
      return;
    }

    const selectVariantBtn = e.target.closest("[data-select-variant]");
    if (selectVariantBtn) {
      state.shopsFilter.variantIdx = Number(selectVariantBtn.dataset.selectVariant);
      state.openShopAlertKey = null;
      renderActiveView();
      return;
    }

    const likeReviewBtn = e.target.closest("[data-like-review]");
    if (likeReviewBtn) return toggleReviewLike(likeReviewBtn.dataset.likeReview);

    // Events & Locals
    const eventsTabBtn = e.target.closest("[data-events-tab]");
    if (eventsTabBtn) {
      const nextTab = eventsTabBtn.dataset.eventsTab === "locals" ? "locals" : "races";
      if (state.eventsTab !== nextTab) {
        state.eventsTab = nextTab;
        renderActiveView();
      }
      return;
    }

    const raceRegionBtn = e.target.closest("[data-race-region]");
    if (raceRegionBtn) {
      state.eventsFilter.region = raceRegionBtn.dataset.raceRegion;
      renderActiveView();
      return;
    }

    const raceStatusBtn = e.target.closest("[data-race-status]");
    if (raceStatusBtn) {
      state.eventsFilter.status = raceStatusBtn.dataset.raceStatus;
      renderActiveView();
      return;
    }

    const raceSourceBtn = e.target.closest("[data-race-source]");
    if (raceSourceBtn) {
      state.eventsFilter.source = raceSourceBtn.dataset.raceSource;
      renderActiveView();
      return;
    }

    if (e.target.closest("[data-clear-races-search]")) {
      state.eventsFilter.query = "";
      renderActiveView();
      viewRoot.querySelector("[data-races-search]")?.focus({ preventScroll: true });
      return;
    }

    const localCatBtn = e.target.closest("[data-local-cat]");
    if (localCatBtn) {
      state.localsFilter.category = localCatBtn.dataset.localCat;
      renderActiveView();
      return;
    }

    const localPlatformBtn = e.target.closest("[data-local-platform]");
    if (localPlatformBtn) {
      state.localsFilter.platform = localPlatformBtn.dataset.localPlatform;
      renderActiveView();
      return;
    }

    if (e.target.closest("[data-clear-locals-search]")) {
      state.localsFilter.query = "";
      renderActiveView();
      viewRoot.querySelector("[data-locals-search]")?.focus({ preventScroll: true });
      return;
    }

    const toggleEvExpand = e.target.closest("[data-toggle-event-expand]");
    if (toggleEvExpand) {
      if (Date.now() - state.justSwipedAt < 250) return;
      const evId = toggleEvExpand.dataset.toggleEventExpand;
      state.expandedEventId = state.expandedEventId === evId ? null : evId;
      renderActiveView();
      return;
    }

    const toggleEvReviews = e.target.closest("[data-toggle-event-reviews]");
    if (toggleEvReviews) {
      const evId = toggleEvReviews.dataset.toggleEventReviews;
      const idx = state.openEventReviewsIds.indexOf(evId);
      if (idx === -1) state.openEventReviewsIds.push(evId);
      else state.openEventReviewsIds.splice(idx, 1);
      renderActiveView();
      return;
    }

    // Forum
    const forumFilterBtn = e.target.closest("[data-forum-filter]");
    if (forumFilterBtn) {
      state.forumFilter = forumFilterBtn.dataset.forumFilter;
      renderActiveView();
      return;
    }

    const toggleForumThread = e.target.closest("[data-toggle-forum-thread]");
    if (toggleForumThread) {
      const fpId = toggleForumThread.dataset.toggleForumThread;
      const idx = state.openForumThreadIds.indexOf(fpId);
      if (idx === -1) state.openForumThreadIds.push(fpId);
      else state.openForumThreadIds.splice(idx, 1);
      renderActiveView();
      return;
    }

    const likeForumBtn = e.target.closest("[data-like-forum]");
    if (likeForumBtn) return toggleForumLike(likeForumBtn.dataset.likeForum);

    const likeForumReplyBtn = e.target.closest("[data-like-forum-reply]");
    if (likeForumReplyBtn) return toggleForumReplyLike(likeForumReplyBtn.dataset.likeForumReply);

    const repostForumBtn = e.target.closest("[data-repost-forum]");
    if (repostForumBtn) {
      const fp = DATA.forumPosts.find((p) => p.id === repostForumBtn.dataset.repostForum);
      if (fp) {
        const idx = state.repostedForumIds.indexOf(fp.id);
        if (idx === -1) {
          state.repostedForumIds.push(fp.id);
          fp.reposts += 1;
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(`${window.location.href.split("#")[0]}#/forum/${fp.id}`).catch(() => {});
            }
          } catch (_) {
            // ignore
          }
          saveUserData();
          renderActiveView();
          showToast("Ссылка на пост скопирована");
        } else {
          state.repostedForumIds.splice(idx, 1);
          fp.reposts = Math.max(0, fp.reposts - 1);
          saveUserData();
          renderActiveView();
          showToast("Репост отменён");
        }
      }
      return;
    }

    const replyForumBtn = e.target.closest("[data-reply-forum]");
    if (replyForumBtn) {
      if (!requireAuth("Войдите, чтобы отвечать на посты форума.")) return;
      state.replyingForumTo = {
        postId: replyForumBtn.dataset.replyForum,
        author: replyForumBtn.dataset.replyAuthor
      };
      renderActiveView();
      const postEl = viewRoot.querySelector(`[data-forum-id="${CSS.escape(state.replyingForumTo.postId)}"]`);
      const input = postEl && postEl.querySelector(".forum-reply-input");
      if (input) {
        input.value = `@${state.replyingForumTo.author} `;
        input.focus();
      }
      return;
    }

    if (e.target.closest("[data-cancel-forum-reply]")) {
      state.replyingForumTo = { postId: null, author: null };
      renderActiveView();
    }
  });

  // Bike hover preview in viewRoot & modalBody
  [viewRoot, modalBody].forEach((container) => {
    container.addEventListener("mouseover", (e) => {
      const chip = e.target.closest("[data-bike-hover]");
      if (chip) showBikeTooltip(chip);
    });
    container.addEventListener("mouseout", (e) => {
      const chip = e.target.closest("[data-bike-hover]");
      if (chip && (!e.relatedTarget || !chip.contains(e.relatedTarget))) hideBikeTooltip();
    });
    container.addEventListener("focusin", (e) => {
      const chip = e.target.closest("[data-bike-hover]");
      if (chip) showBikeTooltip(chip);
    });
    container.addEventListener("focusout", (e) => {
      const chip = e.target.closest("[data-bike-hover]");
      if (chip) hideBikeTooltip();
    });
  });

  // viewRoot change events (filters, wishlist mode, profile file uploads, profile bulk checkboxes)
  viewRoot.addEventListener("change", (e) => {
    const profToggleAll = e.target.closest("[data-bulk-toggle-all='profile']");
    if (profToggleAll) {
      const visible = getProfileLikedVisibleKeys();
      if (profToggleAll.checked) {
        visible.forEach((k) => state.profileSelectedKeys.add(k));
      } else {
        visible.forEach((k) => state.profileSelectedKeys.delete(k));
      }
      renderActiveView();
      viewRoot.querySelector("[data-bulk-toggle-all]")?.focus({ preventScroll: true });
      return;
    }
    const profItemChk = e.target.closest("[data-bulk-item='profile']");
    if (profItemChk) {
      const key = profItemChk.dataset.bulkKey;
      if (profItemChk.checked) state.profileSelectedKeys.add(key);
      else state.profileSelectedKeys.delete(key);
      renderActiveView();
      viewRoot.querySelector(`[data-bulk-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
      return;
    }
    const id = e.target.id;
    if (id === "rentalDistrict") {
      state.rentalsFilter.district = e.target.value;
      renderActiveView();
    } else if (id === "rentalClass") {
      state.rentalsFilter.bikeClass = e.target.value;
      renderActiveView();
    } else if (id === "rentalBudget") {
      state.rentalsFilter.maxBudget = e.target.value;
      renderActiveView();
    } else if (id === "rentalOnlyGear") {
      state.rentalsFilter.onlyGear = e.target.checked;
      renderActiveView();
    } else if (id === "rentalOnlyGuide") {
      state.rentalsFilter.onlyGuide = e.target.checked;
      renderActiveView();
    } else if (id === "rentalOnlyFresh") {
      state.rentalsFilter.onlyFresh = e.target.checked;
      renderActiveView();
    } else if (e.target.classList.contains("wishlist-mode-select")) {
      const wl = state.wishlist.find((w) => w.id === e.target.dataset.wlModeId);
      if (wl) {
        wl.mode = e.target.value;
        saveUserData();
        renderActiveView();
        showToast("Условие оповещения обновлено");
      }
    } else if (id === "profileBannerFile") {
      const u = getCurrentUser();
      const file = e.target.files && e.target.files[0];
      if (u && file) {
        readImageFile(file, (dataUrl) => {
          u.bannerUrl = dataUrl;
          saveUserData();
          renderActiveView();
          showToast("Баннер профиля обновлён");
        });
      }
    } else if (id === "profileAvatarFile") {
      const u = getCurrentUser();
      const file = e.target.files && e.target.files[0];
      if (u && file) {
        readImageFile(file, (dataUrl) => {
          u.avatarUrl = dataUrl;
          saveUserData();
          updateAuthTopbar();
          renderActiveView();
          showToast("Аватар обновлён");
        });
      }
    }
  });

  // viewRoot submit events (News comment, Wishlist save, Shop review, Event review, Forum post, Forum reply)
  viewRoot.addEventListener("submit", (e) => {
    if (e.target.classList.contains("news-comment-form")) {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставлять комментарии к новостям.")) return;
      const user = getCurrentUser();
      const newsId = e.target.dataset.newsId;
      const item = DATA.news.find((n) => n.id === newsId);
      if (!item) return;

      const input = e.target.querySelector(".comment-text-input");
      let text = input ? input.value.trim() : "";
      const replyAuthor = state.replyingTo.newsId === newsId ? state.replyingTo.author : null;
      if (replyAuthor && text.startsWith(`@${replyAuthor}`)) text = text.slice(replyAuthor.length + 1).trim();
      if (!text) return showToast("Введите текст комментария");

      item.comments.push({
        id: "c-" + Date.now(),
        author: user.nick,
        time: "Только что",
        text,
        likes: 0,
        replyTo: replyAuthor
      });
      state.replyingTo = { newsId: null, commentId: null, author: null };
      renderActiveView();
      showToast("Комментарий опубликован");
      return;
    }

    if (e.target.id === "shopReviewForm") {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставить отзыв о товаре.")) return;
      const user = getCurrentUser();
      const product = DATA.products.find((p) => p.id === e.target.dataset.productId);
      if (!product) return;

      const rating = Number(document.getElementById("shopReviewRating").value);
      const text = document.getElementById("shopReviewText").value.trim();

      const prevCount = product.reviewsCount || 0;
      const nextCount = prevCount + 1;
      product.rating = Math.round((((product.rating || 5) * prevCount + rating) / nextCount) * 10) / 10;
      product.reviewsCount = nextCount;
      product.reviews.unshift({ id: "pr-" + Date.now(), author: user.nick, rating, time: "Только что", text, likes: 0 });
      renderActiveView();
      showToast(`Отзыв добавлен · ★ ${product.rating.toFixed(1)}`);
      return;
    }

    if (e.target.classList.contains("event-review-form")) {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставить отзыв о прохвате.")) return;
      const user = getCurrentUser();
      const ev = DATA.events.find((x) => x.id === e.target.dataset.eventId);
      if (!ev) return;

      const rating = Number(e.target.querySelector(".event-review-rating").value);
      const text = e.target.querySelector(".event-review-text").value.trim();

      const prevCount = ev.reviewsCount || 0;
      const nextCount = prevCount + 1;
      ev.rating = Math.round((((ev.rating || 5) * prevCount + rating) / nextCount) * 10) / 10;
      ev.reviewsCount = nextCount;
      ev.reviews.unshift({ id: "er-" + Date.now(), author: user.nick, rating, time: "Только что", text, likes: 0 });
      renderActiveView();
      showToast(`Отзыв добавлен · ★ ${ev.rating.toFixed(1)}`);
      return;
    }

    if (e.target.id === "forumComposerForm") {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы публиковать посты на форуме.")) return;
      const user = getCurrentUser();
      const text = document.getElementById("forumPostText").value.trim();
      const tag = document.getElementById("forumPostTag").value;
      const motif = document.getElementById("forumPostMotif").value || null;
      if (!text) return showToast("Напишите текст поста");

      DATA.forumPosts.unshift({
        id: "fp-" + Date.now(),
        author: user.nick,
        handle: "@" + user.nick.toLowerCase().replace(/\s+/g, "_"),
        time: "Только что",
        tag,
        text,
        motif,
        accent: "#FF5A1F",
        likes: 0,
        reposts: 0,
        views: 1,
        replies: []
      });
      renderActiveView();
      showToast("Пост опубликован на форуме");
      return;
    }

    if (e.target.classList.contains("forum-reply-form")) {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы отвечать на форуме.")) return;
      const user = getCurrentUser();
      const fpId = e.target.dataset.forumId;
      const fp = DATA.forumPosts.find((p) => p.id === fpId);
      if (!fp) return;

      const input = e.target.querySelector(".forum-reply-input");
      let text = input ? input.value.trim() : "";
      const replyAuthor = state.replyingForumTo.postId === fpId ? state.replyingForumTo.author : null;
      if (replyAuthor && text.startsWith(`@${replyAuthor}`)) text = text.slice(replyAuthor.length + 1).trim();
      if (!text) return showToast("Введите текст ответа");

      fp.replies = fp.replies || [];
      fp.replies.push({
        id: "fr-" + Date.now(),
        author: user.nick,
        time: "Только что",
        text,
        likes: 0,
        replyTo: replyAuthor
      });
      state.replyingForumTo = { postId: null, author: null };
      renderActiveView();
      showToast("Ответ добавлен");
    }
  });

  // Floating Wishlist Popover Events (body-level #wishlistPopoverRoot)
  if (wishlistPopoverRoot) {
    wishlistPopoverRoot.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target.closest("[data-close-alert-menu]")) {
        closeWishlistPopover();
      }
    });

    wishlistPopoverRoot.addEventListener("change", (e) => {
      if (e.target.name === "alertMode") {
        state.alertDraftMode = e.target.value;
        const form = e.target.closest("form");
        if (form) {
          form.querySelectorAll(".alert-option").forEach((lbl) => {
            const inp = lbl.querySelector("input[name='alertMode']");
            lbl.classList.toggle("is-selected", Boolean(inp && inp.checked));
          });
          const field = form.querySelector("[data-threshold-field]");
          if (field) field.classList.toggle("hidden", state.alertDraftMode !== "below");
        }
      }
    });

    wishlistPopoverRoot.addEventListener("submit", (e) => {
      if (!e.target.classList.contains("shop-alert-inline-form")) return;
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы добавлять товары в список желаемого.")) return;
      const productId = e.target.dataset.productId;
      const variantLabel = e.target.dataset.variantLabel;
      const product = DATA.products.find((p) => p.id === productId);
      if (!product) return;

      const modeInput = e.target.querySelector("input[name='alertMode']:checked");
      const mode = modeInput ? modeInput.value : "discount";
      const priceInput = e.target.querySelector("#inlineAlertPrice");
      const targetPrice = mode === "below" && priceInput ? Number(priceInput.value) : null;
      if (mode === "below" && (!targetPrice || targetPrice <= 0)) {
        return showToast("Укажите корректный порог цены в ₽");
      }

      const existing = state.wishlist.find((w) => w.productId === product.id && w.variantLabel === variantLabel);
      if (existing) {
        existing.mode = mode;
        existing.targetPrice = targetPrice;
      } else {
        state.wishlist.unshift({
          id: "wl-" + Date.now(),
          productId: product.id,
          productName: product.name,
          variantLabel,
          mode,
          targetPrice,
          createdAt: "Только что"
        });
      }

      closeWishlistPopover();
      saveUserData();
      renderActiveView();
      showToast("Добавлено в список желаемого");
    });
  }

  // Modal Body Events (Rental Modal, Auth Modal, Settings Modal, Report Modal)
  modalBody.addEventListener("click", (e) => {
    const lbTarget = e.target.closest("[data-lightbox-src]");
    if (lbTarget) {
      e.stopPropagation();
      openLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxCaption || lbTarget.getAttribute("alt") || "");
      return;
    }

    const focusMapBtn = e.target.closest("[data-focus-rental-map]");
    if (focusMapBtn) {
      const targetId = focusMapBtn.dataset.focusRentalMap;
      if (targetId === "all") {
        state.focusedRentalId = null;
        state.selectedRentalId = null;
        state.selectedFromMap = false;
        closeModal();
        renderActiveView({ fitAll: true });
      } else {
        state.focusedRentalId = targetId;
        state.selectedRentalId = targetId;
        state.selectedFromMap = false;
        state.rentalsMapMode = "yandex";
        state.rentalsMobileView = "map";
        closeModal();
        renderActiveView({ flyToId: targetId, openPopupId: targetId });
        const mapEl = viewRoot.querySelector(".map-panel");
        if (mapEl && typeof mapEl.scrollIntoView === "function") {
          mapEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      }
      return;
    }

    const openProfile = e.target.closest("[data-open-profile]");
    if (openProfile) {
      closeModal(true);
      navigateTo(`#/profile/${encodeURIComponent(openProfile.dataset.openProfile)}`);
      return;
    }

    const reportBtn = e.target.closest("button[data-report-key]");
    if (reportBtn) {
      openModal("report", reportBtn.dataset.reportKey, reportBtn.dataset.reportLabel);
      return;
    }

    if (e.target.closest("[data-close-modal]")) {
      closeModal();
      return;
    }

    const authTabBtn = e.target.closest("[data-auth-tab]");
    if (authTabBtn) {
      state.authModalTab = authTabBtn.dataset.authTab;
      state.authError = "";
      if (state.authModalTab === "telegram") state.tgStep = 1;
      renderModalContent();
      return;
    }

    const togglePassBtn = e.target.closest("[data-toggle-pass]");
    if (togglePassBtn) {
      const key = togglePassBtn.dataset.togglePass;
      state.showPass[key] = !state.showPass[key];
      const wrap = togglePassBtn.closest(".pass-wrap");
      const inp = wrap ? wrap.querySelector("input") : null;
      if (inp) inp.type = state.showPass[key] ? "text" : "password";
      togglePassBtn.innerHTML = iconEye(state.showPass[key]);
      togglePassBtn.setAttribute("aria-label", state.showPass[key] ? "Скрыть пароль" : "Показать пароль");
      return;
    }

    if (e.target.closest("#tgNextStepBtn")) {
      const inp = document.getElementById("tgHandleInput");
      const raw = inp ? inp.value.trim() : "";
      if (!raw || raw === "@") {
        state.authError = "Укажите никнейм в Telegram";
        renderModalContent();
        return;
      }
      state.authError = "";
      state.tgDraftNick = raw.startsWith("@") ? raw : "@" + raw;
      state.tgStep = 2;
      renderModalContent();
      return;
    }

    if (e.target.closest("#tgBackStepBtn")) {
      state.tgStep = 1;
      state.authError = "";
      renderModalContent();
      return;
    }

    if (e.target.closest("#tgConfirmBtn")) {
      const cleanNick = (state.tgDraftNick || "@MotoRider_TG").replace(/^@/, "").trim() || "MotoRider_TG";
      const accounts = loadAccounts();
      let account = accounts.find((a) => a.nick.toLowerCase() === cleanNick.toLowerCase());
      if (!account) {
        account = {
          nick: cleanNick,
          initials: getInitials(cleanNick),
          avatarPreset: state.authDraftAvatarPreset || "helmet",
          avatarUrl: state.authDraftAvatarUrl || null,
          bannerPreset: "rally",
          bannerUrl: null,
          joinedAt: "Сегодня",
          bike: "Эндуро 300",
          city: "Москва / МО",
          status: "Подключился через Telegram",
          email: "",
          phone: "",
          birthday: "",
          password: "",
          privacy: { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true }
        };
        accounts.push(account);
        saveAccounts(accounts);
      }
      state.authError = "";
      completeLogin(account, `Вход через Telegram выполнен (${account.nick})`);
      return;
    }

    function updatePresetSwatches(attrName, activeVal, fileInputId, fileBtnText) {
      modalBody.querySelectorAll(`[${attrName}]`).forEach((btn) => {
        btn.classList.toggle("is-active", activeVal !== null && btn.getAttribute(attrName) === activeVal);
      });
      const fileInput = fileInputId ? document.getElementById(fileInputId) : null;
      const labelSpan = fileInput && fileInput.parentElement ? fileInput.parentElement.querySelector("span") : null;
      if (labelSpan && fileBtnText) {
        labelSpan.textContent = fileBtnText;
      }
    }

    const regPreset = e.target.closest("[data-reg-avatar-preset]");
    if (regPreset) {
      state.authDraftAvatarPreset = regPreset.dataset.regAvatarPreset;
      state.authDraftAvatarUrl = null;
      updatePresetSwatches("data-reg-avatar-preset", state.authDraftAvatarPreset, "regAvatarFile", "Загрузить фото");
      return;
    }

    const setAvPreset = e.target.closest("[data-set-avatar-preset]");
    if (setAvPreset) {
      state.settingsDraftAvatarPreset = setAvPreset.dataset.setAvatarPreset;
      state.settingsDraftAvatarUrl = null;
      updatePresetSwatches("data-set-avatar-preset", state.settingsDraftAvatarPreset, "setAvatarFile", "Загрузить фото");
      return;
    }

    const setBnPreset = e.target.closest("[data-set-banner-draft]");
    if (setBnPreset) {
      state.settingsDraftBannerPreset = setBnPreset.dataset.setBannerDraft;
      state.settingsDraftBannerUrl = null;
      updatePresetSwatches("data-set-banner-draft", state.settingsDraftBannerPreset, "setBannerFile", "Загрузить фон");
      return;
    }

    const bikeChip = e.target.closest("[data-bike-hover]");
    if (bikeChip) {
      e.stopPropagation();
      showBikeTooltip(bikeChip);
      return;
    }

    const favRental = e.target.closest("[data-fav-rental]");
    if (favRental) {
      toggleFavorite("rentals", favRental.dataset.favRental);
    }
  });

  modalBody.addEventListener("change", (e) => {
    function markFileUploaded(attrName, fileInputId, text) {
      modalBody.querySelectorAll(`[${attrName}]`).forEach((btn) => btn.classList.remove("is-active"));
      const fileInput = document.getElementById(fileInputId);
      const labelSpan = fileInput && fileInput.parentElement ? fileInput.parentElement.querySelector("span") : null;
      if (labelSpan) labelSpan.textContent = text;
    }

    if (e.target.id === "regAvatarFile") {
      const file = e.target.files && e.target.files[0];
      if (file) {
        readImageFile(file, (url) => {
          state.authDraftAvatarUrl = url;
          markFileUploaded("data-reg-avatar-preset", "regAvatarFile", "Фото загружено ✓");
        });
      }
    } else if (e.target.id === "setAvatarFile") {
      const file = e.target.files && e.target.files[0];
      if (file) {
        readImageFile(file, (url) => {
          state.settingsDraftAvatarUrl = url;
          markFileUploaded("data-set-avatar-preset", "setAvatarFile", "Своё фото ✓");
        });
      }
    } else if (e.target.name === "reportReason") {
      const form = e.target.closest("#reportForm");
      if (form) {
        form.querySelectorAll(".alert-option").forEach((lbl) => {
          const inp = lbl.querySelector("input[name='reportReason']");
          lbl.classList.toggle("is-selected", Boolean(inp && inp.checked));
        });
      }
    } else if (e.target.id === "setBannerFile") {
      const file = e.target.files && e.target.files[0];
      if (file) {
        readImageFile(file, (url) => {
          state.settingsDraftBannerUrl = url;
          markFileUploaded("data-set-banner-draft", "setBannerFile", "Свой фон ✓");
        });
      }
    }
  });

  modalBody.addEventListener("input", (e) => {
    const id = e.target.id;
    const setInlineFieldError = (errId, msg) => {
      const el = document.getElementById(errId);
      if (!el) return;
      el.textContent = msg || "";
      el.classList.toggle("hidden", !msg);
    };

    if (id === "regPhone" || id === "forgotPhone") {
      const formatted = formatRuPhone(e.target.value);
      e.target.value = formatted;
      state.authDraftPhone = formatted;
      if (id === "regPhone") {
        const digits = normalizePhone(formatted);
        setInlineFieldError("regPhoneError", formatted && digits.length !== 11 ? "Укажите все 11 цифр номера РФ" : "");
      }
      return;
    }

    if (id === "loginIdentifier") {
      const val = e.target.value;
      if (!/[a-zA-Zа-яА-Я@]/.test(val) && /^[+\d(\s-]/.test(val)) {
        const formatted = formatRuPhone(val);
        e.target.value = formatted;
        state.authDraftPhone = formatted;
      } else {
        state.authDraftPhone = val;
      }
      return;
    }

    if (id === "regNick") {
      const nick = e.target.value.trim();
      state.authDraftNick = e.target.value;
      if (nick && nick.length < 3) {
        setInlineFieldError("regNickError", "Минимум 3 символа");
      } else if (nick && loadAccounts().some((a) => a.nick.toLowerCase() === nick.toLowerCase())) {
        setInlineFieldError("regNickError", "Этот никнейм уже занят");
      } else {
        setInlineFieldError("regNickError", "");
      }
      return;
    }

    if (id === "regPassword" || id === "regPasswordConfirm") {
      const passEl = document.getElementById("regPassword");
      const confEl = document.getElementById("regPasswordConfirm");
      const pass = passEl ? passEl.value : "";
      const conf = confEl ? confEl.value : "";

      const meter = document.getElementById("regStrengthMeter");
      const fill = document.getElementById("regStrengthFill");
      const label = document.getElementById("regStrengthLabel");
      if (meter && fill && label) {
        const st = calcPasswordStrength(pass);
        meter.classList.toggle("hidden", !pass);
        fill.style.width = `${st.pct}%`;
        fill.style.background = st.color;
        label.textContent = st.label;
      }

      setInlineFieldError("regPassError", pass && pass.length < 6 ? "Пароль должен быть от 6 символов" : "");
      setInlineFieldError("regConfirmError", conf && conf !== pass ? "Пароли не совпадают" : "");
      return;
    }

    if (id === "regEmail") {
      const email = e.target.value.trim();
      setInlineFieldError("regEmailError", email && !isValidEmail(email) ? "Некорректный формат email" : "");
    }
  });

  modalBody.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.closest("#accountSettingsForm") && e.target.tagName === "INPUT") {
      e.preventDefault();
      const form = e.target.closest("#accountSettingsForm");
      const inputs = Array.from(form.querySelectorAll("input:not([type='file']):not([type='checkbox']):not(.hidden)"));
      const curIdx = inputs.indexOf(e.target);
      if (curIdx !== -1 && curIdx + 1 < inputs.length) {
        inputs[curIdx + 1].focus();
      }
    }
  });

  modalBody.addEventListener("submit", (e) => {
    if (e.target.id === "rentalReviewForm") {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставить отзыв о прокате.")) return;
      const user = getCurrentUser();
      const rental = DATA.rentals.find((r) => r.id === e.target.dataset.rentalId);
      if (!rental) return;

      const rating = Number(document.getElementById("reviewRating").value);
      const text = document.getElementById("reviewText").value.trim();

      const prevCount = rental.reviewsCount || 0;
      const nextCount = prevCount + 1;
      rental.rating = Math.round((((rental.rating || 5) * prevCount + rating) / nextCount) * 10) / 10;
      rental.reviewsCount = nextCount;
      rental.reviews.unshift({ author: user.nick, rating, text });

      renderModalContent();
      renderActiveView();
      showToast(`Отзыв добавлен · ★ ${rental.rating.toFixed(1)}`);
      return;
    }

    if (e.target.id === "authLoginForm") {
      e.preventDefault();
      const ident = document.getElementById("loginIdentifier").value.trim();
      const pass = document.getElementById("loginPassword").value;
      const rememberEl = document.getElementById("loginRemember");
      state.authDraftPhone = ident;

      if (!ident || !pass) {
        state.authError = "Введите телефон (или email) и пароль.";
        renderModalContent();
        return;
      }

      const accounts = loadAccounts();
      const identDigits = normalizePhone(ident);
      const matched = accounts.find((acc) => {
        if (identDigits.length >= 10 && normalizePhone(acc.phone) === identDigits) return true;
        if (acc.email && acc.email.toLowerCase() === ident.toLowerCase()) return true;
        if (acc.nick && acc.nick.toLowerCase() === ident.toLowerCase()) return true;
        return false;
      });

      if (!matched || matched.password !== pass) {
        state.authError = "Неверный телефон, email или пароль. Попробуйте снова или нажмите «Забыли пароль?».";
        renderModalContent();
        return;
      }

      state.rememberMe = Boolean(rememberEl && rememberEl.checked);
      state.authError = "";
      state.authDraftPhone = "";
      completeLogin(matched, `Вы вошли как ${matched.nick}`);
      return;
    }

    if (e.target.id === "authRegisterForm") {
      e.preventDefault();
      const nick = document.getElementById("regNick").value.trim();
      const phoneRaw = document.getElementById("regPhone").value.trim();
      const phone = formatRuPhone(phoneRaw);
      const phoneDigits = normalizePhone(phone);
      const password = document.getElementById("regPassword").value;
      const confirm = document.getElementById("regPasswordConfirm").value;
      const email = document.getElementById("regEmail").value.trim();

      state.authDraftNick = nick;
      state.authDraftPhone = phone || phoneRaw;

      const accounts = loadAccounts();
      if (nick.length < 3) {
        state.authError = "Никнейм должен содержать минимум 3 символа.";
        renderModalContent();
        return;
      }
      if (accounts.some((a) => a.nick.toLowerCase() === nick.toLowerCase())) {
        state.authError = "Этот никнейм уже занят другим райдером.";
        renderModalContent();
        return;
      }
      if (phoneDigits.length !== 11) {
        state.authError = "Введите корректный 11-значный номер телефона РФ.";
        renderModalContent();
        return;
      }
      if (accounts.some((a) => normalizePhone(a.phone) === phoneDigits)) {
        state.authError = "Аккаунт с этим номером телефона уже зарегистрирован.";
        renderModalContent();
        return;
      }
      if (password.length < 6) {
        state.authError = "Пароль должен содержать минимум 6 символов.";
        renderModalContent();
        return;
      }
      if (password !== confirm) {
        state.authError = "Пароли не совпадают.";
        renderModalContent();
        return;
      }
      if (email && !isValidEmail(email)) {
        state.authError = "Проверьте формат электронной почты.";
        renderModalContent();
        return;
      }

      const profile = {
        nick,
        initials: getInitials(nick),
        avatarPreset: state.authDraftAvatarPreset || "helmet",
        avatarUrl: state.authDraftAvatarUrl || null,
        bannerPreset: "rally",
        bannerUrl: null,
        joinedAt: "Сегодня",
        bike: "Эндуро 250–300",
        city: "Москва / МО",
        status: "Новый участник ENDURO.PULSE",
        email,
        phone,
        birthday: "",
        password,
        privacy: { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true }
      };
      accounts.push(profile);
      saveAccounts(accounts);
      state.authError = "";
      state.authDraftNick = "";
      state.authDraftPhone = "";
      completeLogin(profile, `Регистрация завершена! Привет, ${nick}`);
      return;
    }

    if (e.target.id === "forgotPasswordForm") {
      e.preventDefault();
      const phone = formatRuPhone(document.getElementById("forgotPhone").value.trim());
      const code = document.getElementById("forgotCode").value.trim();
      const newPass = document.getElementById("forgotNewPass").value;
      const phoneDigits = normalizePhone(phone);
      state.authDraftPhone = phone;

      const accounts = loadAccounts();
      const acc = accounts.find((a) => normalizePhone(a.phone) === phoneDigits);
      if (!acc) {
        state.authError = "Аккаунт с таким номером телефона не найден.";
        renderModalContent();
        return;
      }
      if (code !== "1234") {
        state.authError = "Неверный код подтверждения. В демо используйте код 1234.";
        renderModalContent();
        return;
      }
      if (newPass.length < 6) {
        state.authError = "Новый пароль должен быть не короче 6 символов.";
        renderModalContent();
        return;
      }

      acc.password = newPass;
      saveAccounts(accounts);
      state.authError = "";
      state.authModalTab = "login";
      renderModalContent();
      showToast("Пароль обновлён! Теперь войдите с новым паролем");
      return;
    }

    if (e.target.id === "accountSettingsForm") {
      e.preventDefault();
      const user = getCurrentUser();
      if (!user) return;
      const oldNick = user.nick;
      const newNick = document.getElementById("setNick").value.trim() || oldNick;

      user.nick = newNick;
      user.initials = getInitials(newNick);
      user.email = document.getElementById("setEmail").value.trim();
      user.phone = document.getElementById("setPhone").value.trim();
      user.birthday = document.getElementById("setBirthday").value;
      user.bike = document.getElementById("setBike").value.trim();
      user.city = document.getElementById("setCity").value.trim();
      user.avatarPreset = state.settingsDraftAvatarPreset || user.avatarPreset;
      user.avatarUrl = state.settingsDraftAvatarUrl;
      user.bannerPreset = state.settingsDraftBannerPreset || user.bannerPreset;
      user.bannerUrl = state.settingsDraftBannerUrl;
      user.privacy = {
        profilePublic: document.getElementById("privPublic").checked,
        showEmail: document.getElementById("privEmail").checked,
        showPhone: document.getElementById("privPhone").checked,
        showBirthday: document.getElementById("privBirthday").checked,
        showLiked: document.getElementById("privLiked").checked
      };

      if (newNick !== oldNick) {
        delete DATA.users[oldNick];
        DATA.users[newNick] = user;
        state.session = { nick: newNick };
        DATA.forumPosts.forEach((fp) => {
          if (fp.author === oldNick) fp.author = newNick;
          (fp.replies || []).forEach((r) => {
            if (r.author === oldNick) r.author = newNick;
          });
        });
        DATA.news.forEach((n) => {
          (n.comments || []).forEach((c) => {
            if (c.author === oldNick) c.author = newNick;
          });
        });
        [...DATA.rentals, ...DATA.products, ...DATA.events].forEach((ent) => {
          (ent.reviews || []).forEach((rv) => {
            if (rv.author === oldNick) rv.author = newNick;
          });
        });
        saveSession();
      } else {
        DATA.users[user.nick] = user;
      }

      const accounts = loadAccounts();
      const accIdx = accounts.findIndex((a) => a.nick === oldNick);
      if (accIdx !== -1) {
        accounts[accIdx] = { ...accounts[accIdx], ...user };
        saveAccounts(accounts);
      }

      saveUserData();
      updateAuthTopbar();
      closeModal(true);
      if (state.activeTab === "profile" && state.viewingProfileNick === oldNick) {
        navigateTo(`#/profile/${encodeURIComponent(newNick)}`);
      } else {
        renderActiveView();
      }
      showToast("Настройки профиля сохранены");
      return;
    }

    if (e.target.id === "reportForm") {
      e.preventDefault();
      const key = e.target.dataset.submitReportKey;
      const reasonInput = e.target.querySelector("input[name='reportReason']:checked");
      const reason = reasonInput ? reasonInput.value : "Другое";
      const detailsEl = e.target.querySelector("#reportDetails");
      const details = detailsEl ? detailsEl.value.trim() : "";
      if (key) {
        state.reports[key] = { reason, details, createdAt: "Только что" };
        if (!state.reportedKeys.includes(key)) {
          state.reportedKeys.push(key);
        }
      }
      closeModal(true);
      if (window.location.hash.startsWith("#/rentals/")) {
        syncFromHash();
      } else {
        renderActiveView();
      }
      showToast("Жалоба отправлена модераторам");
    }
  });

  // Inline search input in Events & Locals (preserve focus and caret)
  viewRoot.addEventListener("input", (e) => {
    const racesInput = e.target.closest("[data-races-search]");
    if (racesInput) {
      const pos = racesInput.selectionStart;
      state.eventsFilter.query = racesInput.value;
      renderActiveView();
      const fresh = viewRoot.querySelector("[data-races-search]");
      if (fresh) {
        fresh.focus({ preventScroll: true });
        if (typeof pos === "number") fresh.setSelectionRange(pos, pos);
      }
      return;
    }
    const localsInput = e.target.closest("[data-locals-search]");
    if (localsInput) {
      const pos = localsInput.selectionStart;
      state.localsFilter.query = localsInput.value;
      renderActiveView();
      const fresh = viewRoot.querySelector("[data-locals-search]");
      if (fresh) {
        fresh.focus({ preventScroll: true });
        if (typeof pos === "number") fresh.setSelectionRange(pos, pos);
      }
    }
  });

  // Keyboard accessibility
  viewRoot.addEventListener("keydown", (e) => {
    const tabBtn = e.target.closest("[role='tab'][data-events-tab]");
    if (tabBtn && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const nextTab = state.eventsTab === "races" ? "locals" : "races";
      state.eventsTab = nextTab;
      renderActiveView();
      viewRoot.querySelector(`[data-events-tab="${nextTab}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (e.key !== "Enter" && e.key !== " ") return;
    const pin = e.target.closest("[data-pin-id]");
    if (pin) {
      e.preventDefault();
      pin.click();
      return;
    }
    const card = e.target.closest("[data-select-rental], [data-open-rental], [data-toggle-news-expand], [data-select-product]");
    if (card && e.target === card) {
      e.preventDefault();
      card.click();
    }
  });

  // Image fallback (real photo -> SVG)
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!img || img.tagName !== "IMG" || !img.dataset) return;
      if (img.dataset.fallbackProduct) {
        const prod = DATA.products.find((p) => p.id === img.dataset.fallbackProduct);
        const parent = img.parentElement;
        if (prod && parent) {
          if (parent.classList.contains("shop-photo-frame")) {
            const nextIndex = Number(img.dataset.coverIndex || 0) + 1;
            const nextPhoto = prod.images?.filter(Boolean)[nextIndex];
            if (nextPhoto) {
              img.dataset.coverIndex = nextIndex;
              img.src = nextPhoto;
              return;
            }
          }
          parent.classList.remove("is-photo", "is-zoom");
          parent.innerHTML = renderProductPhotoFallback(prod, img.dataset.fallbackView || "side");
        }
      } else if (img.dataset.fallbackNews) {
        const mediaBox = img.closest(".news-vk-media");
        const card = img.closest(".news-card-feed");
        if (card) card.classList.add("is-no-media");
        if (mediaBox) mediaBox.remove();
        else {
          const homeLead = img.closest(".home-news-feature");
          if (homeLead) homeLead.classList.add("is-no-media");
          img.remove();
        }
      } else if (img.dataset.fallbackRacePoster) {
        const card = img.closest(".race-card");
        const wrap = img.closest(".race-poster-wrap");
        if (card) card.classList.add("is-no-poster");
        if (wrap) wrap.remove();
        else img.remove();
      } else if (img.dataset.fallbackLocalImg) {
        const thumb = img.closest(".local-feed-thumb");
        if (thumb) thumb.remove();
        else img.remove();
      } else if (img.dataset.fallbackEvent) {
        const ev = DATA.events.find((x) => x.id === img.dataset.fallbackEvent);
        const parent = img.parentElement;
        if (ev && parent) {
          parent.classList.remove("has-photo");
          img.outerHTML = renderEventCoverSvg(ev);
        }
      } else if (img.dataset.fallbackBikeRental) {
        const r = DATA.rentals.find((x) => x.id === img.dataset.fallbackBikeRental);
        const bike = r && r.bikes ? r.bikes[Number(img.dataset.fallbackBikeIdx)] : null;
        const parent = img.parentElement;
        if (bike && parent) {
          parent.innerHTML = renderBikePreviewSvg(bike);
        }
      } else if (img.dataset.fallbackRentalAvatar) {
        const r = DATA.rentals.find((x) => x.id === img.dataset.fallbackRentalAvatar);
        const parent = img.parentElement;
        if (r && parent) {
          parent.removeAttribute("data-lightbox-src");
          parent.style.cursor = "default";
          parent.innerHTML = `<div class="rental-avatar-fallback">${esc(getInitials(r.name))}</div>`;
        }
      }
    },
    true
  );

  // Touch swipe support for News & Events carousels
  let swipeTouchStart = null;
  viewRoot.addEventListener(
    "touchstart",
    (e) => {
      const box = e.target.closest("[data-swipe-kind]");
      const t = e.touches && e.touches[0];
      if (!box || !t) {
        swipeTouchStart = null;
        return;
      }
      swipeTouchStart = {
        x: t.clientX,
        y: t.clientY,
        kind: box.dataset.swipeKind,
        id: box.dataset.swipeId
      };
    },
    { passive: true }
  );

  viewRoot.addEventListener(
    "touchend",
    (e) => {
      if (!swipeTouchStart) return;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) {
        swipeTouchStart = null;
        return;
      }
      const dx = t.clientX - swipeTouchStart.x;
      const dy = t.clientY - swipeTouchStart.y;
      if (Math.abs(dx) >= 38 && Math.abs(dx) > Math.abs(dy)) {
        state.justSwipedAt = Date.now();
        stepEntitySlide(swipeTouchStart.kind, swipeTouchStart.id, dx < 0 ? 1 : -1);
      }
      swipeTouchStart = null;
    },
    { passive: true }
  );

  // Boot
  hydrateRacesAndLocalsFromCache();
  sanitizeUserData();
  applyTheme(state.theme);
  updateAuthTopbar();
  if (!window.location.hash) {
    window.history.replaceState(null, "", "#/home");
  }
  syncFromHash();

  refreshNewsFeed(false);
  setInterval(() => refreshNewsFeed(false), 45000);
  refreshRacesAndLocals(false);
  setInterval(() => {
    if (document.visibilityState === "visible") refreshRacesAndLocals(false);
  }, RACES_REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastRacesRefreshAt >= RACES_REFRESH_MS) {
      refreshRacesAndLocals(false);
    }
  });
})();
