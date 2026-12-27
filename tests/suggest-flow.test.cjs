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

test("Точки входа: кнопка в футере index.html, кнопка в шапке прокатов rental-view.js и делегирование в topbar.js", () => {
  const html = read("index.html");
  const footerMatch = html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/);
  assert.ok(footerMatch, "В index.html должен быть <footer class=\"site-footer\">");
  assert.match(footerMatch[0], /data-open-suggest="1"[^>]*>Сообщить неточность \/ предложить<\/button>/);

  const rvEnv = vm.createContext({});
  vm.runInContext(read("assets/rental-view.js"), rvEnv);
  const rv = rvEnv.EnduroRentalView({
    esc: (s) => String(s ?? ""),
    uiIcon: () => "",
    getInitials: () => "EP",
  });
  const headerHtml = rv.renderRentalHeader(12, "Каталог прокатов");
  assert.match(headerHtml, /data-open-suggest="rental"[^>]*>Предложить базу \/ неточность<\/button>/);

  // Делегированный клик по [data-open-suggest] в topbar.js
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
      addEventListener(type, fn) { docListeners.set(type, fn); },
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

  const clickHandler = docListeners.get("click");
  assert.equal(typeof clickHandler, "function");

  const footerBtn = { dataset: { openSuggest: "1" }, closest: (s) => (s === "[data-open-suggest]" ? footerBtn : null) };
  clickHandler({ target: footerBtn });
  assert.equal(opened[0].type, "suggest");
  assert.equal(opened[0].id, null);
  assert.equal(opened[0].meta?.kind, "inaccuracy");
  assert.equal(opened[0].trigger, footerBtn);

  const rentalBtn = { dataset: { openSuggest: "rental" }, closest: (s) => (s === "[data-open-suggest]" ? rentalBtn : null) };
  clickHandler({ target: rentalBtn });
  assert.equal(opened[1].type, "suggest");
  assert.equal(opened[1].id, null);
  assert.equal(opened[1].meta?.kind, "rental");
  assert.equal(opened[1].trigger, rentalBtn);
});

test("dialogs.js рендерит модалку suggest для гостя и для авторизованного пользователя с предвыбором типа", () => {
  const env = vm.createContext({
    EnduroModules: {},
    HTMLElement: class {},
    document: { body: { classList: { toggle() {} }, children: [] }, activeElement: null },
    window: { location: { hash: "" }, history: { back() {}, replaceState() {} } },
  });
  vm.runInContext(read("assets/app/dialogs.js"), env);

  const state = {
    modal: { type: "suggest", id: null, meta: { kind: "rental" } },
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

  // 1. Гость, предвыбор "rental"
  assert.equal(dialogs.renderModalContent(), true);
  const guestHtml = modalBody.innerHTML;
  assert.match(guestHtml, /id="suggestForm"/);
  assert.match(guestHtml, /<select id="suggestKind"[^>]*>/);
  assert.match(guestHtml, /<option value="inaccuracy"[^>]*>Сообщить о неточности \(цена \/ адрес \/ график\)<\/option>/);
  assert.match(guestHtml, /<option value="rental" selected>Предложить прокат \/ базу<\/option>/);
  assert.match(guestHtml, /<option value="event"[^>]*>Предложить прохват \/ турнир<\/option>/);
  assert.match(guestHtml, /id="suggestTitle"[^>]*maxlength="120"[^>]*required/);
  assert.match(guestHtml, /id="suggestUrl"[^>]*maxlength="240"/);
  assert.match(guestHtml, /id="suggestDetails"[^>]*maxlength="1000"[^>]*required/);
  assert.match(guestHtml, /id="suggestContact"[^>]*value=""/);

  // 2. Авторизованный пользователь, предвыбор "event"
  state.session = { nick: "MotoNick" };
  state.modal.meta = { kind: "event" };
  currentUser = { nick: "MotoNick" };
  assert.equal(dialogs.renderModalContent(), true);
  const authHtml = modalBody.innerHTML;
  assert.match(authHtml, /<option value="event" selected>Предложить прохват \/ турнир<\/option>/);
  assert.match(authHtml, /id="suggestContact"[^>]*value="MotoNick"/);
});

test("modal-submit.js валидирует #suggestForm, отправляет заявку гостя и авторизованного юзера в EnduroAdminStore", async () => {
  const { store } = makeAdminEnv();
  const DATA = { rentals: [], events: [], news: [], products: [], forumPosts: [], channels: [], users: {} };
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
    suggestKind: makeField("rental"),
    suggestTitle: makeField(""),
    suggestUrl: makeField(""),
    suggestDetails: makeField(""),
    suggestContact: makeField(""),
  };
  const errHidden = new Set(["hidden"]);
  const suggestError = {
    textContent: "",
    classList: {
      add: (c) => errHidden.add(c),
      remove: (c) => errHidden.delete(c),
      contains: (c) => errHidden.has(c),
    },
  };

  const form = {
    id: "suggestForm",
    hasAttribute: () => false,
    querySelector(sel) {
      if (sel === "[data-photo-pending]") return null;
      if (sel === "#suggestError") return suggestError;
      const id = sel.replace(/^#/, "");
      return fields[id] || null;
    },
  };

  const env = vm.createContext({
    EnduroModules: {},
    AbortController,
    location: { protocol: "https:", hostname: "enduro.example.test" },
    window: {
      location: { hash: "#/rentals" },
      EnduroAdminStore: store,
      EnduroAppBridge: { updateAdminBadge() { badgeUpdates += 1; } },
    },
    document: { getElementById: (id) => (id === "suggestError" ? suggestError : fields[id] || null) },
  });
  vm.runInContext(read("assets/app/modal-submit.js"), env);

  const state = { modal: { type: "suggest" }, session: null, reportedKeys: [] };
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

  // 1. Пустое название -> ошибка валидации
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(store.getMergedReports([], DATA).length, 0);
  assert.equal(fields.suggestTitle.getAttribute("aria-invalid"), "true");
  assert.equal(fields.suggestTitle.focused, true);
  assert.equal(suggestError.classList.contains("hidden"), false);
  assert.match(toasts.at(-1), /название/i);

  // 2. Название есть, подробности пустые -> ошибка валидации
  fields.suggestTitle.value = "Enduro Park Зеленоград";
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(store.getMergedReports([], DATA).length, 0);
  assert.equal(fields.suggestDetails.getAttribute("aria-invalid"), "true");
  assert.equal(fields.suggestDetails.focused, true);
  assert.match(toasts.at(-1), /подробности/i);

  // 3. Опасная схема в ссылке -> блокировка
  fields.suggestDetails.value = "Новая база в Зеленограде, 10 байков KTM и BSE, от 5500 ₽ за 2 часа.";
  fields.suggestUrl.value = "javascript:alert(1)";
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(store.getMergedReports([], DATA).length, 0);
  assert.equal(fields.suggestUrl.getAttribute("aria-invalid"), "true");

  // 4. Успешная отправка гостем (без requireAuth и без серверного publishEntry для гостя)
  fields.suggestUrl.value = "https://t.me/enduro_zelenograd";
  fields.suggestContact.value = "@guest_rider";
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(requireAuthCalls, 0, "Форма не должна требовать авторизации");
  assert.equal(closedModal, 1);
  assert.equal(badgeUpdates, 1);
  assert.equal(published.length, 0, "Для гостя publishEntry не вызывается");
  assert.equal(toasts.at(-1), "Заявка отправлена в модерацию");

  const guestReports = store.getMergedReports([], DATA);
  assert.equal(guestReports.length, 1);
  assert.equal(guestReports[0].typeCode, "suggest_rental");
  assert.equal(guestReports[0].typeLabel, "Предложение проката");
  assert.equal(guestReports[0].title, "Предложение проката: «Enduro Park Зеленоград»");
  assert.equal(guestReports[0].reporter, "@guest_rider");
  assert.equal(guestReports[0].reason.code, "suggest");
  assert.equal(guestReports[0].reason.label, "Предложение / правка");
  assert.doesNotMatch(guestReports[0].title, /suggest:/);

  // 5. Успешная отправка авторизованным пользователем на не-localhost -> вызывает publishEntry
  state.session = { nick: "TrailPro" };
  fields.suggestKind.value = "event";
  fields.suggestTitle.value = "Весенний прохват Калуга";
  fields.suggestUrl.value = "https://vk.com/kaluga_enduro";
  fields.suggestDetails.value = "18 мая, классы Лайт и Хард, трек 45 км.";
  fields.suggestContact.value = "";
  await handleModalSubmit({ target: form, preventDefault() {} });
  assert.equal(published.length, 1);
  assert.equal(published[0].kind, "report");
  assert.match(published[0].target, /^suggest:event:/);
  assert.equal(badgeUpdates, 2);

  const allReports = store.getMergedReports([], DATA);
  assert.equal(allReports.length, 2);
  const eventRep = allReports.find((r) => r.typeCode === "suggest_event");
  assert.ok(eventRep);
  assert.equal(eventRep.typeLabel, "Предложение гонки");
  assert.equal(eventRep.title, "Предложение гонки: «Весенний прохват Калуга»");
  assert.equal(eventRep.reporter, "TrailPro");
});

test("store-resolver.js и ui-moderation-view.js показывают заявки suggest: по-человечески без сырых тех-ID", () => {
  const { store, editor } = makeAdminEnv();
  const DATA = { rentals: [], events: [], news: [], products: [], forumPosts: [], channels: [], users: {} };

  const repRental = store.formatReport({
    id: "srv-1",
    target: "suggest:rental:enduro-istra-base",
    author: "Гость",
    reasonCode: "suggest",
    body: JSON.stringify({ text: "Предложение проката: Enduro Истра · 12 мотоциклов, от 6000 ₽" }),
    created: Date.now(),
  }, DATA, 0);
  assert.equal(repRental.typeCode, "suggest_rental");
  assert.equal(repRental.typeLabel, "Предложение проката");
  assert.equal(repRental.sectionLabel, "Прокаты МО");
  assert.equal(repRental.title, "Предложение проката: «Enduro Истра»");
  assert.doesNotMatch(repRental.title, /suggest:|enduro-istra-base/);

  const repEvent = store.formatReport({
    id: "srv-2",
    target: "suggest:event:tula-hard-2027",
    author: "RiderTula",
    reasonCode: "suggest",
    body: JSON.stringify({ text: "Тула Хард 2027 · Старт 12 июня" }),
    created: Date.now(),
  }, DATA, 1);
  assert.equal(repEvent.typeCode, "suggest_event");
  assert.equal(repEvent.typeLabel, "Предложение гонки");
  assert.equal(repEvent.sectionLabel, "Прохваты и турниры");
  assert.equal(repEvent.title, "Предложение гонки: «Тула Хард 2027»");
  assert.doesNotMatch(repEvent.title, /suggest:|tula-hard-2027/);

  const repInacc = store.formatReport({
    id: "srv-3",
    target: "suggest:inaccuracy:r1-price-change",
    author: "CheckRider",
    reasonCode: "suggest",
    context: { kind: "suggest", suggestKind: "inaccuracy", title: "Enduro Trail House", url: "https://example.test/prices", text: "Цена выросла до 8500 ₽" },
    body: JSON.stringify({ text: "Enduro Trail House · Цена выросла до 8500 ₽" }),
    created: Date.now(),
  }, DATA, 2);
  assert.equal(repInacc.typeCode, "suggest_inaccuracy");
  assert.equal(repInacc.typeLabel, "Неточность на сайте");
  assert.equal(repInacc.sectionLabel, "Каталог и сайт");
  assert.equal(repInacc.title, "Неточность на сайте: «Enduro Trail House»");
  assert.doesNotMatch(repInacc.title, /suggest:|r1-price-change/);

  // Проверка рендера карточки в админке
  store.addReport({
    target: "suggest:inaccuracy:enduro-trail-price",
    reason: "Неточность на сайте",
    details: "Цена в выходные стала 8500 ₽",
    text: "Enduro Trail House · Цена в выходные стала 8500 ₽",
    author: "GuestRider",
    reasonCode: "suggest",
    context: {
      kind: "suggest",
      suggestKind: "inaccuracy",
      title: "Enduro Trail House",
      url: "https://example.test/tariffs",
      text: "Цена в выходные стала 8500 ₽"
    }
  }, DATA);

  const container = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  editor.renderAdminPage({
    container,
    section: "reports",
    DATA,
    state: { session: { nick: "Dedwyshka", serverOwner: true }, theme: "dark" },
  });
  const html = container.innerHTML;
  assert.match(html, /value="suggest_inaccuracy"/);
  assert.match(html, /value="suggest_rental"/);
  assert.match(html, /value="suggest_event"/);
  assert.match(html, /Неточность на сайте: «Enduro Trail House»/);
  assert.match(html, /Предложение \/ правка/);
  assert.match(html, /Суть заявки:/);
  assert.match(html, /Отправитель:/);
  assert.match(html, /GuestRider/);
  assert.match(html, /Отклонить заявку/);
  assert.doesNotMatch(html, /suggest:inaccuracy|enduro-trail-price/);
  assert.doesNotMatch(html, /data-report-action="hide"/);
  assert.doesNotMatch(html, /data-report-action="delete"/);
});
