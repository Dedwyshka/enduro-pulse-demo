import readModules from "./helpers/modules.cjs";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const readFile = (rel) => readFileSync(new URL(rel, root), "utf8");
const source = readModules("state", "storage", "session", "admin", "actions", "news-view", "account", "account-lk", "routing", "community");

function makeMemoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: (i) => [...values.keys()][i] ?? null,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (k, v) => values.set(k, String(v)),
    removeItem: (key) => values.delete(key),
  };
}

function makeEl(initialHidden = false) {
  const classes = new Set(initialHidden ? ["hidden"] : []);
  return {
    hidden: initialHidden,
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
      contains: (c) => classes.has(c),
    },
    setAttribute() {},
    removeAttribute() {},
    replaceChildren() { this.innerHTML = ""; },
    style: {},
    innerHTML: "",
    textContent: "",
    focus() {},
  };
}

function createCoreSandbox({ href = "http://127.0.0.1:4173/#/home", fetchImpl = null, dedicated = false } = {}) {
  const localStorage = makeMemoryStorage();
  const sessionStorage = makeMemoryStorage();
  const navigated = [];
  const mountCalls = [];
  let unmountCalls = 0;
  const renderAdminCalls = [];
  const fetchCalls = [];
  const modalCalls = [];
  const toasts = [];
  const loc = new URL(href);
  const adminNavEl = makeEl(true);
  const siteEditorEl = makeEl(true);
  const authOpenEl = makeEl(false);
  const profileBtnEl = makeEl(true);
  const profileDropdownEl = makeEl(true);

  const windowObj = {
    localStorage,
    sessionStorage,
    location: {
      href: loc.href,
      origin: loc.origin,
      protocol: loc.protocol,
      hostname: loc.hostname,
      hash: loc.hash || "#/home",
      assign() { throw new Error("Cross-origin or /reports assign must not happen"); },
      reload() { throw new Error("Reload must not happen"); },
    },
    history: {
      state: null,
      replaceState(_s, _t, u) {
        if (typeof u === "string" && u.startsWith("#")) windowObj.location.hash = u;
      },
    },
    scrollTo() {},
    EnduroEditor: {
      apply() { return false; },
      mountOwner(ctx) { mountCalls.push(ctx); },
      unmountOwner() { unmountCalls += 1; },
      renderAdminPage(opts) { renderAdminCalls.push(opts); },
      open() {},
    },
    EnduroAdminStore: {
      applyToData() {},
      getOpenReportsCount: () => 3,
    },
  };

  const env = vm.createContext({
    URL,
    URLSearchParams,
    AbortSignal,
    Intl,
    Date,
    structuredClone,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    EnduroModules: {},
    EnduroDeployment: {
      site: "https://dedwyshka.github.io/enduro-pulse-demo",
      api: "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev",
      matches: (u) => String(u).startsWith("https://dedwyshka.github.io/enduro-pulse-demo"),
    },
    window: windowObj,
    location: windowObj.location,
    history: windowObj.history,
    localStorage,
    sessionStorage,
    document: {
      querySelector: (sel) => {
        if (sel === 'meta[name="enduro-admin"]' && dedicated) return { content: "1" };
        if (sel === '#sectionNav [data-nav="admin"]') return adminNavEl;
        return null;
      },
      querySelectorAll: () => [],
      addEventListener() {},
      getElementById: (id) => (id === "siteEditor" ? siteEditorEl : null),
    },
    fetch: async (url, opts) => {
      fetchCalls.push({ url: String(url), opts });
      if (fetchImpl) return fetchImpl(url, opts);
      throw new Error("Unexpected network fetch on local origin: " + url);
    },
  });

  for (const mod of ["state", "storage", "session", "admin", "account", "account-lk", "routing"]) {
    vm.runInContext(readFile(`assets/app/${mod}.js`), env, { filename: `${mod}.js` });
  }

  const DATA = {
    users: {},
    news: [],
    rentals: [{ id: "r1", name: "Истра", district: "МО", reviews: [] }],
    products: [],
    events: [],
    forumPosts: [],
    initialNotifications: [],
  };

  const stateApi = env.EnduroModules.state({ DATA });
  const { state } = stateApi;
  const storageApi = env.EnduroModules.storage({
    DATA,
    SESSION_STORAGE_KEY: stateApi.SESSION_STORAGE_KEY,
    USERDATA_STORAGE_KEY: stateApi.USERDATA_STORAGE_KEY,
    ACCOUNTS_STORAGE_KEY: stateApi.ACCOUNTS_STORAGE_KEY,
    state,
    showToast: (m) => toasts.push(m),
  });

  let accountApi;
  let sessionApi;
  const adminApi = env.EnduroModules.admin({
    DATA,
    state,
    clearPrivateView: () => sessionApi?.clearPrivateView?.(),
    ownerLogoutPending: () => sessionApi?.ownerLogoutPending?.() || "",
    switchPrefs: () => sessionApi?.switchPrefs?.(),
    isValidEmail: storageApi.isValidEmail,
    loadAccounts: storageApi.loadAccounts,
    saveAccounts: storageApi.saveAccounts,
    loadSession: storageApi.loadSession,
    saveSession: storageApi.saveSession,
    getCurrentUser: storageApi.getCurrentUser,
    getUserProfile: storageApi.getUserProfile,
    showToast: (m) => toasts.push(m),
    navigateTo: (hash) => {
      navigated.push(hash);
      windowObj.location.hash = hash;
    },
    syncFromHash() {},
    updateAuthTopbar: () => accountApi?.updateAuthTopbar?.(),
    refreshNewsFeed() {},
    renderModalContent() {},
    renderActiveView() {},
    completeLogin() {},
    openNewsCoverHistory() {},
    updateAdminBadge() {},
  });

  const noopEl = makeEl(false);
  accountApi = env.EnduroModules.account({
    DATA,
    state,
    globalSearchInput: { value: "" },
    notifToggle: noopEl,
    notifBadge: noopEl,
    notifDropdown: noopEl,
    notifList: noopEl,
    authOpenBtn: authOpenEl,
    profileBtn: profileBtnEl,
    topbarAvatar: noopEl,
    topbarNick: noopEl,
    profileDropdown: profileDropdownEl,
    saveUserData: storageApi.saveUserData,
    getCurrentUser: storageApi.getCurrentUser,
    esc: (v) => String(v ?? ""),
    renderAvatarInner: () => "DE",
    navigateTo: (hash) => navigated.push(hash),
    closeGlobalSearchDropdown() {},
    openModal: (type, id, meta) => modalCalls.push({ type, id, meta }),
    renderActiveView() {},
    queueNewsMetrics() {},
    renderLkPanel: () => accountLkApi.renderLkPanel(),
  });

  const accountLkApi = env.EnduroModules.accountLk({
    DATA,
    ensureCatalog() {},
    state,
    profileDropdown: profileDropdownEl,
    getValidFavorites: storageApi.getValidFavorites,
    getCurrentUser: storageApi.getCurrentUser,
    esc: (v) => String(v ?? ""),
    iconHeart: () => "",
    iconGear: () => "",
    iconSettingsProfile: () => "",
    iconLogout: () => "<svg/>",
    renderAvatarInner: () => "DE",
    renderBannerArtwork: () => "",
    uiIcon: () => "",
    canViewNewsCoverLog: adminApi.canViewNewsCoverLog,
    formatRentalMinPrice: () => "",
    getLkVisibleKeys: () => [],
    renderBulkBar: () => "",
    syncBulkIndeterminate() {},
    profileMembershipLabel: accountApi.profileMembershipLabel,
  });

  sessionApi = env.EnduroModules.session({
    DATA,
    state,
    notifList: noopEl,
    topbarAvatar: noopEl,
    topbarNick: noopEl,
    profileDropdown: profileDropdownEl,
    saveSession: storageApi.saveSession,
    loadUserData: storageApi.loadUserData,
    showToast: (m) => toasts.push(m),
    navigateTo: (hash) => {
      navigated.push(hash);
      windowObj.location.hash = hash;
    },
    updateAuthTopbar: accountApi.updateAuthTopbar,
    toggleNotifDropdown: accountApi.toggleNotifDropdown,
    clearBulkUndo() {},
    toggleLkPanel: accountApi.toggleLkPanel,
    loadReadNews: () => ({}),
    dedicatedNewsAdmin: dedicated,
    adminSession: adminApi,
    clearSiteAdminSession: adminApi.clearSiteAdminSession,
    disconnectSiteAdminBrowser: adminApi.disconnectSiteAdminBrowser,
    closeWishlistPopover() {},
    closeModal() {},
    renderActiveView() {},
    club: { resetSession() {} },
    riderRequest: async () => ({ clear: true }),
  });

  const viewRoot = {
    innerHTML: "",
    querySelector: (sel) => (sel === "#adminStudioRoot" ? { id: "adminStudioRoot", className: "ep-adm-root" } : null),
    querySelectorAll: () => [],
    focus() {},
  };
  const routingApi = env.EnduroModules.routing({
    DATA,
    catalogStore: {},
    ensureCatalog() {},
    NEWS_PER_PAGE: 15,
    state,
    viewRoot,
    globalSearchInput: { value: "" },
    getStickyHeaderOffset: () => 0,
    scrollElementIntoTopView() {},
    flashElement() {},
    toggleNotifDropdown() {},
    syncBulkIndeterminate() {},
    enhanceCustomSelects() {},
    toggleLkPanel() {},
    closeGlobalSearchDropdown() {},
    renderGlobalSearchView: () => "",
    renderHomeView: () => "",
    markNewsAsRead() {},
    getSortedNews: () => [],
    renderNewsView: () => "",
    getFilteredRentals: () => [],
    appendInBatches() {},
    mountRentalView() {},
    hideBikeTooltip() {},
    closeWishlistPopover() {},
    defaultVariantIndex: () => 0,
    renderShopsView: () => "",
    renderEventsView: () => "",
    renderForumView: () => "",
    renderProfileView: () => "",
    openModal() {},
    closeModal() {},
    destroyYandexMap() {},
    syncYandexLeafletMap() {},
    queueNewsMetrics() {},
    club: { merge() {}, mount() {} },
    openNewsCoverHistory() {},
    renderNewsCoverLog: () => "",
    adminSession: adminApi,
    showToast: (m) => toasts.push(m),
    openUndo() {},
    updateAdminBadge() {},
  });

  state.session = storageApi.loadSession();
  if (state.session?.serverOwner) adminApi.ensureOwnerSession();

  return {
    DATA, state, localStorage, sessionStorage, windowObj, viewRoot,
    storageApi, adminApi, accountApi, accountLkApi, sessionApi, routingApi,
    navigated, mountCalls, getUnmountCalls: () => unmountCalls,
    renderAdminCalls, fetchCalls, modalCalls, toasts,
    adminNavEl, siteEditorEl, authOpenEl, profileBtnEl, profileDropdownEl,
  };
}

test("Локальный владелец Dedwyshka, выход с аккаунта, гость и обычный райдер", async () => {
  const box = createCoreSandbox();
  assert.deepEqual({ ...box.state.session }, { nick: "Dedwyshka", serverOwner: true });
  assert.equal(box.adminApi.canViewNewsCoverLog(), true);
  assert.equal(box.accountApi.requireAuth("Любой текст"), true);

  box.adminApi.syncOwnerUi();
  box.accountApi.updateAuthTopbar();
  assert.equal(box.mountCalls.length, 1);
  assert.equal(box.adminNavEl.classList.contains("hidden"), false);
  assert.equal(box.siteEditorEl.hidden, false);
  assert.equal(box.authOpenEl.classList.contains("hidden"), true);
  assert.equal(box.profileBtnEl.classList.contains("hidden"), false);

  // В меню ЛК владельца есть и админка, и кнопка Выйти с аккаунта
  box.state.lkOpen = true;
  box.accountLkApi.renderLkPanel();
  assert.match(box.profileDropdownEl.innerHTML, /data-nav="admin"/);
  assert.match(box.profileDropdownEl.innerHTML, /Админ/);
  assert.match(box.profileDropdownEl.innerHTML, /data-logout="1"/);
  assert.match(box.profileDropdownEl.innerHTML, /Выйти/);

  // Сохранение профиля Dedwyshka
  const u = box.storageApi.getCurrentUser();
  u.bike = "KTM 300 EXC";
  assert.equal(box.storageApi.saveUserData(), true);
  const savedUserdata = JSON.parse(box.localStorage.getItem("enduro_pulse_userdata:user:Dedwyshka"));
  assert.equal(savedUserdata.users.Dedwyshka.bike, "KTM 300 EXC");

  // Выход с аккаунта со страницы админки: размонтирует админку, перекидывает на #/home, показывает кнопку Вход
  box.state.activeTab = "admin";
  await box.sessionApi.logoutProfile();
  assert.equal(box.state.session, null);
  assert.equal(box.adminApi.canViewNewsCoverLog(), false);
  assert.equal(box.getUnmountCalls() > 0, true);
  assert.equal(box.adminNavEl.classList.contains("hidden"), true);
  assert.equal(box.siteEditorEl.hidden, true);
  assert.equal(box.authOpenEl.classList.contains("hidden"), false);
  assert.equal(box.profileBtnEl.classList.contains("hidden"), true);
  assert.equal(box.navigated.at(-1), "#/home");
  assert.equal(box.storageApi.loadSession(), null);

  // Гость не может зайти в #/admin и при requireAuth открывает модалку входа
  box.windowObj.location.hash = "#/admin/reports";
  box.routingApi.syncFromHash();
  assert.equal(box.state.activeTab, "home");
  assert.equal(box.renderAdminCalls.length, 0);
  assert.equal(box.accountApi.requireAuth("Войдите"), false);
  assert.equal(box.modalCalls.at(-1)?.type, "auth");

  // Обычный аккаунт: админка скрыта, в меню ЛК нет админки, но есть кнопка Выйти
  box.state.session = { nick: "NormalRider" };
  box.adminApi.syncOwnerUi();
  box.accountApi.updateAuthTopbar();
  assert.equal(box.adminApi.canViewNewsCoverLog(), false);
  assert.equal(box.adminNavEl.classList.contains("hidden"), true);
  assert.equal(box.siteEditorEl.hidden, true);
  box.state.lkOpen = true;
  box.accountLkApi.renderLkPanel();
  assert.doesNotMatch(box.profileDropdownEl.innerHTML, /data-nav="admin"/);
  assert.doesNotMatch(box.profileDropdownEl.innerHTML, /ep-lk-role-pill/);
  assert.match(box.profileDropdownEl.innerHTML, /data-logout="1"/);

  box.windowObj.location.hash = "#/admin/overview";
  box.routingApi.syncFromHash();
  assert.equal(box.state.activeTab, "home");
  assert.equal(box.renderAdminCalls.length, 0);
});

test("Прод-ориджин: чистый посетитель стартует гостем без админки", () => {
  const box = createCoreSandbox({ href: "https://dedwyshka.github.io/enduro-pulse-demo/#/home" });
  assert.equal(box.state.session, null);
  assert.equal(box.adminApi.canViewNewsCoverLog(), false);
  box.adminApi.syncOwnerUi();
  box.accountApi.updateAuthTopbar();
  assert.equal(box.mountCalls.length, 0);
  assert.equal(box.authOpenEl.classList.contains("hidden"), false);
  assert.equal(box.profileBtnEl.classList.contains("hidden"), true);
  assert.equal(box.adminNavEl.classList.contains("hidden"), true);
});

test("Фикс бага переброса профиля: openAdminReports открывает #/admin/reports внутри SPA без редиректа и без Dedwyshka_2", async () => {
  const box = createCoreSandbox();
  box.DATA.users.Dedwyshka = {
    nick: "Dedwyshka",
    bike: "Husqvarna TE 300",
    avatarUrl: "data:image/png;base64,AAA",
    email: "owner@example.test",
  };

  const linked = box.adminApi.getLinkedOwnerProfile([], { nick: "Dedwyshka", email: "other@example.test" });
  assert.equal(linked.nick, "Dedwyshka");
  assert.equal(linked.bike, "Husqvarna TE 300");
  assert.equal(Object.hasOwn(box.DATA.users, "Dedwyshka_2"), false);

  await box.adminApi.openAdminReports();
  assert.deepEqual(box.navigated, ["#/admin/reports"]);
  assert.equal(box.state.session.nick, "Dedwyshka");
  assert.equal(box.state.session.serverOwner, true);
  assert.equal(box.fetchCalls.length, 0);

  box.windowObj.location.hash = "#/admin/reports/rep-42";
  box.routingApi.syncFromHash();
  assert.equal(box.state.activeTab, "admin");
  assert.equal(box.state.route, "admin");
  assert.equal(box.state.adminSection, "reports");
  assert.equal(box.state.adminItemId, "rep-42");
  assert.match(box.viewRoot.innerHTML, /id="adminStudioRoot" class="ep-adm-root"/);
  assert.equal(box.renderAdminCalls.length, 1);
  assert.equal(box.renderAdminCalls[0].section, "reports");
  assert.equal(box.renderAdminCalls[0].itemId, "rep-42");
});

test("Разметка и шаблоны: кнопка #authOpenBtn и выход с аккаунта есть, но нет выхода из админки, MotoRider_77 и /reports", () => {
  const indexHtml = readFile("index.html");
  assert.match(indexHtml, /id="authOpenBtn"/);
  assert.doesNotMatch(indexHtml, /MotoRider_77/);
  assert.match(indexHtml, /data-nav="admin"[^>]*>Админка <span id="adminNavBadge" class="ep-nav-badge hidden">0<\/span>/);
  assert.ok(
    indexHtml.indexOf("assets/admin-store.js") > 0 &&
    indexHtml.indexOf("assets/admin-store.js") < indexHtml.indexOf("assets/editor.js"),
    "assets/admin-store.js должен подключаться строго перед assets/editor.js"
  );

  const adminSrc = readFile("assets/app/admin.js");
  assert.doesNotMatch(adminSrc, /submitAdminTicket|\/admin-handoff|assign\(["']\/reports["']\)|_2/);

  const newsViewSrc = readFile("assets/app/news-view.js");
  assert.doesNotMatch(newsViewSrc, /href="\/reports"|Выйти из админки|data-admin-reports="1"/);

  const accountLkSrc = readFile("assets/app/account-lk.js");
  assert.match(accountLkSrc, /data-logout="1"/);
  assert.doesNotMatch(accountLkSrc, /Выйти из админки|data-admin-reports="1"|Модерация жалоб/);
  assert.match(accountLkSrc, /Админ/);
  assert.match(accountLkSrc, /data-nav="admin"/);

  const ownerBarSrc = readFile("assets/admin/ui-owner-bar.js");
  assert.doesNotMatch(ownerBarSrc, /data-owner-open-reports|Выйти из админки/);

  assert.ok(source.length > 0);
});
