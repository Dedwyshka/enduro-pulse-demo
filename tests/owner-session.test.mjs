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

function createCoreSandbox({ href = "http://127.0.0.1:4173/#/home", fetchImpl = null, dedicated = false } = {}) {
  const localStorage = makeMemoryStorage();
  const sessionStorage = makeMemoryStorage();
  const navigated = [];
  const mountCalls = [];
  const renderAdminCalls = [];
  const fetchCalls = [];
  const loc = new URL(href);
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
      querySelector: (sel) => (sel === 'meta[name="enduro-admin"]' && dedicated ? { content: "1" } : null),
      querySelectorAll: () => [],
      addEventListener() {},
      getElementById: () => null,
    },
    fetch: async (url, opts) => {
      fetchCalls.push({ url: String(url), opts });
      if (fetchImpl) return fetchImpl(url, opts);
      throw new Error("Unexpected network fetch on local origin: " + url);
    },
  });

  for (const mod of ["state", "storage", "admin", "account", "account-lk", "routing"]) {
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
    showToast() {},
  });

  const adminApi = env.EnduroModules.admin({
    DATA,
    state,
    clearPrivateView() {},
    ownerLogoutPending: () => false,
    switchPrefs() {},
    isValidEmail: storageApi.isValidEmail,
    loadAccounts: storageApi.loadAccounts,
    saveAccounts: storageApi.saveAccounts,
    loadSession: storageApi.loadSession,
    saveSession: storageApi.saveSession,
    getCurrentUser: storageApi.getCurrentUser,
    getUserProfile: storageApi.getUserProfile,
    showToast() {},
    navigateTo: (hash) => {
      navigated.push(hash);
      windowObj.location.hash = hash;
    },
    syncFromHash() {},
    updateAuthTopbar() {},
    refreshNewsFeed() {},
    renderModalContent() {},
    renderActiveView() {},
    completeLogin() {},
    openNewsCoverHistory() {},
    updateAdminBadge() {},
  });

  const noopEl = {
    classList: { add() {}, remove() {}, toggle() {}, contains: () => true },
    setAttribute() {},
    removeAttribute() {},
    style: {},
    innerHTML: "",
    textContent: "",
    focus() {},
  };
  const accountApi = env.EnduroModules.account({
    DATA,
    state,
    globalSearchInput: { value: "" },
    notifToggle: noopEl,
    notifBadge: noopEl,
    notifDropdown: noopEl,
    notifList: noopEl,
    authOpenBtn: null,
    profileBtn: noopEl,
    topbarAvatar: noopEl,
    topbarNick: noopEl,
    profileDropdown: noopEl,
    saveUserData: storageApi.saveUserData,
    getCurrentUser: storageApi.getCurrentUser,
    esc: (v) => String(v ?? ""),
    renderAvatarInner: () => "DE",
    navigateTo: (hash) => navigated.push(hash),
    closeGlobalSearchDropdown() {},
    openModal() { throw new Error("Auth modal must never open"); },
    renderActiveView() {},
    queueNewsMetrics() {},
    renderLkPanel() {},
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
    showToast() {},
    openUndo() {},
    updateAdminBadge() {},
  });

  return {
    DATA, state, localStorage, sessionStorage, windowObj, viewRoot,
    storageApi, adminApi, accountApi, routingApi,
    navigated, mountCalls, renderAdminCalls, fetchCalls,
  };
}

test("Single profile Dedwyshka: автостарт владельца, всегда в админке и нулевой гейт входа", async () => {
  const box = createCoreSandbox();
  assert.deepEqual({ ...box.state.session }, { nick: "Dedwyshka", serverOwner: true });
  assert.equal(box.adminApi.canViewNewsCoverLog(), true);
  assert.equal(box.accountApi.requireAuth("Любой текст"), true);

  box.adminApi.ensureOwnerSession();
  box.adminApi.syncOwnerUi();
  assert.equal(box.mountCalls.length, 1);
  assert.equal(box.mountCalls[0].nick, "Dedwyshka");

  // Локальный ownerApi не делает сетевых запросов к Worker и безопасно возвращает offline
  const res = await box.adminApi.ownerApi("reports");
  assert.deepEqual({ ...res }, { ok: false, offline: true });
  assert.equal(box.fetchCalls.length, 0);

  // Сохранение профиля Dedwyshka пишет и в enduro_pulse_userdata:user:Dedwyshka, и в ep-owner-profile
  const u = box.storageApi.getCurrentUser();
  u.bike = "KTM 300 EXC";
  u.city = "Москва";
  u.status = "Владелец";
  assert.equal(box.storageApi.saveUserData(), true);
  const savedUserdata = JSON.parse(box.localStorage.getItem("enduro_pulse_userdata:user:Dedwyshka"));
  const savedOwner = JSON.parse(box.localStorage.getItem("ep-owner-profile"));
  assert.equal(savedUserdata.users.Dedwyshka.bike, "KTM 300 EXC");
  assert.equal(savedOwner[0].nick, "Dedwyshka");
  assert.equal(savedOwner[0].bike, "KTM 300 EXC");

  // Read-only getUserProfile для других авторов работает без поломки
  const other = box.storageApi.getUserProfile("OtherRider");
  assert.equal(other.nick, "OtherRider");
  assert.equal(Object.hasOwn(box.DATA.users, "OtherRider"), false);
});

test("Фикс бага переброса профиля: openAdminReports открывает #/admin/reports внутри SPA без редиректа и без Dedwyshka_2", async () => {
  const box = createCoreSandbox();
  box.DATA.users.Dedwyshka = {
    nick: "Dedwyshka",
    bike: "Husqvarna TE 300",
    avatarUrl: "data:image/png;base64,AAA",
    email: "owner@example.test",
  };

  // getLinkedOwnerProfile никогда не создаёт Dedwyshka_2
  const linked = box.adminApi.getLinkedOwnerProfile([], { nick: "Dedwyshka", email: "other@example.test" });
  assert.equal(linked.nick, "Dedwyshka");
  assert.equal(linked.bike, "Husqvarna TE 300");
  assert.equal(Object.hasOwn(box.DATA.users, "Dedwyshka_2"), false);

  // openAdminReports ведёт в #/admin/reports без смены origin и без потери профиля
  await box.adminApi.openAdminReports();
  assert.deepEqual(box.navigated, ["#/admin/reports"]);
  assert.equal(box.state.session.nick, "Dedwyshka");
  assert.equal(box.state.session.serverOwner, true);
  assert.equal(box.fetchCalls.length, 0);

  // Роутинг #/admin/reports/rep-42 монтирует #adminStudioRoot и вызывает renderAdminPage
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

test("Разметка и шаблоны: нет #authOpenBtn, MotoRider_77, /reports, admin-handoff и кнопок Выйти", () => {
  const indexHtml = readFile("index.html");
  assert.doesNotMatch(indexHtml, /id="authOpenBtn"/);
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
  assert.doesNotMatch(accountLkSrc, /data-logout|Выйти|data-admin-reports="1"|Модерация жалоб/);
  assert.match(accountLkSrc, /Админ/);
  assert.match(accountLkSrc, /data-nav="admin"/);

  const ownerBarSrc = readFile("assets/admin/ui-owner-bar.js");
  assert.doesNotMatch(ownerBarSrc, /data-owner-open-reports/);

  const settingsSrc = readFile("assets/app/dialogs-settings.js");
  assert.doesNotMatch(settingsSrc, /data-logout-all|data-telegram|Выйти на всех устройствах/);

  const communitySrc = readFile("assets/app/community.js");
  assert.doesNotMatch(communitySrc, /result\.me\.nick|expireRider\(\)|data-telegram|data-logout-all/);
  assert.ok(source.length > 0);
});
