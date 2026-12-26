"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const escHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); }
  };
}

test("п. 6: каталог «Мой гараж» содержит только профильную технику эндуро/MX/питбайки/электро, без Aprilia RSV4 и дорожников", () => {
  const ctx = vm.createContext({ window: {}, globalThis: {} });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/riders-bikes.js"), ctx);
  vm.runInContext(read("assets/riders-garage.js"), ctx);

  const list = ctx.EnduroRiders.BIKE_CATALOG;
  assert.ok(Array.isArray(list) && list.length >= 150, "Каталог байков должен быть полным (>= 150 моделей)");
  for (const required of [
    "KTM 300 EXC", "KTM 250 EXC-F", "Husqvarna TE 300", "GASGAS EC 300", "Beta RR 300 2T",
    "Sherco 300 SE Factory", "Yamaha WR450F", "Honda CRF450RX", "Kawasaki KX250X",
    "Stark Varg", "Sur-Ron Ultra Bee", "Talaria Sting R MX4",
    "GR8 F300L Enduro PRO", "BSE Z8", "Kayo K6 250", "Regulmoto Athlete 300",
    "Avantis Enduro 300 Pro", "Hasky F7 300", "Progasi Super Max 300", "Motoland WRX 300"
  ]) {
    assert.ok(list.includes(required), `Модель ${required} должна быть в каталоге`);
  }
  const joined = list.join("\n");
  assert.doesNotMatch(joined, /Aprilia|RSV4|Caponord|Futura|Hayabusa|Gold Wing|Bandit|Boulevard|Bimota/i);

  const g = ctx.EnduroRiders.createGarage({
    state: { garage: [], session: null },
    DATA: { products: [] },
    esc: escHtml,
    getUserProfile: () => null,
    money: (n) => `${n} ₽`,
    terms: () => [],
    panel: (t, b) => `<details><summary>${t}</summary>${b}</details>`,
    getClubData: () => ({})
  });
  const html = g.garage();
  assert.match(html, /<datalist id="clubModels">.*KTM 300 EXC.*<\/datalist>/);
  assert.doesNotMatch(html, /Aprilia/i);
});

test("п. 8, 9, 10, 19: настройки профиля без Мотоцикла, Личного номера и Темы по умолчанию; Тег под ником перенесён во Внешний вид", () => {
  const ctx = vm.createContext({ EnduroModules: {} });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/app/dialogs-settings.js"), ctx);

  const settings = ctx.EnduroModules.dialogsSettings({
    AVATAR_RINGS: ["#F2F4F7", "#FF5A1F"],
    state: {
      settingsTab: "profile",
      settingsDraftAvatarPreset: "emblem:visor",
      settingsDraftBannerPreset: "blank",
      settingsDraftAvatarRing: "#F2F4F7",
      settingsDraftCrop: {},
      garage: [{ model: "KTM 300 EXC", year: 2024 }],
      interests: "",
      channelsConfig: { site: true }
    },
    getCurrentUser: () => ({
      nick: "Dedwyshka",
      city: "Москва",
      status: "Катаю хард-эндуро",
      email: "a@b.ru",
      phone: "+7 916 000-00-00",
      birthday: "1990-01-01",
      privacy: { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true }
    }),
    getInitials: () => "DE",
    esc: escHtml,
    iconBell: () => "",
    iconSettingsProfile: () => "",
    iconSettingsAppearance: () => "",
    iconSettingsPrivacy: () => "",
    renderProfilePhotoPencil: () => "",
    normalizeAvatarPreset: (x) => x,
    normalizeBannerPreset: (x) => x,
    renderAvatarInner: () => "DE",
    renderBannerArtwork: () => "",
    renderStudioBannerTiles: () => "",
    renderStudioAvatarTiles: () => "",
    uiIcon: () => "",
    club: { awardStyle: () => "compact" }
  });

  const html = settings.renderSettingsModalHtml();
  // п. 8 — нет поля Мотоцикл
  assert.doesNotMatch(html, /id="setBike"|for="setBike"/);
  // п. 10 — нет Личного номера
  assert.doesNotMatch(html, /Личный номер|id="setRiderNumber"|for="setRiderNumber"/);
  // п. 19 — нет Темы оформления по умолчанию
  assert.doesNotMatch(html, /Тема оформления по умолчанию|defaultTheme/);

  // п. 9 — Тег под ником находится строго внутри settingsPanel-appearance, а не в settingsPanel-profile
  const profileStart = html.indexOf('id="settingsPanel-profile"');
  const appearanceStart = html.indexOf('id="settingsPanel-appearance"');
  const privacyStart = html.indexOf('id="settingsPanel-privacy"');
  const profileChunk = html.slice(profileStart, appearanceStart);
  const appearanceChunk = html.slice(appearanceStart, privacyStart);

  assert.doesNotMatch(profileChunk, /Тег под ником|id="setStatus"/);
  assert.match(appearanceChunk, /Тег под ником/);
  assert.match(appearanceChunk, /id="setStatus"/);
  // Гараж подтягивается в превью
  assert.match(appearanceChunk, /KTM 300 EXC 2024/);
});

test("п. 20: форум без дропдаунов тега/картинки, авто-извлечение #тегов в фильтры + медиавложения уходят в модерацию", async () => {
  const storage = makeMemoryStorage();
  const win = {
    localStorage: storage,
    location: { protocol: "http:", hostname: "127.0.0.1", hash: "#/forum" },
    addEventListener() {},
    scrollBy() {}
  };
  const ctx = vm.createContext({
    URL,
    Date,
    EnduroModules: {},
    CSS: { escape: (s) => String(s) },
    crypto: require("node:crypto").webcrypto,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    localStorage: storage,
    location: win.location,
    window: win,
    document: {
      hidden: false,
      activeElement: null,
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener() {}
    }
  });
  ctx.globalThis = ctx;

  const indexHtml = read("index.html");
  const adminScripts = [
    ...indexHtml.matchAll(/<script defer src="\.\/(assets\/admin\/[\w-]+\.js|assets\/admin-store\.js|assets\/editor\.js)\?v=[\w-]+"><\/script>/g)
  ].map((m) => m[1]);
  for (const file of ["assets/app/icons.js", "assets/forum.js", ...adminScripts, "assets/app/forum-media.js", "assets/app/forum.js", "assets/app/forms.js"]) {
    vm.runInContext(read(file), ctx, { filename: file });
  }
  ctx.EnduroForum = ctx.window.EnduroForum;

  const DATA = {
    users: { Dedwyshka: { nick: "Dedwyshka", initials: "DE" } },
    news: [], rentals: [], products: [], events: [], forumPosts: [], channels: []
  };
  const state = {
    activeTab: "forum",
    forumStatus: "ready",
    forumFilter: "all",
    customForumTags: [],
    forumDraftAttachments: [],
    forumPostDraftText: "",
    forumUrlInputOpen: false,
    searchQuery: "",
    session: { nick: "Dedwyshka", serverOwner: true },
    likedForumPostIds: [],
    likedForumReplyKeys: [],
    repostedForumIds: [],
    openForumThreadIds: [],
    replyingForumTo: { postId: null, author: null }
  };

  const FORUM_TAGS = ["#ремонт", "#выборбайка", "#маршруты"];
  const fm = ctx.EnduroModules.forumMedia({
    DATA, FORUM_TAGS, FORUM_TAGS_STORAGE_KEY: "enduro_pulse_forum_tags_v1", state,
    saveUserData: () => true, esc: escHtml, renderMotifSvg: () => ""
  });
  const fv = ctx.EnduroModules.forum({
    DATA, FORUM_TAGS, state,
    getCurrentUser: () => DATA.users.Dedwyshka,
    getUserProfile: (n) => ({ nick: n }),
    esc: escHtml, matchesQuery: () => true, renderEmptyState: (t) => `<div>${t}</div>`,
    iconHeart: () => "", iconComment: () => "", iconRepost: () => "", iconEye: () => "",
    renderAvatarInner: () => "DE", renderAuthorInline: (a) => a, renderReportBtn: () => "",
    renderMotifSvg: () => "", club: { moreButton: () => "" },
    ...fm
  });

  // 1) Проверка разметки формы: нет select тега и картинки, есть file input и кнопки медиа
  const initialHtml = fv.renderForumView();
  assert.doesNotMatch(initialHtml, /id="forumPostTag"|id="forumPostMotif"|Без картинки/);
  assert.match(initialHtml, /id="forumMediaFiles"[^>]*accept="image\/\*,video\/\*"/);
  assert.match(initialHtml, /data-forum-pick-media="1"/);
  assert.match(initialHtml, /data-forum-toggle-url="toggle"/);

  // 2) Подготовка вложения по ссылке (фото + видео) и публикация поста с новым #тегом
  const imgAtt = fm.buildForumUrlAttachment("https://cdn.example.com/enduro-jump.jpg");
  const vidAtt = fm.buildForumUrlAttachment("https://cdn.example.com/climb.mp4");
  assert.equal(imgAtt.type, "image");
  assert.equal(vidAtt.type, "video");
  assert.equal(fm.buildForumUrlAttachment("javascript:alert(1)"), null);
  state.forumDraftAttachments = [imgAtt, vidAtt];

  const submitListeners = [];
  const postTextField = { value: "Пробили колесо на горке #хардэндуро2026 #Подвеска" };
  ctx.document.getElementById = (id) => (id === "forumPostText" ? postTextField : null);
  const viewRoot = {
    addEventListener(type, fn) { if (type === "submit") submitListeners.push(fn); },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const toasts = [];
  let rendered = "";
  const renderActiveView = () => { rendered = fv.renderForumView(); };

  ctx.EnduroModules.forms({
    DATA, state, viewRoot, modalBody: { addEventListener() {} },
    saveChange: () => true, getCurrentUser: () => DATA.users.Dedwyshka,
    showToast: (m) => toasts.push(m), requireAuth: () => true,
    getProfileLikedVisibleKeys: () => [], acceptReview() {}, restoreFilterFocus() {},
    showBikeTooltip() {}, hideBikeTooltip() {}, getProductMinInStock: () => 0,
    openWishlistPopover() {}, renderActiveView, publishEntry: async () => false,
    ...fm
  });

  for (const fn of submitListeners) {
    await fn({ preventDefault() {}, target: { id: "forumComposerForm", matches: () => false, classList: { contains: () => false }, dataset: {} } });
  }

  assert.equal(DATA.forumPosts.length, 1);
  const post = DATA.forumPosts[0];
  assert.deepEqual([...post.tags], ["#хардэндуро2026", "#подвеска"]);
  assert.equal(post.attachments.length, 2);
  assert.equal(state.forumDraftAttachments.length, 0);

  // Новые теги запомнились в localStorage и появились в верхней полосе фильтров
  const savedTags = JSON.parse(storage.getItem("enduro_pulse_forum_tags_v1"));
  assert.ok(savedTags.includes("#хардэндуро2026"));
  assert.ok(savedTags.includes("#подвеска"));
  assert.match(rendered, /data-forum-filter="#хардэндуро2026"/);
  assert.match(rendered, /data-forum-filter="#подвеска"/);
  // Фото и видео отрендерились в посте
  assert.match(rendered, /data-lightbox-src="https:\/\/cdn\.example\.com\/enduro-jump\.jpg"/);
  assert.match(rendered, /<video[^>]+src="https:\/\/cdn\.example\.com\/climb\.mp4"/);

  // Фильтрация по новому пользовательскому тегу работает
  state.forumFilter = "#хардэндуро2026";
  assert.match(fv.renderForumView(), /Пробили колесо на горке/);
  state.forumFilter = "#маршруты";
  assert.doesNotMatch(fv.renderForumView(), /Пробили колесо на горке/);

  // Медиавложение отправлено в очередь модерации админки по контракту forum-media:<postId>
  const store = ctx.window.EnduroAdminStore;
  const reports = store.getMergedReports([], DATA);
  const mediaRep = reports.find((r) => r.raw?.target === `forum-media:${post.id}`);
  assert.ok(mediaRep, "Должна появиться запись модерации медиавложения в админке");
  assert.equal(mediaRep.raw.reasonCode, "media");
  assert.equal(mediaRep.raw.context.kind, "forum_media");
  assert.equal(mediaRep.raw.context.attachments.length, 2);
});

test("п. 8, 9, 10: сохранение настроек в modal-submit.js работает без #setBike и #setRiderNumber и сохраняет #setStatus", async () => {
  const ctx = vm.createContext({
    EnduroModules: {},
    EnduroProfileCrop: { normalize: () => null },
    location: { protocol: "http:", hostname: "127.0.0.1" },
    structuredClone,
    document: { getElementById: () => null }
  });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/app/modal-submit.js"), ctx);

  const inputs = {
    setEmail: { value: "rider@enduro.ru", focus() {} },
    setPhone: { value: "+7 916 111-22-33" },
    setBirthday: { value: "1992-05-10" },
    setCity: { value: "Москва" },
    setStatus: { value: "Хард-эндуро МО" },
    awardStyle: { value: "patch" },
    privPublic: { checked: true },
    privAwards: { checked: true },
    privEmail: { checked: false },
    privPhone: { checked: false },
    privBirthday: { checked: false },
    privLiked: { checked: true },
    feedInterests: { value: "KTM, хард" }
  };
  ctx.document.getElementById = (id) => inputs[id] || null;

  const user = {
    nick: "Dedwyshka",
    bike: "Старый байк",
    city: "",
    status: "",
    privacy: { profilePublic: true, showAwards: true }
  };
  const DATA = { users: { Dedwyshka: user }, rentals: [] };
  const state = {
    session: { nick: "Dedwyshka", serverOwner: true },
    settingsVersion: "v1",
    settingsDraftCrop: {},
    settingsDraftAvatarPreset: "emblem:visor",
    settingsDraftAvatarUrl: null,
    settingsDraftBannerPreset: "blank",
    settingsDraftBannerUrl: null,
    settingsDraftAvatarRing: "#FF5A1F",
    interests: "",
    channelsConfig: { site: true }
  };
  const toasts = [];
  const { handleModalSubmit } = ctx.EnduroModules.modalSubmit({
    DATA, catalogStore: {}, ensureCatalog() {}, state,
    logoutPending: () => false, finishLogout: async () => true,
    modalBody: { querySelectorAll: () => [] },
    isValidEmail: (v) => v.includes("@"),
    loadAccounts: () => [], saveAccounts() {}, legacyProfile: () => null, importDemo: () => false,
    settingsVersion: () => "v1", saveChange: () => true,
    getCurrentUser: () => user, getInitials: () => "DE", getUserProfile: () => user,
    showToast: (m) => toasts.push(m), navigateTo() {}, syncFromHash() {},
    updateAuthTopbar() {}, requireAuth: () => true, acceptReview() {},
    isLinkedOwnerEmail: async () => false, signInAsLinkedOwner: async () => {},
    authDialog: {}, closeModal() {}, renderModalContent() {}, renderActiveView() {},
    completeLogin() {}, club: { visibility: new Map() }, riderRequest: async () => null,
    applyCommunity() {}, publishEntry: async () => null, showRecovery() {}, refreshCommunity() {}
  });

  await handleModalSubmit({
    preventDefault() {},
    target: {
      id: "accountSettingsForm",
      querySelector: () => null,
      hasAttribute: () => false,
      isConnected: true
    }
  });

  assert.equal(user.status, "Хард-эндуро МО");
  assert.equal(user.city, "Москва");
  assert.equal(user.awardStyle, "patch");
  assert.ok(toasts.includes("Настройки профиля сохранены"));
});
