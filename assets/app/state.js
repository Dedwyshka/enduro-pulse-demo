"use strict";
globalThis.EnduroModules.state = function createState({ DATA }) {
  const THEME_STORAGE_KEY = "enduro_pulse_theme";
  const SESSION_STORAGE_KEY = "enduro_pulse_session";
  const USERDATA_STORAGE_KEY = "enduro_pulse_userdata";
  const ACCOUNTS_STORAGE_KEY = "enduro_accounts_v1";
  const READ_NEWS_STORAGE_KEY = "enduro_pulse_read_news_v1";
  const FORUM_TAGS_STORAGE_KEY = "enduro_pulse_forum_tags_v1";
  const NEWS_NEW_TTL_MS = 24 * 60 * 60 * 1000;
  const READ_NEWS_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
  const READ_NEWS_MAX_ENTRIES = 1000;

  const OWNER_NICK = "Dedwyshka";
  const FORUM_TAGS = ["#ремонт", "#выборбайка", "#маршруты", "#экип", "#барахолка", "#новички", "#поездки", "#соревнования"];
  const NEWS_PER_PAGE = 15;

  const state = {
    activeTab: "home",
    route: "home",
    adminSection: "overview",
    adminItemId: null,
    adminOpenReportsCount: 0,
    rideSearch: "",
    featuredRentalId: "r2",
    searchQuery: "",
    globalSearchDraft: "",
    theme: loadSavedTheme(),
    session: { nick: OWNER_NICK, serverOwner: true },
    readNewsMap: {},
    rememberMe: true,
    likedNewsIds: [], likedCommentKeys: [], likedForumPostIds: [],
    likedForumReplyKeys: [],
    likedReviewKeys: [],
    repostedNewsIds: [],
    repostedForumIds: [],
    reportedKeys: [],
    pendingFocusSelector: null,
    expandedNewsId: null,
    openCommentsNewsIds: [],
    commentDrafts:new Map(),
    shopReviewDrafts:new Map(),
    newsPhotoIndex: {},
    eventPhotoIndex: {},
    justSwipedAt: 0,
    replyingTo: { newsId: null, commentId: null, author: null },
    favorites: {shops:[],rentals:[],events:[]}, wishlist:[], notifications:[],
    channelsConfig: {site:true}, seen:{}, garage:[], interests:"",
    lkOpen: false,
    lkTab: "favorites",
    lkPanelList: false,
    lkFavCat: "shops",
    lkSelectedKeys: new Set(),
    profileSelectedKeys: new Set(),
    newsFilter: "all",
    newsPage: 1,
    newsRefreshing: false,
    searchSectionFilter: "all",
    searchLastQuery: "",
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
    focusedRentalId: null,
    selectedRentalId: null,
    selectedFromMap: false,
    shopsMode: "catalog", // "catalog" | "wishlist"
    shopsSelectedId: null,
    shopVisibleCounts: new Map(),
    shopsCatalogView: loadShopsCatalogView(),
    shopsFiltersOpen: false,
    shopsFilter: {
      category: "all",
      subcategory: "all",
      query: "",
      brand: "",
      size: "",
      maxPrice: "",
      sort: "default",
      productId: DATA.products[0] ? DATA.products[0].id : null,
      variantIdx: 0,
      galleryIdx: 0
    },
    openShopAlertKey: null,
    alertDraftMode: "discount",
    eventsFilter: {
      level: "all",
      type: "all"
    },
    eventMonth: null,
    eventDay: null,
    expandedEventId: null,
    openEventReviewsIds: [],
    forumFilter: "all",
    forumStatus: "loading",
    customForumTags: loadSavedForumTags(),
    forumDraftAttachments: [],
    forumPostDraftText: "",
    forumUrlInputOpen: false,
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
    settingsDraftCrop: {},
    settingsTab: "profile", // "profile" | "appearance" | "privacy"
    settingsDraftAvatarPreset: null,
    settingsDraftAvatarUrl: null,
    settingsDraftBannerPreset: null,
    settingsDraftBannerUrl: null,
    settingsDraftRiderNumber: "",
    settingsDraftAvatarRing: "#F2F4F7",
    modal: {
      type: null, // "rental" | "auth" | "settings" | "report"
      id: null,
      meta: null
    }
  };

  function loadShopsCatalogView() {
    try {
      return localStorage.getItem("enduro.shops.catalogView") === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  }

  function loadSavedForumTags() {
    try {
      const raw = window.localStorage.getItem(FORUM_TAGS_STORAGE_KEY);
      const parsed = JSON.parse(raw || "[]");
      if (!Array.isArray(parsed)) return [];
      const seen = new Set(FORUM_TAGS.map((t) => t.toLowerCase()));
      const out = [];
      for (const item of parsed) {
        const tag = String(item || "").trim().toLowerCase();
        if (/^#[a-zа-яё0-9_]{1,32}$/i.test(tag) && !seen.has(tag)) {
          seen.add(tag);
          out.push(tag);
        }
      }
      return out.slice(0, 60);
    } catch (_) {
      return [];
    }
  }

  function loadSavedTheme() {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch (_) {
      // ignore
    }
    return "dark";
  }

  return {
    OWNER_NICK, THEME_STORAGE_KEY, SESSION_STORAGE_KEY, USERDATA_STORAGE_KEY, ACCOUNTS_STORAGE_KEY,
    READ_NEWS_STORAGE_KEY, FORUM_TAGS_STORAGE_KEY, NEWS_NEW_TTL_MS, READ_NEWS_RETENTION_MS, READ_NEWS_MAX_ENTRIES,
    FORUM_TAGS, NEWS_PER_PAGE, state
  };
};
