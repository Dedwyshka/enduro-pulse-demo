"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); },
  };
}

function makeAdminEnv(storage = makeMemoryStorage()) {
  const env = vm.createContext({
    URL,
    Date,
    queueMicrotask: (fn) => fn(),
    setTimeout,
    clearTimeout,
    localStorage: storage,
    window: { localStorage: storage, location: { hash: "#/home" } },
    document: {
      body: { classList: { toggle() {}, add() {}, remove() {} }, children: [] },
      createElement: () => ({ className: "", style: {}, dataset: {}, innerHTML: "", children: [], setAttribute() {}, querySelector: () => null, querySelectorAll: () => [] }),
      addEventListener() {},
      removeEventListener() {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  });
  const indexHtml = read("index.html");
  const adminScripts = [
    ...indexHtml.matchAll(/<script defer src="\.\/(assets\/admin\/[\w-]+\.js|assets\/admin-store\.js|assets\/editor\.js)\?v=[\w-]+"><\/script>/g),
  ].map((m) => m[1]);
  for (const file of adminScripts) {
    vm.runInContext(read(file), env, { filename: file });
  }
  return { env, store: env.window.EnduroAdminStore, editor: env.window.EnduroEditor };
}

test("Отдельные кнопки «неточность / предложить» убраны из футера, прокатов и модалки; на карточках — меню «три точки»", () => {
  const html = read("index.html");
  assert.doesNotMatch(html, /data-open-suggest/);
  assert.doesNotMatch(html, /Сообщить неточность \/ предложить/);

  const rvEnv = vm.createContext({});
  vm.runInContext(read("assets/rental-view.js"), rvEnv);
  const rv = rvEnv.EnduroRentalView({ esc: (s) => String(s ?? ""), uiIcon: () => "", getInitials: () => "EP" });
  const headerHtml = rv.renderRentalHeader(12, "Каталог прокатов");
  assert.doesNotMatch(headerHtml, /data-open-suggest|Предложить базу/);

  // Проверка хелпера renderCardMenuBtn в ui.js
  const uiEnv = vm.createContext({ EnduroModules: {}, document: {}, window: {} });
  vm.runInContext(read("assets/app/ui.js"), uiEnv);
  const ui = uiEnv.EnduroModules.ui({
    THEME_STORAGE_KEY: "t",
    state: { theme: "dark", reportedKeys: [] },
    themeIconSun: { classList: { remove() {}, add() {} } },
    themeIconMoon: { classList: { remove() {}, add() {} } },
    modalOverlay: null,
    toastEl: { textContent: "", classList: { remove() {}, add() {} } },
    getUserProfile: () => ({ nick: "u" }),
    renderAvatarInner: () => "",
  });
  const menuHtml = ui.renderCardMenuBtn({ kind: "rental", id: "r5", title: "KrossMoto — Пушкино" });
  assert.match(menuHtml, /data-card-menu-toggle="1"/);
  assert.match(menuHtml, /data-share-kind="rental"[^>]*data-share-id="r5"[^>]*>[\s\S]*Поделиться ссылкой/);
  assert.match(menuHtml, /data-open-inaccuracy="1"[^>]*data-inaccuracy-kind="rental"[^>]*data-inaccuracy-id="r5"[^>]*data-inaccuracy-title="KrossMoto — Пушкино"[^>]*>[\s\S]*Сообщить неточность/);
  assert.doesNotMatch(menuHtml, /Предложить/);

  // Все ключевые модули карточек подключают renderCardMenuBtn
  for (const file of [
    "assets/app/rentals.js",
    "assets/app/dialogs-rental.js",
    "assets/app/events.js",
    "assets/app/shop.js",
    "assets/app/shop-detail.js",
    "assets/app/news-view.js",
    "assets/app/forum.js",
  ]) {
    assert.match(read(file), /renderCardMenuBtn/, `${file} должен рендерить меню три точки`);
  }

  // В карточке каталога меню «три точки» живёт в .shop-card-kicker на фоне карточки, а не поверх белого фото
  assert.match(read("assets/app/shop.js"), /<div class="shop-card-kicker">[\s\S]*?renderCardMenuBtn/);
  assert.doesNotMatch(read("assets/styles/04b-shops-events-bikes.css"), /\.shop-item-card\s*>\s*\.ep-card-menu/);

  // Делегированный клик по [data-open-inaccuracy] в topbar.js
  const docListeners = new Map();
  const opened = [];
  const noopEl = {
    classList: { contains: () => true, toggle() {}, add() {}, remove() {} },
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    focus() {},
  };
  const topbarEnv = vm.createContext({
    EnduroModules: {},
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener(type, fn) {
        const list = docListeners.get(type) || [];
        list.push(fn);
        docListeners.set(type, list);
      },
    },
    window: { addEventListener() {} },
  });
  vm.runInContext(read("assets/app/topbar.js"), topbarEnv);
  topbarEnv.EnduroModules.topbar({
    ensureCatalog() {},
    state: { lkOpen: false, openShopAlertKey: null, modal: { type: null }, theme: "dark" },
    viewRoot: noopEl,
    globalSearchInput: null,
    globalSearchDropdown: null,
    notifToggle: noopEl,
    notifDropdown: noopEl,
    themeToggleBtn: noopEl,
    profileBtn: noopEl,
    modalOverlay: noopEl,
    modalCloseBtn: noopEl,
    lightboxOverlay: null,
    lightboxCloseBtn: null,
    mapView: {},
    applyTheme() {},
    showToast() {},
    navigateTo() {},
    syncFromHash() {},
    toggleNotifDropdown() {},
    closeAllCustomSelects() {},
    toggleLkPanel() {},
    closeGlobalSearchDropdown() {},
    renderGlobalSearchDropdown() {},
    getFilteredRentals: () => [],
    hideBikeTooltip() {},
    closeWishlistPopover() {},
    defaultVariantIndex: () => 0,
    openModal(type, id, meta, trigger) { opened.push({ type, id, meta, trigger }); },
    closeModal() {},
    closeLightbox() {},
    syncYandexLeafletMap() {},
    jumpToLikedTarget() {},
  });

  const clickHandlers = docListeners.get("click") || [];
  assert.ok(clickHandlers.length >= 1);

  const inaccBtn = {
    dataset: { openInaccuracy: "1", inaccuracyKind: "rental", inaccuracyId: "r5", inaccuracyTitle: "KrossMoto — Пушкино" },
    closest: (s) => (s === "[data-open-inaccuracy]" ? inaccBtn : null),
  };
  for (const fn of clickHandlers) fn({ target: inaccBtn, stopPropagation() {} });
  assert.equal(opened.length, 1);
  assert.equal(opened[0].type, "inaccuracy");
  assert.equal(opened[0].id, "r5");
  assert.equal(opened[0].meta?.kind, "rental");
  assert.equal(opened[0].meta?.title, "KrossMoto — Пушкино");
});

test("dialogs.js рендерит модалку только для неточности (без предложений) с автозаполнением карточки", () => {
  const env = vm.createContext({
    EnduroModules: {},
    HTMLElement: class {},
    document: { body: { classList: { toggle() {} }, children: [] }, activeElement: null },
    window: { location: { hash: "" }, history: { back() {}, replaceState() {} } },
  });
  vm.runInContext(read("assets/app/dialogs.js"), env);

  const state = {
    modal: { type: "inaccuracy", id: "r5", meta: { kind: "rental", id: "r5", title: "KrossMoto — Пушкино" } },
    session: null,
  };
  let currentUser = null;
  const modalBody = { innerHTML: "", querySelector: () => null };

  const dialogs = env.EnduroModules.dialogs({
    state,
    viewRoot: { querySelectorAll: () => [], focus() {} },
    authOpenBtn: { focus() {} },
    profileBtn: { focus() {} },
    modalOverlay: { classList: { contains: () => true, remove() {}, add() {} }, contains: () => false },
    modalShell: { classList: { toggle() {}, remove() {} }, scrollTop: 0 },
    modalBody,
    modalCloseBtn: { focus() {} },
    lightboxOverlay: { classList: { contains: () => true, remove() {}, add() {} } },
    lightboxImg: {},
    lightboxCaption: {},
    legacyProfile: () => null,
    settingsVersion: () => "1",
    getCurrentUser: () => currentUser,
    esc: (s) => String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;"),
    iconEye: () => "",
    enhanceCustomSelects() {},
    hideBikeTooltip() {},
    renderRentalModalHtml: () => "",
    renderReportModalHtml: () => "",
    renderSettingsModalHtml: () => "",
  });

  assert.equal(dialogs.renderModalContent(), true);
  const html = modalBody.innerHTML;
  assert.match(html, /id="inaccuracyForm"/);
  assert.match(html, /Сообщить неточность/);
  assert.match(html, /id="inaccuracyTitle"[^>]*value="KrossMoto — Пушкино"/);
  assert.match(html, /id="inaccuracyDetails"[^>]*required/);
  assert.doesNotMatch(html, /Предложить прокат|Предложить прохват|suggestKind/i);

  state.session = { nick: "MotoNick" };
  currentUser = { nick: "MotoNick" };
  assert.equal(dialogs.renderModalContent(), true);
  assert.match(modalBody.innerHTML, /id="inaccuracyContact"[^>]*value="MotoNick"/);
});

test("modal-submit.js валидирует #inaccuracyForm и сохраняет заявку с привязкой к карточке в EnduroAdminStore", async () => {
  const { store, editor } = makeAdminEnv();
  const DATA = {
    rentals: [{ id: "r5", name: "KrossMoto — Пушкино", district: "Северо-Восток" }],
    events: [{ id: "e1", title: "Весенний прохват", location: "Истра" }],
    news: [],
    products: [],
    forumPosts: [],
    channels: [],
    users: {},
  };
  const toasts = [];
  const published = [];
  let badgeUpdates = 0;
  let closedModal = 0;
  let requireAuthCalls = 0;

  const makeField = (value = "") => {
    const attrs = new Map();
    return {
      value,
      focused: false,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      getAttribute(k) { return attrs.get(k) || null; },
      focus() { this.focused = true; },
    };
  };

  const fields = {
    inaccuracyTitle: makeField(""),
    inaccuracyDetails: makeField(""),
    inaccuracyContact: makeField(""),
  };
  const errHidden = new Set(["hidden"]);
  const inaccuracyError = {
    textContent: "",
    classList: {
      add: (c) => errHidden.add(c),
      remove: (c) => errHidden.delete(c),
      contains: (c) => errHidden.has(c),
    },
  };

  const form = {
    id: "inaccuracyForm",
    dataset: { inaccuracyKind: "rental", inaccuracyId: "r5" },
    hasAttribute: () => false,
    querySelector(sel) {
      if (sel === "[data-photo-pending]") return null;
      if (sel === "#inaccuracyError") return inaccuracyError;
      return fields[sel.replace(/^#/, "")] || null;
    },
  };

  const env = vm.createContext({
    EnduroModules: {},
    AbortController,
    location: { protocol: "file:", hostname: "" },
    window: {
      location: { hash: "#/rentals" },
      EnduroAdminStore: store,
      EnduroAppBridge: { updateAdminBadge() { badgeUpdates += 1; } },
    },
    document: { getElementById: (id) => (id === "inaccuracyError" ? inaccuracyError : fields[id] || null) },
  });
  vm.runInContext(read("assets/app/modal-submit.js"), env);

  const state = { modal: { type: "inaccuracy", id: "r5", meta: { kind: "rental", id: "r5", title: "KrossMoto — Пушкино" } }, session: null, reportedKeys: [] };
  const { handleModalSubmit } = env.EnduroModules.modalSubmit({
    DATA,
    catalogStore: {},
    ensureCatalog() {},
    state,
    logoutPending: () => false,
    finishLogout: async () => true,
    modalBody: {},
    isValidEmail: () => true,
    loadAccounts: () => [],
    saveAccounts() {},
    legacyProfile: () => null,
    importDemo: () => false,
    settingsVersion: () => "1",
    saveChange: () => true,
    getCurrentUser: () => null,
    getInitials: () => "EP",
    getUserProfile: (nick) => ({ nick }),
    showToast(msg) { toasts.push(msg); },
    navigateTo() {},
    syncFromHash() {},
    updateAuthTopbar() {},
    requireAuth() { requireAuthCalls += 1; return false; },
    acceptReview() {},
    isLinkedOwnerEmail: async () => false,
    signInAsLinkedOwner: async () => {},
    authDialog: { pendingAuth: null },
    closeModal() { closedModal += 1; },
    renderModalContent() {},
    renderActiveView() {},
    completeLogin() {},
    club: { visibility: new Map() },
    riderRequest: async () => null,
    applyCommunity() {},
    publishEntry: async (f, kind, target, text) => {
      published.push({ kind, target, text });
      return { ok: true };
    },
    showRecovery() {},
    refreshCommunity: async () => {},
  });

  // 1. Пустой заголовок -> ошибка валидации
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(store.getMergedReports([], DATA).length, 0);
  assert.equal(fields.inaccuracyTitle.getAttribute("aria-invalid"), "true");

  // 2. Пустое описание -> ошибка валидации
  fields.inaccuracyTitle.value = "KrossMoto — Пушкино";
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(store.getMergedReports([], DATA).length, 0);
  assert.equal(fields.inaccuracyDetails.getAttribute("aria-invalid"), "true");

  // 3. Локальный режим без сервера
  fields.inaccuracyDetails.value = "Цена питбайка выросла до 4500 ₽ за час.";
  fields.inaccuracyContact.value = "@guest_rider";
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(requireAuthCalls, 0);
  assert.equal(closedModal, 1);
  assert.equal(badgeUpdates, 1);
  assert.equal(published.length, 0);
  assert.equal(toasts.at(-1), "Сообщение о неточности отправлено");

  const reports = store.getMergedReports([], DATA);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].typeCode, "inaccuracy");
  assert.equal(reports[0].typeLabel, "Неточность");
  assert.equal(reports[0].sectionLabel, "Прокаты МО");
  assert.equal(reports[0].title, "Неточность: «KrossMoto — Пушкино»");
  assert.equal(reports[0].openHash, "#/rentals/r5");
  assert.equal(reports[0].editSection, "rentals");
  assert.equal(reports[0].editId, "r5");
  assert.doesNotMatch(reports[0].title, /inaccuracy:|r5/);

  // 4. Рендер в админке без предложений и сырых ID
  const container = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  editor.renderAdminPage({
    container,
    section: "reports",
    DATA,
    state: { session: { nick: "Dedwyshka", serverOwner: true }, theme: "dark" },
  });
  const adminHtml = container.innerHTML;
  assert.match(adminHtml, /value="inaccuracy"/);
  assert.doesNotMatch(adminHtml, /value="suggest_rental"|value="suggest_event"/);
  assert.match(adminHtml, /Неточность: «KrossMoto — Пушкино»/);
  assert.match(adminHtml, /Суть неточности:/);
  assert.match(adminHtml, /Редактировать объект/);
  assert.doesNotMatch(adminHtml, /inaccuracy:rental:r5/);
});

test("Серверная неточность получает верную причину и цитату даже без контекста",()=>{
  const {store}=makeAdminEnv();
  const data={rentals:[{id:"r5",name:"Клуб",summary:"Цена"}]};
  const row={id:"server1",target:"inaccuracy:rental:r5",body:JSON.stringify({text:"Неточность: Клуб · Поправить адрес"})};
  const [report]=store.getMergedReports([row],data);
  assert.equal(report.reason.code,"inaccuracy");
  assert.equal(report.quote,"Поправить адрес");
});
