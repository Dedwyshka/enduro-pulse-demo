(function startAfterPreview(start) {
  // Даём браузеру показать готовую разметку проката или магазина.
  // В скрытой вкладке и без ранней разметки запускаемся сразу.
  if (document.hidden || !(document.querySelector("[data-rental-intro]") || document.querySelector("[data-shop-intro]"))) return start();
  const run = () => {
    if (!start) return;
    clearTimeout(limit);
    const init = start;
    start = null;
    init();
  };
  const limit = setTimeout(run, 150);
  requestAnimationFrame(() => setTimeout(run, 0));
})(function () {
  "use strict";

  const DATA = window.ENDURO_DATA;
  if (!DATA) {
    throw new Error("ENDURO_DATA is not loaded");
  }

  function isNewsDigest(item) {
    if (!item) return false;
    const type = /^(?:news[-_ ]?)?(?:digest|round[-_ ]?up)$|^дайджест$/iu;
    if ([item.kind, item.type, item.category].some(value => type.test(String(value || "").trim()))) return true;
    const title = String(item.title || "").trim();
    // Do not exclude a regular article just because its headline mentions a digest.
    return /^[\s«"'“„]*(?:(?:(?:новостной|еженедельный|ежемесячный|мото|эндуро)[-\s]+)?дайджест|мотодайджест|эндуродайджест)(?=$|[^\p{L}\p{N}])/iu.test(title)
      || /^[\s«"'“„]*(?:(?:news|weekly|monthly|enduro)\s+)+(?:digest|round[- ]?up)\b/iu.test(title);
  }

  DATA.news = DATA.news.filter(item => !isNewsDigest(item));

  let verifiedCatalog=null,shopCatalogProducts=[];
  let catalogLoading=null,catalogFailed=false;
  const SHOP_PAGE_SIZE=24;
  function installCatalog(catalog){
    if(!Array.isArray(catalog?.products)||!catalog.products.length)throw Error("Пустой каталог");
    const ids=new Set(catalog.products.map(p=>p.id));
    const archived=DATA.products.filter(p=>!ids.has(p.id)).map(p=>({
      ...p,archived:true,variants:p.variants.map(v=>({...v,offers:[]}))
    }));
    const brands=new Map();
    for(const p of catalog.products){
      if(!p.brand)continue;
      const key=p.brand.trim().toLowerCase();
      if(!brands.has(key))brands.set(key,p.brand.trim());
      p.brand=brands.get(key);
    }
    shopCatalogProducts=catalog.products;
    DATA.products=shopCatalogProducts.concat(archived);
    verifiedCatalog=catalog;
  }
  if(window.ENDURO_SHOP_CATALOG?.products?.length)installCatalog(window.ENDURO_SHOP_CATALOG);
  function loadAsset(src){
    return new Promise((resolve,reject)=>{
      const tag=document.createElement("script");
      tag.src=src;tag.onload=resolve;tag.onerror=reject;
      document.head.appendChild(tag);
    });
  }
  let mapLoader;
  function loadMap(){
    if(window.L)return Promise.resolve(true);
    return mapLoader??=loadAsset("./assets/vendor/leaflet.js").then(()=>Boolean(window.L)).catch(()=>{mapLoader=null;return false});
  }
  async function readShopCatalog() {
    const src=document.documentElement.dataset.catalog;
    if (location.protocol==="file:") {
      await loadAsset(src);
      return window.ENDURO_SHOP_CATALOG;
    }
    const early=window.EnduroInitialCatalog;
    delete window.EnduroInitialCatalog;
    const response=await (early || fetch(src,{mode:"same-origin"}));
    if (!response?.ok) throw Error("Каталог недоступен");
    return window.EnduroMarket.parseCatalog(await response.text());
  }
  function ensureCatalog(){
    if(verifiedCatalog||catalogLoading||catalogFailed)return;
    const parts=loadAsset(document.documentElement.dataset.parts).catch(()=>null);
    catalogLoading=Promise.all([parts,readShopCatalog()])
      .then(([,catalog])=>{
        installCatalog(catalog);
        window.ENDURO_SHOP_CATALOG=catalog;
      })
      .catch(()=>{catalogFailed=true;window.EnduroDiagnostics?.catalogError?.();})
      .then(()=>{
        catalogLoading=null;
        if(!catalogFailed){club.merge();club.evaluate();}
        if(state.activeTab==="shops"&&!catalogFailed&&location.hash.startsWith("#/shops/item/"))syncFromHash();
        else if(["home","shops","profile","search"].includes(state.activeTab))renderActiveView();
        if(state.lkOpen)renderLkPanel();
        if(!globalSearchDropdown.classList.contains("hidden"))renderGlobalSearchDropdown(globalSearchInput.value);
        if(catalogFailed&&state.activeTab!=="shops")showToast("Каталог пока недоступен. Остальные разделы работают.");
      });
  }
  const shopMonitorDate = new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "short", timeStyle: "short", timeZone: "Europe/Moscow",
  });

  const THEME_STORAGE_KEY = "enduro_pulse_theme";
  const SESSION_STORAGE_KEY = "enduro_pulse_session";
  const USERDATA_STORAGE_KEY = "enduro_pulse_userdata";
  const ACCOUNTS_STORAGE_KEY = "enduro_accounts_v1";
  const READ_NEWS_STORAGE_KEY = "enduro_pulse_read_news_v1";
  const NEWS_NEW_TTL_MS = 24 * 60 * 60 * 1000;
  const READ_NEWS_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
  const READ_NEWS_MAX_ENTRIES = 1000;

  function cloneInitialNotifications() {
    return (DATA.initialNotifications || []).map((n) => ({ ...n }));
  }

  const AVATAR_RINGS = ["#F2F4F7", "#FF5A1F", "#E6F02A", "#22C55E", "#38BDF8"];

  const AVATAR_PLATE_PRESETS = [
    { id: "plate:ktm", label: "KTM", bg: "#FF5A1F", fg: "#0E1012", stripe: "#14171A" },
    { id: "plate:husky", label: "Husky", bg: "#E6F02A", fg: "#0E1012", stripe: "#1B3B6F" },
    { id: "plate:pro", label: "Pro", bg: "#F2F4F7", fg: "#0E1012", stripe: "#FF5A1F" },
    { id: "plate:carbon", label: "Карбон", bg: "#161A20", fg: "#F2F4F7", stripe: "#FF5A1F" },
    { id: "plate:red", label: "Factory", bg: "#DC2626", fg: "#FFFFFF", stripe: "#0E1012" }
  ];

  // Legacy artwork: render previously saved presets without offering them again.
  const AVATAR_PHOTO_PRESETS = [
    { id: "photo:trail", label: "Трейл", src: "./assets/profile/avatar-trail.webp" },
    { id: "photo:start", label: "Старт", src: "./assets/profile/avatar-start.webp" },
    { id: "photo:hard", label: "Хард", src: "./assets/profile/avatar-hard.webp" },
    { id: "photo:jump", label: "Прыжок", src: "./assets/profile/avatar-jump.webp" },
    { id: "photo:helmet", label: "Шлем", src: "./assets/profile/avatar-helmet.webp" }
  ];

  const AVATAR_EMBLEM_PACKS = [
    { id: "vector", label: "Вектор Pro", badge: "Графика" },
    { id: "cnc", label: "CNC Титан", badge: "Металл" },
    { id: "patch", label: "Патчи Клуба", badge: "Вышивка" }
  ];

  const AVATAR_EMBLEM_PRESETS = [
    { id: "emblem:visor", label: "Шлем Pro", pack: "vector", src: "./assets/profile/emblem-visor.webp" },
    { id: "emblem:sprocket", label: "Звезда", pack: "vector", src: "./assets/profile/emblem-sprocket.webp" },
    { id: "emblem:piston", label: "2T Поршень", pack: "vector", src: "./assets/profile/emblem-piston.webp" },
    { id: "emblem:shield", label: "Щит EP", pack: "vector", src: "./assets/profile/emblem-shield.webp" },
    { id: "emblem:checkered", label: "Финиш", pack: "vector", src: "./assets/profile/emblem-checkered.webp" },
    { id: "emblem:cnc-visor", label: "Шлем CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-visor.webp" },
    { id: "emblem:cnc-sprocket", label: "Звезда CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-sprocket.webp" },
    { id: "emblem:cnc-piston", label: "Поршень CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-piston.webp" },
    { id: "emblem:cnc-shield", label: "Щит CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-shield.webp" },
    { id: "emblem:cnc-checkered", label: "Финиш CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-checkered.webp" },
    { id: "emblem:patch-visor", label: "Шлем Патч", pack: "patch", src: "./assets/profile/emblem-patch-visor.webp" },
    { id: "emblem:patch-sprocket", label: "Звезда Патч", pack: "patch", src: "./assets/profile/emblem-patch-sprocket.webp" },
    { id: "emblem:patch-piston", label: "Поршень Патч", pack: "patch", src: "./assets/profile/emblem-patch-piston.webp" },
    { id: "emblem:patch-shield", label: "Щит Патч", pack: "patch", src: "./assets/profile/emblem-patch-shield.webp" },
    { id: "emblem:patch-checkered", label: "Финиш Патч", pack: "patch", src: "./assets/profile/emblem-patch-checkered.webp" }
  ];

  // Kept only for rendering old profiles and stored selections.
  const BANNER_PHOTO_PRESETS = [
    { id: "photo:forest", label: "Лес", src: "./assets/profile/banner-forest.webp", objectPosition: "50% 24%" },
    { id: "photo:arena", label: "Арена", src: "./assets/profile/banner-arena.webp", objectPosition: "50% 28%" },
    { id: "photo:hard", label: "Хард", src: "./assets/profile/banner-hard.webp", objectPosition: "50% 35%" },
    { id: "photo:jump", label: "Прыжок", src: "./assets/profile/banner-jump.webp", objectPosition: "50% 38%" },
    { id: "photo:hangar", label: "Ангар", src: "./assets/profile/banner-hangar.webp", objectPosition: "50% 28%" }
  ];

  const BANNER_GFX_PRESETS = [
    { id: "gfx:topo", label: "Топо-карта" },
    { id: "gfx:carbon", label: "Карбон" },
    { id: "gfx:tread", label: "Протектор" },
    { id: "gfx:telemetry", label: "Телеметрия" },
    { id: "gfx:monolith", label: "Тармак" }
  ];

  const AVATAR_PRESETS = [
    { id: "emblem:visor", label: "Шлем Pro" },
    { id: "emblem:shield", label: "Щит EP" },
    { id: "emblem:sprocket", label: "Звезда" }
  ];

  const FORUM_TAGS = ["#ремонт", "#выборбайка", "#маршруты", "#экип", "#барахолка", "#новички", "#поездки", "#соревнования"];
  const NEWS_PER_PAGE = 15;

  const state = {
    activeTab: "home",
    rideSearch: "",
    featuredRentalId: "r2",
    searchQuery: "",
    globalSearchDraft: "",
    theme: loadSavedTheme(),
    session: null, // Restore the owner only after server confirmation.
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

  const cleanPrefs=structuredClone(Object.fromEntries(["favorites","wishlist","notifications","channelsConfig","seen","garage","interests","likedNewsIds","likedCommentKeys","likedForumPostIds","likedForumReplyKeys","likedReviewKeys","repostedNewsIds","repostedForumIds","reportedKeys"].map(k=>[k,state[k]])));
  function clearPrivateView(){
    const nick=state.session?.nick;
    if(nick)delete DATA.users[nick];
    clearBulkUndo();
    state.profileSelectedKeys.clear();
    state.commentDrafts.clear();
    state.shopReviewDrafts.clear();
    state.replyingTo={newsId:null,commentId:null,author:null};
    toggleLkPanel(false);
    profileDropdown.replaceChildren();
    topbarAvatar.replaceChildren();
    topbarNick.textContent="";
    toggleNotifDropdown(false);
    notifList.replaceChildren();
    closeWishlistPopover();
    if(state.modal.type)closeModal(true);
    document.querySelectorAll("dialog.club-dialog").forEach(d=>d.remove());
    state.settingsDraftAvatarUrl=state.settingsDraftBannerUrl=null;
    state.authDraftNick=state.authDraftPhone="";
    club.resetSession();
  }

  function expireRider(){
    clearPrivateView();
    state.session=null;
    switchPrefs();
    updateAuthTopbar();
    renderActiveView();
  }

  const logoutKey="ep-rider-logout-pending";
  const ownerLogoutKey="ep-owner-logout-pending";
  let logoutTask=null, localLogout=false, pendingOwnerProof="";
  function ownerLogoutPending(){
    try{return pendingOwnerProof || localStorage.getItem(ownerLogoutKey) || "";}
    catch{return pendingOwnerProof;}
  }
  function logoutPending(){
    try{return !!ownerLogoutPending()||localLogout||!!localStorage.getItem(logoutKey);}
    catch{return true;}
  }
  async function finishLogout(token=""){
    if(logoutTask)return logoutTask;
    if(!logoutPending())return true;
    const proof=ownerLogoutPending();
    if(proof){
      logoutTask=disconnectSiteAdminBrowser(token,proof).then(ok=>{
        if(!ok)return false;
        try{
          if(localStorage.getItem(ownerLogoutKey)===proof)localStorage.removeItem(ownerLogoutKey);
        }catch{return false;}
        if(pendingOwnerProof===proof)pendingOwnerProof="";
        if(!token)showToast("Сервер подтвердил выход владельца.");
        return !logoutPending();
      }).finally(()=>{logoutTask=null;});
      return logoutTask;
    }
    logoutTask=riderRequest("logout",{},true).then(result=>{
      if(!result)return false;
      localLogout=false;
      try{localStorage.removeItem(logoutKey);}catch{return false;}
      return true;
    }).finally(()=>{logoutTask=null;});
    return logoutTask;
  }

  async function logoutProfile(){
    const session=state.session;
    if(!session)return;
    if(typeof dedicatedNewsAdmin!=="undefined"&&dedicatedNewsAdmin&&session.serverOwner){
      clearSiteAdminSession(false);
      saveSession();
      const form=document.createElement("form");
      form.method="post";
      form.action="/logout";
      document.body.append(form);
      try{form.submit();}finally{form.remove();}
      return;
    }
    if(session.serverOwner){
      pendingOwnerProof=newsAdminLogoutProof;
      if(pendingOwnerProof){
        try{localStorage.setItem(ownerLogoutKey,pendingOwnerProof);}catch{}
      }
    }else{
      localLogout=true;
      try{localStorage.setItem(logoutKey,"1");}catch{}
    }
    const pending=session.serverOwner
      ? (pendingOwnerProof ? finishLogout(newsAdminToken) : disconnectSiteAdminBrowser(newsAdminToken))
      : finishLogout();
    if(!session.serverOwner)void disconnectSiteAdminBrowser();
    if(session.serverOwner)clearSiteAdminSession();
    else expireRider();
    saveSession();
    try { localStorage.setItem("ep-logout",JSON.stringify({nick:session.nick,time:Date.now()})); } catch {}
    if(!await pending)return showToast(session.serverOwner?"Профиль закрыт локально. Выход владельца ждёт связи с сервером.":"Профиль закрыт. Сервер не подтвердил выход. После подключения попробуем ещё раз.");
    showToast("Вы вышли из аккаунта");
  }

  function switchPrefs(){
    Object.assign(state,structuredClone(cleanPrefs));
    state.newsFilter="all";state.newsPage=1;
    state.readNewsMap=loadReadNews();
    loadUserData();
  }
  cleanStoredProfiles();
  loadUserData();
  state.readNewsMap=loadReadNews();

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
  const modalShell = modalOverlay ? modalOverlay.querySelector(".modal-shell") : null;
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
  let yandexPopupSeq = 0;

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
    if (val.length < 12 || val.length > 128) return { score: 1, label: "От 12 до 128 символов", pct: 33, color: "var(--bad)" };
    let pts = 0;
    if (val.length >= 6) pts += 1;
    if (val.length >= 9) pts += 1;
    if (/[A-ZА-Я]/.test(val) && /[a-zа-я]/.test(val)) pts += 1;
    if (/\d/.test(val)) pts += 1;
    if (/[^A-Za-zА-Яа-я0-9]/.test(val)) pts += 1;
    if (pts <= 1) return { score: 1, label: "Слабый", pct: 33, color: "var(--bad)" };
    if (pts <= 3) return { score: 2, label: "Средний", pct: 66, color: "var(--warn)" };
    return { score: 3, label: "Надёжный", pct: 100, color: "var(--ok)" };
  }

  // Legacy demo accounts are never accepted as credentials.
  function cleanStoredProfiles(){
    try {
      const keys=[ACCOUNTS_STORAGE_KEY,USERDATA_STORAGE_KEY,"ep-owner-profile"];
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(key?.startsWith(USERDATA_STORAGE_KEY+":"))keys.push(key);
      }
      for(const key of keys){
        try {
          const raw=localStorage.getItem(key);
          if(!raw)continue;
          const value=JSON.parse(raw);
          if(Array.isArray(value))value.forEach((v,i)=>value[i]=storedProfile(v));
          else for(const [id,v] of Object.entries(value.users||{}))value.users[id]=storedProfile(v);
          const safe=JSON.stringify(value);
          if(raw!==safe)localStorage.setItem(key,safe);
        }catch{state.profileCleanupFailed=true;}
      }
    }catch{state.profileCleanupFailed=true;}
  }

  function loadAccounts() {
    try { return JSON.parse(localStorage.getItem("ep-owner-profile") || "[]").map(storedProfile); }
    catch { return []; }
  }

  function saveAccounts(list) {
    try { localStorage.setItem("ep-owner-profile",JSON.stringify(list.map(storedProfile))); } catch {}
  }

  // The old demo had one browser-wide list. Only offer an explicit local copy.
  function legacyProfile(nick="") {
    try {
      const accounts=JSON.parse(localStorage.getItem(ACCOUNTS_STORAGE_KEY)||"[]");
      const saved=JSON.parse(localStorage.getItem(USERDATA_STORAGE_KEY)||"null");
      if (!saved || !Array.isArray(accounts)) return null;
      const candidates=accounts.filter(x=>x?.nick && x.nick!=="MotoRider_77" && !x.serverOwner);
      if(!nick)return candidates.length ? {available:true} : null;
      const account=candidates.find(x=>x.nick.toLowerCase()===nick.toLowerCase());
      if(!account || state.seen.legacyImported)return null;
      return {saved,profile:saved.users?.[account.nick]||account};
    } catch {return null;}
  }

  function importDemo(){
    const legacy=legacyProfile(state.session?.nick);
    if(!legacy?.saved||state.session?.serverOwner)return false;
    const {saved,profile}=legacy;
    const merge=(a,b)=>[...new Set([...a,...(Array.isArray(b)?b.filter(x=>typeof x==="string"):[])])];
    for(const k of ["shops","events","rentals"])state.favorites[k]=merge(state.favorites[k],saved.favorites?.[k]);
    for(const k of ["likedNewsIds","likedCommentKeys","likedForumPostIds"])state[k]=merge(state[k],saved[k]);
    for(const w of Array.isArray(saved.wishlist)?saved.wishlist:[]){
      if(!w?.productId||state.wishlist.some(i=>i.productId===w.productId&&i.variantLabel===w.variantLabel))continue;
      const p=DATA.products.find(p=>p.id===w.productId&&!p.archived);
      if(!p)continue;
      state.wishlist.push({id:"wl-"+crypto.randomUUID(),productId:p.id,productName:p.name,
        variantLabel:String(w.variantLabel||""),mode:["discount","below","instock"].includes(w.mode)?w.mode:"discount",
        targetPrice:Number(w.targetPrice)||null,createdAt:"Из демоверсии"});
    }
    const model=typeof profile.bike==="string"?profile.bike.trim():"";
    if(model && !state.garage.length)getCurrentUser().bike=model;
    sanitizeUserData();
    state.seen.legacyImported=true;
    if(!saveUserData()){delete state.seen.legacyImported;return false;}
    return true;
  }

  function prefKey() { return USERDATA_STORAGE_KEY + (state.session ? ":user:"+state.session.nick : ":guest"); }

  function loadSession() {
    try {
      const raw = window.localStorage.getItem(SESSION_STORAGE_KEY) || window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed?.serverOwner && parsed.nick ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function saveSession() {
    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      if (state.session?.serverOwner) {
        const target = state.rememberMe ? window.localStorage : window.sessionStorage;
        target.setItem(SESSION_STORAGE_KEY, JSON.stringify(state.session));
      }
    } catch (_) {
      // ignore
    }
  }

  function storedProfile(profile){
    const {password,...safe}=profile||{};
    return safe;
  }

  function snapshotPrefs(){
    const {notifications,seen,garage,interests,wishlist,favorites,likedNewsIds,likedCommentKeys,
      likedForumPostIds,likedForumReplyKeys,likedReviewKeys,repostedNewsIds,repostedForumIds,channelsConfig}=state;
    return structuredClone({users:state.session?{[state.session.nick]:storedProfile(getCurrentUser())}:{},
      notifications,seen,garage,interests,wishlist,favorites,likedNewsIds,likedCommentKeys,
      likedForumPostIds,likedForumReplyKeys,likedReviewKeys,repostedNewsIds,repostedForumIds,channelsConfig});
  }

  function loadUserData() {
    state.prefBase=null;
    try {
      let raw = window.localStorage.getItem(prefKey());
      if (!raw && state.session?.serverOwner) {
        const old = JSON.parse(localStorage.getItem(USERDATA_STORAGE_KEY)||"null");
        const profile = old?.users?.[state.session.nick];
        if(profile) raw=JSON.stringify({...old,users:{[state.session.nick]:profile}});
      }
      const saved = JSON.parse(raw||"{}");
      for(const field of ["notifications","seen","garage","interests"]) if(saved[field]) state[field]=saved[field];
      const nick=state.session?.nick;
      if(nick && Object.hasOwn(saved.users||{},nick)){
        DATA.users[nick]={...DATA.users[nick],...storedProfile(saved.users[nick])};
      }
      for(const field of ["likedForumReplyKeys","likedReviewKeys"])if(Array.isArray(saved[field]))state[field]=saved[field];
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
    state.prefBase=snapshotPrefs();
  }

  function getValidFavorites() {

    const rentalIds = new Set(DATA.rentals.map((r) => r.id));
    const uniqValid = (arr, validSet) =>
      Array.from(new Set(Array.isArray(arr) ? arr : [])).filter((id) => validSet.has(id));
    return {
      shops: [...new Set((state.favorites?.shops || []).filter(id=>typeof id==="string"&&id))],
      events: Array.from(new Set(state.favorites?.events || [])),
      rentals: uniqValid(state.favorites && state.favorites.rentals, rentalIds)
    };
  }

  function sanitizeUserData() {
    state.favorites = getValidFavorites();
    const newsIds = new Set(DATA.news.map((n) => n.id));
    const validComments = new Set();
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => validComments.add(`${n.id}:${c.id}`));
    });

    state.likedNewsIds = Array.from(new Set(state.likedNewsIds || [])).filter((id) => newsIds.has(id) || String(id).startsWith("live_"));
    state.likedCommentKeys = Array.from(new Set(state.likedCommentKeys || [])).filter((k) => validComments.has(k) || String(k).startsWith("live_"));
    state.likedForumPostIds = Array.from(new Set(state.likedForumPostIds || []));
    state.wishlist = (state.wishlist || []).filter((w) => typeof w?.productId==="string" && w.productId);
  }

  // Apply only local edits to the newest snapshot, including explicit deletions.
  function mergePrefs(base,local,remote){
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    if(remote===undefined||same(remote,base)||same(local,remote))return local;
    if(same(local,base))return remote;
    if(Array.isArray(local)&&Array.isArray(base)&&Array.isArray(remote)){
      const key=v=>v?.id??JSON.stringify(v);
      const old=new Map(base.map(v=>[key(v),v]));
      const next=new Map(local.map(v=>[key(v),v]));
      const current=new Map(remote.map(v=>[key(v),v]));
      for(const k of old.keys())if(!next.has(k))current.delete(k);
      const added=[];
      for(const [k,v] of next){
        if(!old.has(k)&&!current.has(k))added.push(v);
        else if(!same(old.get(k),v)&&current.has(k))current.set(k,v);
      }
      return added.concat([...current.values()]);
    }
    if(local&&remote&&typeof local==="object"&&typeof remote==="object"&&!Array.isArray(local)){
      const result={...remote};
      for(const k of Object.keys(base||{}))if(!Object.hasOwn(local,k))delete result[k];
      for(const [k,v] of Object.entries(local))result[k]=mergePrefs(base?.[k],v,remote[k]);
      return result;
    }
    return local;
  }

  function settingsVersion(){
    try{
      const data=JSON.parse(localStorage.getItem(prefKey())||"{}");
      return JSON.stringify([data.users?.[state.session.nick],data.channelsConfig,data.interests]);
    }catch{return null;}
  }

  function saveUserData() {
    try {
      const key=prefKey();
      const raw=window.localStorage.getItem(key);
      const latest=JSON.parse(raw||"{}");
      const local=snapshotPrefs();
      const merged={...latest};
      for(const field of Object.keys(local)){
        merged[field]=mergePrefs(state.prefBase?.[field],local[field],latest[field]);
      }
      merged.wishlist=[...new Map(merged.wishlist.map(w=>[JSON.stringify([w.productId,w.variantLabel]),w])).values()];
      const nick=state.session?.nick;
      merged.users=nick?{[nick]:storedProfile(merged.users?.[nick]||local.users[nick])}:{};
      const serialized=JSON.stringify(merged);
      if(serialized!==raw)window.localStorage.setItem(key,serialized);
      for(const field of Object.keys(local)){
        if(field!=="users"&&JSON.stringify(local[field])!==JSON.stringify(merged[field]))state[field]=merged[field];
      }
      if(nick)Object.assign(getCurrentUser(),merged.users[nick]);
      state.prefBase=structuredClone(merged);
      return true;
    } catch (_) {
      return false;
    }
  }

  function saveChange(undo){
    if(saveUserData())return true;
    undo();
    showToast("Не удалось сохранить. Проверь доступ к хранилищу и свободное место.");
    return false;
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
    if (Object.hasOwn(DATA.users,nick)) return DATA.users[nick];
    return {
      nick,
      initials: getInitials(nick),
      avatarPreset: "emblem:visor",
      avatarUrl: null,
      bannerPreset: "blank",
      bannerUrl: null,
      joinedAt: "Участник клуба",
      bike: "",
      city: "",
      status: "",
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

  const priceFormatter = new Intl.NumberFormat("ru-RU");
  function formatPrice(value) {
    return priceFormatter.format(Number(value)) + " ₽";
  }

  function matchesQuery(fields, query) {
    const normalize=value=>String(value??"").toLowerCase().replace(/ё/g,"е").replace(/\s+/g," ").trim();
    const q=normalize(query);
    if(!q)return true;
    const haystack=fields.map(normalize);
    return q.split(" ").every(term=>haystack.some(field=>field.includes(term)));
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add("hidden");
    }, 2800);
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

  function ratingLabel(rating,count) {
    if(!count||!rating)return "Пока нет оценок";
    const word={one:"отзыв",few:"отзыва",many:"отзывов"}[new Intl.PluralRules("ru").select(count)]||"отзывов";
    return Number(rating).toLocaleString("ru-RU")+" · "+count+" "+word;
  }
  function partialReviews(parent) {
    const shown=parent.reviews?.length||0,total=parent.reviewsCount||0;
    return total>shown?`<p class="section-sub">Загружено отзывов: ${shown} из ${total}. Средняя оценка учитывает все доступные отзывы сайта, включая архив.</p>`:"";
  }
  function renderStars(rating, reviewsCount) {
    if(!rating||reviewsCount===0)return '<small class="section-sub">Пока нет оценок</small>';
    const rounded = Math.round(Number(rating) || 0);
    let starsHtml = "";
    for (let i = 1; i <= 5; i += 1) {
      starsHtml += `<span class="star-glyph ${i <= rounded ? "is-filled" : ""}" aria-hidden="true">★</span>`;
    }
    return `
      <span class="star-rating" aria-label="Рейтинг ${Number(rating).toFixed(1)} из 5">
        <span class="stars-row">${starsHtml}</span>
        <span>${typeof reviewsCount==="number"?ratingLabel(rating,reviewsCount):Number(rating).toLocaleString("ru-RU")}</span>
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

  function iconSettingsProfile() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="8" r="3.8" stroke="currentColor" stroke-width="1.8"/><path d="M4.5 19.5v-1.2a5.5 5.5 0 0 1 5.5-5.5h4a5.5 5.5 0 0 1 5.5 5.5v1.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  }

  function iconSettingsAppearance() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10" r="1.5" stroke="currentColor" stroke-width="1.8"/><path d="M4.5 17.5L10.5 12.5L14.5 16L17 13.5L20 16.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function iconSettingsPrivacy() {
    return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.2L5 6.2V11.8C5 16.2 8 19.8 12 21C16 19.8 19 16.2 19 11.8V6.2L12 3.2Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9.5 12.2L11.3 14L14.8 10.3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function renderProfilePhotoPencil(kind, direct = false) {
    const label = kind === "banner" ? "Редактировать фон" : "Редактировать аватар";
    const action = direct ? "data-open-photo-settings" : "data-photo-pencil";
    const size = kind === "banner" ? 12 : 11;
    return `<button class="profile-photo-pencil profile-photo-pencil--${kind}" type="button" ${action}="${kind}" title="${label}" aria-label="${label}"><svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/></svg></button>`;
  }

  function normalizeAvatarPreset(id) {
    const legacy = {
      helmet: "emblem:visor",
      wheel: "emblem:sprocket",
      mountain: "emblem:shield",
      flag: "emblem:checkered",
      spark: "emblem:piston"
    };
    const mapped = legacy[id] || id;
    if (
      AVATAR_PLATE_PRESETS.some((p) => p.id === mapped) ||
      AVATAR_PHOTO_PRESETS.some((p) => p.id === mapped) ||
      AVATAR_EMBLEM_PRESETS.some((p) => p.id === mapped)
    ) {
      return mapped;
    }
    return "emblem:visor";
  }

  function normalizeBannerPreset(id) {
    if(!id||id==="blank")return "blank";
    const legacy = {
      rally: "photo:forest",
      forest: "photo:forest",
      alpine: "gfx:topo",
      sunset: "photo:jump",
      tarmac: "gfx:monolith"
    };
    const mapped = legacy[id] || id;
    if (BANNER_PHOTO_PRESETS.some((b) => b.id === mapped) || BANNER_GFX_PRESETS.some((b) => b.id === mapped)) {
      return mapped;
    }
    return "gfx:monolith";
  }

  function getAvatarCategory(id) {
    const norm = normalizeAvatarPreset(id);
    if (norm.startsWith("photo:")) return "photo";
    if (norm.startsWith("emblem:")) return "emblem";
    return "plate";
  }

  function renderRacePlateSvg(plate, riderNumber) {
    const safeNum = esc(String(riderNumber || "77").replace(/[^0-9A-Za-z]/g, "").slice(0, 3) || "77");
    const fontSize = safeNum.length > 2 ? 24 : 29;
    return `<svg viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" fill="${plate.bg}"/>
      <polygon points="0,0 64,0 64,14 0,22" fill="${plate.stripe}" fill-opacity="0.9"/>
      <polygon points="0,55 64,49 64,64 0,64" fill="${plate.stripe}" fill-opacity="0.22"/>
      <text x="32" y="45" text-anchor="middle" fill="${plate.fg}" font-family="system-ui, -apple-system, sans-serif" font-weight="900" font-style="italic" font-size="${fontSize}" letter-spacing="-1">${safeNum}</text>
    </svg>`;
  }

  function renderAvatarEmblem(emblem) {
    const item = emblem || AVATAR_EMBLEM_PRESETS[0];
    return `<span class="avatar-emblem-surface" data-emblem-pack="${esc(item.pack)}"><img class="avatar-emblem-img" src="${esc(item.src)}" alt="${esc(item.label)}" loading="lazy" decoding="async"></span>`;
  }

  function renderAvatarPresetVisual(presetId, riderNumber, initials) {
    const norm = normalizeAvatarPreset(presetId);
    const plate = AVATAR_PLATE_PRESETS.find((p) => p.id === norm);
    if (plate) return renderRacePlateSvg(plate, riderNumber);
    const photo = AVATAR_PHOTO_PRESETS.find((p) => p.id === norm);
    if (photo) return `<img src="${esc(photo.src)}" alt="${esc(photo.label)}" loading="lazy" decoding="async">`;
    const emblem = AVATAR_EMBLEM_PRESETS.find((p) => p.id === norm) || AVATAR_EMBLEM_PRESETS[0];
    return renderAvatarEmblem(emblem);
  }

  function renderAvatarInner(user) {
    if (user && user.avatarUrl) {
      return `<img src="${esc(user.avatarUrl)}" alt="${esc(user.nick)}" draggable="false" data-profile-photo style="${user.avatarCrop ? EnduroProfileCrop.style(user.avatarCrop) : ""}">`;
    }
    const initials = (user && user.initials) || getInitials(user && user.nick);
    const riderNum = (user && user.riderNumber) || "77";
    if (user && user.avatarPreset) {
      return renderAvatarPresetVisual(user.avatarPreset, riderNum, initials);
    }
    return esc(initials);
  }

  function renderGraphicBannerSvg(gfxId) {
    const pid = `gbn-${++svgCounter}`;
    if (gfxId === "gfx:carbon") {
      return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <pattern id="${pid}-pat" width="12" height="12" patternUnits="userSpaceOnUse">
            <rect width="12" height="12" fill="#0F1216"/>
            <rect width="6" height="6" fill="#171B22"/>
            <rect x="6" y="6" width="6" height="6" fill="#171B22"/>
            <path d="M0 6h6M6 12h6" stroke="#222831" stroke-width="1"/>
          </pattern>
          <linearGradient id="${pid}-vig" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#0A0C0F" stop-opacity="0.42"/>
            <stop offset="50%" stop-color="#0A0C0F" stop-opacity="0.06"/>
            <stop offset="100%" stop-color="#0A0C0F" stop-opacity="0.52"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#${pid}-pat)"/>
        <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
          <polygon points="500,0 572,0 492,170 420,170" fill="#FF5A1F" fill-opacity="0.92"/>
          <polygon points="588,0 618,0 538,170 508,170" fill="#F2F4F7" fill-opacity="0.9"/>
          <polygon points="632,0 644,0 564,170 552,170" fill="#FF5A1F" fill-opacity="0.46"/>
        </svg>
        <rect width="100%" height="100%" fill="url(#${pid}-vig)"/>
        <svg class="banner-gfx-hud banner-gfx-meta" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
          <rect x="200" y="128" width="198" height="24" rx="5" fill="#0A0C0F" fill-opacity="0.62" stroke="#FFFFFF" stroke-opacity="0.1"/>
          <text x="388" y="144" text-anchor="end" fill="#B8C1CE" font-family="monospace" font-weight="700" font-size="11.5" letter-spacing="1.2">FACTORY SPEC // 300 2T</text>
        </svg>
      </svg>`;
    }
    if (gfxId === "gfx:tread") {
      return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <pattern id="${pid}-pat" width="76" height="64" patternUnits="userSpaceOnUse">
            <rect width="76" height="64" fill="#0D1014"/>
            <g fill="#1B212A" stroke="#2B3442" stroke-width="1">
              <rect x="10" y="6" width="26" height="18" rx="3" transform="skewX(-16)"/>
              <rect x="48" y="6" width="24" height="18" rx="3" transform="skewX(-16)"/>
              <rect x="28" y="36" width="30" height="20" rx="3" transform="skewX(-16)"/>
              <rect x="-12" y="36" width="26" height="20" rx="3" transform="skewX(-16)"/>
              <rect x="64" y="36" width="26" height="20" rx="3" transform="skewX(-16)"/>
            </g>
          </pattern>
          <linearGradient id="${pid}-glow" x1="0" y1="0" x2="1" y2="0.25">
            <stop offset="0%" stop-color="#0A0D10" stop-opacity="0.82"/>
            <stop offset="48%" stop-color="#FF5A1F" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="#0A0D10" stop-opacity="0.84"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#${pid}-pat)"/>
        <rect width="100%" height="100%" fill="url(#${pid}-glow)"/>
        <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
          <path d="M0,148 L960,148" stroke="#FF5A1F" stroke-opacity="0.28" stroke-width="1.5"/>
          <polygon points="448,148 532,148 548,136 464,136" fill="#FF5A1F" fill-opacity="0.45"/>
        </svg>
        <svg class="banner-gfx-hud banner-gfx-meta" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
          <text x="396" y="144" text-anchor="end" fill="#8C97A8" font-family="monospace" font-weight="700" font-size="11" letter-spacing="1.6">FIM KNOBBY // HARD</text>
        </svg>
      </svg>`;
    }
    if (gfxId === "gfx:telemetry") {
      return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <pattern id="${pid}-grid" width="48" height="34" patternUnits="userSpaceOnUse">
            <path d="M48 0H0V34" fill="none" stroke="#18202B" stroke-width="1"/>
          </pattern>
          <linearGradient id="${pid}-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#22C55E" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#22C55E" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="#0B0E12"/>
        <rect width="100%" height="100%" fill="url(#${pid}-grid)"/>
        <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
          <path d="M0,132 L78,122 L152,92 L232,108 L318,62 L405,86 L498,46 L592,76 L678,56 L770,84 L864,68 L960,82 L960,170 L0,170 Z" fill="url(#${pid}-area)"/>
          <path d="M0,132 L78,122 L152,92 L232,108 L318,62 L405,86 L498,46 L592,76 L678,56 L770,84 L864,68 L960,82" fill="none" stroke="#22C55E" stroke-width="2.4" stroke-linejoin="round"/>
          <line x1="498" y1="46" x2="498" y2="170" stroke="#22C55E" stroke-opacity="0.32" stroke-width="1.2" stroke-dasharray="3 3"/>
          <circle cx="498" cy="46" r="10" fill="#22C55E" fill-opacity="0.22"/>
          <circle cx="498" cy="46" r="4.2" fill="#22C55E"/>
        </svg>
        <svg class="banner-gfx-hud banner-gfx-meta" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
          <rect x="184" y="128" width="214" height="24" rx="5" fill="#0B0E12" fill-opacity="0.72" stroke="#22C55E" stroke-opacity="0.28"/>
          <circle cx="198" cy="140" r="3.5" fill="#22C55E"/>
          <text x="388" y="144" text-anchor="end" fill="#86EFAC" font-family="monospace" font-size="11" font-weight="700" letter-spacing="0.6">MAX 94 KM/H · 11 400 RPM</text>
        </svg>
      </svg>`;
    }
    if (gfxId === "gfx:monolith") {
      return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <linearGradient id="${pid}-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#1D222B"/>
            <stop offset="55%" stop-color="#12151B"/>
            <stop offset="100%" stop-color="#090B0E"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#${pid}-bg)"/>
        <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
          <line x1="0" y1="152" x2="920" y2="14" stroke="#F2F4F7" stroke-opacity="0.18" stroke-width="1.5"/>
          <line x1="0" y1="162" x2="940" y2="22" stroke="#FF5A1F" stroke-opacity="0.82" stroke-width="2.4"/>
          <line x1="0" y1="169" x2="960" y2="29" stroke="#FF5A1F" stroke-opacity="0.22" stroke-width="1"/>
        </svg>
        <svg class="banner-gfx-hud" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
          <text x="396" y="144" text-anchor="end" fill="#7D8796" font-family="monospace" font-weight="800" font-size="22" letter-spacing="4">ENDURO<tspan fill="#FF5A1F">.</tspan>PULSE</text>
        </svg>
      </svg>`;
    }
    return `<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">
      <defs>
        <linearGradient id="${pid}-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#141920"/>
          <stop offset="100%" stop-color="#0B0D11"/>
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#${pid}-bg)"/>
      <svg class="banner-gfx-art" x="0" y="0" width="100%" height="100%" viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice">
        <g fill="none" stroke="#2A3340" stroke-width="1.2">
          <path d="M-40,140 C100,82 210,136 340,80 C470,26 600,98 760,44 C850,18 910,34 1000,24"/>
          <path d="M-40,112 C95,58 215,108 350,56 C480,8 610,74 770,22 C855,0 915,16 1000,8"/>
          <path d="M-40,164 C115,108 225,156 365,106 C495,54 625,122 790,72 C870,48 925,62 1000,54"/>
          <ellipse cx="620" cy="74" rx="108" ry="34" stroke="#354152"/>
          <ellipse cx="620" cy="74" rx="64" ry="19" stroke="#425066"/>
          <ellipse cx="290" cy="64" rx="84" ry="24"/>
        </g>
        <path d="M40,136 C150,118 220,76 320,86 C420,96 485,54 580,68 C675,82 745,42 840,54" fill="none" stroke="#FF5A1F" stroke-width="2.5" stroke-dasharray="7 5" stroke-linecap="round"/>
        <circle cx="580" cy="68" r="11" fill="#FF5A1F" fill-opacity="0.22"/>
        <circle cx="580" cy="68" r="4.5" fill="#FF5A1F"/>
      </svg>
      <svg class="banner-gfx-hud banner-gfx-meta" x="0" y="0" width="100%" height="100%" viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet">
        <rect x="160" y="128" width="238" height="24" rx="5" fill="#0B0D11" fill-opacity="0.68" stroke="#FFFFFF" stroke-opacity="0.1"/>
        <circle cx="174" cy="140" r="3" fill="#FF5A1F"/>
        <text x="388" y="144" text-anchor="end" fill="#9AA6B8" font-family="monospace" font-size="10.5" font-weight="600" letter-spacing="0.4">55.9105° N · 36.8104° E · +240M</text>
      </svg>
    </svg>`;
  }

  function renderBannerPresetVisual(presetId, altText) {
    const norm = normalizeBannerPreset(presetId);
    if(norm==="blank")return "";
    const photo = BANNER_PHOTO_PRESETS.find((b) => b.id === norm);
    if (photo) {
      const posStyle = photo.objectPosition ? ` style="object-position:${esc(photo.objectPosition)};"` : "";
      return `<img src="${esc(photo.src)}" alt="${esc(altText || photo.label)}"${posStyle} loading="lazy" decoding="async">`;
    }
    return renderGraphicBannerSvg(norm);
  }

  function renderBannerArtwork(user) {
    if (user && user.bannerUrl) {
      return `<img class="profile-banner-custom" src="${esc(user.bannerUrl)}" alt="Баннер ${esc(user.nick)}" draggable="false" data-profile-photo style="${user.bannerCrop ? EnduroProfileCrop.style(user.bannerCrop) : ""}">`;
    }
    return renderBannerPresetVisual(user && user.bannerPreset, user ? `Баннер ${user.nick}` : "Баннер профиля");
  }

  function renderStudioBannerTiles(activePreset, hasCustomUrl) {
    const normActive = normalizeBannerPreset(activePreset);
    return BANNER_GFX_PRESETS
      .map((bp) => {
        const isActive = !hasCustomUrl && normActive === bp.id;
        return `
          <button class="settings-banner-tile ${isActive ? "is-active" : ""}" type="button" data-set-banner-draft="${esc(bp.id)}" aria-pressed="${isActive ? "true" : "false"}">
            <span class="settings-banner-thumb">${renderBannerPresetVisual(bp.id, bp.label)}</span>
            <span class="settings-banner-tile-name">${esc(bp.label)}</span>
          </button>`;
      })
      .join("");
  }

  function renderStudioAvatarTile(ap, isActive, riderNumber, initials) {
    return `
      <button class="settings-avatar-tile ${isActive ? "is-active" : ""}" type="button" data-set-avatar-preset="${esc(ap.id)}" aria-pressed="${isActive ? "true" : "false"}" title="${esc(ap.label)}">
        <span class="settings-avatar-tile-icon">${renderAvatarPresetVisual(ap.id, riderNumber, initials)}</span>
        <span class="settings-avatar-tile-name">${esc(ap.label)}</span>
      </button>`;
  }

  function renderStudioAvatarTiles(activePreset, hasCustomUrl, riderNumber, initials) {
    const normActive = normalizeAvatarPreset(activePreset);
    return AVATAR_EMBLEM_PACKS.map((pack) => {
      const items = AVATAR_EMBLEM_PRESETS.filter((ap) => ap.pack === pack.id);
      return `
        <div class="settings-emblem-pack" data-emblem-pack="${esc(pack.id)}">
          <div class="settings-emblem-pack-head">
            <span class="settings-emblem-pack-title">${esc(pack.label)}</span>
            <span class="settings-emblem-pack-badge">${esc(pack.badge)}</span>
          </div>
          <div class="settings-emblem-pack-grid">
            ${items
              .map((ap) => renderStudioAvatarTile(ap, !hasCustomUrl && normActive === ap.id, riderNumber, initials))
              .join("")}
          </div>
        </div>`;
    }).join("");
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

  function reviewKey(kind,parent,review){
    if(review.id)return "review:"+kind+":"+parent+":"+review.id;
    // Local demo reviews predate server IDs. Never identify them by list position.
    let hash=2166136261;
    for(const ch of JSON.stringify([review.author,review.text,review.rating,review.time])){
      hash=Math.imul(hash^ch.charCodeAt(0),16777619);
    }
    return "review:"+kind+":"+parent+":demo-"+(hash>>>0).toString(16);
  }

  function renderReportBtn(reportKey, targetLabel) {
    const reported = state.reportedKeys.includes(reportKey);
    return `
      ${reportKey.startsWith("review:") && state.session?.nick===targetLabel ? `<button class="link-btn" type="button" data-edit-review="${esc(reportKey.split(":").at(-1))}">Изменить отзыв</button>` : ""}
      <button class="report-btn ${reported ? "is-reported" : ""}" type="button" data-report-key="${esc(reportKey)}" data-report-label="${esc(targetLabel)}" ${reported ? "disabled" : ""} title="${reported ? "Жалоба отправлена" : "Пожаловаться"}">
        <svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 21V4m0 1c5-5 9 4 15 0v10c-6 4-10-5-15 0"/></svg>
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

  function variantPhotos(product, variant) {
    const images = variant?.images ?? product?.images;
    return Array.isArray(images) ? images.filter(Boolean) : [];
  }

  function renderProductPhotoHtml(product, photoIdx, fallbackView, variant) {
    if (!product) return "";
    const imgs = variantPhotos(product, variant);
    const view = fallbackView || "side";
    if (imgs.length === 0) {
      return renderProductPhotoFallback(product, view);
    }
    const idx = Math.max(0, Number(photoIdx || 0));
    const src = imgs[Math.min(idx, imgs.length - 1)];
    return `<img src="${esc(src)}" alt="${esc(product.name)}" loading="lazy" decoding="async" data-fallback-product="${esc(product.id)}" data-fallback-view="${esc(view)}">`;
  }

  // Hash Routing & Browser History
  function getStickyHeaderOffset() {
    const header = document.querySelector(".topbar");
    if (!header) return 16;
    const pos = window.getComputedStyle(header).position;
    if (pos === "sticky" || pos === "fixed") {
      return Math.ceil(header.getBoundingClientRect().height) + 16;
    }
    return 16;
  }

  function scrollMotion(){
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches?"instant":"smooth";
  }
  function scrollElementIntoTopView(el, behavior = "auto") {
    if(behavior==="smooth")behavior=scrollMotion();
    if (!el) return;
    if (modalOverlay && modalOverlay.contains(el)) {
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior, block: "start" });
      }
      return;
    }
    const offset = getStickyHeaderOffset();
    const targetTop = Math.max(0, Math.round(window.scrollY + el.getBoundingClientRect().top - offset));
    window.scrollTo({ top: targetTop, behavior });
  }

  function flashElement(el, opts = {}) {
    if (!el) return;
    scrollElementIntoTopView(el, opts.behavior || "auto");
    el.classList.remove("is-flash-target");
    void el.offsetWidth;
    el.classList.add("is-flash-target");
    setTimeout(() => {
      el.classList.remove("is-flash-target");
    }, 2000);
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
    const prevTab = state.activeTab;
    const prevExpandedNewsId = state.expandedNewsId;
    const rawHash = (window.location.hash || "#/home").replace(/^#\/?/, "");
    const qIdx = rawHash.indexOf("?");
    const rawPath = qIdx === -1 ? rawHash : rawHash.slice(0, qIdx);
    const rawQuery = qIdx === -1 ? "" : rawHash.slice(qIdx + 1);
    const parts = rawPath.split("/").filter(Boolean);
    const route = parts[0] || "home";
    const decode=value=>{try{return value?decodeURIComponent(value):null}catch{return null}};
    const sub=decode(parts[1]),sub2=decode(parts[2]);

    hideBikeTooltip();
    closeWishlistPopover();
    toggleNotifDropdown(false);
    toggleLkPanel(false);
    closeGlobalSearchDropdown();
    if (state.modal.type === "rental" && route !== "rentals") {
      closeModal(true);
    }

    state.rideSearch = route === "ride" ? rawQuery : "";
    state.lastEmptyQuery=null;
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
        if (sub) {
          markNewsAsRead(sub);
        }
        if (sub && DATA.news.some((n) => n.id === sub)) {
          state.expandedNewsId = sub;
          let listForPage = getSortedNews().filter((n) => {
            if(state.newsFilter==="personal")return club.matches(n);
          if (state.newsFilter === "liked") return (state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id));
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
      } else if (route === "ride") {
        state.activeTab = "ride";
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
          const product = DATA.products.find((p) => p.id === sub2);
          const shopQuery = new URLSearchParams(rawQuery);
          const variantSku = shopQuery.get("sku");
          const variantLabel = shopQuery.get("variant");
          const requested = variantSku
            ? product.variants.findIndex((variant) => variant.sku === variantSku)
            : variantLabel ? product.variants.findIndex((variant) => variant.label === variantLabel) : -1;
          const variantIdx = requested >= 0 ? requested : defaultVariantIndex(sub2);
          if (state.shopsSelectedId !== sub2 || state.shopsFilter.variantIdx !== variantIdx) state.shopsFilter.galleryIdx = 0;
          state.shopsFilter.variantIdx = variantIdx;
          state.shopsFilter.missingVariant = Boolean((variantSku || variantLabel) && requested < 0);
          state.shopsSelectedId = sub2;
          state.shopsFilter.productId = sub2;
        } else {
          state.shopsMode = "catalog";
          state.shopsSelectedId = null;
        }
      } else if (route === "events") {
        state.activeTab = "events";
        if (sub) {
          state.eventMonth = state.eventDay = null;
          state.eventsFilter = {level:"all", type:"all"};
          state.expandedEventId = sub;
        }
      } else if (route === "forum") {
        state.activeTab = "forum";
        if (sub) {
          if (!state.openForumThreadIds.includes(sub)) {
            state.openForumThreadIds.push(sub);
          }
        }
      } else {
        state.activeTab = "home";
      }
    }

    syncNavActiveState();

    renderActiveView();
    if (route === "ride" && prevTab !== "ride") viewRoot.focus({ preventScroll: true });
    if(route==="search"&&prevTab==="rentals"&&state.selectedRentalId){
      const row=[...viewRoot.querySelectorAll(".search-feed-row[data-open-rental]")].find(el=>el.dataset.openRental===state.selectedRentalId);
      (row||viewRoot).focus({preventScroll:true});
    }

    if (state.pendingScrollSelector) {
      const sel = state.pendingScrollSelector;
      state.pendingScrollSelector = null;
      const target = document.querySelector(sel);
      flashElement(target, { behavior: "auto" });
      requestAnimationFrame(() => {
        const liveTarget = document.querySelector(sel);
        if (liveTarget) scrollElementIntoTopView(liveTarget, "auto");
      });
    } else if (route === "news" && sub) {
      const sel = `article.news-card-feed[data-news-id="${CSS.escape(sub)}"]`;
      const target = viewRoot.querySelector(sel);
      flashElement(target, { behavior: "auto" });
      requestAnimationFrame(() => {
        const liveTarget = viewRoot.querySelector(sel);
        if (liveTarget) scrollElementIntoTopView(liveTarget, "auto");
      });
    } else if (route === "news" && !sub && prevTab === "news" && prevExpandedNewsId) {
      const collapsedCard = viewRoot.querySelector(`article.news-card-feed[data-news-id="${CSS.escape(prevExpandedNewsId)}"]`);
      if (collapsedCard) {
        const rect = collapsedCard.getBoundingClientRect();
        const offset = getStickyHeaderOffset();
        if (rect.top < offset || rect.top > window.innerHeight - 60) {
          scrollElementIntoTopView(collapsedCard, "auto");
        }
      }
    } else if (route === "events" && sub) {
      requestAnimationFrame(() => {
        flashElement(viewRoot.querySelector(`[data-event-id="${CSS.escape(sub)}"]`), { behavior: "smooth" });
      });
    } else if (route === "forum" && sub) {
      requestAnimationFrame(() => {
        flashElement(viewRoot.querySelector(`[data-forum-id="${CSS.escape(sub)}"]`), { behavior: "smooth" });
      });
    } else if (prevTab !== state.activeTab) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }

  function syncNavActiveState() {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      const active = btn.dataset.nav === state.activeTab;
      btn.classList.toggle("is-active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
  }

  // Auth Guard & Account Topbar
  function updateAuthTopbar() {
    const user = getCurrentUser();
    if (!user) {
      authOpenBtn.classList.remove("hidden");
      profileBtn.classList.add("hidden");
      profileBtn.removeAttribute("title");
      toggleLkPanel(false);
    } else {
      authOpenBtn.classList.add("hidden");
      profileBtn.classList.remove("hidden");
      topbarAvatar.innerHTML = renderAvatarInner(user);
      topbarAvatar.style.borderColor = user.avatarRing || "";
      topbarNick.textContent = user.nick;
      profileBtn.title = user.nick;
      profileBtn.setAttribute("aria-label","Профиль "+user.nick);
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
      state.eventsFilter = { level: "all", type: "all" };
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

    saveUserData();
    // Старые встроенные уведомления исключены из представления, данные не очищаются.
    const visibleNotifications=state.notifications.filter(n=>!/^nf[1-6]$/.test(n.id));
    const unreadCount = visibleNotifications.filter((n) => n.unread).length;
    notifBadge.textContent = String(unreadCount);
    notifBadge.classList.toggle("hidden", unreadCount === 0);

    if (visibleNotifications.length === 0) {
      notifList.innerHTML = `<div style="padding:20px 16px; text-align:center; color:var(--text-muted); font-size:13px;">Уведомлений пока нет</div>`;
      return;
    }

    notifList.innerHTML = visibleNotifications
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
    const isIndeterminate = selectedCount > 0 && !allSelected;
    return `
      <div class="lk-bulk-bar" data-bulk-scope="${esc(scope)}">
        <label class="lk-bulk-all">
          <input type="checkbox" class="lk-select-check" data-bulk-toggle-all="${esc(scope)}" ${allSelected ? "checked" : ""} data-indeterminate="${isIndeterminate ? "1" : "0"}">
          <span>${allSelected ? "Снять выбор" : "Выбрать все"}</span>
        </label>
        <button class="btn btn-sm lk-bulk-delete" type="button" data-bulk-delete="${esc(scope)}" ${selectedCount === 0 ? "disabled" : ""}>
          Удалить выбранные (${selectedCount})
        </button>
      </div>
    `;
  }

  function syncBulkIndeterminate(root) {
    if (!root) return;
    root.querySelectorAll("[data-bulk-toggle-all]").forEach((master) => {
      master.indeterminate = master.dataset.indeterminate === "1";
    });
  }

  function renderStarRatingField({ id = "", inputClass = "", labels = {}, value = 5 } = {}) {
    const defLabels = {
      1: labels[1] || "1 — Плохо",
      2: labels[2] || "2 — Слабо",
      3: labels[3] || "3 — Нормально",
      4: labels[4] || "4 — Хорошо",
      5: labels[5] || "5 — Отлично"
    };
    const safeVal = Math.min(5, Math.max(1, Number(value) || 5));
    const idAttr = id ? ` id="${esc(id)}"` : "";
    const clsAttr = inputClass ? ` class="${esc(inputClass)}"` : "";
    return `
      <div class="star-picker" data-star-picker="1" data-value="${safeVal}" data-labels="${esc(JSON.stringify(defLabels))}">
        <input type="hidden"${idAttr}${clsAttr} value="${safeVal}">
        <div class="star-picker-row" role="radiogroup" aria-label="Оценка от 1 до 5">
          ${[1, 2, 3, 4, 5]
            .map(
              (n) => `
              <button type="button" class="star-btn ${n <= safeVal ? "is-lit" : ""}" data-star-val="${n}" role="radio" aria-checked="${n === safeVal ? "true" : "false"}" aria-label="${esc(defLabels[n])}" title="${esc(defLabels[n])}">
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.3l2.35 4.76 5.25.76-3.8 3.7.9 5.23L10 14.28 5.3 16.75l.9-5.23-3.8-3.7 5.25-.76L10 2.3z"/></svg>
              </button>`
            )
            .join("")}
        </div>
        <span class="star-picker-label" data-star-label="1">${esc(defLabels[safeVal])}</span>
      </div>
    `;
  }

  function updateStarPickerVisual(picker, shownVal, commitVal) {
    if (!picker) return;
    let labels = {};
    try {
      labels = JSON.parse(picker.dataset.labels || "{}");
    } catch (_) {
      labels = {};
    }
    const target = Math.min(5, Math.max(1, Number(shownVal) || 5));
    if (commitVal) {
      picker.dataset.value = String(target);
      const hidden = picker.querySelector('input[type="hidden"]');
      if (hidden) hidden.value = String(target);
      if (hidden?.id === "shopReviewRating") hidden.dispatchEvent(new Event("input", {bubbles:true}));
    }
    const committed = Math.min(5, Math.max(1, Number(picker.dataset.value) || 5));
    picker.querySelectorAll(".star-btn").forEach((btn) => {
      const n = Number(btn.dataset.starVal);
      btn.classList.toggle("is-lit", n <= target);
      btn.setAttribute("aria-checked", n === committed ? "true" : "false");
    });
    const lbl = picker.querySelector("[data-star-label]");
    if (lbl) lbl.textContent = labels[target] || `${target} / 5`;
  }

  function acceptReview(parent,saved,author,rating,text){
    if(parent.reviews.some(r=>r.id===saved.id))return;
    parent.reviews.unshift({id:saved.id,author,rating,text,likes:0,time:"Только что"});
    // Старый Worker отдавал только id. Не выдаём частичный список за полную сводку.
    const count=parent.reviewsCount||0;
    parent.reviewsCount=saved.summary?.total||count+1;
    const points=saved.summary?.points??((parent.rating||0)*count+rating);
    parent.rating=Math.round(points*10/parent.reviewsCount)/10;
  }

  function closeAllCustomSelects(exceptWrap) {
    document.querySelectorAll(".cselect-wrap.is-open").forEach((w) => {
      if (w === exceptWrap) return;
      w.classList.remove("is-open");
      const trig = w.querySelector(".cselect-trigger");
      if (trig) trig.setAttribute("aria-expanded", "false");
    });
  }

  function restoreFilterFocus(id){
    const field=document.getElementById(id);
    (field?.matches(".cselect-native")?field.nextElementSibling:field)?.focus({preventScroll:true});
  }
  document.addEventListener("keydown", event => {
    const wrap = event.target.closest?.(".cselect-wrap");
    if (!wrap || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const trigger = wrap.querySelector(".cselect-trigger");
    if (!wrap.classList.contains("is-open")) trigger.click();
    const options = [...wrap.querySelectorAll(".cselect-opt:not(:disabled)")];
    if (!options.length) return;
    const current = options.indexOf(event.target);
    let next = current < 0 ? options.findIndex(opt => opt.classList.contains("is-selected"))
      : current + (event.key === "ArrowDown" ? 1 : -1);
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = options.length - 1;
    options[Math.min(options.length - 1, Math.max(0, next))].focus();
  });
  function populateSelectMenu(sel, menu) {
      if (menu.childElementCount) return;
      Array.from(sel.options).forEach((opt) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `cselect-opt${opt.selected ? " is-selected" : ""}`;
        btn.dataset.cselectValue = opt.value;
        btn.disabled = opt.disabled;
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", opt.selected ? "true" : "false");
        btn.innerHTML = `
          <span>${esc(opt.textContent)}</span>
          <svg class="cselect-check" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M2.3 6.2L4.9 8.7L9.7 3.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        `;
        menu.appendChild(btn);
      });
  }

  function enhanceCustomSelects(root) {
    if (!root) return;
    root.querySelectorAll("select:not(.cselect-native):not([data-ride-native])").forEach((sel) => {
      if (sel.closest(".cselect-wrap")) return;
      const wrap = document.createElement("div");
      wrap.className = "cselect-wrap";
      sel.parentNode.insertBefore(wrap, sel);
      wrap.appendChild(sel);
      sel.classList.add("cselect-native");
      sel.tabIndex = -1;
      sel.setAttribute("aria-hidden", "true");

      const currentOpt = sel.options[sel.selectedIndex] || sel.options[0];
      const currentText = currentOpt ? currentOpt.textContent : "";

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "cselect-trigger";
      const label = sel.getAttribute("aria-label") || sel.labels?.[0]?.firstChild?.textContent?.trim();
      if (label) trigger.setAttribute("aria-label", label + " · " + currentText);
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-expanded", "false");
      trigger.innerHTML = `
        <span class="cselect-value">${esc(currentText)}</span>
        <svg class="cselect-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      `;

      const menu = document.createElement("div");
      menu.className = "cselect-menu";
      menu.setAttribute("role", "listbox");
      if (label) menu.setAttribute("aria-label", label);
      wrap.appendChild(trigger);
      wrap.appendChild(menu);
    });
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

  function bulkRollback(keys){
    const undo=new Map(pendingBulkUndo);
    const lists=new Map(), likes=new Map();
    for(const key of keys){
      const {list,item}=getBulkEntry(key);
      if(!lists.has(list))lists.set(list,list.slice());
      if(item)likes.set(item,item.likes);
    }
    return ()=>{
      for(const [list,values] of lists)list.splice(0,list.length,...values);
      for(const [item,count] of likes)item.likes=count;
      pendingBulkUndo.clear();
      for(const [key,value] of undo)pendingBulkUndo.set(key,value);
    };
  }

  function renderBulkChanges() {
    state.favorites = getValidFavorites();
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
    const rollback=bulkRollback(keys);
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
    if (!removed || !saveChange(rollback)) return;
    (scope === "lk" ? state.lkSelectedKeys : state.profileSelectedKeys).clear();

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
    const rollback=bulkRollback(pendingBulkUndo.keys());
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

    if(!saveChange(rollback))return;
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

  // Меню профиля
  function toggleLkPanel(forceOpen) {
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : !state.lkOpen;
    if (shouldOpen) {
      if (!state.session) return;
      toggleNotifDropdown(false);
    } else {
      state.lkSelectedKeys.clear();
      state.lkPanelList = false;
    }
    state.lkOpen = shouldOpen;
    profileDropdown.classList.toggle("hidden", !shouldOpen);
    profileBtn.setAttribute("aria-expanded", String(shouldOpen));
    if (shouldOpen) {
      renderLkPanel();
      if (typeof queueNewsMetrics === "function") queueNewsMetrics();
    }
  }

  function getTotalLikesCount() {
    const newsIds = new Set(DATA.news.map((n) => n.id));
    const validComments = new Set();
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => validComments.add(`${n.id}:${c.id}`));
    });
    const newsCount = (state.session && state.newsMetricsOwner === state.session ? [...(state.newsVerifiedLikes || [])].filter(id => newsIds.has(id)).length : 0);
    const commentCount = state.likedCommentKeys.filter((k) => validComments.has(k)).length;
    const forumIds = new Set(DATA.forumPosts.map((fp) => fp.id));
    const forumCount = state.likedForumPostIds.filter((id) => forumIds.has(id)).length;
    return newsCount + commentCount + forumCount;
  }

  function getTotalFavoritesCount() {
    const vf = getValidFavorites();
    return vf.shops.length + vf.events.length + vf.rentals.length;
  }

  function profileMembershipLabel(user, now = Date.now()) {
    const format = new Intl.NumberFormat("ru", { style: "unit", unit: "month", unitDisplay: "long" });
    const current = new Date(now);
    if (!Number.isFinite(user.registeredAt) || user.registeredAt <= 0 || user.registeredAt > now) {
      const months = "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split(" ");
      const legacy = /^([а-яё]+)\s+(\d{4})(?:\s|$)/i.exec(user.joinedAt || "");
      const month = legacy ? months.indexOf(legacy[1].toLowerCase()) : -1;
      const elapsed = legacy ? (current.getFullYear() - Number(legacy[2])) * 12 + current.getMonth() - month : -1;
      if (month < 0 || elapsed < 0) return "Дата регистрации неизвестна";
      if (!elapsed) return "С нами меньше месяца";
      return "С нами около " + new Intl.NumberFormat("ru").format(elapsed)
        + (elapsed % 10 === 1 && elapsed % 100 !== 11 ? " месяца" : " месяцев");
    }

    const joined = new Date(user.registeredAt);
    let months = (current.getFullYear() - joined.getFullYear()) * 12 + current.getMonth() - joined.getMonth();
    const lastDay = new Date(current.getFullYear(), current.getMonth() + 1, 0).getDate();
    if (current.getDate() < Math.min(joined.getDate(), lastDay)) months--;
    const days = Math.floor((now - user.registeredAt) / 86400000);
    if (days < 1) return "С нами меньше дня";
    if (months >= 12) {
      const years = new Intl.NumberFormat("ru", { style: "unit", unit: "year", unitDisplay: "long" });
      return "С нами " + years.format(Math.floor(months / 12));
    }
    if (months > 0) return "С нами " + format.format(months);
    const dayFormat = new Intl.NumberFormat("ru", { style: "unit", unit: "day", unitDisplay: "long" });
    return "С нами " + dayFormat.format(days);
  }

  function renderLkPanel() {
    if (!state.lkOpen) return;
    ensureCatalog();
    const user = getCurrentUser();
    if (!user) return;

    if (!state.lkPanelList) {
      profileDropdown.innerHTML = `
        <div class="lk-cover">
          <div class="lk-cover-art" aria-hidden="true">${renderBannerArtwork(user)}</div>
          <div class="lk-identity">
            <div class="profile-avatar-lg">${renderAvatarInner(user)}</div>
            <div class="lk-cover-info">
              <div class="lk-nick">${esc(user.nick)}</div>
              <div class="lk-membership">${esc(profileMembershipLabel(user))}</div>
            </div>
          </div>
        </div>
        <button class="lk-menu-row" type="button" data-open-profile="${esc(user.nick)}">${iconSettingsProfile()} <span>Мой профиль</span>${uiIcon("chevron")}</button>
        <button class="lk-menu-row" type="button" data-lk-tab="favorites">${uiIcon("bookmark")} <span>Избранное</span><small>${getTotalFavoritesCount()}</small>${uiIcon("chevron")}</button>
        <button class="lk-menu-row" type="button" data-lk-tab="likes">${iconHeart(false)} <span>Понравилось</span><small>${getTotalLikesCount()}</small>${uiIcon("chevron")}</button>
        ${canViewNewsCoverLog() ? `<button class="lk-menu-row" type="button" data-admin-reports>${uiIcon("layers")} <span>Модерация жалоб</span>${uiIcon("chevron")}</button>` : ""}
        <button class="lk-menu-row" type="button" data-open-settings="1">${iconGear()} <span>Настройки</span>${uiIcon("chevron")}</button>
        <button class="lk-menu-row lk-menu-logout" type="button" data-logout="1">${uiIcon("logout")} <span>Выйти</span></button>
      `;
      return;
    }

    const likedNews = DATA.news.filter((n) => (state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id)));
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
                  <label class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(p.name)}">
                    <span style="display:block; min-width:0;">
                      <span style="display:block; font-weight:700; font-size:13px;">${esc(p.name)}</span>
                      <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(p.categoryLabel)} · ${esc(p.brand)}</span>
                    </span>
                  </label>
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
                  <label class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(ev.title)}">
                    <span style="display:block; min-width:0;">
                      <span style="display:block; font-weight:700; font-size:13px;">${esc(ev.title)}</span>
                      <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(ev.day)} ${esc(ev.month)} · ${esc(ev.levelLabel)}</span>
                    </span>
                  </label>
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
                  <label class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(r.name)}">
                    <span style="display:block; min-width:0;">
                      <span style="display:block; font-weight:700; font-size:13px;">${esc(r.name)}</span>
                      <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(r.district)} · ${esc(formatRentalMinPrice(r, "all"))}</span>
                    </span>
                  </label>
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
                    return `
                <div class="garage-row">
                  <div class="garage-row-left">
                    <span style="display:block; min-width:0;">
                      <span style="display:block; font-weight:700; font-size:12.5px;">${esc(n.title)}</span>
                      <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(n.categoryLabel)}</span>
                    </span>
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
                    <label class="garage-row-left">
                      <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать комментарий">
                      <span style="display:block; min-width:0;">
                        <span style="display:block; font-weight:700; font-size:12px;">${esc(item.comment.author)}: «${esc(item.comment.text)}»</span>
                        <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(item.newsTitle)}</span>
                      </span>
                    </label>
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
                    <label class="garage-row-left">
                      <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать пост форума">
                      <span style="display:block; min-width:0;">
                        <span style="display:block; font-weight:700; font-size:12px;">Форум · ${esc(fp.author)}</span>
                        <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(fp.text.slice(0, 64))}...</span>
                      </span>
                    </label>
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
      <div class="lk-list-head">
        <button class="lk-back" type="button" data-lk-back>${uiIcon("chevron")} <span>Назад</span></button>
        <h2>${state.lkTab === "favorites" ? "Избранное" : "Понравилось"}</h2>
      </div>
      ${bodyHtml}
    `;
    syncBulkIndeterminate(profileDropdown);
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
        cta: `Перейти в раздел «Прохваты и турниры» (${DATA.events.length} событий)`,
        keywords: ["прохват", "прохваты", "турнир", "турниры", "гонка", "гонки", "календарь", "выезд", "выезды"]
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
        keywords: ["новости", "новость", "статьи"]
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

  function collectGlobalSearchMatches(query) {
    const q = (query || "").trim();
    if (!q) return { rentals: [], products: [], events: [], news: [], forum: [] };
    return {
      rentals: DATA.rentals
        .filter((r) =>
          matchesQuery(
            [
              r.name,
              r.district,
              r.address,
              r.description,
              ...(r.fleet || []),
              ...(r.classLabels || []),
              ...(r.bikes || []).map((b) => b && b.name)
            ],
            q
          )
        )
        .map((r) => {
          const ratingStr = ratingLabel(r.rating,r.reviewsCount);
          const priceStr = formatRentalMinPrice(r);
          const fleetSnippet = (r.fleet && r.fleet.length ? `Техника: ${r.fleet.slice(0, 4).join(", ")}` : "");
          return {
            sectionKey: "rentals",
            sectionLabel: "Прокаты",
            title: r.name,
            detail: r.district || r.address || "",
            meta: [ratingStr, priceStr].filter(Boolean).join(" · "),
            action: "data-open-rental",
            id: r.id,
            photo: r.photo || getEntityImages(r)[0] || "",
            isProduct: false,
            snippet: r.description || (r.freshUpdate && r.freshUpdate.text) || fleetSnippet || r.address || "",
            cta: "Открыть прокат",
            raw: r
          };
        }),
      products: shopCatalogProducts
        .filter((p) =>
          matchesQuery(
            [
              p.name,
              p.brand,
              p.categoryLabel,p.category,p.subcategory,p.sku,p.mpn,p.article,
              ...(p.variants || []).flatMap(v=>[v.label,v.sku,v.mpn,v.gtin,...(v.offers||[]).flatMap(o=>[o.sku,o.mpn,o.article])]),
              ...(p.variants || []).flatMap((v) => (v.offers || []).map((o) => o.store))
            ],
            q
          )
        )
        .map((p) => {
          const imgs = Array.isArray(p.images) ? p.images.filter(Boolean) : [];
          const stores = [...new Set((p.variants || []).flatMap((v) => (v.offers || []).map((o) => o.store)).filter(Boolean))];
          const variantsCount = (p.variants || []).length;
          const snippetParts = [
            p.brand ? `Бренд: ${p.brand}` : "",
            variantsCount ? `Вариантов: ${variantsCount}` : "",
            stores.length ? `Магазины: ${stores.slice(0, 3).join(", ")}` : ""
          ].filter(Boolean);
          return {
            sectionKey: "products",
            sectionLabel: "Магазины",
            title: p.name,
            detail: [p.categoryLabel, p.brand].filter(Boolean).join(" · "),
            meta: [shopSummaryLabel(summarizeShopProduct(p)),ratingLabel(p.rating,p.reviewsCount)].join(" · "),
            action: "data-open-shop-product",
            id: p.id,
            photo: imgs[0] || "",
            isProduct: true,
            snippet: snippetParts.join(" · "),
            cta: "Открыть товар",
            raw: p
          };
        }),
      events: DATA.events
        .filter((ev) => matchesQuery([ev.title, ev.type, ev.levelLabel, ev.location, ev.sourceName], q))
        .map((ev) => ({
          sectionKey: "events",
          sectionLabel: "Прохваты и турниры",
          title: ev.title,
          detail: [ev.location, ev.levelLabel].filter(Boolean).join(" · "),
          meta: [`${ev.day} ${ev.month}`,ratingLabel(ev.rating,ev.reviewsCount)].join(" · "),
          action: "data-lk-open-event",
          id: ev.id,
          photo: getEntityImages(ev)[0] || "",
          isProduct: false,
          snippet: [ev.type, ev.levelLabel, ev.location, ev.sourceName].filter(Boolean).join(" · "),
          cta: "Открыть событие",
          raw: ev
        })),
      news: getSortedNews()
        .filter((n) => matchesQuery([n.title, n.categoryLabel, n.region, ...(n.summary || []), ...(n.fullText || [])], q))
        .map((n) => ({
          sectionKey: "news",
          sectionLabel: "Новости",
          title: n.title,
          detail: [n.categoryLabel, n.region].filter(Boolean).join(" · "),
          meta: n.published,
          action: "data-jump-news",
          id: n.id,
          photo: getEntityImages(n)[0] || "",
          isProduct: false,
          snippet: (Array.isArray(n.summary) && n.summary[0]) || (Array.isArray(n.fullText) && n.fullText[0]) || "",
          cta: "Читать новость",
          raw: n
        })),
      forum: DATA.forumPosts
        .filter((p) => matchesQuery([p.author, p.tag, p.text, ...(p.replies || []).map((r) => r.text)], q))
        .map((p) => {
          const repliesCount = Array.isArray(p.replies) ? p.replies.length : 0;
          return {
            sectionKey: "forum",
            sectionLabel: "Форум",
            title: p.text,
            detail: `${p.author} · ${p.tag}`,
            meta: repliesCount ? `${repliesCount} отв.` : p.time,
            action: "data-jump-forum",
            id: p.id,
            photo: p.photo || getEntityImages(p)[0] || "",
            isProduct: false,
            snippet: p.text,
            cta: "Перейти в обсуждение",
            raw: p
          };
        })
    };
  }

  function closeGlobalSearchDropdown() {
    if (!globalSearchDropdown) return;
    globalSearchDropdown.classList.add("hidden");
    globalSearchDropdown.innerHTML = "";
    if (globalSearchInput) {
      globalSearchInput.setAttribute("aria-expanded", "false");
      globalSearchInput.removeAttribute("aria-activedescendant");
    }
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

    const previous=globalSearchDropdown.querySelector('[aria-selected="true"]');
    globalSearchInput.removeAttribute("aria-activedescendant");
    globalSearchDropdown.innerHTML = html;
    const choices=globalSearchDropdown.querySelectorAll("button");
    choices.forEach((button,index)=>{
      button.id="search-option-"+index;
      button.tabIndex=-1;
      button.setAttribute("role","option");
      const selected=previous&&JSON.stringify(previous.dataset)===JSON.stringify(button.dataset);
      button.setAttribute("aria-selected",String(!!selected));
      if(selected)globalSearchInput.setAttribute("aria-activedescendant",button.id);
    });
    if(!choices.length){
      const empty=globalSearchDropdown.querySelector(".search-dd-empty");
      empty?.setAttribute("role","option");empty?.setAttribute("aria-disabled","true");
    }
    globalSearchDropdown.classList.remove("hidden");
    if (globalSearchInput) globalSearchInput.setAttribute("aria-expanded", "true");
  }

  let lastGlobalSearchItems = [];
  let lastGlobalSearchQuery = "";
  let lastGlobalSearchActiveIdx = 0;

  function highlightSearchMatch(text, query) {
    const raw = String(text || "");
    const q = String(query || "").trim();
    if (!q) return esc(raw);
    const terms = q
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!terms.length) return esc(raw);
    const re = new RegExp(`(${terms.join("|")})`, "gi");
    const parts = raw.split(re);
    return parts
      .map((part, i) => (i % 2 === 1 ? `<mark class="search-hl">${esc(part)}</mark>` : esc(part)))
      .join("");
  }

  function renderSearchSectionIcon(key) {
    const common = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    if (key === "products") {
      return `<svg ${common}><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`;
    }
    if (key === "rentals") {
      return `<svg ${common}><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>`;
    }
    if (key === "news") {
      return `<svg ${common}><path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M10 6h8"/><path d="M10 10h8"/><path d="M10 14h5"/></svg>`;
    }
    if (key === "events") {
      return `<svg ${common}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`;
    }
    return `<svg ${common}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/></svg>`;
  }

  function renderSearchPreviewMedia(item) {
    if (!item) return "";
    if (item.photo) {
      const fbAttr =
        item.sectionKey === "products"
          ? ` data-fallback-product="${esc(item.id)}" data-fallback-view="side"`
          : item.sectionKey === "news"
          ? ` data-fallback-news="${esc(item.id)}"`
          : "";
      return `<img ${renderImageSource(item.photo)} alt="${esc(item.title)}" loading="eager" decoding="async"${fbAttr}>`;
    }
    if (item.sectionKey === "products" && item.raw) {
      return renderProductPhotoFallback(item.raw, "side");
    }
    if (item.sectionKey === "events" && item.raw) {
      return renderEventCoverSvg(item.raw);
    }
    return `
      <div class="search-preview-fallback">
        ${renderSearchSectionIcon(item.sectionKey)}
        <span>${esc(item.sectionLabel)}</span>
      </div>`;
  }

  function renderSearchPreviewCardInner(item, query) {
    if (!item) return "";
    const mediaClass = `search-preview-media${item.isProduct && item.photo ? " is-product" : ""}`;
    return `
      <div class="${mediaClass}">
        ${renderSearchPreviewMedia(item)}
      </div>
      <div class="search-preview-body">
        <div class="search-preview-top">
          <span class="search-preview-badge">${esc(item.sectionLabel)}</span>
          ${item.meta ? `<span class="search-preview-meta">${esc(item.meta)}</span>` : ""}
        </div>
        <h3 class="search-preview-title">${highlightSearchMatch(item.title, query)}</h3>
        ${item.detail ? `<div class="search-preview-sub">${highlightSearchMatch(item.detail, query)}</div>` : ""}
        ${item.snippet && item.snippet !== item.title ? `<p class="search-preview-snippet">${highlightSearchMatch(item.snippet, query)}</p>` : ""}
        <button class="btn btn-primary btn-sm search-preview-cta" type="button" ${item.action}="${esc(item.id)}">${esc(item.cta || "Открыть")} →</button>
      </div>
    `;
  }

  function setActiveSearchPreview(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= lastGlobalSearchItems.length) return;
    if (idx === lastGlobalSearchActiveIdx) return;
    lastGlobalSearchActiveIdx = idx;
    const prev = viewRoot.querySelector(".search-feed-row.is-active");
    if (prev) prev.classList.remove("is-active");
    const nextRow = viewRoot.querySelector(`.search-feed-row[data-search-idx="${idx}"]`);
    if (nextRow) nextRow.classList.add("is-active");
    const card = viewRoot.querySelector("#searchPreviewCard");
    if (card) {
      card.innerHTML = renderSearchPreviewCardInner(lastGlobalSearchItems[idx], lastGlobalSearchQuery);
    }
  }

  function renderGlobalSearchView(query) {
    const q = (query || "").trim();
    if (state.searchLastQuery !== q) {
      state.searchLastQuery = q;
      state.searchSectionFilter = "all";
    }
    const secMatches = matchSearchSections(q);
    const res = collectGlobalSearchMatches(q);
    const orderedSections = [
      { key: "products", label: "Магазины", items: res.products },
      { key: "rentals", label: "Прокаты", items: res.rentals },
      { key: "news", label: "Новости", items: res.news },
      { key: "events", label: "Прохваты и турниры", items: res.events },
      { key: "forum", label: "Форум", items: res.forum }
    ].filter((s) => s.items.length > 0);

    const totalCount = orderedSections.reduce((sum, s) => sum + s.items.length, 0);
    if(q&&!totalCount&&!secMatches.length&&!catalogLoading&&!catalogFailed&&state.lastEmptyQuery!==q){
      state.lastEmptyQuery=q;window.EnduroDiagnostics?.count("search_empty");
    }
    const activeFilter =
      state.searchSectionFilter !== "all" && orderedSections.some((s) => s.key === state.searchSectionFilter)
        ? state.searchSectionFilter
        : "all";
    const visibleSections = activeFilter === "all" ? orderedSections : orderedSections.filter((s) => s.key === activeFilter);
    const PER_SECTION_LIMIT = 8;

    lastGlobalSearchItems = [];
    lastGlobalSearchQuery = q;
    lastGlobalSearchActiveIdx = 0;

    const sectionsHtml = visibleSections
      .map((sec) => {
        const limit = activeFilter === "all" ? PER_SECTION_LIMIT : sec.items.length;
        const shown = sec.items.slice(0, limit);
        const rowsHtml = shown
          .map((item) => {
            const idx = lastGlobalSearchItems.length;
            lastGlobalSearchItems.push(item);
            const isAct = idx === 0;
            const thumbHtml = item.photo
              ? `<span class="search-row-mobile-thumb${item.isProduct ? " is-product" : ""}"><img ${renderImageSource(item.photo)} alt="" loading="lazy" decoding="async"${item.sectionKey === "news" ? ` data-fallback-news="${esc(item.id)}"` : ""}></span>`
              : "";
            return `
              <button class="search-feed-row${isAct ? " is-active" : ""}" type="button" ${item.action}="${esc(item.id)}" data-search-idx="${idx}">
                <span class="search-feed-copy">
                  <span class="search-feed-title">${highlightSearchMatch(item.title, q)}</span>
                  ${item.detail ? `<span class="search-feed-sub">${highlightSearchMatch(item.detail, q)}</span>` : ""}
                </span>
                <span class="search-feed-right">
                  ${item.meta ? `<span class="search-feed-meta">${esc(item.meta)}</span>` : ""}
                  ${thumbHtml}
                  <svg class="search-feed-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
                </span>
              </button>`;
          })
          .join("");

        const moreBtn =
          activeFilter === "all" && sec.items.length > limit
            ? `<button class="search-feed-more" type="button" data-search-filter="${esc(sec.key)}">Показать все ${sec.items.length} в разделе «${esc(sec.label)}» →</button>`
            : "";

        return `
          <section class="search-feed-section" data-search-section="${esc(sec.key)}">
            <div class="search-feed-head">
              <h2 class="search-feed-head-title">${renderSearchSectionIcon(sec.key)}<span>${esc(sec.label)}</span></h2>
              <span class="search-feed-head-count">${sec.items.length}</span>
            </div>
            <div class="search-feed-list">${rowsHtml}</div>
            ${moreBtn}
          </section>`;
      })
      .join("");

    const filterBarHtml =
      totalCount > 0
        ? `
          <div class="search-filter-bar" role="tablist" aria-label="Разделы поиска">
            <button type="button" class="search-filter-pill${activeFilter === "all" ? " is-active" : ""}" data-search-filter="all" role="tab" aria-selected="${activeFilter === "all" ? "true" : "false"}">
              <span>Все</span><span class="search-filter-pill-count">${totalCount}</span>
            </button>
            ${orderedSections
              .map(
                (sec) => `
              <button type="button" class="search-filter-pill${activeFilter === sec.key ? " is-active" : ""}" data-search-filter="${esc(sec.key)}" role="tab" aria-selected="${activeFilter === sec.key ? "true" : "false"}">
                <span>${esc(sec.label)}</span><span class="search-filter-pill-count">${sec.items.length}</span>
              </button>`
              )
              .join("")}
          </div>`
        : "";

    const firstItem = lastGlobalSearchItems[0] || null;

    return `
      <div class="section-head">
        <div>
          <h1>Глобальный поиск${q ? `: «${esc(q)}»` : ""}</h1>
          <p class="section-sub" role="status">${q ? `Найдено по всем разделам: ${totalCount}` : "Введите запрос в строке поиска сверху."}</p>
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
      ${filterBarHtml}
      ${
        totalCount
          ? `
        <div class="search-spotlight">
          <div class="search-feed">${sectionsHtml}</div>
          <aside class="search-preview-pane" aria-label="Предпросмотр выбранного результата">
            <div class="search-preview-card" id="searchPreviewCard">
              ${renderSearchPreviewCardInner(firstItem, q)}
            </div>
          </aside>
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
        <span class="cover-price">${esc(formatRentalMinPrice(rental, "all"))}<u>Цены и отзывы</u></span>
      </button>`;
  }

  let selectedArea="Москва и МО";
  try{selectedArea=localStorage.getItem("ep-event-area")||selectedArea;}catch{}
  viewRoot.addEventListener("click",event=>{
    if(!event.target.closest("[data-area-picker]"))return;
    const regions=[...new Set(["Москва и МО",selectedArea,...DATA.events.map(eventRegion)])]
      .filter(x=>x!=="За рубежом"&&x!=="Место уточняется").sort((a,b)=>a.localeCompare(b,"ru"));
    window.EnduroRideHome.chooseArea(regions,selectedArea,DATA.events.map(ev=>({
      region:eventRegion(ev),coords:club.locateEvent(ev)?.coords
    })),region=>{
      selectedArea=region;
      try{localStorage.setItem("ep-event-area",region)}catch{showToast("Регион выбран только до обновления страницы")}
      renderActiveView();
      viewRoot.querySelector("[data-area-picker]")?.focus();
    });
  });
  function renderHomeView() {
    const [leadNews, ...otherNews] = initialPublishedNewsPending ? [] : getSortedNews();
    const [leadNewsImage] = getEntityImages(leadNews);
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(new Date());
    const upcoming = DATA.events.filter(ev => ev.startDate && eventRegion(ev)!=="За рубежом" && (ev.endDate || ev.startDate) >= today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    const local=upcoming.filter(ev=>eventRegion(ev)===selectedArea).slice(0,6);
    const national=upcoming.filter(ev=>eventRegion(ev)!==selectedArea).slice(0,6);
    const events=[...local,...national];
    const rentals = DATA.rentals.filter((r) => r.freshUpdate).slice(0, 6);
    const products = shopCatalogProducts.slice(0, 6);
    const discussions = DATA.forumPosts.slice(0, 6);

    const locationBook = `
      <section class="roadbook home-location-book" aria-labelledby="homeLocationTitle">
        <div class="cover-intro">
          <p class="cover-region">${uiIcon("pin")} Московская область</p>
          ${window.EnduroRideHome ? '<h2 id="homeLocationTitle">Базы Подмосковья</h2>' : '<h1 id="homeLocationTitle">Где катать эндуро?</h1>'}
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
                return `<img class="location-image${selected ? " is-current" : ""}" data-location-image="${esc(id)}" ${selected?'src':'data-src'}="./assets/thumbs/${esc(id)}-cover.webp" alt="" width="900" height="600" ${window.EnduroRideHome ? 'loading="lazy" decoding="async"' : `fetchpriority="${selected ? "high" : "low"}"`}>`;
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
      </section>`;

    return `
      ${window.EnduroRideHome ? "" : locationBook}
      <div class="home-editorial-grid">
        <section aria-labelledby="homeEventsTitle">
          <div class="home-section-head">
            <h2 id="homeEventsTitle" class="home-section-title">Ближайшие выезды</h2>
            <button class="link-btn" type="button" data-nav-jump="events">Календарь</button>
          </div>
          <div class="home-list-panel home-events-list">
            <button type="button" class="link-btn area-choice" data-area-picker>${uiIcon("pin")} ${esc(selectedArea)} · Изменить</button>
            ${local.length?"":'<p class="section-sub">В выбранном регионе пока нет ближайших выездов. <button class="link-btn" data-nav-jump="events">Вся афиша</button></p>'}
            ${events
              .map((ev,i) =>
                (i===local.length?'<h3 class="area-heading">По России</h3>':"")+
                renderHomeRow({
                  title: ev.title,
                  detail: ev.location,
                  action: "data-lk-open-event",
                  id: ev.id,
                  aside: `<span class="home-date"><strong>${esc(ev.day)}</strong><small>${esc(ev.month)}</small></span>`
                })
              )
              .join("")}
          </div>
        </section>

        <section aria-labelledby="homeNewsTitle">
          <div class="home-section-head">
            <h2 id="homeNewsTitle" class="home-section-title">Новости</h2>
            <button class="link-btn" type="button" data-nav-jump="news">Все новости</button>
          </div>
          ${
            initialPublishedNewsPending
              ? '<p class="section-sub" role="status">Загружаем свежие новости…</p>'
              : leadNews
              ? `<button class="home-news-feature ${leadNewsImage ? "" : "is-no-media"}" type="button" data-jump-news="${esc(leadNews.id)}">
            ${leadNewsImage ? `<img ${renderImageSource(leadNewsImage==="./assets/news/n1.jpg"?"./assets/thumbs/n1.webp":leadNewsImage)} alt="" loading="lazy" decoding="async" data-fallback-news="${esc(leadNews.id)}">` : ""}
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
      </div>

      ${window.EnduroRideHome ? locationBook : ""}
      <div class="home-secondary-grid">
        <section class="home-list-panel">
          <div class="panel-head">
            <h2 class="panel-title">О прокатах</h2>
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
            ${!products.length?'<button class="btn" type="button" data-home-catalog>Показать товары</button>':""}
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
            ${forumNotice()}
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

  function getImageRequest(src) {
    if (!/^https:\/\/(?:www\.)?dirthub\.co\.uk\//i.test(src)) return { src, referrerPolicy: "" };
    const url = new URL(src);
    // У Dirt Hub уменьшенная версия кешируется по тому же URL, что и оригинал.
    url.searchParams.set("enduro-cover", "1");
    return { src: url.href, referrerPolicy: "no-referrer" };
  }

  function renderImageSource(url) {
    const { src, referrerPolicy } = getImageRequest(url);
    const policyAttr = referrerPolicy ? `referrerpolicy="${referrerPolicy}" ` : "";
    return `${policyAttr}src="${esc(src)}"`;
  }

  function hasNewsCoverDimensions(img) {
    return img.naturalWidth >= 640 && img.naturalHeight >= 360;
  }

  function createNewsCoverValidator(onRejected) {
    // Shared across the feed, browser cache and publisher lookups.
    const shared = createNewsCoverValidator.cache ??= {active:0, queue:[], tasks:new Map(), passed:new Map()};
    const reported = new Set(), local = new Map(), recovered = new Set(), gone = new Set();
    function schedule(work) {
      return new Promise(resolve => {
        const run = async () => {
          shared.active++;
          try { resolve(await work()); }
          finally { shared.active--; shared.queue.shift()?.(); }
        };
        if (shared.active < 4) run(); else shared.queue.push(run);
      });
    }
    function attempt(url) {
      return new Promise(resolve => {
        const {src,referrerPolicy}=getImageRequest(url);
        const img=new Image();
        const localFile=src.startsWith("./assets/live-news/") && typeof fetch==="function" && typeof URL.createObjectURL==="function";
        const controller=localFile ? new AbortController() : null;
        let done=false, blobUrl, http;
        const start=Date.now();
        function finish(reason,timeout=false) {
          if(done)return;
          done=true;
          clearTimeout(timer);
          if(timeout){controller?.abort();img.removeAttribute("src");}
          if(blobUrl)URL.revokeObjectURL(blobUrl);
          if(!http && typeof performance!=="undefined" && typeof location!=="undefined"){
            http=performance.getEntriesByName?.(new URL(src,location.href).href)?.at(-1)?.responseStatus||undefined;
          }
          resolve({reason,timeout,http,width:img.naturalWidth||0,height:img.naturalHeight||0,ms:Date.now()-start});
        }
        const timer=setTimeout(()=>finish("Изображение не загрузилось за 10 секунд",true),10000);
        (async()=>{
          if(localFile){
            const response=await fetch(src,{signal:controller.signal});
            http=response.status;
            if(!response.ok)return finish("HTTP "+http);
            const blob=await response.blob();
            if(done)return;
            blobUrl=URL.createObjectURL(blob);
          }
          img.referrerPolicy=referrerPolicy;
          img.src=blobUrl||src;
          await img.decode();
          finish(hasNewsCoverDimensions(img)?"":`${img.naturalWidth}×${img.naturalHeight} пикселей при минимуме 640×360`);
        })().catch(()=>finish("Не удалось загрузить или декодировать изображение"));
      });
    }
    async function verify(url) {
      let waitMs=0;
      const run=()=>{
        const queued=Date.now();
        return schedule(()=>{waitMs+=Date.now()-queued;return attempt(url);});
      };
      const first=await run();
      if(!first.timeout)return {...first,attempts:1,waitMs};
      await new Promise(resolve=>setTimeout(resolve,800));
      const last=await run();
      return {...last,attempts:2,waitMs,ms:first.ms+last.ms,
        firstReason:first.reason,firstMs:first.ms};
    }
    const check = async (url, article) => {
      if(!url)return false;
      const identity=article&&JSON.stringify([article.title,article.source]);
      if(!local.has(url) && shared.passed.get(url)>Date.now()){
        if(identity)recovered.add(identity);
        return true;
      }
      if(!local.has(url)){
        let task=shared.tasks.get(url);
        if(!task){
          task=verify(url);
          shared.tasks.set(url,task);
          task.then(result=>{
            shared.tasks.delete(url);
            if(!result.reason){
              if(shared.passed.size>=500)shared.passed.delete(shared.passed.keys().next().value);
              shared.passed.set(url,Date.now()+60000);
            }
          });
        }
        local.set(url,task);
      }
      const result=await local.get(url);
      if(result.http===404||result.http===410)gone.add(url);
      if(!result.reason && identity)recovered.add(identity);
      if(article && onRejected && (result.reason||result.firstReason)){
        const key=JSON.stringify([identity,url]);
        if(!reported.has(key)){
          reported.add(key);
          onRejected({...article,...result,url,reason:result.firstReason||result.reason,
            finalReason:result.reason,outcome:result.reason?"failed":"retry-ok"});
        }
      }
      return !result.reason;
    };
    check.gone=gone;
    check.recovered=entry=>recovered.has(JSON.stringify([entry.title,entry.source]));
    return check;
  }

  async function filterNewsCovers(item, checkCover, stage="Лента") {
    const images = getEntityImages(item);
    const source = item.sources?.map((entry) => entry?.name || entry?.url).filter(Boolean).join(", ");
    const article = { title: item.title, source: source || "Источник не указан", stage, articleId:item.id };
    const valid = await Promise.all(images.map((url) => checkCover(url, article)));
    item.images = images.filter((_, index) => valid[index]);
    item.image = item.images[0] || "";
    return item;
  }

  function renderEntityCarousel(kind, entity, imgClass, fallbackHtml, fallbackAttr) {
    const imgs = getEntityImages(entity);
    if (imgs.length === 0) return fallbackHtml;
    const indexMap = kind === "news" ? state.newsPhotoIndex : state.eventPhotoIndex;
    const rawIdx = Number(indexMap[entity.id] || 0);
    const curIdx = ((rawIdx % imgs.length) + imgs.length) % imgs.length;
    const curSrc = imgs[curIdx];
    const imgTag = `<img class="${imgClass}" ${renderImageSource(curSrc)} alt="${esc(entity.title)}" loading="lazy" decoding="async" ${fallbackAttr}>`;
    if (imgs.length === 1) return imgTag;
    return `
      ${imgTag}
      <button class="media-nav-btn is-prev" type="button" data-slide-kind="${esc(kind)}" data-slide-id="${esc(entity.id)}" data-slide-dir="-1" aria-label="Предыдущее фото">‹</button>
      <button class="media-nav-btn is-next" type="button" data-slide-kind="${esc(kind)}" data-slide-id="${esc(entity.id)}" data-slide-dir="1" aria-label="Следующее фото">›</button>
      <div class="media-dots" role="group" aria-label="Фотографии">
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
    if (imgEl) {
      const { src, referrerPolicy } = getImageRequest(imgs[nextIdx]);
      imgEl.referrerPolicy = referrerPolicy;
      imgEl.src = src;
    }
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

  const CYRILLIC_RE = /[А-Яа-яЁё]/;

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
    const gear=auto&&/топливн[а-я]* бак|(?:^|\s)бак[аи]? .*?(?:rtech|tenere|ténéré)|rtech.*бак|fuel tank|мотобот|мотошлем|экипиров|мотоперчат|очки |очков |защитные очки|джерси|мотокуртк|fxr.*(?:helium|podium)/i.test(title);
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
      clusterCount: (item.sources && item.sources.length) || 1,
      likes: 0,
      reposts: 0,
      views: 0,
      summary: rawSummary.length ? rawSummary : (rawFull.length ? [rawFull[0]] : [title]),
      fullText: rawFull,
      sources: Array.isArray(item.sources) ? item.sources : [],
      comments: []
    };
  }

  const publishedNewsFeed = document.querySelector('meta[name="enduro-news-feed"]')?.content;
  const dedicatedNewsAdmin = document.querySelector('meta[name="enduro-admin"]')?.content === "1";
  const NEWS_ADMIN_SESSION_URL = dedicatedNewsAdmin && typeof location === "object" && location?.origin && location.origin !== "null"
    ? new URL("/api/admin/session", location.origin).href
    : new URL("/api/admin/session",EnduroDeployment.api).href;
  const NEWS_ADMIN_BROWSER_URL = new URL("/api/admin/browser-session", NEWS_ADMIN_SESSION_URL).href;
  const NEWS_ADMIN_BROWSER_KEY = "enduro-pulse-admin-browser";
  const NEWS_ADMIN_CONNECT_KEY = "enduro-pulse-admin-connect";
  const NEWS_ADMIN_SESSION_KEY = "enduro-pulse-news-admin";
  const NEWS_OWNER_EMAIL_DIGEST = "3c4351758a1e3498c4c87606c885b3c32572c3d10b8cb6cc0e0c8417b7e8457e";
  const NEWS_COVER_HISTORY_URL = new URL("/api/admin/cover-history", NEWS_ADMIN_SESSION_URL).href;
  const NEWS_COVER_PENDING_KEY = "enduro-pulse-news-cover-pending";
  let newsAdminToken = "";
  let newsAdminLogoutProof = "";
  let newsAdminEmail = "";
  let newsAdminExpiry = 0;
  let newsAdminExpiryTimer;
  let adminRefreshPending = false;


  let initialPublishedNewsPending = Boolean(publishedNewsFeed);
  let nextPagesNewsCheckAt = 0;
  let newsCoverHistory = createNewsCoverHistory();
  const publishedNewsCacheKey = "enduro-pulse-published-news-v3";
  const PROMO_NEWS_URL_RE = /\/enduro-de-|streckenfinder|merchandise-kollektion|enduro-tour-[a-z0-9-]+-powerride|gift-ideas|holiday-gift|dirt-bike-gifts|black-friday|cyber-monday|sweepstakes/i;
  const PROMO_NEWS_TEXT_RE = /\b(?:enduro\.de\s+merchandise|verzeichnis\s+von\s+enduro\.de|angebote\s+auf\s+enduro\.de|offroad-wochenendplaner\s+auf\s+enduro\.de|neu\s+im\s+streckenfinder|im\s+enduro-streckenfinder|enduro-reisen\s+finden|enduro-training\s+finden|enduro-modellübersicht\s*[–—-]\s*wie\s+man|enduro-zeitenrechner)\b|в\s+каталоге\s+enduro\.de|предложения\s+на\s+enduro\.de|мерч\p{L}*\s+enduro\.de|поиск\s+эндуро-путешествий|найдите\s+обучение\s+эндуро|обзор\s+моделей\s+эндуро\s*[–—-]\s*как\s+найти|(?:geführte\s+touren|туры\s+с\s+гидом)[\s\S]{0,120}(?:leihmotorrad|mietenduro|аренда\s+(?:эндуро|мотоцикл)|прокат\p{L}*\s+мотоцикл|nächte|ночей)|enduro-tour\s+in\s+brasilien\s+mit\s+powerride|эндуро-тур\s+по\s+бразилии\s+с\s+powerride|\b(?:holiday\s+gift\s+guide|gift\s+ideas\s+for|gifts\s+(?:for\s+the\s+\d{4}\s+holiday|riders\s+will)|black\s+friday\s+sale|cyber\s+monday\s+sale|\d+%\s+off\s+in-stock|sweepstakes|left\s+to\s+win)\b|идеи\s+подарков|подарки\s+для\s+райдер|чёрн\p{L}+\s+пятниц/iu;
  const PROMO_TG_TEXT_RE = /#реклама|\berid\b|рекламн\p{L}*\s+(?:информац|интеграц|пост|блок|слот)|под\s+вашу\s+реклам|по\s+вопросам\s+реклам|\bпромокод\b|\bрозыгрыш\b|\bпродам\b|\bfor\s+sale\b|\bскидк[аиу]\b|приложени[еяи]\s+(?:enduro[\s.]?family|еnduro[\s.]?family)|тур\s+(?:с\s+)?ерино\s+родео|запись\s+по\s+телефону|выпуск[а]?\s+рилсов|как\s+оно\s+было\s+на\s+самом\s+деле/iu;
  const WP_RESIZE_SUFFIX_RE = /-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp|gif)$)/i;

  function canViewNewsCoverLog() {
    return newsAdminExpiry > Date.now() && Boolean(state.session?.serverOwner)
      && getCurrentUser()?.email?.toLowerCase() === newsAdminEmail;
  }

  function clearSiteAdminSession(render = true) {
    clearTimeout(newsAdminExpiryTimer);
    newsAdminToken = "";
    newsAdminLogoutProof = "";
    newsAdminEmail = "";
    newsAdminExpiry = 0;
    newsCoverHistory = createNewsCoverHistory();
    try { sessionStorage.removeItem(NEWS_ADMIN_SESSION_KEY); } catch (_) {}
    if (state.session?.serverOwner) {
      if(typeof clearPrivateView==="function")clearPrivateView();
      state.session = null;
      if(typeof switchPrefs==="function")switchPrefs();
      saveSession();
      updateAuthTopbar();
    }
    if (render) renderActiveView();
  }

  function setSiteAdminSession(token, expiresAt, account, linkedBrowser = false, logoutProof = "") {
    if (!dedicatedNewsAdmin && ownerLogoutPending()) return false;
    if ((!dedicatedNewsAdmin && (typeof token !== "string" || !token)) || !Number.isFinite(expiresAt) || expiresAt <= Date.now() || !account?.email) return false;
    newsAdminToken = typeof token === "string" ? token : "";
    newsAdminLogoutProof = logoutProof || "";
    newsAdminEmail = account.email.trim().toLowerCase();
    newsAdminExpiry = expiresAt;
    if (newsAdminToken) {
      try { sessionStorage.setItem(NEWS_ADMIN_SESSION_KEY, newsAdminToken); } catch (_) {}
    }
    clearTimeout(newsAdminExpiryTimer);
    newsAdminExpiryTimer = setTimeout(() => {
      if (dedicatedNewsAdmin) {
        clearSiteAdminSession();
        if (typeof window === "object" && window.location?.reload) window.location.reload();
      } else if (linkedBrowser) {
        void restoreBrowserAdminSession({ background: true }).then((restored) => {
          if (!restored && newsAdminExpiry <= Date.now()) clearSiteAdminSession();
        });
      } else {
        clearSiteAdminSession();
      }
    }, Math.max(0, expiresAt - Date.now()));
    return true;
  }

  async function disconnectSiteAdminBrowser(token="", proof="") {
    if (dedicatedNewsAdmin) return true;
    try {
      if (!proof && !token && localStorage.getItem(NEWS_ADMIN_BROWSER_KEY) !== "linked") return true;
      localStorage.removeItem(NEWS_ADMIN_BROWSER_KEY);
    } catch (_) { if(!token && !proof)return false; }
    try {
      const response=await fetch(NEWS_ADMIN_BROWSER_URL + "/logout", {
        method:"POST", credentials:"include", keepalive:true,
        body:proof ? new URLSearchParams({logoutProof:proof}) : undefined,
        headers:token && !proof ? {Authorization:"Bearer "+token}:{}, signal:AbortSignal.timeout(10000)
      });
      return proof ? response.ok && (await response.json()).revoked === true : response.ok;
    } catch {return false;}
  }

  async function restoreBrowserAdminSession({ background = false } = {}) {
    if (ownerLogoutPending()) return false;
    try {
      if (localStorage.getItem(NEWS_ADMIN_BROWSER_KEY) !== "linked") return false;
      const url = new URL(NEWS_ADMIN_BROWSER_URL);
      if (background) url.searchParams.set("background", "1");
      const response = await fetch(url, {
        credentials: "include", cache: "no-store", signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) return false;
      const { token, expiresAt, account, logoutProof } = await response.json();
      const wasAdmin = canViewNewsCoverLog();
      if (localStorage.getItem(NEWS_ADMIN_BROWSER_KEY) !== "linked" || !setSiteAdminSession(token, expiresAt, account, true, logoutProof)) return false;
      if (!canViewNewsCoverLog()) {
        state.rememberMe = true;
        completeLogin(getLinkedOwnerProfile(loadAccounts(), account), null, true);
      } else if (!wasAdmin && state.activeTab === "news") {
        renderActiveView();
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async function connectAdminBrowser() {
    if (ownerLogoutPending()) return false;
    if (!EnduroDeployment.matches(location.href)) return false;
    const currentUrl = new URL(location.href);
    if (currentUrl.searchParams.get("connect-admin") === "1") {
      currentUrl.searchParams.delete("connect-admin");
      history.replaceState(history.state, "", currentUrl);
      try {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const verifier = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
        const challenge = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
        sessionStorage.setItem(NEWS_ADMIN_CONNECT_KEY, JSON.stringify({ verifier, hash: currentUrl.hash }));
        const connectUrl = new URL("/connect-site", NEWS_ADMIN_SESSION_URL);
        connectUrl.searchParams.set("challenge", challenge);
        location.replace(connectUrl);
        return true;
      } catch (_) {
        showToast("Не удалось привязать этот браузер.");
      }
    }
    if (currentUrl.hash.startsWith("#admin-connect=")) {
      const code = new URLSearchParams(currentUrl.hash.slice(1)).get("admin-connect") || "";
      const connection = JSON.parse(sessionStorage.getItem(NEWS_ADMIN_CONNECT_KEY) || "null");
      sessionStorage.removeItem(NEWS_ADMIN_CONNECT_KEY);
      currentUrl.hash = connection?.hash?.startsWith("#/") ? connection.hash : "#/news";
      history.replaceState(history.state, "", currentUrl);
      syncFromHash();
      if (!connection) return false;
      if (code === "unavailable") {
        showToast("Сессия админки истекла. Войди в админку и повтори привязку.");
        return false;
      }
      try {
        const response = await fetch(NEWS_ADMIN_BROWSER_URL, {
          method: "POST", body: new URLSearchParams({ code, verifier: connection.verifier }),
          credentials: "include", signal: AbortSignal.timeout(10000),
        });
        if (response.ok) {
          localStorage.setItem(NEWS_ADMIN_BROWSER_KEY, "linked");
          if (await restoreBrowserAdminSession()) return false;
          localStorage.removeItem(NEWS_ADMIN_BROWSER_KEY);
        }
      } catch (_) {
        // Без подтверждённой сессии действующие права не меняются.
      }
      showToast("Не удалось привязать этот браузер.");
    }
    return false;
  }

  async function restoreSiteAdminSession() {
    if (dedicatedNewsAdmin) {
      try {
        const response = await fetch(NEWS_ADMIN_SESSION_URL, {
          credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(6000),
        });
        if (newsAdminExpiry) return;
        if (response.ok) {
          const { expiresAt, account, logoutProof } = await response.json();
          if (newsAdminExpiry) return;
          if (!state.session && setSiteAdminSession("", expiresAt, account, false, logoutProof || "")) {
            state.rememberMe = false;
            completeLogin(getLinkedOwnerProfile(loadAccounts(), account), null, true);
            return;
          }
        } else if (response.status === 401) {
          clearSiteAdminSession();
          if (typeof window === "object" && window.location?.reload) window.location.reload();
          return;
        }
      } catch (_) {
        // Без подтверждения сервера права администратора не показываются.
      }
      if (!newsAdminExpiry && state.session?.serverOwner) clearSiteAdminSession();
      return;
    }
    if (ownerLogoutPending()) {
      clearSiteAdminSession(false);
      showToast("Выход владельца ждёт связи с сервером.");
      return;
    }
    if (await restoreBrowserAdminSession()) return;
    try {
      const token = sessionStorage.getItem(NEWS_ADMIN_SESSION_KEY);
      const savedOwner=state.session||loadSession();
      if (!token || !savedOwner?.serverOwner) {
        if (token || state.session?.serverOwner) clearSiteAdminSession();
        return;
      }
      const response = await fetch(NEWS_ADMIN_SESSION_URL, {
        headers: { Authorization: "Bearer " + token }, credentials: "omit", signal: AbortSignal.timeout(6000),
      });
      if (newsAdminExpiry) return;
      if (response.ok) {
        const { expiresAt, account, logoutProof } = await response.json();
        if (newsAdminExpiry) return;
        if (!state.session && setSiteAdminSession(token, expiresAt, account, false, logoutProof)) {
          state.rememberMe=false;
          completeLogin(getLinkedOwnerProfile(loadAccounts(),account),null,true);
          return;
        }
      } else if (response.status === 401) {
        try { sessionStorage.removeItem(NEWS_ADMIN_SESSION_KEY); } catch (_) {}
      }
    } catch (_) {
      // Без подтверждения сервера журнал остаётся скрытым.
    }
    if (!newsAdminExpiry && state.session?.serverOwner) clearSiteAdminSession();
  }

  async function isLinkedOwnerEmail(value) {
    const email = String(value || "").trim().toLowerCase();
    if (!isValidEmail(email) || !crypto.subtle) return false;
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email));
    const digest = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return digest === NEWS_OWNER_EMAIL_DIGEST;
  }

  function getLinkedOwnerProfile(accounts, account) {
    const index = accounts.findIndex((profile) => profile.nick === account.nick || profile.email?.trim().toLowerCase() === account.email);
    let nick = index >= 0 ? accounts[index].nick : account.nick;
    if (index < 0) {
      for (let suffix = 2; DATA.users[nick] && DATA.users[nick].email?.toLowerCase() !== account.email; suffix += 1) {
        nick = `${account.nick}_${suffix}`;
      }
    }
    const profile = { ...getUserProfile(nick), ...accounts[index], nick, email: account.email };
    delete profile.password;
    if (index >= 0) accounts[index] = profile;
    else accounts.push(profile);
    saveAccounts(accounts);
    return profile;
  }

  function submitAdminTicket(ticket) {
    const form = document.createElement("form");
    form.method = "post";
    form.action = new URL("/admin-handoff", NEWS_ADMIN_SESSION_URL).href;
    const code = document.createElement("input");
    code.type = "hidden";
    code.name = "code";
    code.value = ticket;
    form.append(code);
    document.body.append(form);
    try { form.submit(); } finally { form.remove(); }
  }

  async function openAdminReports() {
    if (!canViewNewsCoverLog()) return;
    if (dedicatedNewsAdmin) {
      if (typeof window === "object" && window.location?.assign) window.location.assign("/reports");
      return;
    }
    const token = newsAdminToken;
    try {
      const response = await fetch(NEWS_ADMIN_SESSION_URL + "?handoff=reports", {
        headers: { Authorization: "Bearer " + token }, credentials: "omit",
        cache: "no-store", signal: AbortSignal.timeout(8000)
      });
      if (response.status === 401) return showToast("Сессия истекла. Обнови страницу.");
      if (!response.ok) throw new Error("Handoff failed");
      const { ticket } = await response.json();
      if (!ticket) throw new Error("Missing ticket");
      if (token === newsAdminToken && canViewNewsCoverLog()) submitAdminTicket(ticket);
    } catch {
      showToast("Не удалось открыть жалобы. Попробуй ещё раз.");
    }
  }

  async function signInAsLinkedOwner(form, accounts, email, password) {
    try {
      const remember = !dedicatedNewsAdmin && Boolean(form.querySelector("#loginRemember")?.checked);
      const response = await fetch(NEWS_ADMIN_SESSION_URL + (remember ? "?remember=1" : ""), {
        method: "POST",
        body: new URLSearchParams({ username: email, password, otp: form.querySelector("#ownerCode")?.value||"" }),
        credentials: dedicatedNewsAdmin ? "same-origin" : remember ? "include" : "omit",
        signal: AbortSignal.timeout(10000),
      });
      if (!form.isConnected) return;
      if (response.status === 401 || response.status === 429) {
        state.authError = response.status===429?"Слишком много попыток. Повтори через 10 минут.":"Проверь почту, пароль и код, если включена двухфакторная защита.";
        renderModalContent();
        return;
      }
      if (!response.ok) throw new Error("Admin sign-in unavailable");
      const { token, expiresAt, account, ticket, logoutProof } = await response.json();
      if (!form.isConnected) return;
      if (account?.email?.toLowerCase() !== email || !setSiteAdminSession(token, expiresAt, account, remember, logoutProof)) throw new Error("Invalid admin session");
      if (remember) {
        try { localStorage.setItem(NEWS_ADMIN_BROWSER_KEY, "linked"); } catch (_) {}
      } else if (!dedicatedNewsAdmin) {
        disconnectSiteAdminBrowser();
      }
      const profile = getLinkedOwnerProfile(accounts, account);
      state.rememberMe = remember;
      state.authDraftPhone = "";
      state.authError = "";
      completeLogin(profile, `Вы вошли как ${profile.nick}`, true);
      try {
        if (!dedicatedNewsAdmin && ticket && sessionStorage.getItem(NEWS_ADMIN_SESSION_KEY) === token && loadSession()?.serverOwner) {
          submitAdminTicket(ticket);
          return;
        }
      } catch { /* При запрете хранения данных остаёмся на основном сайте. */ }
      navigateTo("#/news");
      openNewsCoverHistory();
      if (state.newsRefreshing) adminRefreshPending = true;
      else void refreshNewsFeed(true);
    } catch (_) {
      if (!form.isConnected) return;
      state.authError = "Не удалось связаться с сервером входа. Попробуй ещё раз.";
      renderModalContent();
    }
  }

  function createNewsCoverHistory() {
    return { batches: [], nextBefore: null, pending: [], started: false, loaded: false, reading: false, readError: false, writing: false, writeError: false };
  }

  function updateNewsCoverHistoryView() {
    const panel = viewRoot.querySelector("[data-news-cover-log]");
    if (!panel || !canViewNewsCoverLog()) return;
    const hadFocus = panel.contains(document.activeElement);
    const control = document.activeElement?.getAttribute("data-cover-history-action");
    panel.outerHTML = renderNewsCoverLog();
    if (hadFocus) {
      const current = viewRoot.querySelector("[data-news-cover-log]");
      const target = Array.from(current.querySelectorAll("[data-cover-history-action]"))
        .find((button) => button.dataset.coverHistoryAction === control && !button.disabled);
      (target || current.querySelector("summary")).focus({ preventScroll: true });
    }
  }

  function mergeNewsCoverHistory(history, batches) {
    const byId = new Map([...history.batches, ...batches].map((batch) => [batch.id, batch]));
    history.batches = [...byId.values()].sort((a, b) => b.recordedAt - a.recordedAt || b.sequence - a.sequence);
  }

  async function requestNewsCoverHistory(url, options = {}) {
    const headers = new Headers(options.headers);
    if (!dedicatedNewsAdmin) headers.set("Authorization", "Bearer " + newsAdminToken);
    const response = await fetch(url, {
      ...options, headers, credentials: dedicatedNewsAdmin ? "same-origin" : "omit",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401) {
      clearSiteAdminSession();
      if (dedicatedNewsAdmin && typeof window === "object" && window.location?.reload) window.location.reload();
    }
    if (!response.ok) throw new Error("Cover history is unavailable");
    return response.json();
  }

  function rememberPendingNewsCoverHistory(history) {
    try {
      if (history.pending.length) sessionStorage.setItem(NEWS_COVER_PENDING_KEY, JSON.stringify(history.pending));
      else sessionStorage.removeItem(NEWS_COVER_PENDING_KEY);
    } catch (_) {}
  }

  function openNewsCoverHistory() {
    const history = newsCoverHistory;
    if (!canViewNewsCoverLog() || history.started) return;
    history.started = true;
    try {
      const pending = JSON.parse(sessionStorage.getItem(NEWS_COVER_PENDING_KEY) || "[]");
      if (Array.isArray(pending)) history.pending = pending;
    } catch (_) {}
    void loadNewsCoverHistory();
    void saveNewsCoverHistory();
  }

  async function loadNewsCoverHistory(older = false) {
    const history = newsCoverHistory;
    if (!canViewNewsCoverLog() || history.reading || (older && !history.nextBefore)) return;
    history.reading = true;
    history.readError = false;
    updateNewsCoverHistoryView();
    try {
      const url = new URL(NEWS_COVER_HISTORY_URL);
      if (older) url.searchParams.set("before", history.nextBefore);
      const { batches, nextBefore } = await requestNewsCoverHistory(url);
      if (history !== newsCoverHistory) return;
      mergeNewsCoverHistory(history, batches);
      history.nextBefore = nextBefore;
      history.loaded = true;
    } catch (_) {
      history.readError = true;
    } finally {
      history.reading = false;
      if (history === newsCoverHistory) updateNewsCoverHistoryView();
    }
  }

  async function saveNewsCoverHistory() {
    const history = newsCoverHistory;
    if (!canViewNewsCoverLog() || history.writing || !history.pending.length) return;
    history.writing = true;
    history.writeError = false;
    updateNewsCoverHistoryView();
    try {
      while (history === newsCoverHistory && canViewNewsCoverLog() && history.pending.length) {
        const body = JSON.stringify(history.pending[0]);
        const saved = await requestNewsCoverHistory(NEWS_COVER_HISTORY_URL, {
          method: "POST", headers: { "Content-Type": "application/json" }, body,
          keepalive: new TextEncoder().encode(body).byteLength <= 60 * 1024,
        });
        if (history !== newsCoverHistory) return;
        mergeNewsCoverHistory(history, [saved]);
        history.pending.shift();
        rememberPendingNewsCoverHistory(history);
      }
    } catch (_) {
      history.writeError = true;
    } finally {
      history.writing = false;
      if (history === newsCoverHistory) updateNewsCoverHistoryView();
    }
  }

  function isPromoNews(url, title, text) {
    const cleanUrl = String(url || "");
    if (cleanUrl && PROMO_NEWS_URL_RE.test(cleanUrl)) return true;
    const combined = `${title || ""} ${text || ""}`.trim();
    if (!combined) return false;
    if (PROMO_NEWS_TEXT_RE.test(combined)) return true;
    if (/t\.me\//i.test(cleanUrl) && PROMO_TG_TEXT_RE.test(combined)) return true;
    return false;
  }

  function isPromoNormalizedNews(item) {
    if (!item || typeof item !== "object") return false;
    const urls = (item.sources || []).map((source) => source?.url || "").filter(Boolean);
    const summaryText = Array.isArray(item.summary) ? item.summary.join(" ") : String(item.summary || "");
    const fullText = Array.isArray(item.fullText) ? item.fullText.join(" ") : String(item.fullText || "");
    const combined = `${summaryText} ${fullText}`.trim();
    if (urls.length) return urls.some((url) => isPromoNews(url, item.title, combined));
    return isPromoNews("", item.title, combined);
  }

  function pickHdPublisherCover(post, size) {
    function eligibleUrl(value, width, height) {
      const w = Number(width);
      const h = Number(height);
      const hasDims = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0;
      return !hasDims || (w >= 640 && h >= 360 && w / h >= 0.72) ? feedUrl(value) : "";
    }

    const og = post?.yoast_head_json?.og_image?.[0];
    const ogUrl = eligibleUrl(og?.url, og?.width, og?.height);
    const embedded = post?._embedded?.["wp:featuredmedia"]?.[0];
    if (size) {
      const variant = embedded?.media_details?.sizes?.[size];
      return eligibleUrl(variant?.source_url, variant?.width, variant?.height);
    }
    const embeddedUrl = eligibleUrl(embedded?.source_url, embedded?.media_details?.width, embedded?.media_details?.height);
    const jetpackUrl = feedUrl(post?.jetpack_featured_media_url);
    const chosen = embeddedUrl || ogUrl || jetpackUrl;
    if (!chosen) return "";
    try {
      const parsed = new URL(chosen);
      if (WP_RESIZE_SUFFIX_RE.test(parsed.pathname)) {
        parsed.pathname = parsed.pathname.replace(WP_RESIZE_SUFFIX_RE, "");
        return parsed.href;
      }
    } catch (_) {
      // keep original URL
    }
    return chosen;
  }
  const pagesNewsSources = [
    { name: "Enduro.de", rss: "https://www.enduro.de/feed/", slug: "endurode", category: "tournaments", label: "Турниры", postLookup: "include", language: "de" },
    { name: "ADV Pulse", rss: "https://www.advpulse.com/category/adv-news/feed/", slug: "advpulse", category: "adv_tour", label: "Турэндуро", postLookup: "slug", language: "en" },
    { name: "SuperEnduro", rss: "https://superenduro.org/feed/", slug: "superenduro", category: "tournaments", label: "Турниры", postLookup: "wp", language: "en" },
    { name: "Dirt Hub", rss: "https://www.dirthub.co.uk/category/enduro/feed/", slug: "dirthub", category: "tournaments", label: "Турниры", postLookup: "wp", categories: "6", language: "en" },
    {
      name: "Zona Enduro", rss: "https://zonaenduro.ro/feed/", slug: "zonaenduro", category: "tournaments", label: "Турниры", postLookup: "wp", categories: "3007,11,10,5,25", language: "en",
      coverSizes: ["ze-article-840", "large"],
      topic: /superenduro|hard\s*enduro|extreme\s*enduro|endurogp|isde|rally|dakar|\benduro\b/i
    },
    {
      name: "Мотосалон №1", rss: "https://news.msn1.ru/rss.xml", slug: "1", category: "ru_scene", label: "РФ-сцена", language: "ru",
      topic: /эндуро|турэндуро|хард[\s-]?эндуро|суперэндуро|мотокросс|суперкросс|кросс-?кантри|ралли-?рейд|внедорожн\p{L}*\s+мотоцикл|supercross|motocross|\benduro\b|(?<![\p{L}\p{N}_])дакк?ар(?:а|у|ом|е)?(?![\p{L}\p{N}_])/iu
    },
    {
      name: "Hard-Enduro.ru", rss: "https://hard-enduro.ru/feed/", slug: "hardenduroru", category: "ru_scene", label: "РФ-сцена", postLookup: "wp", language: "ru"
    }
  ];

  function decodeNewsHtmlEntities(value) {
    const named = {
      amp: "&",
      lt: "<",
      gt: ">",
      quot: '"',
      apos: "'",
      nbsp: " ",
      ndash: "–",
      mdash: "—",
      hellip: "…",
      laquo: "«",
      raquo: "»",
      lsquo: "‘",
      rsquo: "’",
      ldquo: "“",
      rdquo: "”",
      bull: "•",
      middot: "·",
      copy: "©",
      reg: "®",
      trade: "™",
    };
    return String(value || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, token) => {
      const lower = token.toLowerCase();
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
      }
      return Object.prototype.hasOwnProperty.call(named, lower) ? named[lower] : match;
    });
  }

  function feedText(html) {
    const stripped = String(html || "")
      .replace(/<(?:script|style|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript)>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/\[\/?vc_[^\]]*\]/gi, " ");
    if (typeof document !== "undefined" && document && typeof document.createElement === "function") {
      const decoder = document.createElement("textarea");
      decoder.innerHTML = stripped;
      return decoder.value.replace(/\s+/g, " ").trim();
    }
    return decodeNewsHtmlEntities(stripped).replace(/\s+/g, " ").trim();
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
    try{
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeout) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const payload=await response.json();
      window.EnduroDiagnostics?.feed(url,payload);
      return payload;
    }catch(error){window.EnduroDiagnostics?.feed(url,null);throw error}
  }

  function parsePublisherJsonText(rawText) {
    const text = String(rawText || "").replace(/^\uFEFF/, "").trim();
    if (!text) throw new Error("Empty publisher JSON");
    try {
      return JSON.parse(text);
    } catch (_) {
      // Some WordPress hosts (e.g. Enduro.de) prepend <style>...</style> or HTML warnings before the JSON payload.
    }
    const stripped = text
      .replace(/^\s*(?:<(?:style|script)\b[^>]*>[\s\S]*?<\/(?:style|script)>\s*)+/gi, "")
      .trim();
    if (stripped && stripped !== text) {
      try {
        return JSON.parse(stripped);
      } catch (_) {
        // Fall through to bracket scan.
      }
    }
    const arrayStart = stripped.search(/\[\s*(?:\{|\]|"|\d|true|false|null)/);
    if (arrayStart >= 0) {
      return JSON.parse(stripped.slice(arrayStart));
    }
    const firstBracket = text.indexOf("[");
    if (firstBracket >= 0) {
      return JSON.parse(text.slice(firstBracket));
    }
    throw new Error("Invalid publisher JSON");
  }

  async function getPublisherJson(url, timeout = 9000) {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return parsePublisherJsonText(await response.text());
  }

  function normalizeNewsCompareText(text) {
    return String(text || "")
      .replace(/\s*(?:\[\s*(?:\.{2,3}|…)\s*\]|\.{2,3}|…)\s*$/gu, "")
      .replace(/[ёЁ]/g, "е")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isNewsStubText(text) {
    const clean = String(text || "").trim();
    if (!clean) return true;
    return /^свежий\s+материал\s+из\s+ленты(?:\s|:|—|–|-|$)/iu.test(clean);
  }

  function isDuplicateOrOverlapNewsText(a, b) {
    const na = normalizeNewsCompareText(a);
    const nb = normalizeNewsCompareText(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const shorter = na.length <= nb.length ? na : nb;
    const longer = na.length <= nb.length ? nb : na;
    if (shorter.length >= 24 && longer.startsWith(shorter)) return true;
    if (shorter.length >= 48 && longer.includes(shorter)) return true;
    return false;
  }

  function dedupeNewsTextList(items) {
    const list = Array.isArray(items) ? items : items ? [items] : [];
    const result = [];
    for (const raw of list) {
      const text = String(raw || "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const norm = normalizeNewsCompareText(text);
      if (!norm) continue;
      const matchIdx = result.findIndex((existing) => isDuplicateOrOverlapNewsText(existing, text));
      if (matchIdx === -1) {
        result.push(text);
      } else if (norm.length > normalizeNewsCompareText(result[matchIdx]).length) {
        result[matchIdx] = text;
      }
    }
    return result;
  }

  function truncateNewsPreview(text, maxLen = 240) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length <= maxLen) return clean;
    const slice = clean.slice(0, maxLen);
    const sentenceCut = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
    if (sentenceCut >= Math.floor(maxLen * 0.5)) {
      return slice.slice(0, sentenceCut + 1).trim();
    }
    const wordCut = slice.lastIndexOf(" ");
    const head = (wordCut >= Math.floor(maxLen * 0.55) ? slice.slice(0, wordCut) : slice).replace(/[,:;—–\-\s]+$/u, "");
    return /[.!?…]$/.test(head) ? head : head + "…";
  }

  function splitLongNewsParagraph(text, maxLen = 620) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];
    const sentences = clean.split(/(?<=[.!?])\s+(?=[A-ZА-ЯЁ0-9"«“])/u).filter(Boolean);
    if (sentences.length <= 1) return [clean];
    const chunks = [];
    let current = "";
    for (const sentence of sentences) {
      if (current && (current.length + 1 + sentence.length) > maxLen) {
        chunks.push(current.trim());
        current = sentence;
      } else {
        current = current ? `${current} ${sentence}` : sentence;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks;
  }

  function extractNewsHtmlParagraphs(html, fallbackHtml = "", maxParagraphs = 6) {
    const junkRe = /^(?:cookie|cookies|we use cookies|this site uses cookies|accept all|privacy policy|subscribe to|sign up for|follow us|share this|related posts|read also|read more|continue reading|photo:|photos?:|image:|source:|quelle:|bilder?:|weiterlesen|mehr lesen|читать также|читать далее|подробнее|подписывайт|поделиться|источник фото|фото:)/iu;
    const rssTailRe = /\s*The post\b[\s\S]*?\bappeared first on\b[\s\S]*$/i;
    const readMoreTailRe = /\s*(?:Continue reading|Read more|Weiterlesen|Mehr lesen|Читать далее|Подробнее)\s*(?:\[?(?:\.{2,3}|…)\]?|→|»|↗)?\s*$/iu;

    function parseBlocks(raw) {
      if (!raw) return [];
      const prepared = String(raw)
        .replace(/<(?:script|style|noscript|iframe|svg|figcaption|aside|nav|form)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|iframe|svg|figcaption|aside|nav|form)>/gi, "\n\n")
        .replace(/\[\/?(?:vc_[a-z0-9_-]*|caption|gallery|embed|rev_slider|contact-form-7|gravityform|wp_[^\]]*|su_[^\]]*|et_pb_[^\]]*|fusion_[^\]]*)[^\]]*\]/gi, " ")
        .replace(/<br\s*\/?>\s*<br\s*\/?>/gi, "\n\n")
        .replace(/<\/(?:p|div|li|blockquote|h[1-6]|article|section|tr)>/gi, "\n\n")
        .replace(/<(?:p|div|li|blockquote|h[1-6])\b[^>]*>/gi, "\n\n")
        .replace(/<[^>]*>/g, " ");
      const decoded = decodeNewsHtmlEntities(prepared);
      const blocks = decoded.split(/\r?\n\s*\r?\n|\r?\n+/);
      const out = [];
      for (const block of blocks) {
        const cleaned = block
          .replace(rssTailRe, "")
          .replace(readMoreTailRe, "")
          .replace(/\s+/g, " ")
          .trim();
        if (!cleaned) continue;
        if (cleaned.length < 35) continue;
        if (/^https?:\/\/\S+$/i.test(cleaned)) continue;
        if (junkRe.test(cleaned)) continue;
        if (/\bappeared first on\b/i.test(cleaned)) continue;
        for (const piece of splitLongNewsParagraph(cleaned, 620)) {
          if (piece.length >= 35) out.push(piece);
        }
      }
      return dedupeNewsTextList(out);
    }

    let paragraphs = parseBlocks(html);
    if (!paragraphs.length && fallbackHtml) {
      paragraphs = parseBlocks(fallbackHtml);
    }
    if (!paragraphs.length) {
      const plain = feedText(html || fallbackHtml)
        .replace(rssTailRe, "")
        .replace(readMoreTailRe, "")
        .trim();
      if (plain) paragraphs = splitLongNewsParagraph(plain, 620);
    }
    return paragraphs.slice(0, maxParagraphs);
  }

  function buildNewsExpandedViewModel(item) {
    const title = String(item?.title || "").trim();
    const titleNorm = normalizeNewsCompareText(title);
    const isStubOrTitle = (text) => {
      if (isNewsStubText(text)) return true;
      const norm = normalizeNewsCompareText(text);
      return !norm || (Boolean(titleNorm) && norm === titleNorm);
    };

    const rawSummary = dedupeNewsTextList(item?.summary);
    const rawFull = dedupeNewsTextList(item?.fullText);
    const realSummary = rawSummary.filter((s) => !isStubOrTitle(s));
    const realFull = rawFull.filter((s) => !isStubOrTitle(s));
    const sources = Array.isArray(item?.sources) ? item.sources.filter((s) => s && s.url) : [];
    const primarySource = sources[0] || null;
    const sourceName = primarySource?.name || "";

    const rawPreview = realSummary[0] || realFull[0] || "";
    const previewText = rawPreview
      ? truncateNewsPreview(rawPreview, 240)
      : (sourceName ? `Анонс из ленты ${sourceName}. Подробности — в оригинальном материале.` : "Подробности доступны в оригинальном материале.");

    let bullets = [];
    let paragraphs = [];

    if (realSummary.length >= 2 && realFull.length > 0) {
      const distinctBullets = realSummary.filter(
        (bullet) => !realFull.some((para) => isDuplicateOrOverlapNewsText(bullet, para))
      );
      if (distinctBullets.length >= 2) {
        bullets = distinctBullets;
        paragraphs = realFull.filter(
          (para) => !bullets.some((bullet) => isDuplicateOrOverlapNewsText(bullet, para))
        );
      } else {
        paragraphs = dedupeNewsTextList([...realFull, ...realSummary]);
      }
    } else if (realFull.length > 0) {
      if (realSummary.length === 1) {
        const lead = realSummary[0];
        const overlapIdx = realFull.findIndex((para) => isDuplicateOrOverlapNewsText(lead, para));
        if (overlapIdx !== -1) {
          paragraphs = realFull.slice();
          if (normalizeNewsCompareText(lead).length > normalizeNewsCompareText(paragraphs[overlapIdx]).length) {
            paragraphs[overlapIdx] = lead;
          }
        } else {
          paragraphs = [lead, ...realFull];
        }
      } else {
        paragraphs = realFull.slice();
      }
    } else if (realSummary.length >= 2) {
      bullets = realSummary.slice();
      paragraphs = [];
    } else if (realSummary.length === 1) {
      paragraphs = [realSummary[0]];
    }

    paragraphs = dedupeNewsTextList(paragraphs);

    const isStubOnly = bullets.length === 0 && paragraphs.length === 0;
    const totalChars = [...bullets, ...paragraphs].join(" ").length;
    const isShortNote = !isStubOnly && bullets.length === 0 && paragraphs.length <= 1 && totalChars < 420;
    const metaNote = isStubOnly
      ? (sourceName
          ? `Издание ${sourceName} отдаёт в ленту только заголовок и анонс. Полный текст, фото и подробности доступны в оригинальном материале.`
          : "В ленте доступен только краткий анонс. Полный текст и детали — в первоисточнике.")
      : isShortNote
        ? (sourceName
            ? `Краткая публикация из ленты ${sourceName}. Полные подробности, фото и контекст — в оригинальном материале.`
            : "Краткая заметка из ленты. Полные подробности доступны в первоисточнике.")
        : "";

    return {
      previewText,
      bullets,
      paragraphs,
      isStubOnly,
      isShortNote,
      totalChars,
      metaNote,
      primarySource,
      sources,
    };
  }

  function isIncomingNewsContentRicher(existing, incoming) {
    if (!existing || !incoming) return false;
    const oldVm = buildNewsExpandedViewModel(existing);
    const newVm = buildNewsExpandedViewModel(incoming);
    if (newVm.isStubOnly) return false;
    if (oldVm.isStubOnly && newVm.totalChars > 0) return true;
    if (newVm.paragraphs.length > oldVm.paragraphs.length && newVm.totalChars >= oldVm.totalChars) return true;
    if (newVm.totalChars >= oldVm.totalChars + 60) return true;
    if (newVm.bullets.length >= 2 && oldVm.bullets.length < 2 && newVm.totalChars >= oldVm.totalChars - 20) return true;
    const oldRawFull = Array.isArray(existing.fullText) ? existing.fullText : [];
    const oldRawSummary = Array.isArray(existing.summary) ? existing.summary : [];
    const newRawFull = Array.isArray(incoming.fullText) ? incoming.fullText : [];
    const oldWasExactDup =
      oldRawFull.length === 1 &&
      oldRawSummary.length === 1 &&
      isDuplicateOrOverlapNewsText(oldRawSummary[0], oldRawFull[0]);
    if (oldWasExactDup && newRawFull.length > 1 && newVm.totalChars >= oldVm.totalChars) return true;
    return false;
  }

  function upgradeExistingNewsContent(existing, incoming) {
    if (!isIncomingNewsContentRicher(existing, incoming)) return false;
    if (Array.isArray(incoming.summary) && incoming.summary.length) {
      existing.summary = incoming.summary.slice();
    }
    if (Array.isArray(incoming.fullText) && incoming.fullText.length) {
      existing.fullText = incoming.fullText.slice();
    }
    if ((!Array.isArray(existing.sources) || !existing.sources.length) && Array.isArray(incoming.sources) && incoming.sources.length) {
      existing.sources = incoming.sources.slice();
    }
    return true;
  }

  let motoGlossaryPromise;

  function loadMotoGlossary() {
    if (!motoGlossaryPromise) {
      motoGlossaryPromise = getNewsJson("./assets/news-glossary.json?v=20261211-bike-context").then((rules) => ({
        titleOverrides: rules.titleOverrides || {},
        summaryOverrides: rules.summaryOverrides || {},
        motorcycleContext: new RegExp(rules.motorcycleContext, "iu"),
        bicycleContext: new RegExp(rules.bicycleContext, "iu"),
        bikeWord: new RegExp(rules.bikeWord, "giu"),
        bikeTranslations: rules.bikeTranslations,
        russianBicycleWord: new RegExp(rules.russianBicycleWord, "giu"),
        replacements: rules.replacements.map(([pattern, replacement]) => [new RegExp(pattern, "giu"), replacement])
      })).catch((error) => {
        motoGlossaryPromise = null;
        throw error;
      });
    }
    return motoGlossaryPromise;
  }

  function applyNewsTextOverrides(item, glossary) {
    const title = glossary?.titleOverrides[item.id];
    const summary = glossary?.summaryOverrides[item.id];
    let changed = false;
    if (title && title !== item.title) {
      item.title = title;
      changed = true;
    }
    if (summary) {
      if (item.summary?.length !== 1 || item.summary[0] !== summary) {
        item.summary = [summary];
        changed = true;
      }
      if (!Array.isArray(item.fullText) || item.fullText.length < 2) {
        if (item.fullText?.length !== 1 || item.fullText[0] !== summary) {
          item.fullText = [summary];
          changed = true;
        }
      }
    }
    return changed;
  }

  function isMotorcycleNews(context, glossary) {
    return glossary.motorcycleContext.test(context) && !glossary.bicycleContext.test(context);
  }

  function matchNewsWordCase(word, replacement) {
    if (word === word.toUpperCase()) return replacement.toUpperCase();
    if (word[0] === word[0].toUpperCase()) return replacement[0].toUpperCase() + replacement.slice(1);
    return replacement;
  }

  function prepareMotoTranslation(text, context, glossary, language) {
    if (!isMotorcycleNews(context + " " + text, glossary)) return text;
    const knownTerms = glossary.replacements.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text);
    const nouns = glossary.bikeTranslations[language] || glossary.bikeTranslations.en;
    return knownTerms.replace(glossary.bikeWord, (word, plural) => matchNewsWordCase(word, nouns[plural ? 1 : 0]));
  }

  async function translateMotoNews(text, context, glossary, language) {
    const translated = await translateFeedText(prepareMotoTranslation(text, context, glossary, language), language);
    if (text.search(glossary.bikeWord) === -1 || !isMotorcycleNews(context + " " + text, glossary)) return translated;
    return translated.replace(glossary.russianBicycleWord, (word, adjective, ending = "") => {
      const replacement = adjective ? "мотоциклет" + adjective.toLowerCase() : "мотоцикл" + ending.toLowerCase();
      return matchNewsWordCase(word, replacement);
    });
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
    const lookup = source.postLookup === "wp" ? "slug" : source.postLookup;
    const keys = new Map();
    for (const link of links) {
      const article = new URL(link);
      if (article.origin !== endpoint.origin) continue;
      const slug = article.pathname.split("/").filter(Boolean).at(-1) || "";
      const key = lookup === "include" ? slug.match(/-(\d+)$/)?.[1] : slug;
      if (key && /^[a-z0-9-]+$/i.test(key)) keys.set(key, link);
    }
    if (!keys.size) return new Map();

    endpoint.searchParams.set(lookup, [...keys.keys()].join(","));
    endpoint.searchParams.set("_fields", "id,slug,featured_media,yoast_head_json.og_image,jetpack_featured_media_url");
    const posts = await getPublisherJson(endpoint, 9000);
    const covers = new Map();
    const mediaLinks = new Map();
    for (const post of posts) {
      const link = keys.get(String(lookup === "include" ? post.id : post.slug));
      if (!link) continue;
      const cover = pickHdPublisherCover(post);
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
      const feed = await getNewsJson(endpoint).catch(() => null);
      if (feed?.status !== "ok" || !Array.isArray(feed.items)) return null;
      return feed.items
        .filter((item) => {
          const title = feedText(item.title);
          const desc = feedText(item.content || item.description || "");
          if (isPromoNews(item.link, title, desc)) return false;
          return !source.topic || source.topic.test(`${title} ${desc}`);
        })
        .slice(0, 8);
    }

    if (!source.postLookup) return fetchRssItems();
    const buildDirectUrl = (includeContent) => {
      const direct = publisherApi(source, "posts");
      if (source.categories) direct.searchParams.set("categories", source.categories);
      direct.searchParams.set("per_page", "12");
      direct.searchParams.set("_embed", "wp:featuredmedia");
      direct.searchParams.set(
        "_fields",
        includeContent
          ? "date_gmt,link,title,excerpt,content,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
          : "date_gmt,link,title,excerpt,yoast_head_json.og_image,jetpack_featured_media_url,_embedded,_links"
      );
      return direct;
    };

    let posts = null;
    try {
      posts = await getPublisherJson(buildDirectUrl(true));
      if (!Array.isArray(posts) || !posts.length) posts = null;
    } catch (_) {
      posts = null;
    }

    if (!posts) {
      try {
        posts = await getPublisherJson(buildDirectUrl(false));
        if (!Array.isArray(posts) || !posts.length) posts = null;
      } catch (_) {
        posts = null;
      }
    }

    if (!posts) return fetchRssItems();

    return posts
      .filter((post) => !isPromoNews(post.link, feedText(post.title?.rendered), feedText(post.excerpt?.rendered || post.content?.rendered)))
      .map((post) => ({
        title: post.title?.rendered,
        description: post.excerpt?.rendered,
        content: post.content?.rendered || "",
        pubDate: post.date_gmt,
        link: post.link,
        coverVariants: source.coverSizes?.map((size) => pickHdPublisherCover(post, size)),
        thumbnail: pickHdPublisherCover(post)
      }));
  }

  async function fetchPagesNews(source, knownByUrl, checkCover) {
    const [posts, glossary] = await Promise.all([fetchPublisherItems(source), loadMotoGlossary()]);
    if (!posts) return {failed:true, incomplete:true, items:[]};
    const entries = posts.map((item) => ({
      item,
      link: feedUrl(item.link),
      article: { title: feedText(item.title), source: source.name, stage:"Издатель" },
      images: [item.coverVariants, feedUrl(item.enclosure?.link), feedUrl(item.thumbnail)].flat().filter(Boolean)
    })).filter(({ item, link }) => {
      if (!link || isPromoNews(link, feedText(item.title), feedText(item.description || item.content))) return false;
      const known = knownByUrl.get(link);
      return !known || !getEntityImages(known).length;
    });
    const directCovers = [];
    if (source.coverSizes) {
      // Zona Enduro can stall while sending original images. Keep requests to this host bounded.
      const batchSize = 3;
      for (let start = 0; start < entries.length; start += batchSize) {
        const covers = await Promise.all(entries.slice(start, start + batchSize).map(async ({ images, article }) => {
          for (const url of new Set(images)) {
            if (await checkCover(url, article)) return url;
          }
        }));
        directCovers.push(...covers);
      }
    } else {
      directCovers.push(...await Promise.all(entries.map(async ({ images, article }) => {
        const valid = await Promise.all(images.map((url) => checkCover(url, article)));
        return images.find((_, index) => valid[index]);
      })));
    }
    const coversRequest = source.postLookup
      ? fetchPublisherCovers(source, entries.filter((_, index) => !directCovers[index]).map(({ link }) => link)).catch(() => new Map())
      : Promise.resolve(new Map());
    const items = await Promise.allSettled(entries.map(async ({ item, link, article }, index) => {
      const cover = directCovers[index] || (await coversRequest).get(link);
      if (!directCovers[index] && !(await checkCover(cover, {...article,stage:"Запасной источник"}))) return null;
      const known = knownByUrl.get(link);
      if (known) {
        return { id: known.id, title: known.title, image: cover, sources: known.sources };
      }
      const rawTitle = feedText(item.title);
      const extractedParagraphs = extractNewsHtmlParagraphs(item.content, item.description, 6);
      const rawDesc = extractedParagraphs[0] || feedText(item.description);
      if (isPromoNews(link, rawTitle, extractedParagraphs.join(" ") || rawDesc)) return null;
      const rawDate = String(item.pubDate || "").replace(" ", "T");
      const date = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(rawDate) ? rawDate : rawDate + "Z");
      if (!rawTitle || !Number.isFinite(+date)) return null;

      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(item.link));
      const key = Array.from(new Uint8Array(digest).slice(0, 10), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const id = "live_" + source.slug + "_" + key;
      const originalRussian = source.language === "ru";
      const context = rawTitle + " " + rawDesc;
      const title = glossary.titleOverrides[id] || (originalRussian ? rawTitle
        : await translateMotoNews(rawTitle.slice(0, 260), context, glossary, source.language));
      if (!CYRILLIC_RE.test(title)) throw new Error("Russian translation unavailable");
      const summaryOverride = glossary.summaryOverrides[id];
      const sourceParagraphs = [];
      let totalSourceChars = 0;
      for (const para of extractedParagraphs) {
        if (sourceParagraphs.length >= 6) break;
        if (sourceParagraphs.length >= 2 && totalSourceChars + para.length > 2600) break;
        sourceParagraphs.push(para);
        totalSourceChars += para.length;
      }

      let fullText = [];
      if (originalRussian) {
        fullText = dedupeNewsTextList(sourceParagraphs.filter((para) => CYRILLIC_RE.test(para)));
      } else if (sourceParagraphs.length) {
        const translatedParts = await Promise.all(
          sourceParagraphs.map((para) =>
            translateMotoNews(para, context, glossary, source.language).catch(() => "")
          )
        );
        fullText = dedupeNewsTextList(translatedParts.filter((para) => CYRILLIC_RE.test(para)));
      }

      const rawExcerpt = feedText(item.description);
      let summary = [];
      if (summaryOverride) {
        summary = [summaryOverride];
        if (fullText.length < 2) fullText = [summaryOverride];
      } else if (fullText.length) {
        const lead = truncateNewsPreview(fullText[0], 240);
        if (lead) summary.push(lead);
        if (fullText.length >= 2 && lead.length < 130) {
          const secondLead = truncateNewsPreview(fullText[1], 140);
          if (secondLead && !isDuplicateOrOverlapNewsText(lead, secondLead)) {
            summary.push(secondLead);
          }
        }
      } else if (rawExcerpt) {
        const translatedLead = originalRussian
          ? rawExcerpt
          : await translateMotoNews(rawExcerpt.slice(0, 420), context, glossary, source.language).catch(() => "");
        if (CYRILLIC_RE.test(translatedLead)) {
          summary = [truncateNewsPreview(translatedLead, 240)];
          fullText = [translatedLead];
        }
      }

      if (isPromoNews(link, title, [...summary, ...fullText].join(" "))) return null;
      return {
        id,
        title,
        image: cover,
        publishedIso: date.toISOString(),
        published: new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium" }).format(date),
        summary: summary.length ? summary : [title],
        fullText,
        category: source.category,
        categoryLabel: source.label,
        region: source.category === "ru_scene" ? "РФ" : "Мир",
        sources: [{ name: source.name, url: link }]
      };
    }));
    return {
      items: items.flatMap((item) => item.status === "fulfilled" && item.value ? [item.value] : []),
      incomplete: items.some((item) => item.status === "rejected")
    };
  }

  async function refreshNewsFeed(manual) {
    if(!manual&&document.hidden)return;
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
    let updatedText = false;
    let updatedContent = 0;
    let snapshotAvailable = false;
    let checkedSources = 0;
    let incomplete = false;
    let zonaInSnapshot = false;
    const coverRejections = [];
    const checkCover = createNewsCoverValidator(canViewNewsCoverLog() ? (entry) => coverRejections.push(entry) : undefined);
    const existingById = new Map(DATA.news.map((item) => [item.id, item]));
    const existingTitles = new Set(DATA.news.map((item) => (item.title || "").trim().toLowerCase()));
    const existingByUrl = new Map(DATA.news.flatMap((item) => (item.sources || [])
      .map((source) => [feedUrl(source.url), item]).filter(([url]) => url)));

    const snapshotRequest = getNewsJson(publishedNewsFeed || "./api/live-news", publishedNewsFeed ? 6500 : 30000).catch(() => null);
    const glossary = publishedNewsFeed ? await loadMotoGlossary().catch(() => null) : null;

    function removeGone(item) {
      const images=getEntityImages(item);
      const kept=images.filter(url=>!checkCover.gone?.has(url));
      if(kept.length===images.length)return false;
      item.images=kept;
      item.image=kept[0]||"";
      return true;
    }

    const publishable = item => item && !isNewsDigest(item) && !isPromoNormalizedNews(item);

    function add(item, fresh=false) {
      applyNewsTextOverrides(item, glossary);
      const title = item.title.trim().toLowerCase();
      const urls = (item.sources || []).map((source) => feedUrl(source.url)).filter(Boolean);
      const existing = existingById.get(item.id) || urls.map((url) => existingByUrl.get(url)).find(Boolean);
      if (existing) {
        if (removeGone(existing)) updatedCovers++;
        if (applyNewsTextOverrides(existing, glossary)) updatedText = true;
        if (getEntityImages(item).length && (!getEntityImages(existing).length || (fresh && item.image !== existing.image))) {
          existing.image = item.image;
          existing.images = item.images || [item.image];
          updatedCovers += 1;
        }
        if (upgradeExistingNewsContent(existing, item)) {
          updatedContent += 1;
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

    async function addItems(rawItems, limit = Infinity, stage="Лента") {
      const preview = stage==="Лента" && initialLoad && initialPublishedNewsPending && !canViewNewsCoverLog();
      const items = [];
      // В каталоге обработка длинных статей не должна блокировать быстрый поиск.
      // До готовности всей порции не меняем DATA.news и не запускаем перерисовку.
      for (let i=0; i<rawItems.length; i++) {
        if (preview && i && i%5===0 && ["shops","rentals"].includes(state.activeTab)) {
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        const item = normalizeLiveNewsItem(rawItems[i],i);
        if (item && (!preview || publishable(item))) items.push(item);
      }
      const checked = preview ? items : await Promise.all(items.map((item) => filterNewsCovers(item, checkCover, stage)));
      for (const item of checked) {
        if (!preview && !publishable(item)) continue;
        add(item,stage==="Лента");
        if (addedCount >= limit) break;
      }
    }

    try {
      const { items: main, zonaItems } = (await snapshotRequest) || {};
      if (Array.isArray(main)) {
        const extra = Array.isArray(zonaItems) ? zonaItems.slice(0,12) : [];
        const items = main.concat(extra);
        zonaInSnapshot = items.some(item=>item?.id?.startsWith("live_zonaenduro_") && item.image?.startsWith("./assets/live-news/"));
        snapshotAvailable = true;
        const signature=JSON.stringify(items);
        if(manual||initialLoad||state.newsSignature!==signature){
          await addItems(items, publishedNewsFeed ? Infinity : 3);
          if(!initialLoad&&!coverRejections.length)state.newsSignature=signature;
        }
      }
    } catch (_) {
      // Keep the current feed visible when its snapshot is unavailable.
    }

    if (publishedNewsFeed && initialLoad) {
      try {
        const cached = JSON.parse(localStorage.getItem(publishedNewsCacheKey) || "[]");
        if (Array.isArray(cached)) {
          const stale=cached.filter(item=>{
            if(!item || isNewsDigest(item))return false;
            const fresh=existingById.get(item.id);
            if(fresh && upgradeExistingNewsContent(fresh,item))updatedContent++;
            return !fresh && !(Array.isArray(item.sources)&&item.sources.some(src=>existingByUrl.has(feedUrl(src?.url))));
          });
          if(stale.length && snapshotAvailable){
            initialPublishedNewsPending=false;
            if(["news","home","search"].includes(state.activeTab))syncFromHash();
          }
          await addItems(stale,Infinity,"Кэш");
        }
      } catch (_) {
        // Storage can be disabled or cleared.
      }
    }

    if (initialLoad) {
      initialPublishedNewsPending = false;
      if (["news","home","search"].includes(state.activeTab)) syncFromHash();
    }
    if (publishedNewsFeed && (manual || initialLoad || (!document.hidden && Date.now() >= nextPagesNewsCheckAt))) {
      nextPagesNewsCheckAt = Date.now() + 20 * 60 * 1000;
      const sources = pagesNewsSources.filter(source=>source.slug!=="zonaenduro" || !zonaInSnapshot);
      const results = await Promise.allSettled(sources.map((source) => fetchPagesNews(source, existingByUrl, checkCover)));
      for (const result of results) {
        if (result.status === "rejected" || result.value.failed) {
          incomplete = true;
          continue;
        }
        checkedSources += 1;
        incomplete ||= result.value.incomplete;
        await addItems(result.value.items,Infinity,"Издатель");
      }
    } else if (!publishedNewsFeed && Array.isArray(DATA.newsIncomingQueue)) {
      const batchSize = manual ? DATA.newsIncomingQueue.length : 2;
      const queued = await Promise.all(DATA.newsIncomingQueue.splice(0, batchSize).map((item) => filterNewsCovers(item, checkCover)));
      for (const item of queued) {
        if (publishable(item)) add(item);
      }
    }

    if (publishedNewsFeed && (initialLoad || addedCount || updatedCovers || updatedText || updatedContent)) {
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
    if (!canViewNewsCoverLog()) coverRejections.length = 0;
    if (coverRejections.length) {
      const hasCover=entry=>checkCover.recovered?.(entry) ||
        (entry.articleId && getEntityImages(existingById.get(entry.articleId)).length>0);
      const entries=coverRejections.map(({ title, source, reason, url, outcome, timeout, ...details }) => ({
          ...details, url:url.split(/[?#]/)[0].slice(0,1024),
          outcome:outcome==="failed" && hasCover({title,source,articleId:details.articleId}) ? "fallback-ok" : outcome,
          title: title.trim().slice(0, 2048) || "Заголовок не указан",
          source: source.trim().slice(0, 2048) || "Источник не указан",
          reason,
        }));
      // Keep requests below the history API byte limit even with long UTF-8 titles.
      let batch, bytes=0;
      for(const entry of entries){
        const size=new TextEncoder().encode(JSON.stringify(entry)).length+1;
        if(!batch||bytes+size>480*1024||batch.entries.length>=512){
          batch={id:crypto.randomUUID(),recordedAt:Date.now(),entries:[]};
          newsCoverHistory.pending.push(batch);
          bytes=0;
        }
        batch.entries.push(entry);
        bytes+=size;
      }
      rememberPendingNewsCoverHistory(newsCoverHistory);
      void saveNewsCoverHistory();
    }
    if (initialLoad || addedCount > 0 || updatedCovers > 0 || updatedText || updatedContent > 0 || (coverRejections.length && state.activeTab === "news")) {
      const refocus = button && document.activeElement === button;
      const keepExpandedId = !manual && state.activeTab === "news" ? state.expandedNewsId : null;
      const prevExpandedEl = keepExpandedId
        ? viewRoot.querySelector(`article.news-card-feed[data-news-id="${CSS.escape(keepExpandedId)}"]`)
        : null;
      const prevExpandedTop = prevExpandedEl ? prevExpandedEl.getBoundingClientRect().top : null;
      if (manual && addedCount > 0 && state.activeTab === "news") {
        state.newsFilter = "all";
        state.newsPage = 1;
      } else if (keepExpandedId) {
        const listForPage = getSortedNews().filter((n) => {
          if(state.newsFilter==="personal")return club.matches(n);
          if (state.newsFilter === "liked") return (state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id));
          return state.newsFilter === "all" || n.category === state.newsFilter;
        });
        const targetIdx = listForPage.findIndex((n) => n.id === keepExpandedId);
        if (targetIdx >= 0) {
          state.newsPage = Math.floor(targetIdx / NEWS_PER_PAGE) + 1;
        }
      }
      const deepLinkMatch = state.activeTab === "news" && !state.expandedNewsId
        ? (window.location.hash || "").match(/^#\/news\/([^/?#]+)/)
        : null;
      const deepLinkId = deepLinkMatch ? decodeURIComponent(deepLinkMatch[1]) : null;
      if (deepLinkId && DATA.news.some((n) => n.id === deepLinkId)) {
        syncFromHash();
      } else if (["news", "home", "search"].includes(state.activeTab)) {
        renderActiveView();
        if (keepExpandedId) {
          const nextExpandedEl = viewRoot.querySelector(`article.news-card-feed[data-news-id="${CSS.escape(keepExpandedId)}"]`);
          if (nextExpandedEl) {
            if (prevExpandedTop !== null) {
              const delta = nextExpandedEl.getBoundingClientRect().top - prevExpandedTop;
              if (Math.abs(delta) > 1) window.scrollBy(0, delta);
            } else {
              scrollElementIntoTopView(nextExpandedEl, "auto");
            }
          }
        }
      }
      if (refocus) viewRoot.querySelector("[data-refresh-news]")?.focus({ preventScroll: true });
      if ((addedCount || updatedCovers || updatedContent) && (manual || !publishedNewsFeed)) {
        showToast(
          addedCount > 0
            ? "Лента обновлена. Добавлено: " + addedCount
            : updatedContent > 0
              ? "Обновлены тексты новостей: " + updatedContent
              : "Обновлены обложки: " + updatedCovers
        );
      } else if (manual && coverRejections.length) {
        showToast("Записей в журнале обложек: " + coverRejections.length);
      }
    } else {
      syncExpiredNewsBadges();
      if (manual) {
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
    if (adminRefreshPending) {
      adminRefreshPending = false;
      if (canViewNewsCoverLog()) void refreshNewsFeed(true);
    }
  }

  // View 2: News (Editorial 2-column + Accordion + Multi-photo Carousel + Pagination)
  function renderNewsCoverLog() {
    const history = newsCoverHistory;
    const open = viewRoot.querySelector("[data-news-cover-log]")?.open;
    const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeStyle: "short" });
    return `
      <details class="news-cover-log" data-news-cover-log${open ? " open" : ""}>
        <summary>Журнал обложек</summary>
        <div class="news-cover-log-body">
          ${history.batches.map(({ recordedAt, entries }) => {
            const date = new Date(recordedAt);
            return `<section class="news-cover-log-batch">
              <h2><time datetime="${date.toISOString()}">${esc(dateFormat.format(date))}</time></h2>
              <ul role="list">${entries.map(({ title, source, reason, ...info }) => `
                <li>
                  <div class="news-cover-log-article">
                    <strong>${esc(title)}</strong>
                    <span>${esc(source)}</span>
                  </div>
                  <span class="news-cover-log-reason">${esc(reason)}
                    ${info.outcome ? `<br><strong>${esc(({"retry-ok":"Повтор успешен","fallback-ok":"Есть другая обложка",failed:"Нет прошедшей проверку обложки"})[info.outcome])}</strong>
                    ${info.attempts===2 && info.finalReason ? esc(" · "+info.finalReason) : ""}
                    <br>${esc([info.stage,info.http?"HTTP "+info.http:"HTTP недоступен",info.attempts+" попыт.",info.ms+" мс загрузки","очередь "+info.waitMs+" мс",info.width?info.width+"×"+info.height:""].filter(Boolean).join(" · "))}
                    <br><span style="overflow-wrap:anywhere">${esc(info.url)}</span>` : ""}
                  </span>
                </li>
              `).join("")}</ul>
            </section>`;
          }).join("")}
          ${history.loaded && !history.batches.length && !history.pending.length ? '<p>В журнале пока нет записей.</p>' : ""}
          ${history.reading ? '<p role="status">Загружаем историю…</p>' : ""}
          ${history.readError ? '<p class="news-cover-log-error" role="status">Не удалось загрузить историю.</p>' : ""}
          ${!history.reading && (history.nextBefore || history.readError) ? `
            <button class="btn" type="button" data-cover-history-action="${history.nextBefore ? "older" : "load"}">${history.readError ? "Повторить загрузку" : "Ещё обновления"}</button>` : ""}
          ${history.writing ? '<p role="status">Сохраняем отклонения…</p>' : ""}
          ${history.writeError ? '<p class="news-cover-log-error" role="status">Есть записи, которые пока не сохранились.</p><button class="btn" type="button" data-cover-history-action="save">Повторить сохранение</button>' : ""}
          ${dedicatedNewsAdmin ? '<form class="news-cover-log-footer" action="/logout" method="post"><button class="btn" type="submit">Выйти из админки</button></form>' : ""}
        </div>
      </details>`;
  }

  function renderNewsView() {
    if (initialPublishedNewsPending) {
      return '<div class="section-head"><div><h1>Новости</h1><p class="section-sub" role="status">Загружаем свежие новости…</p></div></div>';
    }
    const chips = [
      { id: "all", label: "Все" },
      ...(state.interests?[{id:"personal",label:"По интересам"}]:[]),
      { id: "new_bikes", label: "Новые байки" },
      { id: "gear_parts", label: "Экип и запчасти" },
      { id: "tournaments", label: "Турниры" },
      { id: "ru_scene", label: "РФ-сцена" },
      { id: "adv_tour", label: "Турэндуро" },
      { id: "liked", label: `Понравившиеся (${state.session && state.newsMetricsOwner === state.session ? state.newsVerifiedLikes?.size || 0 : 0})` }
    ];

    const filtered = getSortedNews().filter((n) => {
      if(state.newsFilter==="personal")return club.matches(n);
      if (state.newsFilter === "liked") {
        if (!(state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id))) return false;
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
          <h1>Новости</h1>
          <p class="section-sub">Ключевые факты, автопополнение ленты и прямые ссылки на первоисточники.</p>
        </div>
        <button class="btn btn-sm" type="button" data-refresh-news="1">↻ Обновить ленту</button>
      </div>

      ${dedicatedNewsAdmin && canViewNewsCoverLog() ? '<a href="/reports" class="btn btn-sm" style="margin-bottom:14px">Жалобы</a>' : ""}
      ${canViewNewsCoverLog() ? renderNewsCoverLog() : ""}

      <div class="chips-row" role="group" aria-label="Категории новостей">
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
          const newsRenderNow = Date.now();
          let lastDateGroup = "";
          return pageItems
            .map((n) => {
              const isExpanded = state.expandedNewsId === n.id;
              const commentsOpen = state.openCommentsNewsIds.includes(n.id);
              const isLiked = Boolean(state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id));
              const counters = state.newsCounters?.get(n.id);
              const replyTarget = state.replyingTo.newsId === n.id ? state.replyingTo : null;
              const hasMedia = getEntityImages(n).length > 0;
              const dateGroup = getNewsDateGroupLabel(n);
              const dateDividerHtml =
                dateGroup !== lastDateGroup
                  ? `<div class="news-date-divider" role="heading" aria-level="2"><span>${esc(dateGroup)}</span></div>`
                  : "";
              lastDateGroup = dateGroup;

              const expandedVm = buildNewsExpandedViewModel(n);

              return `
            ${dateDividerHtml}
            <article class="news-card-feed ${isExpanded ? "is-expanded" : ""} ${hasMedia ? "" : "is-no-media"}" data-news-id="${esc(n.id)}">
              <div class="news-vk-head">
                <div class="news-kicker">${esc(n.categoryLabel)} <span>· ${esc(n.region)}</span>${isNewsItemNew(n, newsRenderNow) ? ` <span class="pill pill-ok" data-news-new-badge="${esc(n.id)}" style="margin-left:6px;">Новое</span>` : ""}</div>
                <div class="news-meta">
                  <span>${esc(n.published)}</span>
                </div>
              </div>

              <div class="news-vk-body">
                <h2 class="news-title" data-toggle-news-expand="${esc(n.id)}">${esc(n.title)}</h2>
                ${
                  isExpanded
                    ? `
                  ${
                    expandedVm.bullets.length >= 2
                      ? `
                    <div class="news-key-points">
                      <div class="news-section-label">Главное</div>
                      <ul class="news-excerpt-list">
                        ${expandedVm.bullets.map((bullet) => `<li>${esc(bullet)}</li>`).join("")}
                      </ul>
                    </div>
                  `
                      : ""
                  }
                  <div class="news-expanded-panel${expandedVm.isShortNote || expandedVm.isStubOnly ? " is-brief-note" : ""}">
                    ${
                      expandedVm.primarySource || n.published
                        ? `
                      <div class="news-article-meta">
                        ${expandedVm.primarySource ? `<span class="news-article-meta-item"><strong>${esc(expandedVm.primarySource.name)}</strong></span>` : ""}
                        ${n.published ? `<span class="news-article-meta-item">${esc(n.published)}</span>` : ""}
                      </div>
                    `
                        : ""
                    }
                    ${
                      expandedVm.paragraphs.length
                        ? `
                      <div class="news-article-body">
                        ${expandedVm.paragraphs.map((para) => `<p>${esc(para)}</p>`).join("")}
                      </div>
                    `
                        : ""
                    }
                    ${expandedVm.metaNote ? `<div class="news-brief-callout">${esc(expandedVm.metaNote)}</div>` : ""}
                    <div class="news-expanded-footer">
                      <div class="sources-row">
                        ${expandedVm.sources
                          .map((s, idx) => {
                            const isProminent = idx === 0 && (expandedVm.isShortNote || expandedVm.isStubOnly);
                            const label = isProminent
                              ? `Читать полностью в источнике (${s.name}) ↗`
                              : `${s.name} ↗`;
                            return `<a class="source-link${isProminent ? " source-link-primary" : ""}" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" data-news-source-link="${esc(n.id)}">${esc(label)}</a>`;
                          })
                          .join("")}
                      </div>
                      <button class="btn btn-sm" type="button" data-toggle-news-expand="${esc(n.id)}">Свернуть ↑</button>
                    </div>
                  </div>
                `
                    : `
                  <p class="news-excerpt">${esc(expandedVm.previewText)}</p>
                  <div><button class="link-btn" type="button" data-toggle-news-expand="${esc(n.id)}">Читать полностью</button></div>
                `
                }
              </div>

              ${
                hasMedia
                  ? `<div class="news-vk-media" data-toggle-news-expand="${esc(n.id)}" data-swipe-kind="news" data-swipe-id="${esc(n.id)}" role="group" aria-label="Медиа · ${esc(n.title)}">
                ${renderEntityCarousel("news", n, "news-photo", "", `data-fallback-news="${esc(n.id)}"`)}
              </div>`
                  : ""
              }

              <div class="news-actions-bar">
                <div class="news-actions-left">
                  <button class="action-stat-btn ${isLiked ? "is-liked" : ""}" type="button" data-like-news="${esc(n.id)}" aria-label="${isLiked ? "Снять лайк" : "Поставить лайк"} · ${counters?.likes ?? 0}" aria-pressed="${isLiked}">
                    ${iconHeart(isLiked)}
                    <span data-news-like-count${counters ? "" : ' title="Число лайков ещё не получено"'}>${counters?.likes ?? 0}</span>
                  </button>
                  <button class="action-stat-btn ${commentsOpen ? "is-active" : ""}" type="button" data-toggle-comments="${esc(n.id)}" aria-label="Комментарии · ${n.comments.length}">
                    ${iconComment()}
                    <span>${n.comments.length}</span>
                  </button>
                  <button class="action-stat-btn" type="button" data-repost-news="${esc(n.id)}" aria-label="Репост" title="Поделиться новостью">
                    ${iconRepost()}
                  </button>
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
                      <input class="comment-text-input" type="text" value="${esc(state.commentDrafts?.get(n.id)||"")}" placeholder="${replyTarget ? `Ответить @${esc(replyTarget.author)}...` : "Напишите комментарий..."}" style="flex:1; min-width:200px; padding:8px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-surface); font-size:13px;" required>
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
  function detectRentalLinkType(url, explicitType) {
    if (explicitType === "website" || explicitType === "vk" || explicitType === "telegram") {
      return explicitType;
    }
    const lower = String(url || "").toLowerCase();
    if (/(?:^|\/\/)(?:www\.|m\.)?vk\.com\b/.test(lower)) return "vk";
    if (/(?:^|\/\/)(?:t\.me|telegram\.me|telegram\.dog)\b/.test(lower)) return "telegram";
    return "website";
  }

  function defaultRentalLinkLabel(type) {
    if (type === "vk") return "VK";
    if (type === "telegram") return "Telegram";
    return "Сайт";
  }

  function getRentalLinks(rental) {
    if (!rental) return [];
    const result = [];
    const seen = new Set();

    const addLink = (url, label, explicitType) => {
      const raw = String(url || "").trim();
      if (!/^https?:\/\//i.test(raw)) return;
      const norm = raw.toLowerCase().replace(/\/+$/, "");
      if (seen.has(norm)) return;
      seen.add(norm);
      const type = detectRentalLinkType(raw, explicitType);
      const shortLabel = defaultRentalLinkLabel(type);
      const finalLabel = String(label || "").trim() || shortLabel;
      result.push({ label: finalLabel, shortLabel, url: raw, type });
    };

    if (rental.liveTariffs) addLink(rental.liveTariffs.sourceUrl, "Прайс клуба", "website");
    if (Array.isArray(rental.sources)) {
      rental.sources.forEach((s) => {
        if (s && s.url) addLink(s.url, s.label, s.type);
      });
    }
    if (rental.website) addLink(rental.website, "Сайт", "website");
    if (rental.url) addLink(rental.url, "Сайт", "website");
    if (rental.vk) addLink(rental.vk, "VK", "vk");
    if (rental.telegram) addLink(rental.telegram, "Telegram", "telegram");

    if (Array.isArray(rental.socials)) {
      rental.socials.forEach((s) => {
        if (s && s.url) addLink(s.url, s.label, s.type);
      });
    } else if (rental.socials && typeof rental.socials === "object") {
      if (rental.socials.website) addLink(rental.socials.website, "Сайт", "website");
      if (rental.socials.vk) addLink(rental.socials.vk, "VK", "vk");
      if (rental.socials.telegram) addLink(rental.socials.telegram, "Telegram", "telegram");
    }

    return result;
  }

  // Match exact branches, not just hosts: Istra and Domodedovo have separate price lists.
  const rentalRateSources = new Map([
    ["r1", "https://endurotrailhouse.ru/"],
    ["r2", "https://pitbike24.ru/prokat-pitbaykov-enduro-istra"],
    ["r4", "https://pitbike24.ru/prokat-pitbaykov-domodedovo"],
    ["r5", "https://pushkino.krossmoto.ru/"],
    ["r12", "https://zvenigorod.krossmoto.ru/"],
    ["r6", "https://aktivmoto.ru/"],
    ["r8", "https://epicmoto.ru/"],
    ["r11", "https://xn----7sbnsvhdl0an6g.xn--p1ai/"],
    ["r13", "https://prokatenduro.ru/"],
    ["r19", "https://endurent.ru/"],
    ["r7", "https://crossmania.club/"],
    ["r20", "https://foxdrive.ru/"],
    ["r3", "https://pitbikegarage.ru/drive/moto-tury/591-moto-tur.html"],
    ["r9", "https://motoacademy.ru/arenda-i-prokat-motociklov/"],
    ["r14", "https://motorbikeland.ru/"],
    ["r15", "https://motoproject18.ru/arenda.html"],
    ["r16", "https://www.adventurerent.ru/payment/"],
    ["r17", "https://xn--80ahskgaggcxd1j.xn--80adxhks/"],
    ["r18", "https://enduro.club/enduro"],
    ["r23", "https://erinorodeo.ru/motoprokat"],
    ["r21", "https://prokatenduromsk.ru/"],
    ["r22", "https://prokatpit.ru/"]
  ]);
  const publishedRentalsFeed = document.querySelector('meta[name="enduro-rentals-feed"]')?.content;
  const rentalRatesKey = "enduro-pulse-rental-tariffs-v1";
  let rentalFeedBusy = false;
  let rentalFeedSignature = "";

  function currentRentalRate(row, now = Date.now()) {
    const age = now - Date.parse(row?.checkedAt);
    return row?.status === "ok" && age >= 0 && age <= 86400000;
  }

  function applyRentalFeed(payload, now = Date.now()) {
    const items = payload?.schemaVersion === 1 && Array.isArray(payload.items) ? payload.items : [];
    if(new Set(items.map(item=>item?.id)).size!==items.length)return false;
    const amount = n => Number.isSafeInteger(n) && n > 0;
    const valid = t => t && typeof t.label === "string" && t.label.trim() && amount(t.durationMinutes)
      && (t.weekendOnly===true ? t.weekdayPrice===null : amount(t.weekdayPrice)) && amount(t.weekendPrice)
      && (t.deposit==null || amount(t.deposit))
      && (t.instructorHourlyPrice==null || amount(t.instructorHourlyPrice));
    for (const r of DATA.rentals) {
      if (!rentalRateSources.has(r.id)) continue;
      const row = items.find(item => item?.id === r.id);
      const old = r.liveTariffs;
      const timestamp = Date.parse(row?.checkedAt);
      if (row && row.sourceUrl === rentalRateSources.get(r.id) && ["ok","stale"].includes(row.status)
          && timestamp <= now && (!old || timestamp >= Date.parse(old.checkedAt))
          && Array.isArray(row.tariffs) && row.tariffs.length && row.tariffs.every(valid)) {
        r.liveTariffs = {...row, status: payload.collectionFailed && !payload.partial ? "stale" : row.status};
      } else if (old) {
        r.liveTariffs = {...old, status: "stale"};
      }
    }
    const rows = DATA.rentals.map(r => r.liveTariffs).filter(Boolean);
    const signature = JSON.stringify(rows.map(row => [row, currentRentalRate(row, now)]));
    if (signature === rentalFeedSignature) return false;
    rentalFeedSignature = signature;
    if (rows.length) {
      try { window.localStorage.setItem(rentalRatesKey, JSON.stringify({schemaVersion:1,items:rows})); }
      catch (_) { /* A full cache must not prevent the live display. */ }
    }
    return rows.length > 0;
  }

  function hydrateRentalFeed() {
    if (!publishedRentalsFeed) return;
    try { applyRentalFeed(JSON.parse(window.localStorage.getItem(rentalRatesKey))); }
    catch (_) { /* Start from the built-in catalogue. */ }
  }

  function rentalFeedCaption() {
    const checked = DATA.rentals.filter(r => currentRentalRate(r.liveTariffs)).length;
    return `Тарифы проверены за сутки: ${checked} из ${DATA.rentals.length} баз. Остальные цены ориентировочные. Свободные места уточните у клуба.`;
  }

  function rentalInclusions(r) {
    return [...rentalClassLabels(r), r.hasGear && "Экип включён", r.hasGuide ? "Гид" : "Без гида / стадион"].filter(Boolean).join(" · ");
  }

  function updateRentalListRates() {
    // When the map, selection or set of results changes, use the normal renderer.
    if (state.selectedRentalId || state.rentalsMobileView !== "list" ||
        !window.matchMedia("(max-width: 820px)").matches) return false;
    const cards = [...viewRoot.querySelectorAll("[data-rental-card]")];
    const rentals = getFilteredRentals();
    const caption = viewRoot.querySelector(".catalog-check");
    const pending = viewRoot.querySelector(".rentals-list[aria-busy]");
    if (!caption || (!pending && cards.length !== rentals.length) ||
        cards.some((card,i) => card.dataset.rentalCard !== rentals[i]?.id)) return false;
    caption.textContent = rentalFeedCaption();
    cards.forEach((card, i) => {
      const r = rentals[i];
      if (!r.liveTariffs) return;
      card.querySelector(".rental-price").textContent = formatRentalMinPrice(r);
      card.querySelector(".rental-included").textContent = rentalInclusions(r);
      const old = card.querySelector(".rental-tariffs");
      const focused = old?.contains(document.activeElement);
      old?.remove();
      card.querySelector(".rental-actions").insertAdjacentHTML("beforebegin", renderRentalTariffs(r, true));
      if (focused) card.querySelector(".rental-tariffs a")?.focus({preventScroll:true});
    });
    return true;
  }

  function refreshOpenRide() {
    const planner = viewRoot.querySelector(".ep-ride");
    if (!planner || state.activeTab !== "ride") return;
    // При прямом входе фокус на viewRoot. В этот момент ещё нет пользовательского ввода.
    if (planner.dataset.edited || planner.contains(document.activeElement) ||
        planner.querySelector("details[open]")) {
      if (!planner.querySelector("[data-ride-update]") && planner.querySelector("form")) {
        const notice = document.createElement("p");
        notice.dataset.rideUpdate = "";
        notice.className = "ep-r-context";
        notice.setAttribute("role", "status");
        notice.textContent = "Каталог обновился. Текущий расчёт сохранён на экране. Для нового расчёта нажми «Подобрать».";
        planner.querySelector("form").after(notice);
      }
      return;
    }
    renderActiveView();
  }

  async function refreshRentalFeed() {
    if (!publishedRentalsFeed || rentalFeedBusy) return;
    rentalFeedBusy = true;
    try {
      const feed = await getNewsJson(publishedRentalsFeed, 7500).catch(() => null);
      if (!applyRentalFeed(feed)) return;
      if (state.lkOpen) renderLkPanel();
      if (state.activeTab === "rentals" && !updateRentalListRates()) {
        const input = document.activeElement?.id === "rentalSearch" ? document.activeElement : null;
        const cursor = input?.selectionStart;
        renderActiveView();
        if (input) {
          const field = viewRoot.querySelector("#rentalSearch");
          field.focus({preventScroll:true});
          field.setSelectionRange(cursor, cursor);
        }
      } else if (state.activeTab === "ride") {
        refreshOpenRide();
      } else if (state.activeTab === "home") {
        const caption = viewRoot.querySelector(".cover-caption .cover-price");
        const r = DATA.rentals.find(item => item.id === state.featuredRentalId);
        if (caption && r) caption.firstChild.textContent = formatRentalMinPrice(r, "all");
      }
      if (state.modal.type === "rental") {
        // Keep the user's review, rating and keyboard focus intact while prices change.
        const review = modalBody.querySelector("#rentalReviewsSection");
        const focus = document.activeElement;
        renderModalContent();
        if (review) {
          modalBody.querySelector("#rentalReviewsSection")?.replaceWith(review);
          if (review.contains(focus)) focus.focus({preventScroll:true});
        }
      }
    } finally { rentalFeedBusy = false; }
  }

  function rentalClassLabels(r) {
    const labels = r.classLabels || [];
    if (!currentRentalRate(r.liveTariffs)) return labels;
    return [...new Set([...labels, ...r.liveTariffs.tariffs.map(t => t.bikeClass).filter(Boolean)])];
  }

  function rentalTariffOptions(r, type) {
    const row = r.liveTariffs;
    if (!currentRentalRate(row)) return [];
    if (!type || type === "all") return row.tariffs;
    // A generic enduro package is NOT a quote for a soft/hard class or a specific bike.
    const labels = {pitbike:"Питбайк",soft_enduro:"Софт-эндуро",hard_enduro:"Хард-эндуро",adv_tour:"Турэндуро"};
    return row.tariffs.filter(t => labels[type] && t.bikeClass === labels[type]);
  }

  function minimumTariffPrice(t) {
    return t.weekendOnly === true ? t.weekendPrice : Math.min(t.weekdayPrice,t.weekendPrice);
  }

  function rentalPrice(rental, type = state.rentalsFilter.bikeClass) {
    if (rental.liveTariffs) {
      const prices = rentalTariffOptions(rental, type).map(minimumTariffPrice);
      return prices.length ? Math.min(...prices) : null;
    }
    if (type === "all" || !type) return rental.minPrice;
    return rental.classPrices?.[type] ?? (rental.classes?.length === 1 ? rental.minPrice : null);
  }

  const rentalTimestampFormat = new Intl.DateTimeFormat("ru-RU", {timeZone:"Europe/Moscow",dateStyle:"short",timeStyle:"short"});
  function renderRentalTariffs(r, compact = false) {
    const row = r.liveTariffs;
    if (!row && r.seasonNote) return '<p class="form-hint">'+esc(r.seasonNote)+'</p>';
    if (!row) return compact ? "" : '<p class="form-hint">Ориентир из каталога. Тариф и места уточните у клуба.</p>';
    const fresh = currentRentalRate(row);
    const stamp = rentalTimestampFormat.format(new Date(row.checkedAt));
    const dates = fresh ? "Проверено" : "Архив цен";
    const line = t => {
      const price = t.weekendOnly ? formatPrice(t.weekendPrice)+" · только выходные"
        : t.weekdayPrice === t.weekendPrice ? formatPrice(t.weekdayPrice)
        : `${t.fridayWeekend?"пн–чт":"будни"} ${formatPrice(t.weekdayPrice)} · ${t.fridayWeekend?"пт–вс":"выходные"} ${formatPrice(t.weekendPrice)}`;
      const duration = t.durationMinutes===1440 ? "сутки" : t.durationMinutes % 60 ? t.durationMinutes + " мин" : t.durationMinutes / 60 + " ч";
      const quote=(t.fromPrice?"от ":"")+price+(t.deposit?" · залог "+formatPrice(t.deposit):"");
      return `<div><b>${esc(t.label)} · ${duration}</b><span>${esc(quote)}</span></div>`;
    };
    const options = rentalTariffOptions(r, state.rentalsFilter.bikeClass);
    const minimum = rentalPrice(r);
    const best = options.find(t => minimumTariffPrice(t) === minimum);
    return `<div class="rental-tariffs${fresh ? "" : " is-stale"}">
      ${compact ? (best ? line(best) : "<span>Тариф уточните у клуба.</span>") : row.tariffs.map(line).join("")}
      ${row.note && (!compact || best) ? `<small>${esc(row.note)}</small>` : ""}
      <small>${dates} ${esc(stamp)} МСК · <a class="source-link" href="${esc(row.sourceUrl)}" target="_blank" rel="noopener noreferrer">Прайс клуба ↗</a></small>
      ${compact ? "" : "<small>Свободные места и стоимость на выбранную дату уточните у клуба. Спросите о залоге, ограничениях и доплатах.</small>"}
    </div>`;
  }

  function freshRental(r,now=Date.now()){
    const age=now-Date.parse(r.freshUpdate?.updatedAt);
    return age>=0&&age<7*86400000;
  }

  function formatRentalMinPrice(rental, type = state.rentalsFilter.bikeClass) {
    if (rental?.season==="summer" && !rental.liveTariffs) return "Летний сезон";
    const val = rental ? Number(rentalPrice(rental, type)) : NaN;
    if (!Number.isFinite(val) || val <= 0) return "По запросу";
    return (rental.liveTariffs ? "от " : "Ориентир от ") + formatPrice(val);
  }

  function getRentalReviewsCount(rental) {
    if (!rental) return 0;
    if (typeof rental.reviewsCount === "number" && Number.isFinite(rental.reviewsCount)) {
      return rental.reviewsCount;
    }
    return Array.isArray(rental.reviews) ? rental.reviews.length : 0;
  }

  function getRentalMapXY(rental) {
    const mx = rental ? Number(rental.mapX) : NaN;
    const my = rental ? Number(rental.mapY) : NaN;
    if (Number.isFinite(mx) && Number.isFinite(my)) {
      return { x: Math.max(4, Math.min(96, mx)), y: Math.max(4, Math.min(96, my)) };
    }
    const lat = rental ? Number(rental.lat) : NaN;
    const lng = rental ? Number(rental.lng) : NaN;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      const x = Math.round(50 + ((lng - 37.6176) / 1.1) * 42);
      const y = Math.round(51 - ((lat - 55.7558) / 0.6) * 42);
      return { x: Math.max(6, Math.min(94, x)), y: Math.max(6, Math.min(94, y)) };
    }
    return { x: 50, y: 50 };
  }

  function normalizeRentalText(value) {
    return String(value || "").toLowerCase().replaceAll("ё","е").replace(/[^a-zа-я0-9]+/g," ").trim();
  }

  function getFilteredRentals() {
    const f = state.rentalsFilter;
    const words = normalizeRentalText(f.query).split(" ").filter(Boolean);
    return DATA.rentals.filter((r) => {
      if (f.district !== "all" && r.district !== f.district) return false;
      if (f.bikeClass !== "all" && !r.classes?.includes(f.bikeClass) && !rentalTariffOptions(r, f.bikeClass).length) return false;
      if (f.maxBudget !== "all") {
        const price = Number(rentalPrice(r));
        if (!Number.isFinite(price) || price <= 0 || price > Number(f.maxBudget)) return false;
      }
      if (f.onlyGear && !r.hasGear) return false;
      if (f.onlyGuide && !r.hasGuide) return false;
      if (f.onlyFresh && !freshRental(r)) return false;
      if (!words.length && !state.searchQuery) return true;
      const fields = [
          r.name,
          r.district,
          r.address,
          r.description,
          r.liveTariffs ? r.liveTariffs.note : r.priceNote,
          ...rentalClassLabels(r),
          ...(r.liveTariffs ? r.liveTariffs.tariffs.map(t => t.label) : r.fleet || []),
          ...(r.bikes || []).map((b) => b && b.name),
          ...getRentalLinks(r).map((l) => `${l.label} ${l.url}`),
          r.freshUpdate ? r.freshUpdate.text : ""
        ];
      const search = normalizeRentalText(fields.join(" "));
      return words.every(word => search.includes(word)) && matchesQuery(fields, state.searchQuery);
    });
  }

  function getRentalNum(rental) {
    if (!rental) return 1;
    if (typeof rental.mapNum === "number") return rental.mapNum;
    const idx = DATA.rentals.findIndex((r) => r.id === rental.id);
    return idx >= 0 ? idx + 1 : 1;
  }

  const {renderRentalHeader,renderRentalAvatarHtml}=globalThis.EnduroRentalView({esc,uiIcon,getInitials});

  function buildYandexMapUrls(filteredRentals, focusedRental) {
    const withCoords = (filteredRentals || []).filter(
      (r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))
    );
    if(!focusedRental&&withCoords.length===1)focusedRental=withCoords[0];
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
      : "";
    return { widgetUrl, externalUrl };
  }

  function appendInBatches(list, steps) {
    if (!list || !steps?.length) return;
    list.setAttribute("aria-busy","true");
    const schedule=()=>{
      if (list.classList.contains("shop-category-blocks") && window.requestIdleCallback) {
        window.requestIdleCallback(more,{timeout:60});
      } else setTimeout(more,0);
    };
    const more=()=>{
      if (!list.isConnected) return;
      steps.shift()(list);
      if (steps.length) schedule();
      else list.removeAttribute("aria-busy");
    };
    schedule();
  }

  function mountRentalView(early) {
    const deferred = early && !state.selectedRentalId && !early.value &&
      window.matchMedia("(max-width: 820px)").matches ? [] : null;
    const html = renderRentalsView(deferred);
    const intro = early?.closest("[data-rental-intro]");
    const photo = intro?.querySelector("picture.rental-avatar-wrap");
    if (!photo) {
      viewRoot.innerHTML = html;
      appendInBatches(viewRoot.querySelector(".rentals-list"), deferred);
      return;
    }
    const next = document.createElement("template");
    next.innerHTML = html;
    const first = next.content.querySelector("[data-rental-card] > picture.rental-avatar-wrap");
    const image = photo.querySelector("img");
    if (first && first.dataset.lightboxSrc === photo.dataset.lightboxSrc &&
        first.dataset.lightboxCaption === photo.dataset.lightboxCaption &&
        image?.dataset.fallbackRentalAvatar === first.parentElement.dataset.rentalCard) {
      const card = first.parentElement;
      first.remove();
      // Сохраняем уже загруженную фотографию. Старые движки поддерживают prepend.
      viewRoot.append(next.content);
      if (card.moveBefore) card.moveBefore(photo, card.firstChild);
      else card.prepend(photo);
      intro.remove();
    } else {
      viewRoot.replaceChildren(next.content);
    }
    appendInBatches(viewRoot.querySelector(".rentals-list"), deferred);
  }

  function renderRentalsView(deferred) {
    const districts = Array.from(new Set(DATA.rentals.map((r) => r.district).filter(Boolean)));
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
    const selectedRental = filtered.find((r) => r.id === state.selectedRentalId) || null;
    const { externalUrl } = buildYandexMapUrls(filtered, focusedRental);

    return `
      ${renderRentalHeader(filtered.length, rentalFeedCaption(), f.query, state.rentalsMobileView, state.rentalsFiltersOpen, filterCount)}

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
            <option value="7000" ${f.maxBudget === "7000" ? "selected" : ""}>до 7 000 ₽</option>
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
            <span>Завоз за 7 дней</span>
          </label>
        </div>
      </div>

      ${f.bikeClass!=="all"&&f.maxBudget!=="all"?"<small>Показаны только базы с известным тарифом для выбранного класса.</small>":""}
      <div id="rentalResults">${renderRentalResults(filtered, selectedRental, externalUrl, deferred)}</div>
    `;
  }

  function renderRentalCard(r) {
    const isFav = state.favorites.rentals.includes(r.id);
    const isSelected = state.selectedRentalId === r.id;
    const links = isSelected ? getRentalLinks(r) : [];
    const bikes = Array.isArray(r.bikes) ? r.bikes : [];
    const reviewsCount = getRentalReviewsCount(r);
    const locText = [r.district, r.address].filter(Boolean).join(" · ");
    return `
      <article class="rental-card ${isSelected ? "is-highlighted is-selected" : ""}" data-rental-card="${esc(r.id)}" data-select-rental="${esc(r.id)}">
        ${renderRentalAvatarHtml(r, false)}
        <div class="rental-info">
          <div class="rental-title">
            <h2>${esc(r.name)}</h2>
            <div class="rental-price price-num">${esc(formatRentalMinPrice(r))}</div>
          </div>
          <div class="rental-meta">
            <div class="rental-loc">${uiIcon("pin")} ${esc(locText)}</div>
            ${ratingLabel(r.rating,r.reviewsCount)}
            <button class="rental-heart" aria-label="${isFav ? "Убрать из избранного" : "В избранное"}" aria-pressed="${isFav}" type="button" data-fav-rental="${esc(r.id)}">${uiIcon("heart")}</button>
          </div>
          <div class="rental-spec">
            ${bikes.length ? `
            <div class="bike-list-compact" aria-label="Мотоциклы парка">
              ${uiIcon("moto")}
              ${bikes.map((b, bIdx) => `<span class="bike-chip" data-bike-hover="1" data-rental-id="${esc(r.id)}" data-bike-idx="${bIdx}" tabindex="0">${esc(b.name)}${b.isNew ? "<sup>нов.</sup>" : ""}</span>`).join("")}
            </div>` : ""}
            <div class="rental-included">${esc(rentalInclusions(r))}</div>
          </div>
          ${!isSelected ? renderRentalTariffs(r, true) : ""}
          <div class="rental-actions">
            <button class="link-btn" type="button" data-focus-rental-map="${esc(r.id)}">${uiIcon("pin")} На карте</button>
            <button class="btn btn-primary" type="button" data-open-rental="${esc(r.id)}">Подробнее ${uiIcon("arrow")}</button>
          </div>
        </div>
        ${isSelected ? `
          <div class="rental-inline-details">
            ${r.liveTariffs ? renderRentalTariffs(r) : `<strong>${esc(r.priceNote || formatRentalMinPrice(r))}</strong>`}
            ${r.freshUpdate?.text ? `<div>${esc(r.freshUpdate.updatedAt || "О базе")} · ${esc(r.freshUpdate.text)}</div>` : ""}
            <div class="sources-row">${links.map(s => `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`).join("")}</div>
          </div>` : ""}
      </article>
    `;
  }

  function renderRentalResults(filtered, selectedRental, externalUrl, deferred) {
    const first = deferred ? 3 : filtered.length;
    if (deferred) {
      for (let i=first;i<filtered.length;i+=6) {
        deferred.push(list=>list.insertAdjacentHTML("beforeend",filtered.slice(i,i+6).map(renderRentalCard).join("")));
      }
    }
    return `
      ${
        filtered.length === 0
          ? renderEmptyState("Подходящих прокатов не найдено", "Измени запрос или сбрось фильтры.")
          : `
      <div class="rentals-split">
        <div class="rentals-list ${state.rentalsMobileView === "map" ? "mobile-hidden" : ""}">
          ${filtered.slice(0, first).map(renderRentalCard).join("")}
        </div>

        <aside class="map-panel ${state.rentalsMobileView === "list" ? "mobile-hidden" : ""}">
          <div class="map-caption">
            <div class="map-mode-tabs">
              <button class="btn btn-sm" type="button" data-focus-rental-map="all">Все базы (${filtered.length})</button>
            </div>
            ${externalUrl?`<a class="link-btn" href="${esc(externalUrl)}" target="_blank" rel="noopener noreferrer">Открыть в Яндекс.Картах ↗</a>`:"<small>Выбери базу для открытия в Яндекс.Картах</small>"}
          </div>
          <div id="yandexLeafletSlot"></div>
          ${
            selectedRental
              ? `
            <div class="map-selected-card">
              <div>
                <div style="font-weight:800; font-size:14px;"><span class="mono" style="color:var(--accent);">#${getRentalNum(selectedRental)}</span> ${esc(selectedRental.name)}</div>
                <div style="font-size:12px; color:var(--text-secondary); margin:2px 0;">${esc(selectedRental.district || selectedRental.address || "")} · <span class="price-num">${esc(formatRentalMinPrice(selectedRental))}</span></div>
                ${renderStars(selectedRental.rating, getRentalReviewsCount(selectedRental))}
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

  viewRoot.addEventListener("input", (event) => {
    if (event.target.id !== "rentalSearch") return;
    state.rentalsFilter.query = event.target.value;
    state.selectedRentalId = state.focusedRentalId = null;
    state.selectedFromMap = false;
    const filtered = getFilteredRentals();
    const count = filtered.length;
    const label = {one:"база",few:"базы",many:"баз"}[new Intl.PluralRules("ru").select(count)];
    viewRoot.querySelector(".rentals-total").innerHTML = uiIcon("layers")+" "+count+" "+label;
    const list = viewRoot.querySelector("[data-rentals-mobile=list]");
    const map = viewRoot.querySelector("[data-rentals-mobile=map]");
    list.textContent = "Список ("+count+")";
    map.disabled = !count;
    const mapActive = count>0 && state.rentalsMobileView==="map";
    list.setAttribute("aria-pressed", String(!mapActive));
    map.setAttribute("aria-pressed", String(mapActive));
    hideBikeTooltip();
    const {externalUrl} = buildYandexMapUrls(filtered, null);
    viewRoot.querySelector("#rentalResults").innerHTML = renderRentalResults(filtered,null,externalUrl);
    syncYandexLeafletMap(filtered,{fitAll:true});
  });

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
    const isFullBleedPhoto = Boolean(photoUrl && /(hengjian-z300|voge-300-rally)/i.test(photoUrl));
    const previewClass = photoUrl ? (isFullBleedPhoto ? "bike-tooltip-svg is-cover" : "bike-tooltip-svg is-photo") : "bike-tooltip-svg";
    bikeTooltip.innerHTML = `
      <div class="${previewClass}">
        ${
          photoUrl
            ? `<img class="bike-tooltip-photo" src="${esc(photoUrl)}" alt="${esc(bike.name)}" data-fallback-bike-rental="${esc(rId)}" data-fallback-bike-idx="${bIdx}">`
            : renderBikePreviewSvg(bike)
        }
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <strong style="font-size:13.5px;">${esc(bike.name)}</strong>
        <span class="price-num" style="font-size:12px; color:var(--accent); font-weight:700;">${rental.liveTariffs ? "Цена модели по запросу" : esc(bike.price)}</span>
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
    return summarizeShopProduct(product, variantLabel).price;
  }

  let wishAnchor=null;
  function closeWishlistPopover() {
    if(wishAnchor){
      document.documentElement.classList.remove("wish-locked");
      const {trigger,x,y}=wishAnchor;
      wishAnchor=null;
      if(trigger.isConnected)trigger.focus({preventScroll:true});
      window.scrollTo({left:x,top:y,behavior:"instant"});
    }
    state.openShopAlertKey = null;
    if (wishlistPopoverRoot) {
      wishlistPopoverRoot.classList.add("hidden");
      wishlistPopoverRoot.innerHTML = "";
    }
  }

  function openWishlistPopover(triggerEl, product, variantLabel, alertKey, bestInStockPrice) {
    if (!wishlistPopoverRoot || !triggerEl || !product) return;
    if(wishAnchor)closeWishlistPopover();
    wishAnchor={trigger:triggerEl,x:window.scrollX,y:window.scrollY};
    document.documentElement.classList.add("wish-locked");
    state.openShopAlertKey = alertKey;
    const hasBasePrice = Number.isFinite(bestInStockPrice) && bestInStockPrice > 0;
    const existing = state.wishlist.find((entry) => entry.productId === product.id && entry.variantLabel === variantLabel);
    const suggestedPrice = existing?.mode === "below" && existing.targetPrice ? existing.targetPrice : hasBasePrice
      ? Math.max(1, Math.floor(bestInStockPrice * 90 / 100)) : "";
    const presetPcts = hasBasePrice ? [5, 10, 15, 20] : [];
    const presetsHtml = presetPcts.length
      ? `<div class="price-presets">${presetPcts
          .map((pct) => {
            const val = Math.max(1, Math.floor(bestInStockPrice * (100 - pct) / 100));
            return `<button type="button" class="price-preset-btn ${val === suggestedPrice ? "is-active" : ""}" data-price-preset="${val}">−${pct}%</button>`;
          })
          .join("")}</div>`
      : "";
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
          <div class="price-field-head">
            <label for="inlineAlertPrice">Порог цены</label>
            ${hasBasePrice ? `<span class="price-field-now">Сейчас ${formatPrice(bestInStockPrice)}</span>` : ""}
          </div>
          <div class="price-stepper">
            <button type="button" class="price-stepper-btn" data-price-step="-500" aria-label="Уменьшить на 500 ₽">−</button>
            <input id="inlineAlertPrice" type="number" min="1" step="1" ${state.alertDraftMode==="below"?"required":"disabled"} value="${suggestedPrice}">
            <span class="price-stepper-unit">₽</span>
            <button type="button" class="price-stepper-btn" data-price-step="500" aria-label="Увеличить на 500 ₽">+</button>
          </div>
          ${presetsHtml}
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
    wishlistPopoverRoot.setAttribute("role","dialog");
    wishlistPopoverRoot.setAttribute("aria-label","Уведомления о товаре");
    wishlistPopoverRoot.querySelector("[data-close-alert-menu]").focus({preventScroll:true});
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
            const variant = product?.variants.find((v) => v.label === w.variantLabel);
            const quote = shopVariantAvailability(variant);
            return `
            <article class="wishlist-card">
              <div style="display:flex; gap:12px; align-items:center;">
                <div class="wishlist-thumb-frame">${product ? renderProductPhotoHtml(product, 0, "side", variant) : ""}</div>
                <div style="min-width:0; flex:1;">
                  <div style="font-weight:800; font-size:15px;">${esc(w.productName)}</div>
                  <div style="font-size:12px; color:var(--text-secondary);">Размер / версия: <strong class="mono">${esc(w.variantLabel)}</strong></div>
                  <div style="margin-top:4px; display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="pill ${quote.stock === true ? "pill-ok" : quote.stock === false ? "pill-bad" : "pill-neutral"}">${quote.offers.length ? shopStockLabel(quote.stock,quote.offers) : "Нет предложений"}</span>
                    ${quote.lowest !== null ? `<span class="price-num">от ${formatPrice(quote.lowest)}</span>` : ""}
                    <span class="pill pill-accent">${esc(modeNames[w.mode] || "Оповещение")}${w.mode === "below" && w.targetPrice ? `: до ${formatPrice(w.targetPrice)}` : ""}</span>
                  </div>
                </div>
              </div>

              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding-top:8px; border-top:1px solid var(--border-subtle);">
                <div class="seg-control" role="radiogroup" aria-label="Условие оповещения">
                  <button type="button" class="seg-btn ${w.mode === "discount" ? "is-active" : ""}" data-wl-mode-btn="1" data-wl-mode-id="${esc(w.id)}" data-wl-mode="discount" role="radio" aria-checked="${w.mode === "discount" ? "true" : "false"}">Скидка</button>
                  <button type="button" class="seg-btn ${w.mode === "below" ? "is-active" : ""}" data-wl-mode-btn="1" data-wl-mode-id="${esc(w.id)}" data-wl-mode="below" role="radio" aria-checked="${w.mode === "below" ? "true" : "false"}">Порог цены</button>
                  <button type="button" class="seg-btn ${w.mode === "instock" ? "is-active" : ""}" data-wl-mode-btn="1" data-wl-mode-id="${esc(w.id)}" data-wl-mode="instock" role="radio" aria-checked="${w.mode === "instock" ? "true" : "false"}">В наличии</button>
                </div>
                <div style="display:flex; gap:6px;">
                  <button class="btn btn-sm" type="button" data-open-shop-product="${esc(w.productId)}" data-variant-label="${esc(w.variantLabel)}">К товару</button>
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

  function loadShopsCatalogView() {
    try {
      return localStorage.getItem("enduro.shops.catalogView") === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  }

  function renderShopSource(url, label) {
    if (!url) return "";
    try {
      const target = new URL(url);
      if (target.protocol === "https:" || target.protocol === "http:") {
        return `<a href="${esc(target.href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      }
    } catch {
      // Invalid source links are omitted.
    }
    return "";
  }

  const {isGroupedShopVariant, shopFieldAttempt, shopFieldIsConfirmed, shopVariantAvailability, shopHttpsUrl, shopSellerLinkLabel, shopStockLabel, summarizeShopProduct} = globalThis.EnduroMarket;

  function shopProductDetails(product) {
    const original = product.details || {};
    const verified = window.ENDURO_SHOP_VERIFIED_DETAILS?.getProduct(product);
    return verified ? {
      ...original,
      description: verified.description || original.description,
      specifications: verified.specs?.length ? verified.specs : original.specifications,
      descriptionUrl: (verified.description && verified.source?.url) || original.descriptionUrl || original.sourceUrl,
      specificationsUrl: (verified.specs?.length && verified.source?.url) || original.specificationsUrl || original.sourceUrl,
      sizeChart: verified.sizeChart || original.sizeChart
    } : original;
  }

  function renderShopProductDetails(details) {
    const { description, specifications = [], sourceUrl, descriptionUrl = sourceUrl,
      specificationsUrl = sourceUrl } = details;
    const sharedSource = description && specifications.length && descriptionUrl === specificationsUrl;
    return `
      <section class="shop-product-facts" aria-label="Информация о товаре">
        ${description ? `<h3>Описание</h3><p>${esc(description)}</p>` : ""}
        ${specifications.length ? `
          <h3>Характеристики</h3>
          <dl>${specifications.map(({ label, value }) =>
            `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` : ""}
        ${sharedSource ? renderShopSource(descriptionUrl, "Источник описания и характеристик") : `
          ${description ? renderShopSource(descriptionUrl, "Источник описания") : ""}
          ${specifications.length ? renderShopSource(specificationsUrl, "Источник характеристик") : ""}`}
        ${!description && !specifications.length ? "<p>Описание и характеристики пока не подтверждены.</p>" : ""}
      </section>`;
  }

  function renderShopSizeChart(chart) {
    const source = shopHttpsUrl(chart?.sourceUrl);
    const columns = Array.isArray(chart?.columns) ? chart.columns : [];
    const rows = Array.isArray(chart?.rows) ? chart.rows.filter((row) =>
      Array.isArray(row) && row.length === columns.length) : [];
    if (!source || columns.length < 2 || !rows.length) {
      return '<p class="shop-variant-hint">Нет подтверждённой таблицы размеров для этой модели. Уточните мерки у продавца.</p>';
    }
    return `
      <details class="shop-size-guide">
        <summary>Таблица размеров</summary>
        <div class="shop-size-guide-body">
          ${chart.note ? `<p>${esc(chart.note)}</p>` : ""}
          <div class="table-wrap shop-size-scroll" role="region" tabindex="0" aria-label="Таблица размеров">
            <table class="shop-size-table" aria-label="Размерная сетка">
              <thead><tr>${columns.map((heading) => `<th scope="col">${esc(heading)}</th>`).join("")}</tr></thead>
              <tbody>${rows.map((row) => `<tr>${row.map((cell, index) => index
                ? `<td>${esc(cell)}</td>` : `<th scope="row">${esc(cell)}</th>`).join("")}</tr>`).join("")}</tbody>
            </table>
          </div>
          ${renderShopSource(source, chart.sourceLabel ? esc(chart.sourceLabel) : "Источник таблицы размеров")}
        </div>
      </details>`;
  }

  function renderShopCatalogSidebar(categories, products) {
    const filter = state.shopsFilter;
    const collator = new Intl.Collator("ru", {numeric:true});
    const options = {
      brand: products.map((product) => product.brand),
      size: products.flatMap((product) => product.variants.map((variant) => variant.label))
    };
    return `
      <aside id="shop-catalog-sidebar" class="shop-catalog-sidebar${state.shopsFiltersOpen ? " is-open" : ""}">
        <nav aria-label="Категории каталога">
          <h2>Категории</h2>
          ${categories.map((category) => `
            <button type="button" data-shop-cat="${esc(category.id)}" aria-pressed="${filter.category === category.id}">
              ${esc(category.label)}
            </button>`).join("")}
        </nav>
        <form class="shop-catalog-filters" data-shop-filter-form>
          ${[["brand", "Бренд", "Все бренды"], ["size", "Размер / версия", "Все варианты"]].map(([name, label, placeholder]) => `
            <label>${label}
              <select name="${name}">
                <option value="">${placeholder}</option>
                ${[...new Set(options[name].filter(Boolean))].sort(collator.compare)
                  .map((value) => `<option value="${esc(value)}" ${filter[name] === value ? "selected" : ""}>${esc(value)}</option>`).join("")}
              </select>
            </label>`).join("")}
          <label>Цена до, ₽<input type="number" min="1" step="1" inputmode="numeric" name="maxPrice" value="${esc(filter.maxPrice)}"></label>
          <button type="submit" class="btn btn-sm">Применить</button>
          ${filter.brand || filter.size || filter.maxPrice || filter.query
            ? '<button type="button" class="link-btn" data-shop-reset>Сбросить фильтры</button>' : ""}
        </form>
      </aside>`;
  }

  function renderShopCatalogToolbar() {
    const filter = state.shopsFilter;
    return `
      <div class="shop-catalog-toolbar">
        <form class="shop-catalog-search" role="search" aria-label="Поиск товаров" data-shop-search-form>
          <input name="query" type="search" aria-label="Поиск по каталогу" placeholder="Поиск по каталогу" value="${esc(filter.query)}">
          <button type="submit" class="btn btn-sm">Найти</button>
        </form>
        <select aria-label="Сортировка в категории" data-shop-sort>
          ${[["default", "По умолчанию"], ["price-asc", "Сначала дешевле"], ["price-desc", "Сначала дороже"]]
            .map(([value, label]) => `<option value="${value}" ${filter.sort === value ? "selected" : ""}>${label}</option>`).join("")}
        </select>
        <div class="shop-view-switch" role="group" aria-label="Вид каталога">
          ${[["grid", "Плитка"], ["list", "Список"]].map(([value, label]) => `
            <button class="chip${state.shopsCatalogView === value ? " is-active" : ""}" type="button" data-shop-view="${value}"
              aria-pressed="${state.shopsCatalogView === value}">${label}</button>`).join("")}
        </div>
      </div>`;
  }

  function renderShopSubcategories(subcategories, products, active) {
    const items = [{ id: "all", label: "Все подразделы", count: products.length }, ...subcategories.map((item) => ({
      ...item, count: products.filter((product) => product.subcategory === item.id).length
    }))];
    return `
      <div class="subcat-chips-row shop-subcat-chips" role="group" aria-label="Подразделы категории">
        ${items.map(({ id, label, count }) => `
          <button class="subcat-chip${id === active ? " is-active" : ""}" type="button" data-shop-subcat="${esc(id)}" aria-pressed="${id === active}">
            ${esc(label)} <span class="subcat-chip-count">(${count})</span>
          </button>`).join("")}
      </div>`;
  }

  function setShopSubcategory(value) {
    Object.assign(state.shopsFilter, { subcategory: value || "all", brand: "", size: "", variantIdx: 0, galleryIdx: 0 });
    state.shopVisibleCounts.clear();
    state.openShopAlertKey = null;
    renderActiveView();
  }

  function renderShopCatalogCard(product, size) {
    const summary = summarizeShopProduct(product, size);
    const {offers, price, variant, stock} = summary;
    const sellers = [...new Set(offers.map(({offer}) => offer.store).filter(Boolean))];
    const isFav = state.favorites.shops.includes(product.id);
    const inWishlist = state.wishlist.some((entry) => entry.productId === product.id && entry.variantLabel === variant?.label);
    const id = esc(product.id);
    const variantIndex = Math.max(0, product.variants.indexOf(variant));
    const favLabel = isFav ? "Убрать из избранного" : "В избранное";
    const wishLabel = inWishlist ? "Настроить уведомление" : "В желаемое";
    return `
      <article class="shop-item-card" data-shop-card="${id}" data-variant-idx="${variantIndex}" data-price="${price ?? ""}">
        <div class="shop-photo-frame">${renderProductPhotoHtml(product, 0, "side", variant)}</div>
        <div class="shop-card-name">
          <span>${esc(getSubcategoryLabel(product.category, product.subcategory) || product.brand)}</span>
          <h3>${esc(product.name)}</h3>
          ${product.colorUnconfirmed ? '<small>Цвет на фото не подтверждён</small>' : ""}
          ${club.fitLabel(product)}
          ${renderStars(product.rating, product.reviewsCount)}
        </div>
        <div class="shop-card-price">
          <strong class="price-num">${shopSummaryLabel(summary)}</strong>
          ${price === null && stock === true ? '<small>В наличии</small>' : ""}
        </div>
        <span class="shop-card-store">${sellers.length === 1 ? esc(sellers[0]) : sellers.length ? `Магазинов: ${sellers.length}` : ""}</span>
        <div class="shop-card-actions">
          <button class="btn btn-primary btn-sm" type="button" data-select-product="${id}" data-variant-idx="${variantIndex}">Смотреть цены</button>
          <div class="shop-card-shortcuts">
            <button class="fav-btn ${isFav ? "is-fav" : ""}" type="button" data-fav-shop="${id}" aria-pressed="${isFav}" aria-label="${favLabel}" title="${favLabel}">${iconHeart(isFav)}</button>
            ${variant?.offers.length && !isGroupedShopVariant(variant) ? `<button class="fav-btn bell-btn ${inWishlist ? "has-alert" : ""}" type="button" data-open-alert-menu="card:${id}" data-alert-product="${id}" data-alert-variant="${esc(variant.label)}" data-alert-best="${price ?? ""}" aria-label="${wishLabel}" title="${wishLabel}">${iconBell()}</button>` : ""}
          </div>
        </div>
      </article>`;
  }

  function shopSummaryLabel({price, stock, offers}) {
    if (price !== null) return "от " + formatPrice(price);
    if (!offers.length) return "Нет предложений";
    return stock === true ? "Цена не подтверждена" : shopStockLabel(stock,offers);
  }

  function defaultVariantIndex(id) {
    const product = DATA.products.find((p) => p.id === id);
    return Math.max(0, product?.variants.indexOf(summarizeShopProduct(product).variant) ?? 0);
  }

  function shopProductHash(id, variantIdx, label) {
    const variants = DATA.products.find((p) => p.id === id)?.variants || [];
    const variant = label ? variants.find((v) => v.label === label) : variants[variantIdx];
    const query = variant?.sku ? "sku=" + encodeURIComponent(variant.sku)
      : variant?.label || label ? "variant=" + encodeURIComponent(variant?.label || label) : "";
    return `#/shops/item/${encodeURIComponent(id)}${query ? "?" + query : ""}`;
  }

  function confirmationText(offer, field) {
    const checked = Date.parse(offer[field + "CheckedAt"]);
    const failed = offer.pageError===404 || offer.pageError===410 || shopFieldAttempt(offer, field) > checked;
    if (!Number.isFinite(checked)) return "нет подтверждения";
    return shopMonitorDate.format(new Date(checked)) + " МСК" + (failed ? " · не удалось перепроверить" : shopFieldIsConfirmed(offer,field,Date.now())?"":" · устарело");
  }

  function renderShopsView(deferred) {
    if(!verifiedCatalog&&!catalogFailed)return renderEmptyState("Загружаем каталог","");
    if(!verifiedCatalog)return renderEmptyState("Каталог не загрузился","Избранное и желаемое сохранены.")+
      '<button class="btn" type="button" data-retry-catalog>Загрузить заново</button>';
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

    const filter = state.shopsFilter;
    const subcategoryProducts = categoryProducts.filter((product) => activeSubcat === "all" || product.subcategory === activeSubcat);
    const filteredProducts = subcategoryProducts.filter((product) => {
      if (!club.bikeMatch(product)) return false;
      if (filter.brand && product.brand !== filter.brand) return false;
      if (filter.size && !product.variants.some((variant) => variant.label === filter.size)) return false;
      if (filter.maxPrice) {
        const price = getProductMinInStock(product, filter.size);
        if (price === null || price > Number(filter.maxPrice)) return false;
      }
      return !filter.query || matchesQuery([product.name, product.brand, product.categoryLabel, getSubcategoryLabel(product.category, product.subcategory)], filter.query);
    });

    const activeProduct = state.shopsSelectedId
      ? DATA.products.find((p) => p.id === state.shopsSelectedId) || null
      : null;

    let detailHtml = "";
    if (activeProduct) {
      const safeVariantIdx = Math.min(state.shopsFilter.variantIdx, Math.max(0, activeProduct.variants.length - 1));
      const activeVariant = activeProduct.variants[safeVariantIdx] || activeProduct.variants[0];
      const imgs = variantPhotos(activeProduct, activeVariant);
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

      const details = shopProductDetails(activeProduct);
      const now = Date.now();
      const quote = shopVariantAvailability(activeVariant, now);
      const selectedOffer = quote.selected;
      function variantCaption(variant, availability) {
        const offer = availability.offers[0]?.offer;
        if (!availability.grouped || availability.offers.length !== 1 ||
            !["Motorrika", "Байк Ленд", "MotoStyle", "Ride100MX", "Мотолюберцы"].includes(offer?.store)) return variant.label;
        if (offer.store === "Мотолюберцы") return "По описанию — " + variant.label;
        const sizes = offer.availableSizes;
        return offer.inStock === true && shopFieldIsConfirmed(offer, "stock", now) &&
          Array.isArray(sizes) && sizes.length && sizes.every(size => typeof size === "string" && /^[0-9XSLMY./]{1,12}$/.test(size))
          ? "На выбор у продавца — " + sizes.join(", ") : "Размеры уточнить у продавца";
      }
      const activeCaption = activeVariant ? variantCaption(activeVariant, quote) : "";
      const selectedPrice = selectedOffer?.priceConfirmed ? selectedOffer.price : null;
      const range = selectedOffer?.offer.variantPriceRange;
      const showRange = selectedPrice === null && selectedOffer?.stock === true &&
        selectedOffer.offer.stockCheckedAt === selectedOffer.offer.lastAttemptedAt &&
        Array.isArray(range) && range.length === 2 && range.every(Number.isFinite) &&
        range[0] > 0 && range[0] < range[1] && range[1] < 100000000;
      const canBuy = !state.shopsFilter.missingVariant && selectedOffer?.stock === true && selectedPrice !== null;
      const showBest = canBuy && quote.comparableStores >= 2 && selectedPrice === quote.lowest;
      const groupStatus = offer => {
        if (!quote.grouped || !shopFieldIsConfirmed(offer, "stock", now)) return "";
        return offer.inStock === false ? "Модели нет в наличии" : "Наличие по размерам уточнить";
      };
      const stockLabel = !quote.offers.length ? "Нет предложений" :
        (selectedOffer && groupStatus(selectedOffer.offer)) || shopStockLabel(quote.stock,quote.offers);
      const stockClass = quote.stock === true ? "pill-ok" : quote.stock === false ? "pill-bad" : "pill-neutral";
      const inWishlist = state.wishlist.some((w) => w.productId === activeProduct.id && w.variantLabel === activeVariant?.label);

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
              ${activeProduct.colorUnconfirmed ? '<p class="form-hint">Цвет на фото может отличаться. Уточните расцветку у продавца.</p>' : ""}
              <div class="shop-gallery-stage ${hasPhotos ? "is-photo" : ""}">
                ${
                  curPhotoSrc
                    ? `<img class="shop-gallery-photo" src="${esc(curPhotoSrc)}" alt="${esc(activeProduct.name)}" loading="lazy" decoding="async" data-fallback-product="${esc(activeProduct.id)}" data-fallback-view="${esc(curGalleryItem.view)}" data-lightbox-src="${esc(curPhotoSrc)}" data-lightbox-caption="${esc(activeProduct.name)}">`
                    : renderProductPhotoHtml(activeProduct, curGalleryItem.photoIdx, curGalleryItem.view, activeVariant)
                }
              </div>
              ${
                galleryItems.length > 1
                  ? `<div class="shop-gallery-thumbs-row">
                ${galleryItems
                  .map(
                    (g, gIdx) => `
                  <button class="shop-thumb-square ${gIdx === safeGalleryIdx ? "is-active" : ""}" type="button" data-shop-gallery="${gIdx}" aria-label="${esc(activeProduct.name)} — фото ${gIdx + 1}">
                    ${renderProductPhotoHtml(activeProduct, g.photoIdx, g.view, activeVariant)}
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
                ${renderStars(activeProduct.rating, activeProduct.reviewsCount)}
              </div>

              <h2 class="shop-info-title">${esc(activeProduct.name)}</h2>

              ${state.shopsFilter.missingVariant ? '<p class="shop-variant-hint">Вариант из ссылки больше не найден. Выберите доступный вариант ниже.</p>' : ""}
              ${activeVariant ? `
                <div class="shop-variant-picker">
                  <div class="shop-variant-heading" id="shopVariantTitle">Размер и цвет / версия</div>
                  <div class="shop-variant-list" role="group" aria-labelledby="shopVariantTitle">
                    ${activeProduct.variants.map((v, idx) => {
                      const availability = idx === safeVariantIdx ? quote : shopVariantAvailability(v, now);
                      return `
                      <button class="chip shop-variant-chip ${idx === safeVariantIdx ? "is-active" : ""}" type="button"
                        data-select-variant="${idx}" aria-pressed="${idx === safeVariantIdx}" ${idx === safeVariantIdx ? 'aria-describedby="shopQuoteStatus"' : ""}>
                        <span>${esc(variantCaption(v, availability))}</span>
                        <small>${availability.grouped ? "Размеры уточнить" : !availability.offers.length ? "Нет предложений" : shopStockLabel(availability.stock,availability.offers)}</small>
                      </button>`;
                    }).join("")}
                  </div>
                  ${activeProduct.category === "equip" || details.sizeChart ? renderShopSizeChart(details.sizeChart) : ""}
                </div>` : ""}

              <div class="shop-price-box">
                <div id="shopQuoteStatus" class="shop-quote-status">
                  ${activeVariant ? `<div class="shop-quote-variant">${esc(activeCaption)}</div>` : ""}
                  <div class="shop-best-price-row">
                    <span class="shop-best-price-val price-num">${selectedPrice !== null ? formatPrice(selectedPrice) :
                      quote.offers.length ? "Цена не подтверждена" : "Нет подтверждённых предложений"}</span>
                    ${selectedOffer ? `<span class="pill ${stockClass}">${stockLabel}</span>` : ""}
                  </div>
                  ${selectedOffer ? `<div class="shop-quote-seller">
                    ${showBest ? "Лучшая подтверждённая цена · " : ""}${esc(selectedOffer.offer.store)}
                  </div>` : ""}
                  ${activeVariant?.label === "Как на странице магазина" && quote.stock === true ?
                    `<p class="shop-variant-hint">${Array.isArray(selectedOffer?.offer.availableSizes) && selectedOffer.stock === true && selectedOffer.offer.availableSizes.length
                      ? "Размеры в наличии у продавца — " + esc(selectedOffer.offer.availableSizes.join(", "))
                      : "Есть в наличии у продавца. Конкретный размер и цвет уточни в магазине."}</p>` : ""}
                  ${selectedOffer && (quote.grouped || quote.stock === null || selectedPrice === null) ? `
                    <p class="shop-variant-hint">${quote.grouped ? "Продавец указал несколько размеров одним предложением. Цена и наличие отдельного размера не подтверждены." :
                      showRange ? `Цены вариантов — от ${formatPrice(range[0])} до ${formatPrice(range[1])}. Выбери версию у продавца.` :
                      selectedPrice === null && selectedOffer.price !== null ? `Последняя замеченная цена: ${formatPrice(selectedOffer.price)}. Уточните текущие условия в магазине.` :
                      "Уточните текущие условия в магазине."}</p>` : ""}
                </div>
                ${selectedOffer?.url && !selectedOffer.pageMissing && quote.stock !== false ? `
                  <a class="btn ${canBuy ? "btn-primary" : ""} shop-main-cta" href="${esc(selectedOffer.url)}" target="_blank" rel="noopener noreferrer">
                    ${shopSellerLinkLabel(activeProduct, activeVariant, selectedOffer.url, canBuy)} · ${esc(selectedOffer.offer.store)} ↗
                  </a>` : ""}
              </div>

              <div class="shop-actions-row">
                <button class="fav-btn ${state.favorites.shops.includes(activeProduct.id) ? "is-fav" : ""}" type="button" data-fav-shop="${esc(activeProduct.id)}" aria-pressed="${state.favorites.shops.includes(activeProduct.id)}">
                  ${state.favorites.shops.includes(activeProduct.id) ? "★ В избранном" : "☆ В избранное"}
                </button>
                ${activeVariant && quote.offers.length && !quote.grouped ? `
                  <div class="shop-alert-wrap">
                    <button class="fav-btn bell-btn ${inWishlist ? "has-alert" : ""}" type="button"
                      data-open-alert-menu="detail:${esc(activeProduct.id)}" data-alert-product="${esc(activeProduct.id)}"
                      data-alert-variant="${esc(activeVariant.label)}" data-alert-best="${canBuy ? selectedPrice : ""}"
                      ${quote.stock === false ? 'data-alert-mode="instock"' : ""}>
                      ${iconBell()}
                      <span>${inWishlist ? "Настроить уведомление" : quote.stock === false ? "Сообщить о наличии" : "В желаемое"}</span>
                    </button>
                  </div>` : ""}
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

          <section class="shop-offers" aria-label="Предложения для выбранного варианта">
            <h3>Предложения магазинов${activeVariant ? ` · ${esc(activeCaption)}` : ""}</h3>
            ${!quote.offers.length ? "<p>Для этого варианта пока нет предложений.</p>" : `
              <ul class="shop-offers-list">
                ${quote.offers.map(({offer, stock, price, priceConfirmed, url, pageMissing}) => `
                  <li class="shop-offer-card">
                    <div class="shop-offer-store">
                      <strong>${esc(offer.store)}</strong>
                      ${pageMissing ? `<small>При проверке магазин не нашёл страницу товара (HTTP ${offer.pageError}).</small>` : ""}
                      <small>Цена · ${confirmationText(offer,"price")}</small>
                      <small>Наличие · ${confirmationText(offer,"stock")}</small>
                    </div>
                    <span class="pill ${stock === true ? "pill-ok" : stock === false ? "pill-bad" : "pill-neutral"}">${groupStatus(offer) || shopStockLabel(stock,[{offer}])}</span>
                    <div class="shop-offer-price">
                      ${priceConfirmed ? `<strong>${formatPrice(price)}</strong>` : `<span>Цена не подтверждена</span>
                        ${price !== null && !quote.grouped ? `<small>Ранее: ${formatPrice(price)}</small>` : ""}`}
                    </div>
                    ${url && (pageMissing || url!==selectedOffer?.url || quote.stock===false) ? `<a class="btn btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">
                      ${pageMissing ? "Проверить ссылку ещё раз" : shopSellerLinkLabel(activeProduct, activeVariant, url, stock === true && priceConfirmed)} ↗</a>` : ""}
                  </li>`).join("")}
              </ul>`}
          </section>

          ${club.fitLabel(activeProduct,true)}
          ${activeVariant ? club.history(activeVariant) : ""}
          ${renderShopProductDetails(details)}

          <div class="modal-section">
            <h3>Отзывы покупателей (${activeProduct.reviews.length})</h3>
            ${partialReviews(activeProduct)}
            ${
              activeProduct.reviews.length === 0
                ? `<p style="color:var(--text-muted); font-size:13px; margin:0 0 10px;">${activeProduct.reviewsCount?"":"Отзывов пока нет — поделитесь опытом использования."}</p>`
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
                          ${renderReportBtn(reviewKey("products",activeProduct.id,rv),rv.author)}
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
                  ${renderStarRatingField({
                    id: "shopReviewRating",
                    value: state.shopReviewDrafts.get(activeProduct.id)?.rating,
                    labels: {
                      5: "5 — Отлично",
                      4: "4 — Хорошо",
                      3: "3 — Нормально",
                      2: "2 — Слабо",
                      1: "1 — Плохо"
                    }
                  })}
                </div>
                <div class="field">
                  <label for="shopReviewText">Описание отзыва (необязательно)</label>
                  <input id="shopReviewText" type="text" value="${esc(state.shopReviewDrafts.get(activeProduct.id)?.text || "")}" placeholder="Как по размеру и защите? (необязательно)">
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

    const listMode = state.shopsCatalogView === "list";
    let firstSection = true;
    const catSectionsHtml = activeProduct || state.shopsMode === "wishlist" ? "" : (DATA.shopCategories || [])
      .map((category) => {
        let items = filteredProducts.filter((product) => product.category === category.id);
        if (!items.length) return "";
        if (filter.sort !== "default") {
          items = items.map((product) => ({ product, price: getProductMinInStock(product, filter.size) }))
            .sort((a, b) => {
              if (a.price === null) return b.price === null ? 0 : 1;
              if (b.price === null) return -1;
              return filter.sort === "price-asc" ? a.price - b.price : b.price - a.price;
            }).map(({ product }) => product);
        }
        const limit = state.shopVisibleCounts.get(`${category.id}:${activeSubcat}`) || SHOP_PAGE_SIZE;
        const visible = items.slice(0,limit);
        const batch = deferred ? 8 : limit;
        const row = i => visible.slice(i,i+batch).map(product=>renderShopCatalogCard(product,filter.size)).join("");
        const renderSection = () => `
          <section class="shop-cat-section" data-shop-section="${esc(category.id)}">
            <div class="shop-cat-head">
              <h2>${esc(category.label)}</h2>
              <span>Товаров: ${items.length}</span>
            </div>
            ${listMode ? '<div class="shop-list-head" aria-hidden="true"><span></span><span>Товар</span><span>Цена</span><span>Магазин</span><span>Действия</span></div>' : ""}
            <div class="${listMode ? "shop-cat-list" : "shop-cat-grid"}">
              ${row(0)}
            </div>
            ${items.length > limit ? `<button class="btn btn-sm shop-more-btn" type="button" data-shop-show-more="${esc(category.id)}">Показать ещё ${Math.min(SHOP_PAGE_SIZE, items.length - limit)}</button>` : ""}
          </section>`;
        const initial = !deferred || firstSection;
        if (!initial) deferred.push(list=>list.insertAdjacentHTML("beforeend",renderSection()));
        for (let i=batch;i<visible.length;i+=batch) {
          deferred.push(list=>{
            const cards=list.lastElementChild.querySelector(".shop-cat-list,.shop-cat-grid");
            cards.insertAdjacentHTML("beforeend",row(i));
          });
        }
        firstSection = false;
        return initial ? renderSection() : "";
      })
      .join("");

    return `
      <div class="section-head">
        <div>
          <h1>Мотомагазины</h1>
          <p class="section-sub">${esc(globalThis.EnduroMarket.catalogCaption(verifiedCatalog))}</p>
        </div>
        <div class="chips-row" style="margin-bottom:0;">
          <button class="chip ${state.shopsMode === "catalog" ? "is-active" : ""}" type="button" data-shop-mode="catalog">Каталог (${shopCatalogProducts.length})</button>
          <button class="chip ${state.shopsMode === "wishlist" ? "is-active" : ""}" type="button" data-shop-mode="wishlist">Список желаемого (${state.wishlist.length})</button>
        </div>
      </div>

      ${state.shopsMode === "wishlist" ? renderShopsWishlistSubView() : activeProduct ? detailHtml : `
        ${club.garage()}
        <div class="shop-catalog-layout">
          <button class="btn shop-mobile-filters" type="button" data-shop-toggle-filters
            aria-expanded="${state.shopsFiltersOpen}" aria-controls="shop-catalog-sidebar">Категории и фильтры</button>
          ${renderShopCatalogSidebar(categories, subcategoryProducts)}
          <div class="shop-catalog-main">
            ${renderShopCatalogToolbar()}
            ${subcats.length ? renderShopSubcategories(subcats, categoryProducts, activeSubcat) : ""}
            ${catSectionsHtml ? `<div class="shop-category-blocks">${catSectionsHtml}</div>` : `
              <div class="empty-state">
                <h3>Товары не найдены</h3>
                <p>Попробуй изменить поиск или выбрать другую категорию.</p>
                <button class="btn btn-primary" type="button" data-shop-reset>Сбросить фильтры</button>
              </div>`}
          </div>
        </div>`}
    `;
  }

  // View 5: Events & Channels (Inline Event Details Expansion)
  function eventCalendar(events, today, month, day, expandedId) {
    const ordered = events.slice().sort((a,b) => a.startDate.localeCompare(b.startDate));
    const onDay = (ev, date) => ev.startDate <= date && (ev.endDate || ev.startDate) >= date;
    const target = ordered.find(ev => ev.id === expandedId);
    const nearest = ordered.find(ev => (ev.endDate || ev.startDate) >= today);
    const initial = target?.startDate || (nearest && !onDay(nearest, today) ? nearest.startDate : today);
    const current = month || (day || initial).slice(0, 7);
    const [year, number] = current.split("-").map(Number);
    const iso = (offset, d) => new Date(Date.UTC(year, number - 1 + offset, d)).toISOString().slice(0, 10);
    const start = iso(0, 1);
    const end = iso(1, 0);
    const offset = (new Date(start).getUTCDay() + 6) % 7;
    const days = Array.from({ length: Number(end.slice(-2)) }, (_, i) => {
      const date = iso(0, i + 1);
      return { date, events: ordered.filter(ev => onDay(ev, date)) };
    });
    const first = days.find(d => d.events.length);
    const selected = days.find(d => d.date === day) || days.find(d => d.date === initial) || first || days[0];
    return { current, offset, days, selected, prev: iso(-1, 1).slice(0, 7), next: iso(1, 1).slice(0, 7),
      jump: ordered.find(ev => ev.startDate > selected.date&&ev.startDate>=today)?.startDate || null };
  }

  function calendarPlace(ev) {
    return ev.city || (ev.location || ev.title || "Место уточняется").split(/[,()]/)[0].trim();
  }

  function eventRegion(ev) {
    if (ev.type === "Турнир Мир") return "За рубежом";
    if (ev.isMskMo || ev.type?.endsWith(" МО") || /^(Москва|Московская область|МО)$/i.test(ev.region?.trim() || "")) return "Москва и МО";
    const region = (ev.region || "").trim().replace(/^Респ\.\s+/i, "Республика ");
    if (/Ярославск/i.test(region))return "Ярославская область";
    if (/Республика Карелия/i.test(region))return "Республика Карелия";
    if (region) return region;
    const place = calendarPlace(ev) || "Место уточняется";
    return place === place.toUpperCase() ? place[0].toUpperCase() + place.slice(1).toLowerCase() : place;
  }

  function renderEventsView() {
    const levels = [
      { id: "all", label: "Все уровни" },
      { id: "beginner", label: "Новичок" },
      { id: "light", label: "Лайт" },
      { id: "hard", label: "Хард" },
      { id: "pro", label: "Профи" }
    ];
    const types = [
      { id: "all", label: "Все форматы" },
      { id: "Прохват МО", label: "Прохват МО" },
      { id: "Тренировка МО", label: "Тренировка МО" },
      { id:"Прохват РФ",label:"Прохват РФ" },
      { id:"Тренировка РФ",label:"Тренировка РФ" },
      { id: "Турнир РФ", label: "Турнир РФ" },
      { id: "Турнир Мир", label: "Турнир Мир" }
    ];

    const filteredEvents = DATA.events.filter((ev) => {
      if (!ev.startDate) return false;
      if (state.eventsFilter.region && state.eventsFilter.region !== "all" && eventRegion(ev) !== state.eventsFilter.region) return false;
      if (state.eventsFilter.level !== "all" && !(ev.levels||[ev.level]).includes(state.eventsFilter.level)) return false;
      if (state.eventsFilter.type !== "all" && ev.type !== state.eventsFilter.type) return false;
      return matchesQuery([ev.title, ev.type, ev.levelLabel, ev.location, ev.sourceName], state.searchQuery);
    });

    const kinds = {all:"Все",chat:"Чаты",channel:"Каналы",group:"Группы",site:"Сайты",other:"Прочее"};
    const kindLabel = {chat:"Чат",channel:"Канал",group:"Группа",site:"Сайт"};
    const fields = ch => [ch.title, ch.description, ch.platform, kindLabel[ch.kind], ch.region, ...(ch.tags || [])];
    const filteredChannels = DATA.channels.filter(ch => matchesQuery(fields(ch), state.searchQuery));
    const activeKind = filteredChannels.some(ch => ch.kind && ch.kind === state.directoryKind) ? state.directoryKind : "all";
    const showChannel = ch => (activeKind === "all" || ch.kind === activeKind) && matchesQuery(fields(ch), state.directoryQuery || "");

    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(new Date());
    const cal = eventCalendar(filteredEvents, today, state.eventMonth, state.eventDay, state.expandedEventId);
    const { selected } = cal;
    const inMonth=[...new Map(cal.days.flatMap(d=>d.events).map(e=>[e.id,e])).values()];
    const sources=new Map();
    for(const e of DATA.events){
      // Для федерации важен путь к календарю, для организатора — официальный сайт.
      const index=e.sourceIndex;
      if (index && /^https:\/\/[a-z0-9.-]+\/[a-z0-9/-]*$/i.test(index)) {
        if(!sources.has(index))sources.set(index,e.sourceIndexName||e.sourceName);
        continue;
      }
      const base=String(e.url||"").match(/^https:\/\/([a-z0-9.-]+)(?:\/|$)/i);
      if(!base)continue;
      const host=base[1].toLowerCase().replace(/^www\./,"");
      const url=host==="t.me"?String(e.url).match(/^https:\/\/t\.me\/[a-z0-9_]+/i)?.[0]:"https://"+host+"/";
      if(url&&!sources.has(url))sources.set(url,e.sourceName||host);
    }
    const dateText = (date, options) => new Date(date).toLocaleDateString("ru-RU", { timeZone: "UTC", ...options });
    const cap = text => text[0].toUpperCase() + text.slice(1);
    const count = n => n + " " + ({one:"событие", few:"события", many:"событий"})[new Intl.PluralRules("ru").select(n)];
    const regions = [...new Set(DATA.events.filter(ev => ev.startDate).map(eventRegion))].sort((a,b) => a.localeCompare(b, "ru"));
    const select = (key, options) => `<select data-calendar-filter="${key}" aria-label="${esc(options[0].label)}">
      ${options.map(({id,label}) => `<option value="${esc(id)}" ${(state.eventsFilter[key] || "all") === id ? "selected" : ""}>${esc(label)}</option>`).join("")}
    </select>`;
    const kind = ev => ev.type.startsWith("Турнир") ? "race" : ev.type.startsWith("Тренировка") ? "training" : "ride";
    return `
      <div class="section-head calendar-heading">
        <h1>Прохваты и турниры</h1>
        <span role="status">За все даты · ${count(filteredEvents.length)}. В месяце · ${count(inMonth.length)}</span>
      </div>
      ${state.raceStatus ? `<p class="catalog-check" role="status">${esc(state.raceStatus)}</p>` : ""}
      ${typeof club!=="undefined"?club.mapPanel(inMonth):""}
      <div class="race-layout">
        <section class="race-month" aria-label="Календарь событий">
          <div class="race-toolbar">
            <div class="race-switch">
              <button type="button" aria-label="Предыдущий месяц" data-month="${cal.prev}">${uiIcon("chevron")}</button>
              <h2>${cap(dateText(selected.date, {month:"long"}))} ${cal.current.slice(0,4)}</h2>
              <button type="button" aria-label="Следующий месяц" data-month="${cal.next}">${uiIcon("chevron")}</button>
            </div>
            <div class="race-filters">
              ${select("level", levels)}${select("type", types)}
              ${select("region", [{id:"all",label:"Регион"}, ...regions.map(id => ({id,label:id}))])}
            </div>
          </div>
          <div class="race-grid">
            ${["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map(d => `<strong>${d}</strong>`).join("")}
            ${Array.from({ length: Math.ceil((cal.offset + cal.days.length) / 7) * 7 }, (_, i) => {
              const cell = cal.days[i - cal.offset];
              if (!cell) return '<div class="race-blank"></div>';
              const {date, events} = cell;
              return `<button type="button" class="race-day" data-day="${date}" aria-pressed="${date === selected.date}" ${date === today ? 'aria-current="date"' : ""}
                >
                <b>${Number(date.slice(-2))}</b>
                <span class="sr-only">${dateText(date,{month:"long",year:"numeric"})}, ${count(events.length)}</span>
                <span class="race-marks">${events.slice(0,3).map(ev => `<span class="race-tag ${kind(ev)}" title="${esc(ev.title)}">${esc(calendarPlace(ev))}</span>`).join("")}
                ${events.length > 3 ? `<small>+${events.length - 3}</small>` : ""}</span>
              </button>`;
            }).join("")}
          </div>
          <div class="race-key">
            <span class="race">Турнир</span><span class="ride">Прохват</span><span class="training">Тренировка</span>
            <button type="button" class="link-btn" data-day="${today}">Сегодня</button>
          </div>
          ${sources.size?`<nav class="race-sources" aria-label="Источники календаря"><strong>Источники событий</strong>
            ${[...sources].map(([url,name])=>`<a class="source-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`).join("")}</nav>`:""}
        </section>
        <aside class="race-side">
          <section class="race-agenda" tabindex="-1">
            <h2>${dateText(selected.date,{day:"numeric",month:"long"})}</h2>
            <p aria-live="polite">${cap(dateText(selected.date,{weekday:"long"}))} · ${count(selected.events.length)}</p>
            ${!selected.events.length ? `<div class="race-empty">
              ${filteredEvents.length ? "На эту дату опубликованных заездов нет." : "По этим условиям опубликованных заездов нет."}
              ${!filteredEvents.length && (state.searchQuery || Object.values(state.eventsFilter).some(value => value && value !== "all")) ?
                '<button class="link-btn" type="button" data-calendar-reset>Сбросить фильтры</button>' : ""}
              ${cal.jump ? `<button type="button" class="link-btn" data-day="${cal.jump}">К дате с событиями ${uiIcon("arrow")}</button>` : ""}
              ${filteredChannels.length ? '<button type="button" class="link-btn" data-open-event-directory>Найти компанию: группы и чаты</button>' : ""}
            </div>` : ""}
            ${selected.events
              .map((ev) => {
                const isFav = state.favorites.events.includes(ev.id);
                const isExpanded = state.expandedEventId === ev.id;
                const reviewsOpen = state.openEventReviewsIds.includes(ev.id);
                const d = ev.details || {};
                const evImgs = getEntityImages(ev);
              return `
              <article class="event-card ${isExpanded ? "is-expanded" : ""}" data-event-id="${esc(ev.id)}">
                ${evImgs.length ? `<div class="event-cover has-photo" data-toggle-event-expand="${esc(ev.id)}" data-swipe-kind="events" data-swipe-id="${esc(ev.id)}">
                  ${renderEntityCarousel("events", ev, "event-cover-photo", "", `data-fallback-event="${esc(ev.id)}"`)}
                </div>` : ""}
                <div class="race-summary">
                  <h3><button type="button" data-toggle-event-expand="${esc(ev.id)}" aria-expanded="${isExpanded}">${esc(ev.title)}</button></h3>
                  <button class="race-fav" type="button" aria-pressed="${isFav}" aria-label="${isFav ? "Убрать из избранного" : "В избранное"}" data-fav-event="${esc(ev.id)}">${uiIcon("heart")}</button>
                  <div class="race-meta">${uiIcon("pin")} ${esc(calendarPlace(ev))} <span>${esc(ev.levelLabel)}</span></div>
                  ${ev.stale ? "<small>Прошлая выгрузка. Сверьте дату у организатора.</small>" : ""}
                  <div class="race-source-line">
                    <time datetime="${esc(ev.startDate)}">${esc(ev.dateLabel || dateText(ev.startDate,{day:"numeric",month:"long"}))}</time>
                    ${!ev.dateLabel && ev.endDate && ev.endDate !== ev.startDate ? ` – <time datetime="${esc(ev.endDate)}">${esc(dateText(ev.endDate,{day:"numeric",month:"long"}))}</time>` : ""}
                    ${ev.sourceName ? ` · ${esc(ev.sourceName)}` : ""}
                  </div>
                  <button type="button" class="race-arrow" data-toggle-event-expand="${esc(ev.id)}" aria-label="${isExpanded ? "Свернуть" : "Подробнее"}" aria-expanded="${isExpanded}">${uiIcon("arrow")}</button>
                </div>
                ${
                  isExpanded
                    ? `
                  <div class="event-details-panel">
                    ${(ev.endDate||ev.startDate)<today?"<span>Заезд завершён</span>":typeof club!=="undefined"?club.joinButton(ev):""}
                    <strong>${esc(ev.type)} · ${esc(ev.location)}</strong>
                    ${ev.reviewsCount ? renderStars(ev.rating, ev.reviewsCount) : "Пока нет оценок"}
                    <button class="link-btn" type="button" data-toggle-event-reviews="${esc(ev.id)}" aria-expanded="${reviewsOpen}">Отзывы (${ev.reviews.length})</button>
                    <p style="margin:0; font-size:13.5px; line-height:1.5;">${esc(d.description || "")}</p>
                    <div class="event-details-grid">
                      <div class="event-detail-cell"><span>Маршрут</span>${esc(d.route || "—")}</div>
                      <div class="event-detail-cell"><span>Требования</span>${esc(d.requirements || "—")}</div>
                      <div class="event-detail-cell"><span>Тайминг</span>${esc(d.schedule || "—")}</div>
                      <div class="event-detail-cell"><span>Стоимость</span>${esc(d.cost || "—")}</div>
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; font-size:12px; color:var(--text-secondary);">
                      <span><strong>Точка сбора:</strong> ${esc(d.meetingPoint || ev.location)}</span>
                      ${ev.url?`<a class="source-link" href="${esc(ev.url)}" target="_blank" rel="noopener noreferrer">Источник (${esc(ev.sourceName)}) ↗</a>`:"Источник уточняется"}
                    </div>
                  </div>
                `
                    : ""
                }

                ${
                  reviewsOpen
                    ? `
                  <div class="event-reviews-box">
                    ${partialReviews(ev)}
            ${
                      ev.reviews.length === 0
                        ? `<p style="color:var(--text-muted); font-size:12.5px; margin:0 0 10px;">${ev.reviewsCount?"":"Отзывов участников пока нет — оставьте первый."}</p>`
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
                                  ${renderReportBtn(reviewKey("events",ev.id,rv),rv.author)}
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
                          ${renderStarRatingField({
                            inputClass: "event-review-rating",
                            labels: {
                              5: "5 — Топ выезд",
                              4: "4 — Хорошо",
                              3: "3 — Нормально",
                              2: "2 — Были накладки",
                              1: "1 — Плохо"
                            }
                          })}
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
              })
              .join("")}
          </section>
          <details class="race-channels" ${state.directoryOpen ? "open" : ""}>
            <summary>Группы, каналы и чаты (${filteredChannels.length}) ${uiIcon("arrow")}</summary>
            <div class="directory-filters" role="group" aria-label="Тип сообщества">
              ${Object.entries(kinds).map(([id, label]) => {
                const amount = id === "all" ? filteredChannels.length : filteredChannels.filter(ch => ch.kind === id).length;
                return !amount && id !== "all" ? "" : `<button type="button" class="btn btn-sm" aria-pressed="${activeKind === id}" data-directory-kind="${id}">${label} · ${amount}</button>`;
              }).join("")}
            </div>
            <input id="directorySearch" type="search" value="${esc(state.directoryQuery || "")}" autocomplete="off" placeholder="Город, тема или название" aria-label="Поиск по сообществам">
            <div class="channel-list">
              ${filteredChannels.map(ch => `
                <div class="channel-card" data-kind="${esc(ch.kind)}" ${showChannel(ch) ? "" : "hidden"}>
                  <div class="directory-line">
                    <span class="pill ${ch.platform === "Telegram" ? "pill-accent" : "pill-neutral"}">${esc(ch.platform)}${kindLabel[ch.kind] ? " · " + kindLabel[ch.kind] : ""}</span>
                    <small>${esc(ch.region)}</small>
                  </div>
                  <strong>${esc(ch.title)}</strong>
                  ${ch.description ? `<small>${esc(ch.description)}</small>` : ""}
                  ${ch.verifiedAt ? `<small>Ссылка сверена: ${esc(ch.verifiedAt)}</small>` : ""}
                  <div class="directory-line">
                    <div>${ch.tags.filter(t => t !== kindLabel[ch.kind]).map(t => `<span class="pill pill-neutral">${esc(t)}</span>`).join("")}</div>
                    <a class="link-btn" href="${esc(ch.url)}" target="_blank" rel="noopener noreferrer" aria-label="Открыть ${esc(ch.title)}">Открыть ↗</a>
                  </div>
                </div>`).join("")}
            </div>
            <p data-directory-empty role="status" ${filteredChannels.some(showChannel) ? "hidden" : ""}>Ничего не найдено. Измените запрос или выберите «Все».</p>
          </details>
        </aside>
      </div>
    `;
  }

  viewRoot.addEventListener("toggle", e => {
    if (e.target.matches(".race-channels")) state.directoryOpen = e.target.open;
  }, true);

  function filterDirectory(panel) {
    if (!panel) return;
    state.directoryOpen = panel.open;
    state.directoryQuery = panel.querySelector("#directorySearch").value;
    const kind = panel.querySelector('[data-directory-kind][aria-pressed=true]')?.dataset.directoryKind || "all";
    state.directoryKind = kind;
    let count = 0;
    for (const card of panel.querySelectorAll(".channel-card")) {
      card.hidden = (kind !== "all" && kind !== card.dataset.kind) || !matchesQuery([card.textContent], state.directoryQuery);
      if (!card.hidden) count++;
    }
    panel.querySelector("[data-directory-empty]").hidden = Boolean(count);
  }

  viewRoot.addEventListener("input", e => {
    if (e.target.id === "directorySearch") filterDirectory(e.target.closest(".race-channels"));
  });
  viewRoot.addEventListener("click", e => {
    if (e.target.closest("[data-open-event-directory]")) {
      const panel = viewRoot.querySelector(".race-channels");
      const summary = panel?.querySelector("summary");
      if (panel && summary) {
        panel.open = true;
        state.directoryOpen = true;
        summary.focus({preventScroll:true});
        panel.scrollIntoView({block:"start"});
      }
      return;
    }
    const button = e.target.closest("[data-directory-kind]");
    if (!button) return;
    const panel = button.closest(".race-channels");
    panel.querySelectorAll("[data-directory-kind]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
    filterDirectory(panel);
  });

  // View 6: Forum (Twitter / X style)
  function formatForumText(text) {
    const escaped = esc(text);
    return escaped
      .replace(/(#[A-Za-zА-Яа-я0-9_]+)/g, (tag) => `<button class="forum-tag-link" type="button" data-forum-filter="${tag}">${tag}</button>`)
      .replace(/(@\p{L}[\p{L}0-9_-]{2,31})(?![\p{L}0-9_-])/gu, (mention) => {
        const nick = mention.slice(1);
        return `<button class="forum-mention-link" type="button" data-open-profile="${nick}">${mention}</button>`;
      });
  }

  function forumNotice() {
    if(state.forumStatus==="error")return '<p class="section-sub" role="alert">Не удалось обновить обсуждения. <button class="link-btn" type="button" data-retry-forum>Повторить запрос</button></p>';
    if(state.forumStatus==="loading")return '<p class="section-sub" role="status">Загружаем обсуждения…</p>';
    return DATA.forumPosts.length ? "" : '<p class="section-sub">Тем пока нет. Создай первую тему и начни обсуждение.</p>';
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
        <div data-forum-notice aria-live="polite">${forumNotice()}</div>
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
            ? !DATA.forumPosts.length ? "" : renderEmptyState("Постов по фильтру нет", "Сбросьте тег или поиск, чтобы увидеть всю ленту форума.")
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

                      <div class="forum-post-text">${formatForumText(fp.text)}${fp.edited?" · изменено":""}</div>
                      ${EnduroForum.actions(fp,user,esc)}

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
                          <div role="log" aria-label="Чат темы" class="forum-chat" data-chat="${esc(fp.id)}">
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
                                        ${EnduroForum.sticker(r.sticker)}
                                        <span>${formatForumText(r.text)}${r.edited?" · изменено":""}</span>
                                        ${EnduroForum.actions(r,user,esc)}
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

                          </div>
                          ${
                            replyTarget
                              ? `<div class="reply-banner"><span>Ответ для <strong>@${esc(replyTarget.author)}</strong></span><button class="link-btn" type="button" data-cancel-forum-reply="1">Отмена</button></div>`
                              : ""
                          }

                          <form class="forum-reply-form" data-forum-id="${esc(fp.id)}" style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
                            ${EnduroForum.controls()}
                            <input class="forum-reply-input" aria-label="Ответ в чат" maxlength="4000" type="text" placeholder="${replyTarget ? `Ответить @${esc(replyTarget.author)}...` : `Ответить ${esc(fp.author)}...`}" style="flex:1; min-width:180px; padding:7px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:13px;">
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
        ${club.moreButton()}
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
          out.push({ kind: "Магазин", title: p.name, rating: rv.rating, text: rv.text, hash: `#/shops/item/${encodeURIComponent(p.id)}` });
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
    const nick = state.viewingProfileNick || (state.session && state.session.nick) || "";
    const profile = getUserProfile(nick);
    const isOwn = Boolean(state.session && state.session.nick === profile.nick);
    if(!isOwn&&!club.hasProfile(nick)&&!Object.hasOwn(DATA.users,nick)&&!DATA.forumPosts.some(p=>p.author===nick||p.replies?.some(r=>r.author===nick))&&
        !DATA.news.some(n=>n.comments?.some(c=>c.author===nick))&&!collectUserReviews(nick).length){
      return renderEmptyState("Профиль не найден","Проверь ник или загрузи более ранние публикации на форуме.");
    }
    const priv = {...profile.privacy,...club.visibility.get(nick)};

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

    const older=club.moreButton();
    const userPosts = DATA.forumPosts.filter((fp) => fp.author === profile.nick);
    const userReviews = collectUserReviews(profile.nick);

    let tabBody = "";
    if (state.profileTab === "posts") {
      tabBody =
        userPosts.length === 0
          ? `<div class="rider-empty">${iconComment()}<h3>${older?"Нет постов в загруженной части архива":"Постов пока нет"}</h3><a href="#/forum">Перейти на форум →</a></div>`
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
          ? `<div class="rider-empty">${iconComment()}<h3>${older?"Нет отзывов в загруженной части архива":"Отзывов пока нет"}</h3></div>`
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
        const likedNews = DATA.news.filter((n) => (state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id)));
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
        tabBody = profVisKeys.length === 0 && likedNews.length === 0 ? `<div class="rider-empty">${uiIcon("bookmark")}<h3>Здесь появится избранное</h3><p>Сохраняй интересные материалы, чтобы вернуться к ним позже.</p><a href="#/news">Посмотреть новости →</a></div>` : `
          ${profBulkBar}
          <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:6px;">Понравившиеся новости (${likedNews.length})</div>
          <div class="garage-list" style="margin-bottom:12px;">
            ${
              likedNews.length === 0
                ? `<p style="color:var(--text-muted); font-size:12.5px;">Нет понравившихся новостей.</p>`
                : likedNews
                    .map((n) => {
                      return `<div class="garage-row"><div class="garage-row-left"><span>${esc(n.title)}</span></div><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-jump-news="${esc(n.id)}">Открыть</button><button class="btn btn-sm" type="button" data-like-news="${esc(n.id)}">✕</button></div></div>`;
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
                      return `<div class="garage-row"><label class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(p.name)}"><span>${esc(p.name)}</span></label><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-open-shop-product="${esc(p.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-shop="${esc(p.id)}">✕</button></div></div>`;
                    }),
                    ...favEvents.map((ev) => {
                      const bk = `fav:events:${ev.id}`;
                      return `<div class="garage-row"><label class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(ev.title)}"><span>${esc(ev.title)}</span></label><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-lk-open-event="${esc(ev.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-event="${esc(ev.id)}">✕</button></div></div>`;
                    }),
                    ...favRentals.map((r) => {
                      const bk = `fav:rentals:${r.id}`;
                      return `<div class="garage-row"><label class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(r.name)}"><span>${esc(r.name)}</span></label><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-open-rental="${esc(r.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-rental="${esc(r.id)}">✕</button></div></div>`;
                    })
                  ].join("")
            }
          </div>
        `;
      } else {
        tabBody = `<p style="color:var(--text-secondary); font-size:13px;">Публичная активность открыта: ${userPosts.length} постов и ${userReviews.length} отзывов в клубе.</p>`;
      }
    }

    const membership = profileMembershipLabel(profile);
    return `
      <div class="rider-page">
        <div><button class="btn btn-sm" type="button" data-history-back="1">← Назад</button></div>
        <div class="rider-layout">
          <section class="profile-card rider-card">
            <div class="profile-banner">
              ${renderBannerArtwork(profile)}${isOwn ? renderProfilePhotoPencil("banner", true) : ""}
            </div>
            <div class="rider-details">
              <div class="profile-photo-anchor">
                <div class="profile-avatar-xl" style="${profile.avatarRing ? `border-color:${esc(profile.avatarRing)}` : ""}">${renderAvatarInner(profile)}</div>
                ${isOwn ? renderProfilePhotoPencil("avatar", true) : ""}
              </div>
              <h1>${esc(profile.nick)}</h1>
              ${club.achievements(profile,isOwn)}
              ${profile.status ? `<p class="rider-status">${esc(profile.status)}</p>` : ""}
              <div class="rider-facts">
                ${profile.city?`<div>${uiIcon("pin")} ${esc(profile.city)}</div>`:""}
                <div>${uiIcon("mountain")} ${esc(profile.bike || "Эндуро")}</div>
                ${membership.startsWith("С нами") ? `<div>${esc(membership)}</div>` : ""}
                ${priv.showEmail && profile.email ? `<div>${esc(profile.email)}</div>` : ""}
                ${priv.showPhone && profile.phone ? `<div>${esc(profile.phone)}</div>` : ""}
                ${priv.showBirthday && profile.birthday ? `<div>День рождения · ${esc(profile.birthday)}</div>` : ""}
              </div>
              ${isOwn ? `<button class="btn btn-primary rider-edit" type="button" data-open-settings="1">Редактировать профиль</button>` : club.respectButton(profile.nick)}
            </div>
          </section>
          <section class="rider-activity">
            <h2>Активность</h2>
            <div class="rider-tabs">
              ${[["posts", "Посты", userPosts.length], ["reviews", "Отзывы", userReviews.length], ["liked", "Избранное", null]].map(([id, label, count]) =>
                `<button type="button" data-profile-tab="${id}" aria-pressed="${state.profileTab === id}">${label}${count === null ? "" : ` <span>${count}</span>`}</button>`
              ).join("")}
            </div>
            <div class="rider-content">${tabBody}${state.profileTab!=="liked"&&older?'<p>Счётчики относятся к загруженным записям.</p>'+older:""}</div>
          </section>
        </div>
      </div>
    `;
  }

  function setOverlayState() {
    const imageOpen = Boolean(lightboxOverlay && !lightboxOverlay.classList.contains("hidden"));
    const dialogOpen = Boolean(modalOverlay && !modalOverlay.classList.contains("hidden"));
    document.body.classList.toggle("overlay-open", imageOpen || dialogOpen);
  }

  let modalReturnFocus=null;
  let authReturnFocus = null;
  let authInertElements = [];

  function focusAuthField() {
    const field = modalBody.querySelector("#loginIdentifier, #regNick, #recoveryNick, #tgHandleInput, #tgBackStepBtn");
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
  let pendingAuth=null;
  function cancelAuth(){
    pendingAuth?.abort();
    pendingAuth=null;
    Object.assign(state,{authDraftNick:"",authDraftPhone:"",authError:""});
  }

  function openModal(type, id, meta, trigger = document.activeElement) {
    if(state.modal.type==="auth")cancelAuth();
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
      state.settingsVersion=settingsVersion();
      const u = getCurrentUser();
      state.settingsTab = ["avatar", "banner"].includes(meta?.photoKind) ? "appearance" : "profile";
      if (u) {
        state.settingsDraftAvatarPreset = u.avatarPreset || "emblem:visor";
        state.settingsDraftAvatarUrl = u.avatarUrl || null;
        state.settingsDraftBannerPreset = u.bannerPreset || "blank";
        state.settingsDraftBannerUrl = u.bannerUrl || null;
        state.settingsDraftCrop = {
          avatar: EnduroProfileCrop.normalize(u.avatarCrop),
          banner: EnduroProfileCrop.normalize(u.bannerCrop)
        };
        state.settingsDraftRiderNumber = u.riderNumber || "";
        state.settingsDraftAvatarRing = u.avatarRing || "#F2F4F7";
      }
    }
    if (modalShell) modalShell.classList.toggle("is-settings-modal", type === "settings");
    renderModalContent();
    modalOverlay.classList.remove("hidden");
    if(modalShell)modalShell.scrollTop=0;
    if (type !== "auth"){
      modalReturnFocus=trigger;
      modalCloseBtn.focus({preventScroll:true});
    }
    if (type === "auth") {
      authInertElements.push(...Array.from(document.body.children).filter((element) =>
        element instanceof HTMLElement && element !== modalOverlay && !element.inert && !element.matches("script, #toast")
      ));
      for (const element of authInertElements) element.inert = true;
      focusAuthField();
    }
    setOverlayState();
    if (type === "settings" && ["avatar", "banner"].includes(meta?.photoKind)) {
      modalBody.querySelector("#accountSettingsForm")?.photoEditor.open(meta.photoKind);
    }
  }

  function closeModal(skipHashReset) {
    hideBikeTooltip();
    const rentalId=state.modal.id;
    const wasRental = state.modal.type === "rental";
    const wasAuth = state.modal.type === "auth";
    state.modal = { type: null, id: null, meta: null };
    if (modalShell) modalShell.classList.remove("is-settings-modal");
    modalOverlay.classList.add("hidden");
    modalBody.innerHTML = "";
    if(wasAuth){cancelAuth();endAuthFocus();}
    state.settingsDraftAvatarUrl=state.settingsDraftBannerUrl=null;
    setOverlayState();
    if (!skipHashReset && wasRental && window.location.hash.startsWith("#/rentals/")) {
      if(state.returnToSearch)window.history.back();
      else window.history.replaceState(null,"","#/rentals");
    }
    if(wasRental)state.returnToSearch=false;
    if(!wasAuth&&!skipHashReset){
      const trigger=modalReturnFocus?.isConnected?modalReturnFocus:
        wasRental?[...viewRoot.querySelectorAll("[data-open-rental]")].find(el=>el.dataset.openRental===rentalId&&el.getClientRects().length):null;
      (trigger||viewRoot).focus({preventScroll:true});
    }
    modalReturnFocus=null;
  }

  function renderModalContent() {
    if (state.modal.type === "rental") {
      const rental = DATA.rentals.find((r) => r.id === state.modal.id);
      if (!rental) return;
      const isFav = state.favorites.rentals.includes(rental.id);
      const links = getRentalLinks(rental);
      const classLabels = rentalClassLabels(rental);
      const bikes = Array.isArray(rental.bikes) ? rental.bikes : [];
      const fleet = Array.isArray(rental.fleet) ? rental.fleet : [];
      const reviews = Array.isArray(rental.reviews) ? rental.reviews : [];
      const reviewsCount = getRentalReviewsCount(rental);
      const hasCoords = Number.isFinite(Number(rental.lat)) && Number.isFinite(Number(rental.lng));

      modalBody.innerHTML = `
        <div class="modal-meta-row">
          <span class="rental-num-badge">#${getRentalNum(rental)}</span>
          ${rental.district ? `<span class="pill pill-neutral">${esc(rental.district)}</span>` : ""}
          ${renderStars(rental.rating, reviewsCount)}
        </div>
        <div class="rental-head-left" style="margin:6px 0 8px; align-items:center;">
          ${renderRentalAvatarHtml(rental, true)}
          <div style="min-width:0; flex:1;">
            <h2 id="modalTitle" class="modal-title" style="margin:0 0 4px;">${esc(rental.name)}</h2>
            <p style="margin:0; color:var(--text-secondary); font-size:13px;">${esc(rental.address || rental.district || "")} · <span class="price-num" style="color:var(--accent); font-weight:700;">${esc(rental.liveTariffs ? formatRentalMinPrice(rental) : rental.priceNote || formatRentalMinPrice(rental))}</span></p>
          </div>
        </div>

        ${renderRentalTariffs(rental)}
        <div class="rental-tags">
          ${classLabels.map((lbl) => `<span class="pill pill-neutral">${esc(lbl)}</span>`).join("")}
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
          rental.freshUpdate && rental.freshUpdate.text
            ? `<div class="rental-fresh" style="margin-top:12px;"><strong style="color:var(--accent);">${freshRental(rental)?"Свежий завоз":"О базе"}:</strong> ${esc(rental.freshUpdate.text)}</div>`
            : ""
        }

        ${
          bikes.length > 0
            ? `
        <div class="modal-section">
          <h3>${rental.liveTariffs ? "Парк техники" : "Парк техники и тарифы"}</h3>
          <p class="form-hint">Нажмите на байк, чтобы посмотреть характеристики.</p>
          <ul class="fleet-list">
            ${bikes
              .map(
                (b, bIdx) => `
              <li class="fleet-item bike-chip" style="border-radius:7px;" data-bike-hover="1" data-rental-id="${esc(rental.id)}" data-bike-idx="${bIdx}" tabindex="0">
                <span>
                  <strong>${esc(b.name)}</strong>
                  ${b.isNew ? `<span class="pill pill-accent" style="margin-left:6px;">NEW</span>` : ""}
                </span>
                <span class="price-num" style="font-weight:700; color:var(--accent);">${rental.liveTariffs ? "" : esc(b.price || "")}</span>
              </li>
            `
              )
              .join("")}
          </ul>
        </div>
        `
            : fleet.length > 0
            ? `
        <div class="modal-section">
          <h3>Парк техники и условия</h3>
          <ul class="fleet-list">
            ${fleet.map((item) => `<li class="fleet-item">${esc(item)}</li>`).join("")}
          </ul>
        </div>
        `
            : ""
        }

        <div class="modal-section">
          <h3>Ссылки и запись</h3>
          <div class="sources-row">
            ${links
              .map((s) => `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`)
              .join("")}
            ${
              hasCoords
                ? `<a class="source-link" href="https://yandex.ru/maps/?rtext=~${encodeURIComponent(rental.lat)},${encodeURIComponent(rental.lng)}" target="_blank" rel="noopener noreferrer">Маршрут в Яндекс.Картах ↗</a>`
                : ""
            }
          </div>
        </div>

        <div id="rentalReviewsSection" class="modal-section">
          <h3>Отзывы райдеров (${reviews.length})</h3>
          ${partialReviews(rental)}
            ${
            reviews.length === 0
              ? `<p style="color:var(--text-muted); font-size:13px; margin:0 0 12px;">${rental.reviewsCount?"":"Текстовых отзывов пока нет — оставьте первый."}</p>`
              : reviews
                  .map(
                    (rv, idx) => `
                  <div class="comment-box">
                    <div class="comment-head">
                      ${renderAuthorInline(rv.author)}
                      ${renderStars(rv.rating)}
                    </div>
                    ${rv.text ? `<div style="margin:6px 0;">${esc(rv.text)}</div>` : ""}
                    <div style="display:flex; justify-content:flex-end; ${rv.text ? "" : "margin-top:6px;"}">
                      ${renderReportBtn(reviewKey("rentals",rental.id,rv),rv.author)}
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
                ${renderStarRatingField({
                  id: "reviewRating",
                  labels: {
                    5: "5 — Отлично",
                    4: "4 — Хорошо",
                    3: "3 — Нормально",
                    2: "2 — Есть вопросы",
                    1: "1 — Плохо"
                  }
                })}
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


      const titleMap = {
        login: "Вход в ENDURO.PULSE",
        register: "Регистрация райдера",
        forgot: "Восстановление пароля",

      };

      const renderPassField = (inputId, passKey, placeholder, minLen, isRequired, valueAttr) => {
        const visible = Boolean(state.showPass[passKey]);
        return `
          <div class="pass-wrap">
            <input id="${esc(inputId)}" type="${visible ? "text" : "password"}" placeholder="${esc(placeholder)}" ${minLen ? `minlength="${minLen}" maxlength="128"` : ""} ${isRequired ? "required" : ""} ${valueAttr ? `value="${esc(valueAttr)}"` : ""}>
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
              <label for="loginIdentifier">Никнейм или почта владельца</label>
              <input id="loginIdentifier" type="text" value="${esc(state.authDraftPhone || "")}" placeholder="Твой никнейм" autocomplete="username" required>
            </div>

            <div class="field">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <label for="loginPassword">Пароль</label>
                <button class="link-btn" type="button" data-auth-tab="forgot">Забыли пароль?</button>
              </div>
              ${renderPassField("loginPassword", "login", "Введите пароль", 0, true)}
              <label id="ownerCodeField" class="${state.authDraftPhone?.includes("@")?"":"hidden"}">Код из приложения, если включён второй фактор
                <input id="ownerCode" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
              </label>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <label class="check-pill" style="border:0; padding:2px 0; background:transparent;">
                <input id="loginRemember" type="checkbox" ${state.rememberMe ? "checked" : ""}>
                <span>Запомнить меня</span>
              </label>
            </div>
            <button class="btn btn-primary" type="submit">Войти</button>
            ${legacyProfile()?'<button class="link-btn" type="button" data-auth-tab="register">Перейти из демоверсии с новым паролем</button>':""}
          </form>
        `;
      } else if (isReg) {
        bodyAuthHtml = `
          <form id="authRegisterForm" class="form-stack" novalidate>
            ${legacyProfile()?'<label class="field"><span><input type="checkbox" id="importDemo"> Перенести данные демоверсии</span><small>Укажи прежний ник и задай новый пароль. На этом устройстве скопируются модель байка, лайки, избранное и желаемое. В демоверсии списки были общими для этого браузера.</small></label>':""}
            <div class="form-grid">
              <div class="field">
                <label for="regNick">Никнейм *</label>
                <input id="regNick" type="text" value="${esc(state.authDraftNick || "")}" placeholder="Например, EnduroPro_99" maxlength="32" required>
                <div id="regNickError" class="field-error hidden"></div>
              </div>
            </div>

            <div class="form-grid">
              <div class="field">
                <label for="regPassword">Пароль *</label>
                ${renderPassField("regPassword", "reg", "Минимум 12 символов", 12, true)}
                <div id="regStrengthMeter" class="strength-meter hidden">
                  <div class="strength-track"><div id="regStrengthFill" class="strength-fill"></div></div>
                  <span id="regStrengthLabel" class="mono" style="font-size:11px; color:var(--text-muted);"></span>
                </div>
                <div id="regPassError" class="field-error hidden"></div>
              </div>
              <div class="field">
                <label for="regPasswordConfirm">Повторите пароль *</label>
                ${renderPassField("regPasswordConfirm", "regConfirm", "Повтор пароля", 12, true)}
                <div id="regConfirmError" class="field-error hidden"></div>
              </div>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-top:4px;">
              <button class="btn btn-primary" type="submit">Зарегистрироваться</button>
            </div>
          </form>
        `;
      } else if (isForgot) {
        bodyAuthHtml = `
          <form id="forgotPasswordForm" class="form-stack" novalidate>
            <p style="margin:0; font-size:13px; color:var(--text-secondary);">Введи ник и одноразовый резервный код, полученный при регистрации.</p>
            <div class="field"><label for="recoveryNick">Никнейм</label><input id="recoveryNick" required></div>
            <div class="form-grid">
              <div class="field"><label for="forgotCode">Резервный код</label><input id="forgotCode" autocomplete="off" required></div>
              <div class="field">
                <label for="forgotNewPass">Новый пароль</label>
                ${renderPassField("forgotNewPass", "forgot", "Минимум 12 символов", 12, true)}
              </div>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <button class="btn" type="button" data-auth-tab="login">← Ко входу</button>
              <button class="btn btn-primary" type="submit">Сохранить новый пароль</button>
            </div>
          </form>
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
        ${(isLogin||isReg)&&state.telegramEnabled?'<button class="btn" type="button" data-telegram="login">Войти или зарегистрироваться через Telegram</button>':""}
      `;
      if (!modalOverlay.classList.contains("hidden")) focusAuthField();
    } else if (state.modal.type === "settings") {
      const user = getCurrentUser();
      if (!user) return;
      const priv = user.privacy || { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true };
      const activeSettingsTab = state.settingsTab || "profile";
      const draftAvPreset = normalizeAvatarPreset(state.settingsDraftAvatarPreset || user.avatarPreset || "emblem:visor");
      const draftBnPreset = normalizeBannerPreset(state.settingsDraftBannerPreset || user.bannerPreset || "blank");
      const draftNum = state.settingsDraftRiderNumber;
      const draftRing = state.settingsDraftAvatarRing || user.avatarRing || "#F2F4F7";
      const previewUser = {
        nick: user.nick,
        initials: getInitials(user.nick),
        riderNumber: draftNum,
        avatarRing: draftRing,
        avatarPreset: draftAvPreset,
        avatarUrl: state.settingsDraftAvatarUrl || null,
        avatarCrop: state.settingsDraftCrop.avatar,
        bannerCrop: state.settingsDraftCrop.banner,
        bannerPreset: draftBnPreset,
        bannerUrl: state.settingsDraftBannerUrl || null
      };
      modalBody.innerHTML = `
        <form id="accountSettingsForm" class="settings-modal" novalidate>
          <aside class="settings-sidebar" aria-label="Разделы настроек">
            <div class="settings-sidebar-head">
              <span class="settings-kicker">Аккаунт</span>
              <h2 id="modalTitle" class="settings-sidebar-title">Настройки</h2>
            </div>
            <nav class="settings-nav" role="tablist" aria-label="Разделы настроек профиля">
              <button
                type="button"
                role="tab"
                class="settings-nav-btn ${activeSettingsTab === "profile" ? "is-active" : ""}"
                data-settings-tab="profile"
                aria-selected="${activeSettingsTab === "profile" ? "true" : "false"}"
                aria-controls="settingsPanel-profile"
              >
                ${iconSettingsProfile()}
                <span>Профиль</span>
              </button>
              <button
                type="button"
                role="tab"
                class="settings-nav-btn ${activeSettingsTab === "appearance" ? "is-active" : ""}"
                data-settings-tab="appearance"
                aria-selected="${activeSettingsTab === "appearance" ? "true" : "false"}"
                aria-controls="settingsPanel-appearance"
              >
                ${iconSettingsAppearance()}
                <span>Внешний вид</span>
              </button>
              <button
                type="button"
                role="tab"
                class="settings-nav-btn ${activeSettingsTab === "privacy" ? "is-active" : ""}"
                data-settings-tab="privacy"
                aria-selected="${activeSettingsTab === "privacy" ? "true" : "false"}"
                aria-controls="settingsPanel-privacy"
              >
                ${iconSettingsPrivacy()}
                <span>Приватность</span>
              </button>
              <button
                type="button"
                role="tab"
                class="settings-nav-btn ${activeSettingsTab === "notifications" ? "is-active" : ""}"
                data-settings-tab="notifications"
                aria-selected="${activeSettingsTab === "notifications"}"
                aria-controls="settingsPanel-notifications"
              >
                ${iconBell()}
                <span>Уведомления</span>
              </button>
              <button type="button" role="tab" data-settings-tab="feed" aria-controls="settingsPanel-feed"
                class="settings-nav-btn ${activeSettingsTab === "feed" ? "is-active" : ""}" aria-selected="${activeSettingsTab === "feed"}">
                ${uiIcon("layers")}<span>Моя лента</span>
              </button>
            </nav>
          </aside>

          <div class="settings-main">
            <div class="settings-body">
              <section id="settingsPanel-profile" class="settings-panel ${activeSettingsTab === "profile" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="profile">
                <p class="form-hint">Контакты, дата рождения, фото, гараж, избранное и подписки хранятся в этом браузере отдельно для каждого профиля. Модель и год в поле «Мотоцикл» участвуют в подборе товаров. При очистке данных сайта они могут пропасть.</p>
                ${!state.session?.serverOwner?`<button type="button" class="btn" data-logout-all>Выйти на всех устройствах</button>
                ${state.telegramEnabled?'<button class="btn" type="button" data-telegram="link">Привязать Telegram</button>':""}
                <details class="field"><summary>Заменить резервный код</summary>
                  <p>Старый код перестанет действовать. Если ответ потеряется, войди с действующим паролем и запроси новый код.</p>
                  <label for="renewPassword">Текущий пароль</label>
                  <input type="password" id="renewPassword" autocomplete="current-password" maxlength="128">
                  <button type="button" class="btn" data-renew-recovery>Получить новый код</button></details>`:""}
                ${!state.session?.serverOwner && legacyProfile(user.nick)?.saved?'<div class="field"><small>Списки демоверсии были общими для этого браузера. Перенос объединит их с твоими и скопирует модель байка.</small><button type="button" class="btn" data-import-demo>Перенести избранное, лайки и желаемое</button></div>':""}
                <div class="settings-panel-head">
                  <h3 class="settings-panel-title">Профиль</h3>
                  <p class="settings-panel-desc">Основные данные райдера, контакты и техника</p>
                </div>

                <div class="settings-fields-grid">
                  <div class="field">
                    <label for="setNick">Никнейм</label>
                    <input id="setNick" readonly type="text" value="${esc(user.nick)}" maxlength="32" required>
                  </div>
                  <div class="field">
                    <label for="setCity">Город</label>
                    <input id="setCity" type="text" value="${esc(user.city || "")}" placeholder="Москва / МО">
                  </div>
                  <div class="field">
                    <label for="setBike">Мотоцикл</label>
                    <input id="setBike" type="text" value="${esc(user.bike || "")}" placeholder="Например, KTM 250 EXC-F 2010">
                  </div>
                  <div class="field">
                    <label for="setEmail">Почта</label>
                    <input id="setEmail" type="email" value="${esc(user.email || "")}" placeholder="rider@enduro.ru"${state.session?.serverOwner ? " readonly" : ""}>
                  </div>
                  <div class="field">
                    <label for="setPhone">Номер телефона</label>
                    <input id="setPhone" type="tel" value="${esc(user.phone || "")}" placeholder="+7 916 000-00-00">
                  </div>
                  <div class="field">
                    <label for="setBirthday">Дата рождения</label>
                    <input id="setBirthday" class="settings-date-input" type="date" value="${esc(user.birthday || "")}">
                  </div>
                  <div class="field">
                    <label for="setStatus">Тег под ником</label>
                    <input id="setStatus" type="text" value="${esc(user.status || "")}" placeholder="Например, Катаю хард-эндуро">
                  </div>
                  <div class="field">
                    <label for="setRiderNumber">Личный номер</label>
                    <div class="rider-tag-input"><span aria-hidden="true">#</span><input id="setRiderNumber" type="text" maxlength="3" value="${esc(draftNum)}" aria-describedby="riderTagHint" autocomplete="off"></div>
                    <small id="riderTagHint">Не показывается рядом с ником</small>
                  </div>
                </div>
              </section>

              <section id="settingsPanel-appearance" class="settings-panel ${activeSettingsTab === "appearance" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="appearance">
                <div class="field award-choice">
                  <label for="awardStyle">Достижения в шапке профиля</label>
                  <select id="awardStyle">
                    ${[["patch","Нашивки"],["compact","Компактные значки"],["progress","Прогресс"]].map(([id,title])=>`<option value="${id}" ${club.awardStyle(user)===id?"selected":""}>${title}</option>`).join("")}
                  </select>
                </div>
                <div class="settings-panel-head">
                  <h3 class="settings-panel-title">Внешний вид</h3>
                  <p class="settings-panel-desc">Аватар и баннер в шапке вашего профиля</p>
                </div>

                <div class="settings-preview-card" id="settingsPreviewCard">
                  <div class="settings-preview-banner">
                    <div class="settings-preview-banner-art" id="settingsPreviewBannerArt" data-frame-target="banner">${renderBannerArtwork(previewUser)}</div>
                    ${renderProfilePhotoPencil("banner")}
                  </div>
                  <div class="settings-preview-identity">
                    <div class="profile-photo-anchor">
                      <div class="settings-preview-avatar" id="settingsPreviewAvatar" data-frame-target="avatar" style="--avatar-ring:${esc(draftRing)};">${renderAvatarInner(previewUser)}</div>
                      ${renderProfilePhotoPencil("avatar")}
                    </div>
                    <div class="settings-preview-meta">
                      <div class="settings-preview-nick-row">
                        <strong class="settings-preview-nick" id="settingsPreviewNick">${esc(user.nick)}</strong>
                      </div>
                      <span class="settings-preview-status" id="settingsPreviewStatus">${esc(user.status || "")}</span>
                      <span class="settings-preview-bike" id="settingsPreviewBike">${esc([user.bike || "Эндуро райдер", user.city].filter(Boolean).join(" · "))}</span>
                    </div>
                  </div>
                </div>

                <input id="setBannerFile" type="file" accept="image/*" hidden>
                <input id="setAvatarFile" type="file" accept="image/*" hidden>
                <div data-photo-editor hidden></div>
                <div class="settings-group">
                  <div class="settings-group-head">
                    <strong class="settings-group-label" id="studioBannerLabel">Бесплатные обложки</strong><button type="button" class="link-btn" data-set-banner-draft="blank" aria-pressed="${draftBnPreset==="blank"&&!state.settingsDraftBannerUrl}">Без фона</button>
                  </div>
                  <div class="settings-banner-grid" role="group" aria-labelledby="studioBannerLabel">
                    ${renderStudioBannerTiles(draftBnPreset, Boolean(state.settingsDraftBannerUrl))}
                  </div>
                </div>

                <div class="settings-group">
                  <div class="settings-group-head">
                    <div class="studio-controls-row">
                      <strong class="settings-group-label" id="studioAvatarLabel">Шевроны для аватара</strong>
                      <div class="studio-ring-dots" role="group" aria-label="Цвет ободка аватара">
                        <span class="studio-ring-label">Ободок</span>
                        ${AVATAR_RINGS.map(
                          (color) =>
                            `<button type="button" class="studio-ring-dot ${draftRing.toLowerCase() === color.toLowerCase() ? "is-active" : ""}" data-set-avatar-ring="${esc(color)}" style="background:${esc(color)};" aria-label="Цвет ободка ${esc(color)}" aria-pressed="${draftRing.toLowerCase() === color.toLowerCase() ? "true" : "false"}"></button>`
                        ).join("")}
                      </div>
                    </div>
                  </div>
                  <div class="settings-avatar-grid is-grouped" role="group" aria-labelledby="studioAvatarLabel">
                    ${renderStudioAvatarTiles(draftAvPreset, Boolean(state.settingsDraftAvatarUrl), draftNum, previewUser.initials)}
                  </div>
                </div>
              </section>

              <section id="settingsPanel-privacy" class="settings-panel ${activeSettingsTab === "privacy" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="privacy">
                <div class="settings-panel-head">
                  <h3 class="settings-panel-title">Приватность</h3>
                  <p class="settings-panel-desc">Видимость профиля, контактов и активности для участников клуба</p>
                </div>

                <div class="settings-privacy-list">
                  <label class="settings-privacy-row" for="privPublic">
                    <span class="settings-privacy-copy">
                      <span class="settings-privacy-title">Публичный профиль</span>
                      <span class="settings-privacy-sub">Профиль виден другим участникам клуба</span>
                    </span>
                    <input id="privPublic" class="settings-switch" type="checkbox" ${priv.profilePublic !== false ? "checked" : ""}>
                  </label>
                  <fieldset class="privacy-options" id="privacyOptions" aria-label="Видимость данных профиля" ${priv.profilePublic === false ? "disabled" : ""}>
                  <label class="settings-privacy-row" for="privEmail">
                    <span class="settings-privacy-copy">
                      <span class="settings-privacy-title">Показывать почту</span>
                      <span class="settings-privacy-sub">Отображать email в карточке профиля</span>
                    </span>
                    <input id="privEmail" class="settings-switch" type="checkbox" ${priv.showEmail ? "checked" : ""}>
                  </label>
                  <label class="settings-privacy-row" for="privPhone">
                    <span class="settings-privacy-copy">
                      <span class="settings-privacy-title">Показывать номер телефона</span>
                      <span class="settings-privacy-sub">Сделать телефон видимым для связи по прохватам</span>
                    </span>
                    <input id="privPhone" class="settings-switch" type="checkbox" ${priv.showPhone ? "checked" : ""}>
                  </label>
                  <label class="settings-privacy-row" for="privBirthday">
                    <span class="settings-privacy-copy">
                      <span class="settings-privacy-title">Показывать дату рождения</span>
                      <span class="settings-privacy-sub">Отображать дату рождения на странице профиля</span>
                    </span>
                    <input id="privBirthday" class="settings-switch" type="checkbox" ${priv.showBirthday ? "checked" : ""}>
                  </label>
                  <label class="settings-privacy-row" for="privAwards">
                    <span class="settings-privacy-copy"><span class="settings-privacy-title">Показывать достижения другим</span></span>
                    <input id="privAwards" class="settings-switch" type="checkbox" ${priv.showAwards!==false?"checked":""}>
                  </label>
                  <label class="settings-privacy-row" for="privLiked">
                    <span class="settings-privacy-copy">
                      <span class="settings-privacy-title">Понравившиеся и избранное</span>
                      <span class="settings-privacy-sub">Показывать другим ваши лайки и избранные позиции</span>
                    </span>
                    <input id="privLiked" class="settings-switch" type="checkbox" ${priv.showLiked !== false ? "checked" : ""}>
                  </label>
                  </fieldset>
                  <p class="privacy-hint">Доступно при публичном профиле</p>
                </div>
              </section>
              <section id="settingsPanel-feed" class="settings-panel ${activeSettingsTab === "feed" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="feed">
                <div class="settings-panel-head"><h3 class="settings-panel-title">Моя лента</h3></div>
                <div class="field">
                  <label for="feedInterests">Марки, дисциплины и регионы</label>
                  <input id="feedInterests" type="text" maxlength="120" value="${esc(state.interests)}" placeholder="KTM, ралли, Москва" aria-describedby="feedHint">
                  <p id="feedHint" class="field-hint">Раздели темы запятыми. В новостях нажми «По интересам», чтобы увидеть материалы хотя бы по одной теме. Очисти поле и сохрани настройки, чтобы убрать подборку.</p>
                </div>
              </section>
              <section id="settingsPanel-notifications" class="settings-panel ${activeSettingsTab === "notifications" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="notifications">
                <div class="settings-panel-head">
                  <h3 class="settings-panel-title">Уведомления</h3>
                </div>
                <div class="settings-privacy-list">
                  ${[["site", "На сайте"]].map(([key, label]) => `
                    <label class="settings-privacy-row">
                      <span class="settings-privacy-title">${label}</span>
                      <input class="settings-switch" type="checkbox" data-settings-channel="${key}" ${state.channelsConfig[key] ? "checked" : ""}>
                    </label>`).join("")}
                </div>
              </section>
            </div>

            <div class="settings-footer">
              <button class="btn" type="button" data-close-modal="1">Отмена</button>
              <button class="btn btn-primary" type="submit">Сохранить</button>
            </div>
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
    const form = modalBody.querySelector("#accountSettingsForm");
    if (form) form.photoEditor = EnduroProfileCrop.install(form, state.settingsDraftCrop);
    enhanceCustomSelects(modalBody);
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
    if (lightboxImg) lightboxImg.src = "";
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
      ? `<img class="ymap-popup-img" src="${esc(r.photo)}" alt="${esc(r.name)}" onerror="this.style.display='none'">`
      : "";
    const links = getRentalLinks(r);
    const linksHtml = links.length
      ? `
        <div class="sources-row ymap-popup-links">
          ${links
            .map(
              (s) =>
                `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.shortLabel || s.label)} ↗</a>`
            )
            .join("")}
        </div>
      `
      : "";
    const hasCoords = Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng));
    const routeHtml = hasCoords
      ? `<a class="btn btn-sm" href="https://yandex.ru/maps/?rtext=~${encodeURIComponent(r.lat)},${encodeURIComponent(r.lng)}" target="_blank" rel="noopener noreferrer">Маршрут ↗</a>`
      : "";
    return `
      <div class="ymap-popup">
        <div class="ymap-popup-head">
          ${imgHtml}
          <div style="min-width:0; flex:1;">
            <div style="font-weight:800; font-size:13.5px; line-height:1.25;">#${num} ${esc(r.name)}</div>
            <div style="font-size:11.5px; color:var(--text-secondary); margin-top:2px;">${esc(r.address || r.district || "")}</div>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <span class="price-num" style="font-weight:800; color:var(--accent); font-size:13px;">${esc(formatRentalMinPrice(r))}</span>
          ${ratingLabel(r.rating,r.reviewsCount)}
        </div>
        ${linksHtml}
        <div class="ymap-popup-actions">
          <button class="btn btn-primary btn-sm" type="button" data-popup-open-rental="${esc(r.id)}">Парк и отзывы</button>
          ${routeHtml}
        </div>
      </div>
    `;
  }

  function selectRentalFromMap(rentalId) {
    state.selectedRentalId = rentalId;
    state.focusedRentalId = rentalId;
    state.selectedFromMap = true;
    renderActiveView({ openPopupId: rentalId });
    const listEl = viewRoot.querySelector(".rentals-list");
    const isListVisible = listEl && listEl.offsetParent !== null;
    if (isListVisible) {
      const card = viewRoot.querySelector(`[data-rental-card="${CSS.escape(rentalId)}"]`);
      if (card && typeof card.scrollIntoView === "function") {
        card.scrollIntoView({ behavior: scrollMotion(), block: "center" });
      }
    }
  }

  function makeYandexPinIcon(r, isSel) {
    const price = Number(rentalPrice(r));
    const label = r.season === "summer" && !r.liveTariffs ? "Сезон" :
      Number.isFinite(price) && price > 0 ? formatPrice(price) : "Запрос";
    return L.divIcon({
      className: "ymap-div-icon",
      html: `<div class="ymap-pin ${isSel ? "is-selected" : ""}">${esc(label)}</div>`,
      iconSize: [74, 30],
      iconAnchor: [37, 36]
    });
  }

  // У тесно расположенных баз оставляем точку до приближения карты.
  function layoutRentalPrices() {
    if (!yandexLeafletMap) return;
    const occupied = [];
    const size = yandexLeafletMap.getSize();
    const markers = Object.entries(yandexMarkersById);
    markers.sort(([a], [b]) => Number(b === state.selectedRentalId) - Number(a === state.selectedRentalId));
    for (const [id, marker] of markers) {
      const el = marker.getElement();
      if (!el) continue;
      const p = yandexLeafletMap.latLngToContainerPoint(marker.getLatLng());
      const selected = id === state.selectedRentalId;
      const compact = !selected && (p.x < 38 || p.x > size.x - 38 || p.y < 38 ||
        occupied.some(q => Math.abs(q.x - p.x) < 80 && Math.abs(q.y - p.y) < 40));
      el.classList.toggle("is-compact", compact);
      const visible = el.querySelector(".ymap-pin")?.textContent.trim();
      const title = marker.options.title;
      el.setAttribute("aria-label", visible && !title.toLowerCase().includes(visible.toLowerCase())
        ? visible + " · " + title : title);
      marker.setZIndexOffset(selected ? 2000 : compact ? 0 : 1000);
      if (!compact) occupied.push(p);
    }
  }

  function getYandexPopupOptions() {
    const mapWidth = yandexMapContainer ? yandexMapContainer.clientWidth : 480;
    const isNarrow = mapWidth > 0 && mapWidth < 430;
    const maxWidth = isNarrow ? Math.max(190, Math.min(236, mapWidth - 102)) : 260;
    return {
      maxWidth,
      autoPan: true,
      autoPanPaddingTopLeft: L.point(52, 12),
      autoPanPaddingBottomRight: L.point(12, 12)
    };
  }

  function openRentalMarkerPopup(marker, opts) {
    if (!yandexLeafletMap || !marker) return;
    const popupOpts = getYandexPopupOptions();
    const popup = marker.getPopup();
    if (popup) {
      popup.options.maxWidth = popupOpts.maxWidth;
      popup.options.autoPan = true;
      popup.options.autoPanPaddingTopLeft = popupOpts.autoPanPaddingTopLeft;
      popup.options.autoPanPaddingBottomRight = popupOpts.autoPanPaddingBottomRight;
    }
    yandexLeafletMap.invalidateSize(false);
    if (marker.isPopupOpen()) {
      marker.closePopup();
    }
    marker.openPopup();
    const openedPopup = marker.getPopup();
    if (openedPopup && typeof openedPopup.update === "function") {
      openedPopup.update();
    }
    if (opts && opts.ensureVisible) {
      requestAnimationFrame(() => {
        if (!yandexLeafletMap || !marker.isPopupOpen()) return;
        const popEl = yandexMapContainer && yandexMapContainer.querySelector(".leaflet-popup-content-wrapper");
        const mapRect = yandexMapContainer && yandexMapContainer.getBoundingClientRect();
        if (!popEl || !mapRect || mapRect.width === 0 || mapRect.height === 0) return;
        const popRect = popEl.getBoundingClientRect();
        let dx = 0;
        let dy = 0;
        const padLeft = 52;
        const padTop = 12;
        const padRight = 12;
        const padBottom = 12;
        if (popRect.top < mapRect.top + padTop) {
          dy = popRect.top - (mapRect.top + padTop);
        } else if (popRect.bottom > mapRect.bottom - padBottom) {
          dy = popRect.bottom - (mapRect.bottom - padBottom);
        }
        if (popRect.left < mapRect.left + padLeft) {
          dx = popRect.left - (mapRect.left + padLeft);
        } else if (popRect.right > mapRect.right - padRight) {
          dx = popRect.right - (mapRect.right - padRight);
        }
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          yandexLeafletMap.panBy([Math.round(dx), Math.round(dy)], { animate: false });
        }
      });
    }
  }

  const yandexTiles = "https://core-renderer-tiles.maps.yandex.net/tiles?l=map&x={x}&y={y}&z={z}&scale=1&lang=ru_RU";

  function syncYandexLeafletMap(filtered, options) {
    const opts = options || {};
    const slot = viewRoot.querySelector("#yandexLeafletSlot");
    if (!slot) {
      destroyYandexMap();
      return;
    }
    if(state.rentalsMobileView==="list" && window.matchMedia("(max-width: 820px)").matches)return;
    if(!slot.getClientRects().length)return;
    if (typeof L === "undefined") {
      slot.textContent="Карта загружается…";
      loadMap().then(ok=>{
        if(!slot.isConnected)return;
        if(ok)syncYandexLeafletMap(filtered,opts);
        else slot.textContent="Карта не загрузилась. Список баз и ссылки доступны.";
      });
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
        zoomAnimation: false,
        center: [55.7558, 37.6176],
        zoom: 9,
        zoomControl: true,
        attributionControl: false
      });

      L.tileLayer(yandexTiles, {
        maxZoom: 18,
        minZoom: 4,
        tileSize: 256
      }).addTo(yandexLeafletMap);

      yandexLeafletMap.on("moveend resize", layoutRentalPrices);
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
    const filterKey = withCoords.map((r) => `${r.id}:${getRentalNum(r)}:${rentalPrice(r)}`).join(",");

    yandexLeafletMap.invalidateSize(false);

    if (filterKey !== yandexLastFilterKey) {
      yandexMarkersLayer.clearLayers();
      yandexMarkersById = {};
      const popupOpts = getYandexPopupOptions();
      withCoords.forEach((r) => {
        const isSel = state.selectedRentalId === r.id;
        const marker = L.marker([Number(r.lat), Number(r.lng)], {
          title: `${r.name} · ${formatRentalMinPrice(r)}`,
          icon: makeYandexPinIcon(r, isSel),
          zIndexOffset: isSel ? 500 : 0
        });
        marker.bindTooltip(esc(marker.options.title), { direction: "top", offset: [0, -36] });
        marker.bindPopup(buildYandexPopupHtml(r), popupOpts);
        marker.on("click", () => selectRentalFromMap(r.id));
        marker.addTo(yandexMarkersLayer);
        yandexMarkersById[r.id] = marker;
      });
      yandexLastFilterKey = filterKey;
      if (!opts.flyToId && !opts.fitAll && withCoords.length > 0 && !state.selectedRentalId) {
        const bounds = L.latLngBounds(withCoords.map((r) => [Number(r.lat), Number(r.lng)]));
        yandexLeafletMap.fitBounds(bounds, { padding: [44, 44], maxZoom: 11, animate: false });
      }
    } else {
      withCoords.forEach((r) => {
        const marker = yandexMarkersById[r.id];
        if (marker) {
          const isSel = state.selectedRentalId === r.id;
          const title = r.name + " · " + formatRentalMinPrice(r);
          if (marker.options.title !== title) {
            marker.options.title = title;
            marker.setTooltipContent(esc(title));
          }
          marker.setIcon(makeYandexPinIcon(r, isSel));
          marker.setZIndexOffset(isSel ? 500 : 0);
          if (!marker.isPopupOpen()) {
            marker.setPopupContent(buildYandexPopupHtml(r));
          }
        }
      });
    }

    layoutRentalPrices();
    const reqSeq = ++yandexPopupSeq;

    if (opts.fitAll && withCoords.length > 0) {
      yandexLeafletMap.closePopup();
      const bounds = L.latLngBounds(withCoords.map((r) => [Number(r.lat), Number(r.lng)]));
      yandexLeafletMap.fitBounds(bounds, { padding: [44, 44], maxZoom: 11, animate: false });
    } else if (opts.flyToId && yandexMarkersById[opts.flyToId]) {
      const target = withCoords.find((r) => r.id === opts.flyToId);
      if (target) {
        const marker = yandexMarkersById[target.id];
        const targetZoom = 12;
        const mapSize = yandexLeafletMap.getSize();
        const pt = yandexLeafletMap.project([Number(target.lat), Number(target.lng)], targetZoom);
        const yOffset = Math.round(Math.min(110, Math.max(70, mapSize.y * 0.28)));
        const xOffset = mapSize.x > 0 && mapSize.x < 430 ? -24 : 0;
        const shiftedCenter = yandexLeafletMap.unproject(L.point(pt.x + xOffset, pt.y - yOffset), targetZoom);

        let opened = false;
        const finishOpen = () => {
          if (opened || reqSeq !== yandexPopupSeq || !yandexLeafletMap) return;
          opened = true;
          openRentalMarkerPopup(marker, { ensureVisible: true });
        };

        yandexLeafletMap.closePopup();
        yandexLeafletMap.once("moveend", finishOpen);
        yandexLeafletMap.flyTo(shiftedCenter, targetZoom, { duration: 0.35 });
        setTimeout(finishOpen, 420);
      }
    } else if (opts.openPopupId && yandexMarkersById[opts.openPopupId]) {
      openRentalMarkerPopup(yandexMarkersById[opts.openPopupId], { ensureVisible: true });
    }

    setTimeout(() => {
      if (yandexLeafletMap) yandexLeafletMap.invalidateSize(false);
    }, 80);
  }

  // При первом открытии отдаём управление браузеру между категориями.
  // При смене маршрута или фильтров старую очередь заменяет новый список.
  let firstShopList=true;
  function paintShopPage() {
    if (!verifiedCatalog && !catalogFailed && viewRoot.querySelector("[data-shop-intro]")) return;
    const deferred=firstShopList && !state.shopsSelectedId ? [] : null;
    const early=viewRoot.querySelector("[data-early-search]");
    const input=early?.elements.query;
    const keepFocus=input && input===document.activeElement;
    if (early && (early.dataset.submitted || catalogFailed)) state.shopsFilter.query=input.value.trim();
    const markup=renderShopsView(deferred);
    const current=viewRoot.querySelector("[data-shop-intro]");
    if (current && verifiedCatalog) {
      // Список и карточка используют одну сводку. Сохраняем первый кадр.
      const template=document.createElement("template");
      template.innerHTML=markup;
      const head=template.content.querySelector(".section-head");
      const caption=current.querySelector(".section-sub"),text=head.querySelector(".section-sub").textContent;
      if (caption.textContent!==text) caption.textContent=text;
      current.removeAttribute("data-shop-intro");
      current.lastElementChild.replaceWith(head.lastElementChild);
      head.remove();
      while (current.nextSibling) current.nextSibling.remove();
      current.after(template.content);
    } else viewRoot.innerHTML=markup;
    const search=viewRoot.querySelector("[data-shop-search-form] input");
    if (search && input) {
      search.value=input.value;
      if (keepFocus) {
        search.focus({preventScroll:true});
        search.setSelectionRange(input.selectionStart,input.selectionEnd);
      }
    }
    const list=viewRoot.querySelector(".shop-category-blocks");
    if (!list) return;
    firstShopList=false;
    appendInBatches(list, deferred);
  }

  // Main View Switch
  function renderActiveView(mapOpts) {
    window.EnduroEditor?.apply(DATA);
    if(["shops","profile","search"].includes(state.activeTab)||state.wishlist.length)ensureCatalog();
    club.merge();
    hideBikeTooltip();
    closeWishlistPopover();
    if (state.activeTab !== "rentals") {
      destroyYandexMap();
    }
    if (state.activeTab === "home" || state.activeTab === "pulse") {
      if (window.EnduroRideHome) {
        if (!viewRoot.querySelector("#homeRidePlanner")) {
          viewRoot.innerHTML = '<div id="homeRidePlanner"></div><div id="homeFeed"></div>';
        }
        // Сохраняем фокус и значения формы при позднем ответе ленты.
        (viewRoot.querySelector("#homeFeed") || viewRoot).innerHTML = renderHomeView();
      } else {
        viewRoot.innerHTML = renderHomeView();
      }
      const preview=viewRoot.querySelector("[data-home-catalog]");
      if(preview)preview.onclick=()=>{
        catalogFailed=false;
        preview.disabled=true;
        preview.textContent="Загружаем товары…";
        ensureCatalog();
      };
      const mount = viewRoot.querySelector("#homeRidePlanner");
      if (mount) window.EnduroRideHome?.render(mount, { events: DATA.events });
    } else if (state.activeTab === "ride") {
      viewRoot.innerHTML = "";
      if (window.EnduroRidePlanner) {
        window.EnduroRidePlanner.render(viewRoot, {
          search: new URLSearchParams(state.rideSearch),
          account: state.session?.nick,
          rentals: DATA.rentals,
          events: DATA.events
        });
      } else {
        viewRoot.innerHTML = '<h1>Мой выезд</h1><p>Подбор не загрузился. <a href="#/rentals">Открыть прокаты</a> или <a href="#/events">посмотреть календарь</a>.</p>';
      }
    } else if (state.activeTab === "search") {
      viewRoot.innerHTML = renderGlobalSearchView(state.searchQuery);
    } else if (state.activeTab === "news") {
      viewRoot.innerHTML = renderNewsView();
    } else if (state.activeTab === "rentals") {
      const early=viewRoot.querySelector("[data-rental-intro] #rentalSearch");
      const focused=early && early===document.activeElement;
      if (early && !state.selectedRentalId) state.rentalsFilter.query=early.value;
      mountRentalView(early);
      if (focused && !state.selectedRentalId) {
        const input=viewRoot.querySelector("#rentalSearch");
        input.focus({preventScroll:true});
        input.setSelectionRange(early.selectionStart,early.selectionEnd);
      }
      syncYandexLeafletMap(getFilteredRentals(), mapOpts);
    } else if (state.activeTab === "shops") {
      paintShopPage();
    } else if (state.activeTab === "events") {
      const field = document.activeElement?.id === "directorySearch" ? document.activeElement : null;
      const cursor = field?.selectionStart;
      viewRoot.innerHTML = renderEventsView();
      if (field) {
        const input = viewRoot.querySelector("#directorySearch");
        input.focus({preventScroll:true});
        input.setSelectionRange(cursor,cursor);
      }
    } else if (state.activeTab === "forum") {
      viewRoot.innerHTML = renderForumView();
      for(const log of viewRoot.querySelectorAll("[data-chat]"))log.scrollTop=log.scrollHeight;
    } else if (state.activeTab === "profile") {
      viewRoot.innerHTML = renderProfileView();
      syncBulkIndeterminate(viewRoot);
    }
    club.mount();
    enhanceCustomSelects(viewRoot);
    if (typeof queueNewsMetrics === "function") queueNewsMetrics();
  }

  // Toggle Actions (guarded by Auth!)
  // Public totals come only from the Worker; legacy local likes never seed it.
  let newsMetricsFlight = null;
  let lastNewsMetrics = "";
  let lastNewsMetricsAt = 0;
  let newsMetricsRevision = 0;
  const newsLikePending = new Set();
  function putNewsCounters(row, session) {
    if (!row || typeof row.article !== "string" ||
        !Number.isSafeInteger(row.likes) || row.likes < 0) return;
    if (!state.newsCounters) state.newsCounters = new Map();
    if (state.newsMetricsOwner !== session) {
      state.newsMetricsOwner = session;
      state.newsVerifiedLikes = new Set();
    }
    state.newsCounters.set(row.article, {likes:row.likes});
    if (session && row.liked === true) state.newsVerifiedLikes.add(row.article);
    else state.newsVerifiedLikes.delete(row.article);
  }

  function paintNewsCounters() {
    const likedTab=viewRoot.querySelector('[data-news-chip="liked"]');
    if(likedTab) likedTab.textContent="Понравившиеся ("+
      (state.session && state.newsMetricsOwner === state.session ? state.newsVerifiedLikes?.size || 0 : 0)+")";
    for (const card of viewRoot.querySelectorAll(".news-card-feed[data-news-id]")) {
      const row = state.newsCounters?.get(card.dataset.newsId);
      const like = card.querySelector("[data-like-news]");
      const liked = Boolean(state.session && state.newsMetricsOwner === state.session &&
        state.newsVerifiedLikes?.has(card.dataset.newsId));
      if (like) {
        like.classList.toggle("is-liked", liked);
        like.setAttribute("aria-pressed", String(liked));
        like.setAttribute("aria-label", (liked ? "Снять лайк" : "Поставить лайк")+" · "+(row?.likes??0));
        const label = like.querySelector("[data-news-like-count]");
        if (label) {
          label.textContent = String(row?.likes ?? 0);
          if(row) label.removeAttribute("title");
          else label.title = "Число лайков ещё не получено";
        }
      }
    }
  }

  function newsMetricIds() {
    return [...new Set(DATA.news.map(n => n.id).filter(id => /^[A-Za-z0-9_-]{1,120}$/.test(id)))];
  }

  function queueNewsMetrics(force = false) {
    if (document.hidden || !["news","profile"].includes(state.activeTab) && !state.lkOpen) return;
    const session = state.session;
    const articles = newsMetricIds();
    if (!articles.length) return;
    const key = articles.join(",");
    if (newsMetricsFlight) return;
    if (!force && state.newsMetricsOwner === session && key === lastNewsMetrics &&
        Date.now() - lastNewsMetricsAt < 45000) return;
    const revision = newsMetricsRevision;
    // Keep requests bounded even when a browser has an archive.
    const groups = [];
    for (let i=0;i<articles.length;i+=80) groups.push(articles.slice(i,i+80));
    newsMetricsFlight = Promise.all(groups.map(articles => riderRequest("newsStats", {articles}, true)))
      .then(results => {
        if (state.session !== session || newsMetricsRevision !== revision ||
            results.some(result=>!Array.isArray(result?.stats))) return;
        const old = state.newsMetricsOwner === session ? [...(state.newsVerifiedLikes || [])].sort().join(",") : "";
        for(const row of results.flatMap(result=>result.stats))putNewsCounters(row, session);
        const changed = old !== [...(state.newsVerifiedLikes || [])].sort().join(",");
        lastNewsMetrics = key;
        lastNewsMetricsAt = Date.now();
        paintNewsCounters();
        const typing=[...viewRoot.querySelectorAll("textarea,input[type=text]")].some(el=>el.value||el.matches(":focus"));
        if (changed && !typing && (state.activeTab === "news" && state.newsFilter === "liked" ||
            state.activeTab === "profile" && state.profileTab === "liked")) renderActiveView();
        if (state.lkOpen && changed) renderLkPanel();
      }).finally(() => {
        newsMetricsFlight = null;
        // The live feed may replace the initial articles while their counters are loading.
        if (state.session !== session || newsMetricsRevision !== revision ||
            newsMetricIds().join(",") !== key) queueNewsMetrics();
      });
  }

  async function toggleNewsLike(newsId) {
    if (!requireAuth("Войдите, чтобы ставить лайки новостям.")) return;
    if (!DATA.news.some(n => n.id === newsId) || newsLikePending.has(newsId)) return;
    const session = state.session;
    newsLikePending.add(newsId);
    try {
      if (state.newsMetricsOwner !== session || !state.newsCounters?.has(newsId)) {
        const response = await riderRequest("newsStats", {articles:[newsId]});
        if (!response?.stats?.[0] || state.session !== session) return;
        putNewsCounters(response.stats[0], session);
      }
      const active = !state.newsVerifiedLikes?.has(newsId);
      const result = await riderRequest("newsLike", {article:newsId, active});
      if (!result?.stat || state.session !== session) return;
      newsMetricsRevision++;
      putNewsCounters(result.stat, session);
      if (state.activeTab === "news" && state.newsFilter === "liked" || state.activeTab === "profile") renderActiveView();
      else paintNewsCounters();
      renderLkPanel();
    } finally { newsLikePending.delete(newsId); }
  }

  async function shareNews(article) {
    if (!DATA.news.some(n=>n.id===article)) return;
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "#/news/"+encodeURIComponent(article);
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({url:url.href});
        return;
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url.href);
      showToast("Ссылка скопирована");
    } catch {
      const dialog=document.createElement("dialog");
      dialog.className="club-dialog";
      const title=document.createElement("h2");
      title.textContent="Скопируй ссылку";
      const field=document.createElement("input");
      field.value=url.href;
      field.readOnly=true;
      field.setAttribute("aria-label","Ссылка на новость");
      const close=document.createElement("button");
      close.className="btn btn-primary";
      close.textContent="Закрыть";
      close.onclick=()=>dialog.close();
      dialog.onclose=()=>dialog.remove();
      dialog.append(title,field,close);
      document.body.append(dialog);
      dialog.showModal();
      field.focus();
      field.select();
    }
  }

  function toggleCommentLike(commentKey) {
    if (!requireAuth("Войдите, чтобы оценивать комментарии.")) return;
    const [newsId, commentId] = commentKey.split(":");
    const item = DATA.news.find((n) => n.id === newsId);
    const comment = item && item.comments ? item.comments.find((c) => c.id === commentId) : null;
    if (!comment) return;

    const previous=state.likedCommentKeys.slice(), likes=comment.likes;
    const idx = state.likedCommentKeys.indexOf(commentKey);
    if (idx === -1) {
      state.likedCommentKeys.push(commentKey);
      comment.likes = (comment.likes || 0) + 1;
    } else {
      state.likedCommentKeys.splice(idx, 1);
      comment.likes = Math.max(0, (comment.likes || 1) - 1);
    }
    if(!saveChange(()=>{state.likedCommentKeys=previous;comment.likes=likes;}))return;
    if(idx===-1)showToast("Добавлено в понравившиеся");
    renderActiveView();
    renderLkPanel();
  }

  function toggleForumLike(postId) {
    if (!requireAuth("Войдите, чтобы оценивать посты на форуме.")) return;
    const fp = DATA.forumPosts.find((p) => p.id === postId);
    if (!fp) return;
    const previous=state.likedForumPostIds.slice(), likes=fp.likes;
    const idx = state.likedForumPostIds.indexOf(postId);
    if (idx === -1) {
      state.likedForumPostIds.push(postId);
      fp.likes += 1;
    } else {
      state.likedForumPostIds.splice(idx, 1);
      fp.likes = Math.max(0, fp.likes - 1);
    }
    if(!saveChange(()=>{state.likedForumPostIds=previous;fp.likes=likes;}))return;
    renderActiveView();
    renderLkPanel();
  }

  function toggleForumReplyLike(replyKey) {
    if (!requireAuth("Войдите, чтобы оценивать ответы на форуме.")) return;
    const [postId, replyId] = replyKey.split(":");
    const fp = DATA.forumPosts.find((p) => p.id === postId);
    const rep = fp && fp.replies ? fp.replies.find((r) => r.id === replyId) : null;
    if (!rep) return;

    const previous=state.likedForumReplyKeys.slice(), likes=rep.likes;
    const idx = state.likedForumReplyKeys.indexOf(replyKey);
    if (idx === -1) {
      state.likedForumReplyKeys.push(replyKey);
      rep.likes = (rep.likes || 0) + 1;
    } else {
      state.likedForumReplyKeys.splice(idx, 1);
      rep.likes = Math.max(0, (rep.likes || 1) - 1);
    }
    if(!saveChange(()=>{state.likedForumReplyKeys=previous;rep.likes=likes;}))return;
    renderActiveView();
  }

  function toggleReviewLike(reviewKey) {
    if (!requireAuth("Войдите, чтобы оценивать отзывы.")) return;
    const [kind, parentId, reviewId] = reviewKey.split(":");
    const list = kind === "shop" ? DATA.products : DATA.events;
    const entity = list.find((x) => x.id === parentId);
    const rev = entity && entity.reviews ? entity.reviews.find((r) => r.id === reviewId) : null;
    if (!rev) return;

    const previous=state.likedReviewKeys.slice(), likes=rev.likes;
    const idx = state.likedReviewKeys.indexOf(reviewKey);
    if (idx === -1) {
      state.likedReviewKeys.push(reviewKey);
      rev.likes = (rev.likes || 0) + 1;
    } else {
      state.likedReviewKeys.splice(idx, 1);
      rev.likes = Math.max(0, (rev.likes || 1) - 1);
    }
    if(!saveChange(()=>{state.likedReviewKeys=previous;rev.likes=likes;}))return;
    renderActiveView();
  }

  function toggleFavorite(kind, id) {
    if (!requireAuth("Войдите, чтобы сохранять объекты в избранное.")) return;
    const arr = state.favorites[kind];
    if (!arr) return;
    const idx = arr.indexOf(id);
    const previous=arr.slice();
    if(idx===-1)arr.push(id);
    else arr.splice(idx,1);
    if(!saveChange(()=>state.favorites[kind]=previous))return;
    if(kind==="events")club.evaluate();
    showToast(idx===-1?"Добавлено в избранное":"Убрано из избранного");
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
      markNewsAsRead(opts.id);
      if (opts.openComments && !state.openCommentsNewsIds.includes(opts.id)) {
        state.openCommentsNewsIds.push(opts.id);
      }
      state.pendingScrollSelector = opts.openComments
        ? `#news-comments-${CSS.escape(opts.id)}`
        : `article.news-card-feed[data-news-id="${CSS.escape(opts.id)}"]`;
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

  function completeLogin(userProfile, toastMsg, serverOwner = false) {
    if (!serverOwner) {
      if (typeof dedicatedNewsAdmin === "undefined" || !dedicatedNewsAdmin) disconnectSiteAdminBrowser();
      if (newsAdminToken || newsAdminExpiry) clearSiteAdminSession(false);
    }
    if(state.session&&state.session.nick!==userProfile.nick)clearPrivateView();
    DATA.users[userProfile.nick] = userProfile;
    state.session = serverOwner ? { nick: userProfile.nick, serverOwner: true } : { nick: userProfile.nick };
    saveSession();
    if(typeof switchPrefs==="function") switchPrefs();
    if(serverOwner && userProfile.email && DATA.users[userProfile.nick]) DATA.users[userProfile.nick].email = userProfile.email;
    const persisted = saveUserData();
    updateAuthTopbar();
    closeModal(true);
    renderActiveView();
    if (persisted === false && userProfile.avatarUrl) return showToast("Вход выполнен, но фото не сохранилось. Освободи место в браузере и повтори загрузку в настройках.");
    if (toastMsg !== null) showToast(toastMsg || `Добро пожаловать, ${userProfile.nick}`);
  }

  function readImageFile(input, kind, callback) {
    return EnduroProfileCrop.upload(input, kind, url => {
      const form = input.form;
      const draft=state.settingsDraftCrop;
      const urlKey=kind==="banner"?"settingsDraftBannerUrl":"settingsDraftAvatarUrl";
      const previous = draft[kind], previousUrl = state[urlKey];
      draft[kind] = EnduroProfileCrop.normalize(null);
      callback(url);
      form.photoEditor.begin(kind, {previous, restore: () => callback(previousUrl)});
    }, showToast);
  }

  // Mobile Menu & Topbar Listeners
  const menuButton = document.getElementById("menuButton");
  const topbarEl = document.querySelector(".topbar");
  function setMobileMenu(open) {
    if (!topbarEl || !menuButton) return;
    topbarEl.classList.toggle("menu-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
    if(open)document.querySelector("#sectionNav button")?.focus({preventScroll:true});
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
      state.eventsFilter = { level: "all", type: "all" };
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
    globalSearchInput.addEventListener("keydown",event=>{
      if(event.isComposing)return;
      if(event.key==="Tab"){closeGlobalSearchDropdown();return}
      if(event.key==="Escape"&&!globalSearchDropdown.classList.contains("hidden")){
        event.preventDefault();event.stopPropagation();closeGlobalSearchDropdown();return;
      }
      if(!["ArrowDown","ArrowUp","Enter"].includes(event.key))return;
      if(event.key!=="Enter"&&globalSearchDropdown.classList.contains("hidden"))renderGlobalSearchDropdown(globalSearchInput.value);
      const buttons=[...globalSearchDropdown.querySelectorAll("button")];
      if(!buttons.length)return;
      const previous=buttons.findIndex(el=>el.getAttribute("aria-selected")==="true");
      if(event.key==="Enter"&&previous<0)return;
      event.preventDefault();
      if(event.key==="Enter"){buttons[previous].click();return}
      const selected=event.key==="ArrowDown"?(previous+1)%buttons.length:(previous<1?buttons.length-1:previous-1);
      buttons.forEach((b,i)=>b.setAttribute("aria-selected",String(i===selected)));
      globalSearchInput.setAttribute("aria-activedescendant",buttons[selected].id);
      buttons[selected].scrollIntoView({block:"nearest"});
    });
    globalSearchInput.addEventListener("input", (e) => {
      globalSearchDropdown.querySelector('[aria-selected="true"]')?.setAttribute("aria-selected","false");
      if(e.target.value.trim().length>=2)ensureCatalog();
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
      if(e.target.closest("[data-open-rental],[data-open-shop-product],[data-lk-open-event],[data-jump-news],[data-jump-forum]")){
        const query=globalSearchInput.value.trim();
        const results="#/search?q="+encodeURIComponent(query);
        if(query&&location.hash!==results)history.pushState(null,"",results);
      }
      const openRental = e.target.closest("[data-open-rental]");
      if (openRental) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        state.returnToSearch=true;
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
        state.shopsFilter.variantIdx = defaultVariantIndex(targetId);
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
        : `article.news-card-feed[data-news-id="${CSS.escape(notif.targetId)}"]`;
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
      navigateTo(shopProductHash(notif.targetId, state.shopsFilter.variantIdx));
    } else if (notif.nav === "events" && notif.targetId) {
      state.eventsFilter = { level: "all", type: "all" };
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

  profileDropdown.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (e.target.closest("[data-admin-reports]")) {
      toggleLkPanel(false);
      return openAdminReports();
    }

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
      await logoutProfile();
      return;
    }

    const tabBtn = e.target.closest("[data-lk-tab]");
    if (tabBtn) {
      state.lkTab = tabBtn.dataset.lkTab;
      state.lkPanelList = true;
      state.lkSelectedKeys.clear();
      renderLkPanel();
      profileDropdown.querySelector("[data-lk-back]").focus();
      return;
    }

    if (e.target.closest("[data-lk-back]")) {
      state.lkSelectedKeys.clear();
      state.lkPanelList = false;
      renderLkPanel();
      profileDropdown.querySelector(`[data-lk-tab="${state.lkTab}"]`).focus();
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
      state.shopsFilter.variantIdx = defaultVariantIndex(targetId);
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
    if (state.openShopAlertKey && !e.target.closest("#wishlistPopoverRoot") && !e.target.closest("[data-open-alert-menu], [data-wl-mode-btn]")) {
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
    if (e.key === "Tab" && state.modal.type && !document.querySelector("dialog[open]") && (!lightboxOverlay||lightboxOverlay.classList.contains("hidden"))) {
      const controls = Array.from(modalOverlay.querySelectorAll("button, input, select, textarea, summary, a[href], [tabindex]"))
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
      if(e.defaultPrevented||document.querySelector("dialog[open]"))return;
      const openSelect=document.querySelector(".cselect-wrap.is-open");
      if(openSelect){
        closeAllCustomSelects();
        openSelect.querySelector(".cselect-trigger")?.focus({preventScroll:true});
        return;
      }
      if (lightboxOverlay && !lightboxOverlay.classList.contains("hidden")) {
        closeLightbox();
        return;
      }
      if (!modalOverlay.classList.contains("hidden")) closeModal();
      if (!notifDropdown.classList.contains("hidden")) {toggleNotifDropdown(false);notifToggle.focus()}
      if (state.lkOpen) {toggleLkPanel(false);profileBtn.focus()}
      if (state.openShopAlertKey) closeWishlistPopover();
      closeGlobalSearchDropdown();
      hideBikeTooltip();
    }
  });

  window.addEventListener("resize", () => {
    if (state.openShopAlertKey) closeWishlistPopover();
    if(state.activeTab==="rentals"&&viewRoot.querySelector("#yandexLeafletSlot"))syncYandexLeafletMap(getFilteredRentals(),{fitAll:true});
    else if (yandexLeafletMap) yandexLeafletMap.invalidateSize();
  });

  window.addEventListener("hashchange", syncFromHash);

  // Delegated interactions inside viewRoot
  viewRoot.addEventListener("input",e=>{
    if (e.target.form?.id === "shopReviewForm") {
      const id = e.target.form.dataset.productId;
      const text = document.getElementById("shopReviewText").value;
      const rating = Number(document.getElementById("shopReviewRating").value);
      if (text || rating !== 5) state.shopReviewDrafts.set(id, {text, rating});
      else state.shopReviewDrafts.delete(id);
      return;
    }
    if(!e.target.matches(".comment-text-input"))return;
    const id=e.target.form.dataset.newsId;
    if(e.target.value)state.commentDrafts.set(id,e.target.value);
    else state.commentDrafts.delete(id);
  });
  viewRoot.addEventListener("click", async (e) => {
    const coverLocBtn = e.target.closest("[data-cover-location]");
    if (coverLocBtn) {
      if (state.featuredRentalId === coverLocBtn.dataset.coverLocation) return;
      state.featuredRentalId = coverLocBtn.dataset.coverLocation;
      viewRoot.querySelectorAll("[data-location-image]").forEach((photo) => {
        if(photo.dataset.locationImage===state.featuredRentalId&&photo.dataset.src)photo.src=photo.dataset.src;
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
      if(requireAuth("Войди, чтобы отправить жалобу."))openModal("report", reportBtn.dataset.reportKey, reportBtn.dataset.reportLabel);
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

    const photoPencil = e.target.closest("[data-open-photo-settings]");
    if (photoPencil) {
      const photoKind = photoPencil.dataset.openPhotoSettings;
      if (state.session && (state.viewingProfileNick || state.session.nick) === state.session.nick && ["avatar", "banner"].includes(photoKind)) {
        openModal("settings", null, {photoKind}, photoPencil);
      }
      return;
    }

    if (e.target.closest("[data-open-settings]")) {
      openModal("settings");
      return;
    }

    if (e.target.closest("[data-logout]")) {
      await logoutProfile();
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
      if(navJump.dataset.navJump==="news"){state.newsFilter="all";state.newsPage=1;state.searchQuery="";}
      navigateTo(`#/${navJump.dataset.navJump}`);
      return;
    }

    const searchNavBtn = e.target.closest("[data-search-nav]");
    if (searchNavBtn) {
      jumpToSearchSection(searchNavBtn.dataset.searchNav, searchNavBtn.dataset.searchNavLabel);
      return;
    }

    const refreshNewsBtn = e.target.closest("[data-refresh-news]");
    const coverHistoryAction = e.target.closest("[data-cover-history-action]")?.dataset.coverHistoryAction;
    if (coverHistoryAction) {
      if (coverHistoryAction === "save") void saveNewsCoverHistory();
      else void loadNewsCoverHistory(coverHistoryAction === "older");
      return;
    }
    if (refreshNewsBtn) {
      refreshNewsFeed(true);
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
          feedTop.scrollIntoView({ behavior: scrollMotion(), block: "start" });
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
        navigateTo("#/news");
      } else {
        markNewsAsRead(newsId);
        navigateTo(`#/news/${encodeURIComponent(newsId)}`);
      }
      return;
    }

    const newsSourceLink = e.target.closest("[data-news-source-link]");
    if (newsSourceLink) {
      markNewsAsRead(newsSourceLink.dataset.newsSourceLink);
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
    if (repostBtn) return shareNews(repostBtn.dataset.repostNews);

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
    const focusMapBtn = e.target.closest("[data-focus-rental-map]");
    if (focusMapBtn) {
      e.stopPropagation();
      const targetId = focusMapBtn.dataset.focusRentalMap;
      if(targetId!=="all"&&!getFilteredRentals().some(r=>r.id===targetId)){
        state.rentalsFilter={query:"",district:"all",bikeClass:"all",maxBudget:"all",onlyGear:false,onlyGuide:false,onlyFresh:false};
        state.searchQuery="";
      }
      if (targetId === "all") {
        state.focusedRentalId = null;
        state.selectedRentalId = null;
        state.selectedFromMap = false;
        renderActiveView({ fitAll: true });
      } else {
        state.focusedRentalId = targetId;
        state.selectedRentalId = targetId;
        state.selectedFromMap = false;
        state.rentalsMobileView = "map";
        renderActiveView({ flyToId: targetId, openPopupId: targetId });
        const mapEl = viewRoot.querySelector(".map-panel");
        if (mapEl && typeof mapEl.scrollIntoView === "function") {
          mapEl.scrollIntoView({ behavior: scrollMotion(), block: "nearest" });
        }
      }
      return;
    }

    const rentalsMobileBtn = e.target.closest("[data-rentals-mobile]");
    if (rentalsMobileBtn) {
      state.rentalsMobileView = rentalsMobileBtn.dataset.rentalsMobile;
      const mapOpts = state.rentalsMobileView === "map"
        ? (state.selectedRentalId ? { flyToId: state.selectedRentalId, openPopupId: state.selectedRentalId } : { fitAll: true })
        : undefined;
      renderActiveView(mapOpts);
      if (state.rentalsMobileView === "map" && yandexLeafletMap) {
        setTimeout(() => yandexLeafletMap?.invalidateSize(false), 80);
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
        card.scrollIntoView({ behavior: scrollMotion(), block: "center" });
      }
      return;
    }

    const openRentalEl = e.target.closest("[data-open-rental]");
    if (openRentalEl) {
      e.stopPropagation();
      state.returnToSearch=state.activeTab==="search";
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

    const wlModeBtn = e.target.closest("[data-wl-mode-btn]");
    if (wlModeBtn) {
      if (!requireAuth()) return;
      const wl = state.wishlist.find((w) => w.id === wlModeBtn.dataset.wlModeId);
      const nextMode = wlModeBtn.dataset.wlMode;
      if(wl&&nextMode==="below"){
        const product=DATA.products.find(p=>p.id===wl.productId);
        if(!product)return showToast("Товар временно недоступен");
        state.alertDraftMode="below";
        openWishlistPopover(wlModeBtn,product,wl.variantLabel,"wish:"+wl.id,getProductMinInStock(product,wl.variantLabel));
        if(wl.targetPrice)wishlistPopoverRoot.querySelector("#inlineAlertPrice").value=wl.targetPrice;
        return;
      }
      if (wl && nextMode && wl.mode !== nextMode) {
        const previous=wl.mode;
        wl.mode = nextMode;
        if(!saveChange(()=>wl.mode=previous))return;
        renderActiveView();
        showToast("Условие оповещения обновлено");
      }
      return;
    }

    const removeWlBtn = e.target.closest("[data-remove-wishlist]");
    if (removeWlBtn) {
      if (!requireAuth()) return;
      const previous=state.wishlist;
      state.wishlist = state.wishlist.filter((w) => w.id !== removeWlBtn.dataset.removeWishlist);
      if(!saveChange(()=>state.wishlist=previous))return;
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
      const subscription = state.wishlist.find((entry) => entry.productId === prod?.id && entry.variantLabel === variantLabel);
      state.alertDraftMode = subscription?.mode || openAlertBtn.dataset.alertMode || "discount";
      openWishlistPopover(openAlertBtn, prod, variantLabel, key, bestPrice);
      return;
    }

    const openShopProductEl = e.target.closest("[data-open-shop-product]");
    if (openShopProductEl) {
      const targetId = openShopProductEl.dataset.openShopProduct;
      state.shopsFilter.category = "all";
      state.shopsSelectedId = targetId;
      state.shopsFilter.productId = targetId;
      state.shopsFilter.variantIdx=Number(openShopProductEl.dataset.variantIdx??defaultVariantIndex(targetId));
      state.shopsFilter.galleryIdx = 0;
      navigateTo(shopProductHash(targetId, state.shopsFilter.variantIdx, openShopProductEl.dataset.variantLabel));
      return;
    }

    if (e.target.closest("[data-shop-back-catalog]")) {
      state.openShopAlertKey = null;
      navigateTo("#/shops");
      return;
    }

    const shopViewBtn = e.target.closest("[data-shop-view]");
    if (shopViewBtn) {
      state.shopsCatalogView = shopViewBtn.dataset.shopView === "list" ? "list" : "grid";
      try {
        localStorage.setItem("enduro.shops.catalogView", state.shopsCatalogView);
      } catch {
        // The current view still works if storage is unavailable.
      }
      renderActiveView();
      viewRoot.querySelector('[data-shop-view][aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }

    const filterToggle = e.target.closest("[data-shop-toggle-filters]");
    if (filterToggle) {
      state.shopsFiltersOpen = !state.shopsFiltersOpen;
      filterToggle.setAttribute("aria-expanded", String(state.shopsFiltersOpen));
      viewRoot.querySelector(".shop-catalog-sidebar")?.classList.toggle("is-open", state.shopsFiltersOpen);
      return;
    }

    if(e.target.closest("[data-retry-catalog]")){catalogFailed=false;renderActiveView();return;}
    if (e.target.closest("[data-shop-reset]")) {
      club.resetBikeFilter();
      Object.assign(state.shopsFilter, { brand: "", size: "", maxPrice: "", query: "", subcategory: "all" });
      state.shopVisibleCounts.clear();
      renderActiveView();
      viewRoot.querySelector("[data-shop-search-form] input")?.focus({ preventScroll: true });
      return;
    }

    const shopCatBtn = e.target.closest("[data-shop-cat]");
    if (shopCatBtn) {
      state.shopsFilter.category = shopCatBtn.dataset.shopCat;
      state.shopsFilter.subcategory = shopCatBtn.dataset.shopSubcatJump || "all";
      state.shopsFilter.brand = "";
      state.shopsFilter.size = "";
      state.shopsFiltersOpen = false;
      state.shopVisibleCounts.clear();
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
      setShopSubcategory(shopSubcatBtn.dataset.shopSubcat);
      viewRoot.querySelector('[data-shop-subcat][aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }

    const selectProductBtn = e.target.closest("[data-select-product], [data-shop-card]");
    if (selectProductBtn) {
      const targetId = selectProductBtn.dataset.selectProduct || selectProductBtn.dataset.shopCard;
      state.shopsSelectedId = targetId;
      state.shopsFilter.productId = targetId;
      state.shopsFilter.variantIdx = Number(selectProductBtn.dataset.variantIdx ?? defaultVariantIndex(targetId));
      state.shopsFilter.galleryIdx = 0;
      state.openShopAlertKey = null;
      navigateTo(shopProductHash(targetId, state.shopsFilter.variantIdx));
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
      const index = Number(selectVariantBtn.dataset.selectVariant);
      if (index === state.shopsFilter.variantIdx && !state.shopsFilter.missingVariant) return;
      const sizeGuideOpen = viewRoot.querySelector(".shop-size-guide")?.open;
      state.shopsFilter.variantIdx = index;
      state.shopsFilter.galleryIdx = 0;
      state.shopsFilter.missingVariant = false;
      history.replaceState(null, "", shopProductHash(state.shopsSelectedId, index));
      closeWishlistPopover();
      renderActiveView();
      const sizeGuide = viewRoot.querySelector(".shop-size-guide");
      if (sizeGuideOpen && sizeGuide) sizeGuide.open = true;
      viewRoot.querySelector('[data-select-variant][aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }

    const likeReviewBtn = e.target.closest("[data-like-review]");
    if (likeReviewBtn) return toggleReviewLike(likeReviewBtn.dataset.likeReview);

    // Events
    const dateBtn = e.target.closest("[data-day], [data-month], [data-calendar-reset]");
    if (dateBtn) {
      history.replaceState(null,"","#/events");
      state.expandedEventId = null;
      state.eventDay = dateBtn.dataset.day || null;
      state.eventMonth = dateBtn.dataset.month || state.eventDay?.slice(0, 7) || null;
      if (dateBtn.hasAttribute("data-calendar-reset")) {
        state.eventsFilter = {level:"all", type:"all"};
        state.searchQuery = "";
      }
      const prev = dateBtn.matches(".race-switch button:first-child");
      renderActiveView();
      if (dateBtn.dataset.month) {
        viewRoot.querySelector(prev ? ".race-switch button:first-child" : ".race-switch button:last-child")?.focus({preventScroll:true});
      } else if (state.eventDay && window.matchMedia("(max-width: 860px)").matches) {
        const agenda = viewRoot.querySelector(".race-agenda");
        agenda.focus({preventScroll:true});
        agenda.scrollIntoView({block:"start"});
      } else {
        viewRoot.querySelector('.race-day[aria-pressed="true"]')?.focus({preventScroll:true});
      }
      return;
    }

    const toggleEvExpand = e.target.closest("[data-toggle-event-expand]");
    if (toggleEvExpand) {
      if (Date.now() - state.justSwipedAt < 250) return;
      const evId = toggleEvExpand.dataset.toggleEventExpand;
      state.eventDay = viewRoot.querySelector('.race-day[aria-pressed="true"]')?.dataset.day;
      state.expandedEventId = state.expandedEventId === evId ? null : evId;
      history.replaceState(null,"",state.expandedEventId?"#/events/"+encodeURIComponent(evId):"#/events");
      if (!state.expandedEventId) state.openEventReviewsIds = state.openEventReviewsIds.filter(id => id !== evId);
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
          let copied=false;
          try {
            await navigator.clipboard.writeText(`${window.location.href.split("#")[0]}#/forum/${fp.id}`);
            copied=true;
          } catch {}
          saveUserData();
          renderActiveView();
          showToast(copied?"Ссылка на пост скопирована":"Не удалось скопировать ссылку");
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
    if (e.target.matches("[data-shop-sort]")) {
      state.shopsFilter.sort = e.target.value;
      state.shopVisibleCounts.clear();
      renderActiveView();
      viewRoot.querySelector("[data-shop-sort]")?.nextElementSibling?.focus({ preventScroll: true });
      return;
    }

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
    if (e.target.matches("[data-calendar-filter]")) {
      const key = e.target.dataset.calendarFilter;
      state.eventsFilter[key] = e.target.value;
      history.replaceState(null,"","#/events");
      state.eventMonth = state.eventDay = state.expandedEventId = null;
      renderActiveView();
      viewRoot.querySelector('[data-calendar-filter="' + key + '"]')?.nextElementSibling?.focus({preventScroll:true});
      return;
    }
    if (id === "rentalDistrict") {
      state.rentalsFilter.district = e.target.value;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalClass") {
      state.rentalsFilter.bikeClass = e.target.value;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalBudget") {
      state.rentalsFilter.maxBudget = e.target.value;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalOnlyGear") {
      state.rentalsFilter.onlyGear = e.target.checked;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalOnlyGuide") {
      state.rentalsFilter.onlyGuide = e.target.checked;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalOnlyFresh") {
      state.rentalsFilter.onlyFresh = e.target.checked;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (e.target.classList.contains("wishlist-mode-select")) {
      const wl = state.wishlist.find((w) => w.id === e.target.dataset.wlModeId);
      if (wl) {
        const previous=wl.mode;
        if(e.target.value==="below"){
          e.target.value=previous;
          const product=DATA.products.find(p=>p.id===wl.productId);
          if(!product)return showToast("Товар временно недоступен");
          state.alertDraftMode="below";
          openWishlistPopover(e.target,product,wl.variantLabel,"wish:"+wl.id,getProductMinInStock(product,wl.variantLabel));
          return;
        }
        wl.mode = e.target.value;
        if(!saveChange(()=>{wl.mode=previous;e.target.value=previous;}))return;
        renderActiveView();
        showToast("Условие оповещения обновлено");
      }
    }
  });

  // viewRoot submit events (News comment, Wishlist save, Shop review, Event review, Forum post, Forum reply)
  viewRoot.addEventListener("submit", async (e) => {
    if (e.target.matches("[data-shop-search-form], [data-shop-filter-form]")) {
      e.preventDefault();
      const form = new FormData(e.target);
      if (form.has("query")) {
        state.shopsFilter.query = form.get("query").trim();
      } else {
        for (const name of ["brand", "size", "maxPrice"]) state.shopsFilter[name] = form.get(name);
        state.shopsFiltersOpen = false;
      }
      state.shopVisibleCounts.clear();
      renderActiveView();
      viewRoot.querySelector("[data-shop-search-form] input")?.focus({ preventScroll: true });
      return;
    }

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

      if (!await publishEntry(e.target,"comment",newsId,text,{replyTo:replyAuthor})) return;
      state.commentDrafts.delete(newsId);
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

      const draft = state.shopReviewDrafts.get(product.id);
      const savedReview=await publishEntry(e.target,"products",product.id,text,{rating});
      if(!savedReview)return;
      acceptReview(product,savedReview,user.nick,rating,text);
      if (state.shopReviewDrafts.get(product.id) === draft) state.shopReviewDrafts.delete(product.id);

      renderActiveView();
      showToast(`Отзыв сохранён`);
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

      const savedReview=await publishEntry(e.target,"events",ev.id,text,{rating});
      if(!savedReview)return;
      acceptReview(ev,savedReview,user.nick,rating,text);

      renderActiveView();
      showToast(`Отзыв сохранён`);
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

      if (!await publishEntry(e.target,"post","",text,{tag,motif})) return;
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
      const sticker=e.target.dataset.sticker||"";
      if(!text)text=EnduroForum.caption(sticker);
      if (!text) return showToast("Введите текст ответа или выбери стикер");
      if (!await publishEntry(e.target,"reply",fpId,text,{replyTo:replyAuthor,sticker})) return;
      state.replyingForumTo = { postId: null, author: null };
      renderActiveView();
      showToast("Ответ добавлен");
    }
  });

  // Floating Wishlist Popover Events (body-level #wishlistPopoverRoot)
  if (wishlistPopoverRoot) {
    wishlistPopoverRoot.addEventListener("keydown",event=>{
      if(event.key!=="Tab")return;
      const fields=[...wishlistPopoverRoot.querySelectorAll("input,button")].filter(x=>!x.disabled&&x.getClientRects().length);
      if(event.shiftKey&&event.target===fields[0]){event.preventDefault();fields.at(-1)?.focus();}
      else if(!event.shiftKey&&event.target===fields.at(-1)){event.preventDefault();fields[0]?.focus();}
    });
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
          if (field) {
            const active=state.alertDraftMode==="below";
            field.classList.toggle("hidden",!active);
            const input=field.querySelector("input");
            input.disabled=!active;
            input.required=active;
          }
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
      if (mode === "below" && (!Number.isInteger(targetPrice) || targetPrice < 1)) {
        return showToast("Укажите корректный порог цены в ₽");
      }

      const previousWishlist=structuredClone(state.wishlist);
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

      if(!saveChange(()=>state.wishlist=previousWishlist))return;
      closeWishlistPopover();
      renderActiveView();
      club.evaluate();
      showToast("Добавлено в список желаемого");
    });
  }

  // Modal Body Events (Rental Modal, Auth Modal, Settings Modal, Report Modal)
  modalBody.addEventListener("click", async (e) => {
    const renew=e.target.closest("[data-renew-recovery]");
    if(renew){
      const session=state.session;
      const field=modalBody.querySelector("#renewPassword");
      if(!field.value){field.focus();return showToast("Введи текущий пароль.");}
      const password=field.value;
      field.value="";
      renew.disabled=true;
      try {
        const result=await riderRequest("renewRecovery",{password});
        if(session===state.session&&renew.isConnected&&result?.recovery)showRecovery(result.recovery);
      }finally{renew.disabled=false;}
      return;
    }
    if(e.target.closest("[data-import-demo]")){
      const session=state.session;
      ensureCatalog();
      await catalogLoading;
      if(session!==state.session||state.modal.type!=="settings")return;
      if(!verifiedCatalog)return showToast("Перенос отложен. Обнови страницу после загрузки каталога.");
      if(importDemo()){closeModal(true);renderActiveView();showToast("Данные демоверсии перенесены");}
      else showToast("Не удалось сохранить перенос. Проверь место в браузере.");
      return;
    }
    const lbTarget = e.target.closest("[data-lightbox-src]");
    if (lbTarget) {
      e.stopPropagation();
      openLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxCaption || lbTarget.getAttribute("alt") || "");
      return;
    }

    const focusMapBtn = e.target.closest("[data-focus-rental-map]");
    if (focusMapBtn) {
      const targetId = focusMapBtn.dataset.focusRentalMap;
      if(targetId!=="all"&&!getFilteredRentals().some(r=>r.id===targetId)){
        state.rentalsFilter={query:"",district:"all",bikeClass:"all",maxBudget:"all",onlyGear:false,onlyGuide:false,onlyFresh:false};
        state.searchQuery="";
      }
      state.activeTab = "rentals";
      syncNavActiveState();
      if (targetId === "all") {
        state.focusedRentalId = null;
        state.selectedRentalId = null;
        state.selectedFromMap = false;
        closeModal(true);
        if (window.location.hash !== "#/rentals") {
          window.history.replaceState(null, "", "#/rentals");
        }
        renderActiveView({ fitAll: true });
      } else {
        state.focusedRentalId = targetId;
        state.selectedRentalId = targetId;
        state.selectedFromMap = false;
        state.rentalsMobileView = "map";
        closeModal(true);
        if (window.location.hash !== "#/rentals") {
          window.history.replaceState(null, "", "#/rentals");
        }
        renderActiveView({ flyToId: targetId, openPopupId: targetId });
        const mapEl = viewRoot.querySelector(".map-panel");
        if (mapEl && typeof mapEl.scrollIntoView === "function") {
          mapEl.scrollIntoView({ behavior: scrollMotion(), block: "nearest" });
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
      if(requireAuth("Войди, чтобы отправить жалобу."))openModal("report", reportBtn.dataset.reportKey, reportBtn.dataset.reportLabel);
      return;
    }

    if (e.target.closest("[data-close-modal]")) {
      closeModal();
      return;
    }

    const authTabBtn = e.target.closest("[data-auth-tab]");
    if (authTabBtn) {
      cancelAuth();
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

    function switchSettingsTab(tabId) {
      state.settingsTab = tabId;
      modalBody.querySelectorAll("[data-settings-tab]").forEach((btn) => {
        const active = btn.dataset.settingsTab === tabId;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
      modalBody.querySelectorAll("[data-settings-panel]").forEach((panel) => {
        const active = panel.dataset.settingsPanel === tabId;
        panel.classList.toggle("is-active", active);
        panel.classList.toggle("hidden", !active);
      });
      const body = modalBody.querySelector(".settings-body");
      if (body) body.scrollTop = 0;
    }

    function updateSettingsLivePreview() {
      if (state.modal.type !== "settings") return;
      const user = getCurrentUser();
      if (!user) return;
      const nickInput = document.getElementById("setNick");
      const bikeInput = document.getElementById("setBike");
      const cityInput = document.getElementById("setCity");
      const numInput = document.getElementById("setRiderNumber");
      const nickVal = (nickInput ? nickInput.value.trim() : "") || user.nick;
      const bikeVal = (bikeInput ? bikeInput.value.trim() : "") || "Эндуро райдер";
      const cityVal = cityInput ? cityInput.value.trim() : user.city || "";
      const numVal = numInput ? numInput.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 3) : state.settingsDraftRiderNumber;
      const ringVal = state.settingsDraftAvatarRing || "#F2F4F7";
      const previewUser = {
        nick: nickVal,
        initials: getInitials(nickVal),
        riderNumber: numVal,
        avatarRing: ringVal,
        avatarPreset: normalizeAvatarPreset(state.settingsDraftAvatarPreset || "emblem:visor"),
        avatarUrl: state.settingsDraftAvatarUrl || null,
        avatarCrop: state.settingsDraftCrop.avatar,
        bannerCrop: state.settingsDraftCrop.banner,
        bannerPreset: normalizeBannerPreset(state.settingsDraftBannerPreset || "blank"),
        bannerUrl: state.settingsDraftBannerUrl || null
      };

      const bannerArt = document.getElementById("settingsPreviewBannerArt");
      if (bannerArt) bannerArt.innerHTML = renderBannerArtwork(previewUser);
      const avatarEl = document.getElementById("settingsPreviewAvatar");
      if (avatarEl) {
        avatarEl.innerHTML = renderAvatarInner(previewUser);
        avatarEl.style.setProperty("--avatar-ring", ringVal);
      }
      const nickEl = document.getElementById("settingsPreviewNick");
      if (nickEl) nickEl.textContent = nickVal;
      const numEl = document.getElementById("settingsPreviewNum");
      if (numEl) numEl.textContent = numVal ? `#${numVal}` : "";
      const bikeEl = document.getElementById("settingsPreviewBike");
      if (bikeEl) bikeEl.textContent = [bikeVal, cityVal].filter(Boolean).join(" · ");
    }

    const ringBtn = e.target.closest("[data-set-avatar-ring]");
    if (ringBtn) {
      state.settingsDraftAvatarRing = ringBtn.dataset.setAvatarRing;
      modalBody.querySelectorAll("[data-set-avatar-ring]").forEach((btn) => {
        const active = btn === ringBtn;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      });
      updateSettingsLivePreview();
      return;
    }

    const settingsTabBtn = e.target.closest("[data-settings-tab]");
    if (settingsTabBtn) {
      switchSettingsTab(settingsTabBtn.dataset.settingsTab);
      return;
    }

    function updatePresetSwatches(attrName, activeVal, fileInputId, fileBtnText) {
      modalBody.querySelectorAll(`[${attrName}]`).forEach((btn) => {
        const isActive = activeVal !== null && btn.getAttribute(attrName) === activeVal;
        btn.classList.toggle("is-active", isActive);
        if (btn.hasAttribute("aria-pressed")) {
          btn.setAttribute("aria-pressed", isActive ? "true" : "false");
        }
      });
      const fileInput = fileInputId ? document.getElementById(fileInputId) : null;
      const labelSpan = fileInput && fileInput.parentElement ? fileInput.parentElement.querySelector("span:not(.settings-upload-icon)") : null;
      if (labelSpan && fileBtnText) {
        labelSpan.textContent = fileBtnText;
      }
    }

    const setAvPreset = e.target.closest("[data-set-avatar-preset]");
    if (setAvPreset) {
      if (!AVATAR_EMBLEM_PRESETS.some(({id}) => id === setAvPreset.dataset.setAvatarPreset)) return;
      setAvPreset.form.photoEditor.cancel("avatar");
      state.settingsDraftAvatarPreset = setAvPreset.dataset.setAvatarPreset;
      EnduroProfileCrop.cancel(document.getElementById("setAvatarFile"));
      state.settingsDraftCrop.avatar = null;
      state.settingsDraftAvatarUrl = null;
      updatePresetSwatches("data-set-avatar-preset", state.settingsDraftAvatarPreset);
      updateSettingsLivePreview();
      setAvPreset.form.photoEditor.refresh();
      return;
    }

    const setBnPreset = e.target.closest("[data-set-banner-draft]");
    if (setBnPreset) {
      if (setBnPreset.dataset.setBannerDraft!=="blank"&&!BANNER_GFX_PRESETS.some(({id}) => id === setBnPreset.dataset.setBannerDraft)) return;
      setBnPreset.form.photoEditor.cancel("banner");
      state.settingsDraftBannerPreset = setBnPreset.dataset.setBannerDraft;
      EnduroProfileCrop.cancel(document.getElementById("setBannerFile"));
      state.settingsDraftCrop.banner = null;
      state.settingsDraftBannerUrl = null;
      updatePresetSwatches("data-set-banner-draft", state.settingsDraftBannerPreset);
      updateSettingsLivePreview();
      setBnPreset.form.photoEditor.refresh();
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
    if (e.target.id === "privPublic") {
      document.getElementById("privacyOptions").disabled = !e.target.checked;
      return;
    }

    function markPhotoChoice(attrName, fileInputId, text, preset) {
      modalBody.querySelectorAll(`[${attrName}]`).forEach((btn) => {
        const active = btn.getAttribute(attrName) === preset;
        btn.classList.toggle("is-active", active);
        if (btn.hasAttribute("aria-pressed")) btn.setAttribute("aria-pressed", String(active));
      });
      const fileInput = document.getElementById(fileInputId);
      const labelSpan = fileInput && fileInput.parentElement ? fileInput.parentElement.querySelector("span:not(.settings-upload-icon)") : null;
      if (labelSpan) labelSpan.textContent = text;
    }

    function syncSettingsPreviewAfterUpload() {
      if (state.modal.type !== "settings") return;
      const user = getCurrentUser();
      if (!user) return;
      const nickInput = document.getElementById("setNick");
      const bikeInput = document.getElementById("setBike");
      const cityInput = document.getElementById("setCity");
      const nickVal = (nickInput ? nickInput.value.trim() : "") || user.nick;
      const bikeVal = (bikeInput ? bikeInput.value.trim() : "") || "Эндуро райдер";
      const cityVal = cityInput ? cityInput.value.trim() : user.city || "";
      const ringVal = state.settingsDraftAvatarRing || "#F2F4F7";
      const previewUser = {
        nick: nickVal,
        initials: getInitials(nickVal),
        riderNumber: state.settingsDraftRiderNumber,
        avatarRing: ringVal,
        avatarPreset: normalizeAvatarPreset(state.settingsDraftAvatarPreset || "emblem:visor"),
        avatarUrl: state.settingsDraftAvatarUrl || null,
        avatarCrop: state.settingsDraftCrop.avatar,
        bannerCrop: state.settingsDraftCrop.banner,
        bannerPreset: normalizeBannerPreset(state.settingsDraftBannerPreset || "blank"),
        bannerUrl: state.settingsDraftBannerUrl || null
      };
      const bannerArt = document.getElementById("settingsPreviewBannerArt");
      if (bannerArt) bannerArt.innerHTML = renderBannerArtwork(previewUser);
      const avatarEl = document.getElementById("settingsPreviewAvatar");
      if (avatarEl) {
        avatarEl.innerHTML = renderAvatarInner(previewUser);
        avatarEl.style.setProperty("--avatar-ring", ringVal);
      }
      const nickEl = document.getElementById("settingsPreviewNick");
      if (nickEl) nickEl.textContent = nickVal;
      const bikeEl = document.getElementById("settingsPreviewBike");
      if (bikeEl) bikeEl.textContent = [bikeVal, cityVal].filter(Boolean).join(" · ");
    }

    if (e.target.id === "setAvatarFile") {
      readImageFile(e.target, "avatar", url => {
        state.settingsDraftAvatarUrl = url;
        markPhotoChoice("data-set-avatar-preset", null, null, url ? null : state.settingsDraftAvatarPreset);
        syncSettingsPreviewAfterUpload();
      });
    } else if (e.target.name === "reportReason") {
      const form = e.target.closest("#reportForm");
      if (form) {
        form.querySelectorAll(".alert-option").forEach((lbl) => {
          const inp = lbl.querySelector("input[name='reportReason']");
          lbl.classList.toggle("is-selected", Boolean(inp && inp.checked));
        });
      }
    } else if (e.target.id === "setBannerFile") {
      readImageFile(e.target, "banner", url => {
        state.settingsDraftBannerUrl = url;
        markPhotoChoice("data-set-banner-draft", null, null, url ? null : state.settingsDraftBannerPreset);
        syncSettingsPreviewAfterUpload();
      });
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
      state.authDraftPhone = e.target.value;
      document.getElementById("ownerCodeField")?.classList.toggle("hidden",!e.target.value.includes("@"));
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

      setInlineFieldError("regPassError", pass && (pass.length < 12 || pass.length > 128) ? "Пароль должен содержать от 12 до 128 символов" : "");
      setInlineFieldError("regConfirmError", conf && conf !== pass ? "Пароли не совпадают" : "");
      return;
    }

    if (id === "setStatus") {
      document.getElementById("settingsPreviewStatus").textContent = e.target.value.trim();
      return;
    }

    if (id === "setNick" || id === "setBike" || id === "setCity" || id === "setRiderNumber") {
      const user = getCurrentUser();
      const nickInput = document.getElementById("setNick");
      const bikeInput = document.getElementById("setBike");
      const cityInput = document.getElementById("setCity");
      const numInput = document.getElementById("setRiderNumber");
      const nickVal = (nickInput ? nickInput.value.trim() : "") || (user ? user.nick : "");
      const bikeVal = (bikeInput ? bikeInput.value.trim() : "") || "Эндуро райдер";
      const cityVal = cityInput ? cityInput.value.trim() : (user && user.city) || "";
      if (id === "setRiderNumber" && numInput) {
        const cleanNum = numInput.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 3);
        if (cleanNum !== numInput.value) numInput.value = cleanNum;
        state.settingsDraftRiderNumber = cleanNum;
      }
      const numVal = state.settingsDraftRiderNumber;
      const initials = getInitials(nickVal);
      const nickEl = document.getElementById("settingsPreviewNick");
      if (nickEl) nickEl.textContent = nickVal;
      const numEl = document.getElementById("settingsPreviewNum");
      if (numEl) numEl.textContent = numVal ? `#${numVal}` : "";
      const bikeEl = document.getElementById("settingsPreviewBike");
      if (bikeEl) bikeEl.textContent = [bikeVal, cityVal].filter(Boolean).join(" · ");
      const avatarEl = document.getElementById("settingsPreviewAvatar");
      if (avatarEl && !state.settingsDraftAvatarUrl) {
        avatarEl.innerHTML = renderAvatarPresetVisual(state.settingsDraftAvatarPreset || "emblem:visor", numVal, initials);
      }
      return;
    }

    if (id === "regEmail") {
      const email = e.target.value.trim();
      setInlineFieldError("regEmailError", email && !isValidEmail(email) ? "Некорректный формат email" : "");
    }
  });

  modalBody.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.closest("#accountSettingsForm") && e.target.tagName === "INPUT" && !["file", "range"].includes(e.target.type)) {
      e.preventDefault();
      const form = e.target.closest("#accountSettingsForm");
      const inputs = Array.from(form.querySelectorAll("input:not([type='file']):not([type='checkbox']):not([type='range']):not(.hidden)"));
      const curIdx = inputs.indexOf(e.target);
      if (curIdx !== -1 && curIdx + 1 < inputs.length) {
        inputs[curIdx + 1].focus();
      }
    }
  });

  modalBody.addEventListener("submit", async (e) => {
    if (e.target.querySelector("[data-photo-pending]")) {
      e.preventDefault();
      return showToast("Дождитесь загрузки фото.");
    }
    if (e.target.hasAttribute("data-photo-editing")) {
      e.preventDefault();
      if (e.target.id === "accountSettingsForm" && state.settingsTab !== "appearance") {
        e.target.querySelector('[data-settings-tab="appearance"]')?.click();
      }
      e.target.querySelector("[data-frame-done]")?.focus();
      return showToast("Нажмите «Готово» или отмените кадрирование.");
    }
    if (e.target.id === "rentalReviewForm") {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставить отзыв о прокате.")) return;
      const user = getCurrentUser();
      const rental = DATA.rentals.find((r) => r.id === e.target.dataset.rentalId);
      if (!rental) return;

      const rating = Number(document.getElementById("reviewRating").value);
      const text = document.getElementById("reviewText").value.trim();

      if (!Array.isArray(rental.reviews)) rental.reviews = [];
      const savedReview=await publishEntry(e.target,"rentals",rental.id,text,{rating});
      if(!savedReview)return;
      acceptReview(rental,savedReview,user.nick,rating,text);


      renderModalContent();
      renderActiveView();
      showToast(`Отзыв сохранён`);
      return;
    }

    const method = {authLoginForm:"login",authRegisterForm:"register",forgotPasswordForm:"recover"}[e.target.id];
    if (method) {
      e.preventDefault();
      const f=e.target, submit=f.querySelector("button[type=submit]");
      if(submit.disabled) return;
      const val=id=>document.getElementById(id)?.value || "";
      const nick=(val("loginIdentifier")||val("regNick")||val("recoveryNick")).trim();
      const password=val("loginPassword")||val("regPassword")||val("forgotNewPass");
      if(method==="register" && password!==val("regPasswordConfirm"))return showToast("Пароли не совпадают");
      if(method!=="login"&&(password.length<12||password.length>128))return showToast("Пароль должен содержать от 12 до 128 символов.");
      pendingAuth?.abort();
      const controller=pendingAuth=new AbortController();
      const active=()=>f.isConnected&&pendingAuth===controller&&state.modal.type==="auth";
      submit.disabled=true;
      try {
        if(logoutPending()&&!await finishLogout())return showToast("Не удалось завершить предыдущий выход. Проверь связь и доступ к хранилищу.");
        if(!active())return;
        const owner=method==="login" && await isLinkedOwnerEmail(nick);
        if(!active())return;
        if(owner){
          await signInAsLinkedOwner(f,loadAccounts(),nick.toLowerCase(),password);
          if(state.session?.serverOwner) void refreshCommunity();
          return;
        }
        const migrate=method==="register" && document.getElementById("importDemo")?.checked;
        if(migrate&&!legacyProfile(nick)?.saved)return showToast("В этом браузере нет демопрофиля с таким ником");
        if(migrate){
          ensureCatalog();
          await catalogLoading;
          if(!active())return;
          if(!verifiedCatalog)return showToast("Для переноса нужен каталог. Обнови страницу или перенеси данные позже в настройках.");
        }
        const remember=method==="login" && document.getElementById("loginRemember").checked;
        const result=await riderRequest(method,{nick,password,remember,code:val("forgotCode")},false,controller.signal);
        if(!active()||!result)return;
        const verify=await riderRequest("load",{},false,controller.signal);
        if(!active())return;
        if(result.recovery)showRecovery(result.recovery);
        state.rememberMe=remember;
        if(!verify?.me || verify.me.nick!==result.nick)return showToast("Разреши cookie сайта и войди снова");
        state.authError="";
        const profile={...getUserProfile(result.nick),registeredAt:result.created};
        completeLogin(profile);
        if(migrate)showToast(importDemo()?"Данные демоверсии перенесены":"Не удалось сохранить перенос. Проверь место в браузере.");
        applyCommunity(verify);
        renderActiveView();
      } finally {if(pendingAuth===controller)pendingAuth=null;submit.disabled=false;}
      return;
    }

    if (e.target.id === "accountSettingsForm") {
      e.preventDefault();
      const accounts = loadAccounts();
      const user = getCurrentUser();
      if (!user) return;
      const nickInput = null;
      const emailInput = document.getElementById("setEmail");
      const emailVal = emailInput ? emailInput.value.trim() : "";
      if (emailVal && !isValidEmail(emailVal)) {
        state.settingsTab = "profile";
        modalBody.querySelectorAll("[data-settings-tab]").forEach((btn) => {
          const active = btn.dataset.settingsTab === "profile";
          btn.classList.toggle("is-active", active);
          btn.setAttribute("aria-selected", active ? "true" : "false");
        });
        modalBody.querySelectorAll("[data-settings-panel]").forEach((panel) => {
          const active = panel.dataset.settingsPanel === "profile";
          panel.classList.toggle("is-active", active);
          panel.classList.toggle("hidden", !active);
        });
        emailInput.focus();
        showToast("Проверьте формат электронной почты");
        return;
      }
      if(!state.settingsVersion||state.settingsVersion!==settingsVersion()){
        return showToast("Настройки изменились или недоступны. Открой их заново.");
      }
      const privacy={profilePublic:document.getElementById("privPublic").checked,showAwards:document.getElementById("privAwards").checked};
      if(privacy.profilePublic!==(user.privacy?.profilePublic!==false)||privacy.showAwards!==(user.privacy?.showAwards!==false)){
        const session=state.session;
        if(!await riderRequest("visibility",{public:privacy.profilePublic,awards:privacy.showAwards})||session!==state.session)return;
        club.visibility.set(session.nick,privacy);
        if(!e.target.isConnected)return;
      }
      const previous=structuredClone(user);
      const {interests:oldInterests,newsPage,newsFilter,channelsConfig}=state;
      state.channelsConfig={...channelsConfig};
      const oldNick = user.nick;
      const newNick = (nickInput ? nickInput.value.trim() : "") || oldNick;

      user.awardStyle = document.getElementById("awardStyle").value;
      user.status = document.getElementById("setStatus").value.trim();
      user.nick = newNick;
      user.initials = getInitials(newNick);
      if (!state.session?.serverOwner) user.email = document.getElementById("setEmail").value.trim();
      user.phone = document.getElementById("setPhone").value.trim();
      user.birthday = document.getElementById("setBirthday").value;
      user.bike = document.getElementById("setBike").value.trim();
      user.city = document.getElementById("setCity").value.trim();
      // Pickers assign current IDs explicitly; unrelated saves keep old stored IDs unchanged.
      user.avatarPreset = state.settingsDraftAvatarPreset || user.avatarPreset || "emblem:visor";
      user.avatarUrl = state.settingsDraftAvatarUrl;
      user.bannerPreset = state.settingsDraftBannerPreset || user.bannerPreset || "blank";
      user.bannerUrl = state.settingsDraftBannerUrl;
      user.avatarCrop = user.avatarUrl ? EnduroProfileCrop.normalize(state.settingsDraftCrop.avatar) : null;
      user.bannerCrop = user.bannerUrl ? EnduroProfileCrop.normalize(state.settingsDraftCrop.banner) : null;
      const numInput = document.getElementById("setRiderNumber");
      user.riderNumber = numInput ? numInput.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 3) : state.settingsDraftRiderNumber;
      user.avatarRing = state.settingsDraftAvatarRing || user.avatarRing || "#F2F4F7";
      user.privacy = {
        ...privacy,
        showEmail: document.getElementById("privEmail").checked,
        showPhone: document.getElementById("privPhone").checked,
        showBirthday: document.getElementById("privBirthday").checked,
        showLiked: document.getElementById("privLiked").checked
      };
      const topics = document.getElementById("feedInterests").value.split(",").map(topic=>topic.trim()).filter(Boolean);
      const interests = [...new Set(topics)].join(", ");
      if(state.interests !== interests) {
        state.interests = interests;
        state.newsPage = 1;
        state.newsFilter = interests ? "personal" : "all";
      }
      modalBody.querySelectorAll("[data-settings-channel]").forEach((input) => {
        state.channelsConfig[input.dataset.settingsChannel] = input.checked;
      });

      DATA.users[oldNick]=user;
      if(!saveChange(()=>{
        DATA.users[oldNick]=previous;
        Object.assign(state,{interests:oldInterests,newsPage,newsFilter,channelsConfig});
      }))return;
      const accIdx = accounts.findIndex((a) => a.nick === oldNick);
      if (state.session?.serverOwner && accIdx !== -1) {
        accounts[accIdx] = { ...accounts[accIdx], ...user };
        saveAccounts(accounts);
      }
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
      if(!state.session)return showToast("Войди, чтобы отправить жалобу");
      const key = e.target.dataset.submitReportKey;
      const reasonInput = e.target.querySelector("input[name='reportReason']:checked");
      const reason = reasonInput ? reasonInput.value : "Другое";
      const detailsEl = e.target.querySelector("#reportDetails");
      const details = detailsEl ? detailsEl.value.trim() : "";
      if (!await publishEntry(e.target,"report",key,reason+" "+details)) return;
      if (key) {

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
      showToast("Жалоба отправлена администратору");
    }
  });

  // Middle-click on external news source links also marks the news item as read
  viewRoot.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    const newsSourceLink = e.target.closest("[data-news-source-link]");
    if (newsSourceLink) {
      markNewsAsRead(newsSourceLink.dataset.newsSourceLink);
    }
  });

  // Keyboard accessibility
  viewRoot.addEventListener("keydown", (e) => {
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

  function hideInvalidNewsCover(img) {
    const expandedCard =
      state.activeTab === "news" && state.expandedNewsId
        ? viewRoot.querySelector(`article.news-card-feed[data-news-id="${CSS.escape(state.expandedNewsId)}"]`)
        : null;
    const prevTop = expandedCard ? expandedCard.getBoundingClientRect().top : null;
    const item = DATA.news.find((news) => news.id === img.dataset.fallbackNews);
    const src = img.getAttribute("src");
    if (item) {
      try {
        const cache=JSON.parse(localStorage.getItem(publishedNewsCacheKey)||"[]");
        const saved=cache.find(entry=>entry.id===item.id);
        if(saved && getEntityImages(saved).some(url=>getImageRequest(url).src===src)){
          saved.images=getEntityImages(saved).filter(url=>getImageRequest(url).src!==src);
          saved.image=saved.images[0]||"";
          localStorage.setItem(publishedNewsCacheKey,JSON.stringify(cache));
        }
      } catch {}
      item.images = getEntityImages(item).filter((url) => {
        if(getImageRequest(url).src!==src)return true;
        createNewsCoverValidator.cache?.passed.delete(url);
        return false;
      });
      item.image = item.images[0] || "";
    }
    img.closest(".news-card-feed, .home-news-feature")?.classList.add("is-no-media");
    (img.closest(".news-vk-media") || img).remove();
    if (expandedCard && prevTop !== null && expandedCard.isConnected) {
      const delta = expandedCard.getBoundingClientRect().top - prevTop;
      if (Math.abs(delta) > 1) window.scrollBy(0, delta);
    }
  }

  document.addEventListener("load", (e) => {
    const img = e.target;
    if (img?.dataset?.fallbackNews && !hasNewsCoverDimensions(img)) hideInvalidNewsCover(img);
  }, true);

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
          if (parent.matches("[data-shop-gallery]") && verifiedCatalog && !prod.archived) {
            parent.textContent = "Нет фото";
            parent.classList.add("is-unavailable");
            parent.setAttribute("aria-label", parent.textContent+" · "+parent.getAttribute("aria-label"));
          } else {
            parent.innerHTML = renderProductPhotoFallback(prod, img.dataset.fallbackView || "side");
          }
        }
      } else if (img.dataset.fallbackNews) {
        hideInvalidNewsCover(img);
      } else if (img.dataset.fallbackEvent) {
        // The text card stays usable even if an organizer's poster stops loading.
        img.closest(".event-cover")?.remove();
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
          const avif = parent.querySelector('source[type="image/avif"]');
          if (avif && img.currentSrc.endsWith(".avif")) {
            avif.remove();
            return;
          }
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
  let lastLiveRacesSignature = "";
  let racesRefreshInFlight = null;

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
    const statusLine = [
      race.startDate && race.endDate && race.endDate !== race.startDate ? `${race.startDate} — ${race.endDate}` : race.startDate,
      race.stale ? "Статус регистрации уточните у организатора" : race.registrationLabel,
      !race.stale && race.competitorsCount != null
        ? `Участников: ${race.competitorsCount}${race.maxCompetitors ? ` / ${race.maxCompetitors}` : ""}`
        : ""
    ].filter(Boolean).join(" · ");
    const poster = race.poster ? String(race.poster) : "";
    const extraInfo = Array.isArray(race.extraUrls) && race.extraUrls.length > 0
      ? ` Также в: ${race.extraUrls.map((u) => u.label).filter(Boolean).join(", ")}.`
      : "";
    const isTraining = /тренир|сборы|мастер-класс/i.test(`${race.title || ""} ${race.discipline || ""}`);
    const isRide=/прохват|покатушк|выезд/i.test(`${race.title || ""} ${race.discipline || ""}`);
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
        description: `${race.summary || "Официальный анонс соревнования по эндуро."}${extraInfo}`.trim(),
        route: [race.discipline || "Эндуро", location].filter(Boolean).join(" · "),
        requirements: classes.length > 0 ? `Классы: ${classes.join(", ")}` : "Классы уточняются в регламенте организатора.",
        schedule: statusLine || "Уточняйте в источнике",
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
    if (platform !== "Web" && (!/^\/[a-z0-9._+-]+\/?$/i.test(url.pathname) || url.search || url.hash)) return null;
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
          if(globalSearchInput.value&&!globalSearchDropdown.classList.contains("hidden"))renderGlobalSearchDropdown(globalSearchInput.value);
          if(state.lkOpen)renderLkPanel();
          if (state.activeTab === "ride") refreshOpenRide();
          if (["events","home","profile","search"].includes(state.activeTab)) {
            const drafts=[...viewRoot.querySelectorAll("textarea,input[type=text]")].map(el=>[el.id||el.closest("[data-event-id]")?.dataset.eventId,el.value,el===document.activeElement]);
            renderActiveView();
            for(const el of viewRoot.querySelectorAll("textarea,input[type=text]")){
              const draft=drafts.find(([id])=>id&&id===(el.id||el.closest("[data-event-id]")?.dataset.eventId));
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

  // Delegated handlers for Star Rating Picker, Price Stepper, Search Spotlight & Custom Monochrome Selects
  document.addEventListener("click", (e) => {
    const searchFilterBtn = e.target.closest("[data-search-filter]");
    if (searchFilterBtn) {
      state.searchSectionFilter = searchFilterBtn.dataset.searchFilter || "all";
      renderActiveView();
      return;
    }

    const priceStep = e.target.closest("[data-price-step]");
    if (priceStep) {
      const wrap = priceStep.closest("[data-threshold-field]");
      const inp = wrap && wrap.querySelector("#inlineAlertPrice");
      if (inp) {
        const cur = Number(inp.value) || 0;
        const next = Math.max(1, Math.round(cur + Number(priceStep.dataset.priceStep)));
        inp.value = String(next);
        wrap.querySelectorAll(".price-preset-btn").forEach((b) => {
          b.classList.toggle("is-active", Number(b.dataset.pricePreset) === next);
        });
      }
      return;
    }

    const pricePreset = e.target.closest("[data-price-preset]");
    if (pricePreset) {
      const wrap = pricePreset.closest("[data-threshold-field]");
      const inp = wrap && wrap.querySelector("#inlineAlertPrice");
      if (inp) {
        const next = Number(pricePreset.dataset.pricePreset);
        inp.value = String(next);
        wrap.querySelectorAll(".price-preset-btn").forEach((b) => {
          b.classList.toggle("is-active", b === pricePreset);
        });
      }
      return;
    }

    const starBtn = e.target.closest(".star-btn[data-star-val]");
    if (starBtn) {
      const picker = starBtn.closest("[data-star-picker]");
      updateStarPickerVisual(picker, Number(starBtn.dataset.starVal), true);
      return;
    }

    const cTrigger = e.target.closest(".cselect-trigger");
    if (cTrigger) {
      const wrap = cTrigger.closest(".cselect-wrap");
      const willOpen = !wrap.classList.contains("is-open");
      closeAllCustomSelects(wrap);
      wrap.classList.toggle("is-open", willOpen);
      cTrigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
      if (willOpen) {
        const menu = wrap.querySelector(".cselect-menu");
        if (menu) {
          populateSelectMenu(wrap.querySelector("select"), menu);
          menu.style.left = "0";
          menu.style.right = "auto";
          const rect = menu.getBoundingClientRect();
          if (rect.right > window.innerWidth - 12) {
            menu.style.left = "auto";
            menu.style.right = "0";
          }
        }
      }
      return;
    }

    const cOpt = e.target.closest(".cselect-opt");
    if (cOpt) {
      const wrap = cOpt.closest(".cselect-wrap");
      const sel = wrap && wrap.querySelector("select.cselect-native");
      if (sel) {
        const val = cOpt.dataset.cselectValue;
        const changed = sel.value !== val;
        sel.value = val;
        const valSpan = wrap.querySelector(".cselect-value");
        const labelSpan = cOpt.querySelector("span");
        if (valSpan && labelSpan) valSpan.textContent = labelSpan.textContent;
        wrap.querySelectorAll(".cselect-opt").forEach((o) => {
          const isSel = o === cOpt;
          o.classList.toggle("is-selected", isSel);
          o.setAttribute("aria-selected", isSel ? "true" : "false");
        });
        closeAllCustomSelects();
        const trig = wrap.querySelector(".cselect-trigger");
        if (trig) {
          const label = wrap.querySelector(".cselect-menu").getAttribute("aria-label");
          if (label) trig.setAttribute("aria-label", label + " · " + valSpan.textContent);
          trig.focus({preventScroll:true});
        }
        if (changed) sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return;
    }

    if (!e.target.closest(".cselect-wrap")) {
      closeAllCustomSelects();
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target && e.target.id === "inlineAlertPrice") {
      const wrap = e.target.closest("[data-threshold-field]");
      const val = Number(e.target.value);
      if (wrap) {
        wrap.querySelectorAll(".price-preset-btn").forEach((b) => {
          b.classList.toggle("is-active", Number(b.dataset.pricePreset) === val);
        });
      }
    }
  });

  document.addEventListener("mouseover", (e) => {
    const searchRow = e.target.closest(".search-feed-row[data-search-idx]");
    if (searchRow) {
      setActiveSearchPreview(Number(searchRow.dataset.searchIdx));
      return;
    }

    const starBtn = e.target.closest(".star-btn[data-star-val]");
    if (!starBtn) return;
    const picker = starBtn.closest("[data-star-picker]");
    updateStarPickerVisual(picker, Number(starBtn.dataset.starVal), false);
  });

  document.addEventListener("focusin", (e) => {
    const searchRow = e.target.closest(".search-feed-row[data-search-idx]");
    if (searchRow) {
      setActiveSearchPreview(Number(searchRow.dataset.searchIdx));
    }
  });

  document.addEventListener("mouseout", (e) => {
    const row = e.target.closest(".star-picker-row");
    if (!row) return;
    if (e.relatedTarget && row.contains(e.relatedTarget)) return;
    const picker = row.closest("[data-star-picker]");
    if (picker) updateStarPickerVisual(picker, Number(picker.dataset.value) || 5, false);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllCustomSelects();
      return;
    }
    const starBtn = e.target.closest(".star-btn[data-star-val]");
    if (starBtn) {
      const picker = starBtn.closest("[data-star-picker]");
      const cur = Number(picker?.dataset.value) || 5;
      let next = null;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(5, cur + 1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(1, cur - 1);
      else if (/^[1-5]$/.test(e.key)) next = Number(e.key);
      if (next !== null) {
        e.preventDefault();
        updateStarPickerVisual(picker, next, true);
        const nextBtn = picker.querySelector(`.star-btn[data-star-val="${next}"]`);
        if (nextBtn) nextBtn.focus();
      }
    }
  });

  const club = window.createRiderClub({
    state,DATA,esc,showToast,saveUserData,renderNotifications,getUserProfile,renderActiveView,yandexTiles,loadMap,
    requireAuth,navigateTo,access:()=>newsAdminToken,
    endpoint:new URL("/api/riders/",NEWS_ADMIN_SESSION_URL).href
  });
  const {request:riderRequest,apply:applyCommunity,publish:publishEntry,recovery:showRecovery}=club;
  async function refreshCommunity(initial=false){
    const session=state.session;
    const pending=logoutPending();
    if(pending&&!await finishLogout())return;
    if(pending)initial=false;
    const result=await riderRequest("load",{},true);
    if(!Array.isArray(result?.entries)){
      if(session!==state.session)return;
      state.forumStatus="error";
      const notice=viewRoot.querySelector("[data-forum-notice]");
      if(notice)notice.innerHTML=forumNotice();
      else if(state.activeTab==="home")renderActiveView();
      if(initial)showToast("Клуб пока недоступен. Профиль и обсуждения могут быть неполными.");
      return;
    }
    if(session!==state.session||pendingAuth||logoutPending())return;
    if(!state.session&&state.modal.type==="auth")return;
    if(initial && result.me && !state.session && !dedicatedNewsAdmin && state.modal.type!=="auth"){
      state.session={nick:result.me.nick};
      DATA.users[result.me.nick]={...getUserProfile(result.me.nick),registeredAt:result.me.created};
      switchPrefs();
      updateAuthTopbar();
    }
    if(!state.session?.serverOwner && state.session && state.session.nick!==result.me?.nick){
      expireRider();
      return;
    }
    queueNewsMetrics();
    state.telegramEnabled=result.telegramEnabled===true;
    const statusChanged=state.forumStatus!=="ready";
    state.forumStatus="ready";
    const editsChanged=window.EnduroEditor.apply(DATA,result.corrections||[]);
    const forumChanged=state.forumRevision!==result.revision;
    state.forumRevision=result.revision;
    const removed=applyCommunity(result);
    const notice=viewRoot.querySelector("[data-forum-notice]");
    if(notice)notice.innerHTML=forumNotice();
    if(state.activeTab==="forum"){
      if(initial||forumChanged||statusChanged||removed||result.revision==null)EnduroForum.redraw(viewRoot,renderActiveView);
      return;
    }
    if (state.activeTab === "ride") {
      window.EnduroRidePlanner?.setAccount?.(viewRoot.querySelector(".ep-ride"),state.session?.nick);
      if (editsChanged) refreshOpenRide();
      return;
    }
    // A guest loading an empty community has no change to the catalog.
    // Avoid replacing the results (and keyboard focus) after an unrelated request.
    const catalogKind=state.activeTab==="shops"?"products":state.activeTab==="rentals"?"rentals":null;
    if(catalogKind && !state.session && !removed && !editsChanged &&
       !result.entries.some(row=>row.kind===catalogKind) &&
       !result.ratings?.some(row=>row.kind===catalogKind))return;
    if(![...viewRoot.querySelectorAll("textarea,input[type=text]")].some(el=>el.value||el.matches(":focus")) &&
       (initial || statusChanged || editsChanged || removed || state.activeTab==="forum" && !viewRoot.querySelector("details[open]")))renderActiveView();
  }
  window.addEventListener("online",()=>{if(logoutPending())void finishLogout();});
  viewRoot.addEventListener("click",event=>{
    if(!event.target.closest("[data-retry-forum]"))return;
    state.forumStatus="loading";
    event.target.disabled=true;
    void refreshCommunity();
  });
  document.addEventListener("click",async event=>{
    const button=event.target.closest("[data-edit-review]");
    if(!button)return;
    const target=button.dataset.editReview;
    const session=state.session;
    const review=[...DATA.products,...DATA.rentals,...DATA.events].flatMap(x=>x.reviews||[]).find(x=>x.id===target);
    if(!review||!session||review.author!==session.nick)return;
    const dialog=document.createElement("dialog");
    dialog.className="club-dialog";
    dialog.innerHTML=`<form><h2>Изменить отзыв</h2><label>Оценка от 1 до 5 <input name="rating" type="number" required min="1" max="5" value="${esc(review.rating)}"></label><label>Текст <textarea name="body" maxlength="4000">${esc(review.text)}</textarea></label><button class="btn btn-primary">Сохранить</button> <button type="button" class="btn">Отмена</button></form>`;
    dialog.querySelector('[type=button]').onclick=()=>dialog.close();
    dialog.onclose=()=>{dialog.remove();button.focus()};
    dialog.onsubmit=async e=>{
      e.preventDefault();
      if(session!==state.session)return dialog.close();
      const form=e.target;
      const rating=Number(form.elements.rating.value),text=form.elements.body.value.trim();
      form.querySelector("button").disabled=true;
      const saved=await riderRequest("editReview",{target,rating,text});
      form.querySelector("button").disabled=false;
      if(!saved||session!==state.session)return;
      Object.assign(review,{rating,text});
      dialog.close();
      await refreshCommunity();
      renderActiveView();
      if(state.modal.type)renderModalContent();
    };
    document.body.append(dialog);dialog.showModal();
  });
  document.addEventListener("click",async e=>{
    if(e.target.closest("[data-logout-all]")){
      const session=state.session;
      if(await riderRequest("logoutAll")&&session===state.session)await logoutProfile();
      return;
    }
    const button=e.target.closest("[data-telegram]");
    if(!button)return;
    const link=button.dataset.telegram==="link";
    if(link&&!confirm("Разрешить вход в текущий профиль через выбранный аккаунт Telegram?"))return;
    if(logoutPending())return showToast("Дождись завершения выхода.");
    button.disabled=true;
    const auth=await riderRequest("telegramBegin",{link});
    button.disabled=false;
    if(!auth||!button.isConnected||new URL(auth.url).origin!=="https://oauth.telegram.org")return;
    try{sessionStorage.setItem("ep-telegram",JSON.stringify({state:auth.state,proof:auth.proof,hash:location.hash}));}
    catch{return showToast("Разреши временное хранение данных вкладки.")}
    location.assign(auth.url);
  });
  async function finishTelegram(){
    const url=new URL(location.href);
    if(!url.searchParams.has("state")||(!url.searchParams.has("code")&&!url.searchParams.has("error")))return;
    let pending;
    try{pending=JSON.parse(sessionStorage.getItem("ep-telegram"))}catch{}
    const code=url.searchParams.get("code"),key=url.searchParams.get("state");
    for(const name of ["code","state","error","error_description"])url.searchParams.delete(name);
    if(pending?.hash?.startsWith("#/"))url.hash=pending.hash;
    history.replaceState(null,"",url);syncFromHash();
    if(!pending||pending.state!==key)return showToast("Запрос входа не найден.");
    sessionStorage.removeItem("ep-telegram");
    if(!code||logoutPending())return showToast("Вход через Telegram отменён.");
    const result=await riderRequest("telegramFinish",{state:key,proof:pending.proof,code});
    if(result?.recovery)showRecovery(result.recovery);
    if(result?.linked)showToast("Telegram привязан.");
    if(result?.nick)showToast("Проверяем сессию Telegram…");
  }
  if(dedicatedNewsAdmin){
    const button=document.getElementById("siteEditor");
    button.hidden=false;
    button.onclick=async()=>{
      if(button.disabled || document.querySelector(".edit-catalog[open]"))return;
      button.disabled=true;
      button.setAttribute("aria-busy","true");
      try{
        ensureCatalog();
        await catalogLoading;
        EnduroEditor.open({data:DATA,request:riderRequest,refresh:renderActiveView});
      }finally{
        button.disabled=false;
        button.removeAttribute("aria-busy");
      }
    };
  }
  EnduroForum.install({root:viewRoot,request:riderRequest,update:refreshCommunity,state,data:DATA});
  const backTop=document.getElementById("backTop");
  const updateTop=()=>{backTop.hidden=window.scrollY<Math.min(500,window.innerHeight*0.7)};
  window.addEventListener("scroll",updateTop,{passive:true});
  window.addEventListener("resize",updateTop);
  backTop.addEventListener("click",()=>{
    document.querySelector(".brand").focus({preventScroll:true});
    window.scrollTo({top:0,behavior:scrollMotion()});
  });
  updateTop();
  // Boot
  if(state.profileCleanupFailed)showToast("Не удалось очистить старые данные профиля в браузере.");
  hydrateRentalFeed();
  hydrateCachedRacesAndLocals();
  sanitizeUserData();
  applyTheme(state.theme);
  updateAuthTopbar();
  if (!window.location.hash) {
    window.history.replaceState(null, "", "#/home");
  }
  syncFromHash();

  (dedicatedNewsAdmin ? Promise.resolve(false) : connectAdminBrowser().catch(() => false)).then(async (redirecting) => {
    if (redirecting) return;
    await finishTelegram();
    if (!newsAdminExpiry) await restoreSiteAdminSession();
    openNewsCoverHistory();
    void refreshCommunity(true);
    return refreshNewsFeed(false);
  });
  refreshRentalFeed();
  refreshRacesAndLocals();
  setInterval(()=>{if(!document.hidden && (state.session||state.activeTab==="forum"||state.activeTab==="profile"||logoutPending())) void refreshCommunity();},60000);
  setInterval(() => {
    if(document.hidden)return;
    syncExpiredNewsBadges();
    refreshNewsFeed(false);
  }, 45000);
  setInterval(() => queueNewsMetrics(true), 45000);
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden&&initialPublishedNewsPending)void refreshNewsFeed(false);
    if(!document.hidden&&(state.session||state.activeTab==="forum"||state.activeTab==="profile"||logoutPending()))void refreshCommunity();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncExpiredNewsBadges();
    }
  });
  window.addEventListener("storage", (e) => {
    if(e.key==="ep-logout"&&state.session&&e.newValue){
      try{
        if(JSON.parse(e.newValue).nick===state.session.nick){
          if(state.session.serverOwner)clearSiteAdminSession();
          else expireRider();
        }
      }catch{}
      return;
    }
    if(e.key===prefKey()&&e.newValue&&e.newValue!==JSON.stringify(state.prefBase)){
      loadUserData();
      if(state.lkOpen)renderLkPanel();
      if(!viewRoot.contains(document.activeElement)&&!viewRoot.querySelector("textarea,.ep-ride[data-edited]"))renderActiveView();
    }
    if (e.key === READ_NEWS_STORAGE_KEY+(state.session?.nick?":"+state.session.nick:"")) {
      state.readNewsMap = loadReadNews();
      syncExpiredNewsBadges();
    }
  });
  setInterval(() => {
    if (document.visibilityState === "visible") {
      refreshRentalFeed();
      refreshRacesAndLocals();
    }
  }, 10 * 60 * 1000);
});
