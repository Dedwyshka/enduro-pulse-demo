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
    clear: () => { map.clear(); }
  };
}

function createForumHarness({ storage = makeMemoryStorage(), hostname = "127.0.0.1", requestImpl = null } = {}) {
  const clickListeners = [];
  const viewRoot = {
    innerHTML: "",
    addEventListener(type, fn) { if (type === "click") clickListeners.push(fn); },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  const toasts = [];
  const undos = [];
  let renderCount = 0;

  const win = {
    localStorage: storage,
    location: { protocol: hostname === "127.0.0.1" ? "http:" : "https:", hostname, hash: "#/forum" },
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
    queueMicrotask: (fn) => fn(),
    localStorage: storage,
    location: win.location,
    window: win,
    document: {
      hidden: false,
      activeElement: null,
      body: { append() {} },
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      addEventListener() {},
      createElement: () => ({ showModal: undefined })
    },
    confirm() { throw new Error("Blocking window.confirm() must not be called for forum deletion"); }
  });
  ctx.globalThis = ctx;

  const indexHtml = read("index.html");
  const adminScripts = [
    ...indexHtml.matchAll(/<script defer src="\.\/(assets\/admin\/[\w-]+\.js|assets\/admin-store\.js|assets\/editor\.js)\?v=[\w-]+"><\/script>/g)
  ].map((m) => m[1]);
  for (const file of ["assets/market.js", "assets/riders.js", "assets/forum.js", ...adminScripts, "assets/app/forum.js", "assets/app/forms.js"]) {
    vm.runInContext(read(file), ctx, { filename: file });
  }
  ctx.EnduroForum = ctx.window.EnduroForum;

  const DATA = {
    users: { Dedwyshka: { nick: "Dedwyshka", initials: "DE" } },
    news: [],
    rentals: [],
    products: [],
    events: [],
    forumPosts: [],
    channels: []
  };
  const state = {
    activeTab: "forum",
    forumStatus: "ready",
    forumFilter: "all",
    forumRevision: 1,
    searchQuery: "",
    session: { nick: "Dedwyshka", serverOwner: true },
    likedForumPostIds: [],
    likedForumReplyKeys: [],
    repostedForumIds: [],
    openForumThreadIds: [],
    replyingForumTo: { postId: null, author: null },
    notifications: [],
    seen: {},
    favorites: { shops: [], rentals: [], events: [] },
    wishlist: [],
    channelsConfig: { site: true }
  };

  const club = ctx.window.createRiderClub({
    state,
    DATA,
    esc: (v) => String(v ?? ""),
    showToast: (m) => toasts.push(m),
    saveUserData: () => true,
    renderNotifications() {},
    getUserProfile: (nick) => ({ nick }),
    renderActiveView: () => renderActiveView(),
    requireAuth: () => true,
    navigateTo() {}
  });

  const forumView = ctx.EnduroModules.forum({
    DATA,
    FORUM_TAGS: ["#ремонт", "#маршруты", "#выборбайка"],
    state,
    getCurrentUser: () => DATA.users.Dedwyshka,
    getUserProfile: (nick) => ({ nick }),
    esc: (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    matchesQuery: () => true,
    renderEmptyState: (t) => `<div>${t}</div>`,
    iconHeart: () => "",
    iconComment: () => "",
    iconRepost: () => "",
    iconEye: () => "",
    renderAvatarInner: () => "DE",
    renderAuthorInline: (a) => a,
    renderReportBtn: () => "",
    renderMotifSvg: () => "",
    club
  });

  function renderActiveView() {
    ctx.window.EnduroAdminStore.applyToData(DATA, state);
    ctx.window.EnduroEditor.apply(DATA);
    club.merge();
    viewRoot.innerHTML = forumView.renderForumView();
    renderCount += 1;
  }

  ctx.window.EnduroForum.install({
    root: viewRoot,
    request: requestImpl || (async () => null),
    update: async () => { renderActiveView(); },
    refresh: renderActiveView,
    showToast: (m) => toasts.push(m),
    openUndo: (msg, fn) => undos.push({ msg, fn }),
    state,
    data: DATA,
    club
  });

  async function clickEntryAction(action, entryId) {
    const btn = {
      dataset: { entryAction: action, entry: entryId },
      disabled: false,
      isConnected: true,
      closest(sel) { return sel === "[data-entry-action]" ? btn : null; }
    };
    const ev = { target: btn, stopPropagation() {} };
    for (const fn of clickListeners) {
      await fn(ev);
    }
    return btn;
  }

  return {
    ctx,
    storage,
    DATA,
    state,
    club,
    store: ctx.window.EnduroAdminStore,
    editor: ctx.window.EnduroEditor,
    viewRoot,
    toasts,
    undos,
    renderActiveView,
    clickEntryAction,
    getRenderCount: () => renderCount
  };
}

test("Клик по кнопке удаления на #/forum удаляет локальный пост, сохраняет удаление после renderActiveView и перезагрузки, поддерживает отмену", async () => {
  const storage = makeMemoryStorage();
  const app = createForumHarness({ storage, hostname: "127.0.0.1" });

  // Создаём пост (как из формы форума или админки)
  const created = app.store.saveEntity("forumPosts", {
    kind: "post",
    author: "Dedwyshka",
    handle: "@Dedwyshka",
    tag: "#ремонт",
    text: "Тестовая запись для проверки удаления",
    time: "только что",
    created: Date.now(),
    likes: 0,
    replies: [],
    status: "published"
  }, app.DATA, "Dedwyshka");

  app.renderActiveView();
  assert.equal(app.DATA.forumPosts.length, 1);
  assert.match(app.viewRoot.innerHTML, new RegExp(`data-entry-action="removeEntry" data-entry="${created.id}"`));
  assert.match(app.viewRoot.innerHTML, /Тестовая запись для проверки удаления/);

  // Кликаем кнопку «Удалить» на странице форума (без блокирующего confirm)
  await app.clickEntryAction("removeEntry", created.id);
  assert.equal(app.DATA.forumPosts.length, 0, "Пост должен исчезнуть из DATA.forumPosts");
  assert.doesNotMatch(app.viewRoot.innerHTML, /Тестовая запись для проверки удаления/, "Пост должен исчезнуть из DOM форума");
  assert.equal(app.undos.length, 1, "Должна появиться панель отмены удаления");

  // Повторный renderActiveView не воскрешает запись
  app.renderActiveView();
  assert.equal(app.DATA.forumPosts.length, 0);
  assert.equal(app.store.getAllItems("forumPosts", app.DATA).length, 0, "Пост должен исчезнуть и в админке #/admin/forum");

  // Перезагрузка страницы с тем же localStorage: запись не возвращается
  const reloaded = createForumHarness({ storage, hostname: "127.0.0.1" });
  reloaded.renderActiveView();
  assert.equal(reloaded.DATA.forumPosts.length, 0, "После перезагрузки удалённая запись не должна возвращаться");
  assert.equal(reloaded.store.getAllItems("forumPosts", reloaded.DATA).length, 0);

  // Отмена удаления восстанавливает запись
  app.undos[0].fn();
  assert.equal(app.DATA.forumPosts.length, 1);
  assert.match(app.viewRoot.innerHTML, /Тестовая запись для проверки удаления/);
});

test("Удаление серверного поста на #/forum работает онлайн и не воскресает через baseSnapshots / club.merge()", async () => {
  const storage = makeMemoryStorage();
  const requests = [];
  const app = createForumHarness({
    storage,
    hostname: "dedwyshka.github.io",
    requestImpl: async (action, payload) => {
      requests.push({ action, payload });
      if (action === "removeEntry") return { ok: true };
      return null;
    }
  });

  // Серверный пост приходит через club.apply
  app.club.apply({
    entries: [{ id: "srv-post-1", kind: "post", author: "Dedwyshka", tag: "#маршруты", text: "Серверный пост для удаления", created: 1700000000000 }],
    hiddenIds: []
  });
  app.renderActiveView();
  assert.equal(app.DATA.forumPosts.length, 1);

  // Кликаем «Удалить» -> уходит removeEntry, запись удаляется
  await app.clickEntryAction("removeEntry", "srv-post-1");
  assert.ok(requests.some((r) => r.action === "removeEntry" && r.payload.target === "srv-post-1"));
  assert.equal(app.DATA.forumPosts.length, 0);

  // Даже при повторном renderActiveView и приходе устаревшего кэша от club.apply пост НЕ воскресает
  app.renderActiveView();
  assert.equal(app.DATA.forumPosts.length, 0);
  app.club.apply({
    entries: [{ id: "srv-post-1", kind: "post", author: "Dedwyshka", tag: "#маршруты", text: "Серверный пост для удаления", created: 1700000000000 }],
    hiddenIds: []
  });
  app.renderActiveView();
  assert.equal(app.DATA.forumPosts.length, 0, "Удалённый пост не должен воскресать из club.merge() или baseSnapshots");

  // После перезагрузки тоже не воскресает
  const reloaded = createForumHarness({ storage, hostname: "dedwyshka.github.io" });
  reloaded.club.apply({
    entries: [{ id: "srv-post-1", kind: "post", author: "Dedwyshka", tag: "#маршруты", text: "Серверный пост для удаления", created: 1700000000000 }],
    hiddenIds: []
  });
  reloaded.renderActiveView();
  assert.equal(reloaded.DATA.forumPosts.length, 0);
});

test("Удаление ответа в ветке форума и удаление поста, когда сервер вернул 401/offline", async () => {
  const storage = makeMemoryStorage();
  const app = createForumHarness({
    storage,
    hostname: "dedwyshka.github.io",
    requestImpl: async () => null // имитируем 401 / offline
  });

  const post = app.store.saveEntity("forumPosts", {
    kind: "post",
    author: "Dedwyshka",
    handle: "@Dedwyshka",
    tag: "#ремонт",
    text: "Пост с ответом",
    time: "только что",
    created: Date.now(),
    likes: 0,
    replies: [
      { id: "fr-adm-1", kind: "reply", target: "tmp", author: "Dedwyshka", text: "Ответ на удаление", time: "только что", created: Date.now(), likes: 0 }
    ],
    status: "published"
  }, app.DATA, "Dedwyshka");

  app.state.openForumThreadIds = [post.id];
  app.renderActiveView();
  assert.equal(app.DATA.forumPosts[0].replies.length, 1);
  assert.match(app.viewRoot.innerHTML, /Ответ на удаление/);

  // Удаляем ответ
  await app.clickEntryAction("removeEntry", "fr-adm-1");
  assert.equal(app.DATA.forumPosts[0].replies.length, 0);
  assert.doesNotMatch(app.viewRoot.innerHTML, /Ответ на удаление/);

  // После перезагрузки ответ не возвращается, а пост остаётся
  const reloaded = createForumHarness({ storage, hostname: "dedwyshka.github.io" });
  reloaded.state.openForumThreadIds = [post.id];
  reloaded.renderActiveView();
  assert.equal(reloaded.DATA.forumPosts.length, 1);
  assert.equal(reloaded.DATA.forumPosts[0].replies.length, 0);

  // Удаляем сам пост при offline/401
  await reloaded.clickEntryAction("removeEntry", post.id);
  assert.equal(reloaded.DATA.forumPosts.length, 0);
});

test("Удаление поста через админку #/admin/forum (store.deleteEntity) синхронизирует удаление с форумом и club.merge()", () => {
  const storage = makeMemoryStorage();
  const app = createForumHarness({ storage, hostname: "dedwyshka.github.io" });

  app.club.apply({
    entries: [{ id: "srv-admin-del", kind: "post", author: "OtherRider", tag: "#поездки", text: "Пост для удаления из админки", created: 1700000000001 }],
    hiddenIds: []
  });
  app.renderActiveView();
  assert.equal(app.DATA.forumPosts.length, 1);

  const removed = app.store.deleteEntity("forumPosts", "srv-admin-del", app.DATA, "Dedwyshka");
  assert.ok(removed);
  app.club.removeHidden(["srv-admin-del"]);
  app.renderActiveView();
  assert.equal(app.DATA.forumPosts.length, 0);
  assert.equal(app.store.getAllItems("forumPosts", app.DATA).length, 0);

  // Повторный apply с сервера не воскрешает удалённый админом пост
  app.club.apply({
    entries: [{ id: "srv-admin-del", kind: "post", author: "OtherRider", tag: "#поездки", text: "Пост для удаления из админки", created: 1700000000001 }],
    hiddenIds: []
  });
  app.renderActiveView();
  assert.equal(app.DATA.forumPosts.length, 0);
});

test("Публикация через #forumComposerForm на localhost/offline создаёт пост, а клик «Удалить» удаляет его навсегда", async () => {
  const storage = makeMemoryStorage();
  const app = createForumHarness({ storage, hostname: "127.0.0.1" });
  const submitListeners = [];
  const fields = {
    forumPostText: { value: "Новый пост из формы форума" },
    forumPostTag: { value: "#ремонт" },
    forumPostMotif: { value: "" }
  };
  app.ctx.document.getElementById = (id) => fields[id] || null;
  const formRoot = {
    addEventListener(type, fn) { if (type === "submit") submitListeners.push(fn); },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  app.ctx.EnduroModules.forms({
    DATA: app.DATA,
    state: app.state,
    viewRoot: formRoot,
    modalBody: { addEventListener() {} },
    saveChange: () => true,
    getCurrentUser: () => app.DATA.users.Dedwyshka,
    showToast: (m) => app.toasts.push(m),
    requireAuth: () => true,
    getProfileLikedVisibleKeys: () => [],
    acceptReview() {},
    restoreFilterFocus() {},
    showBikeTooltip() {},
    hideBikeTooltip() {},
    getProductMinInStock: () => 0,
    openWishlistPopover() {},
    renderActiveView: app.renderActiveView,
    publishEntry: async () => { throw new Error("On localhost publishEntry must not hit remote worker"); }
  });

  // Сабмит #forumComposerForm
  const submitEv = {
    preventDefault() {},
    target: { id: "forumComposerForm", matches: () => false, classList: { contains: () => false }, dataset: {} }
  };
  for (const fn of submitListeners) await fn(submitEv);
  assert.equal(app.DATA.forumPosts.length, 1);
  const createdId = app.DATA.forumPosts[0].id;
  assert.equal(fields.forumPostText.value, "", "Поле ввода должно очиститься после публикации");
  assert.match(app.viewRoot.innerHTML, /Новый пост из формы форума/);
  assert.match(app.viewRoot.innerHTML, new RegExp(`data-entry-action="removeEntry" data-entry="${createdId}"`));

  // Кликаем «Удалить»
  await app.clickEntryAction("removeEntry", createdId);
  assert.equal(app.DATA.forumPosts.length, 0);
  assert.doesNotMatch(app.viewRoot.innerHTML, /Новый пост из формы форума/);

  // После перезагрузки пост не возвращается
  const reloaded = createForumHarness({ storage, hostname: "127.0.0.1" });
  reloaded.renderActiveView();
  assert.equal(reloaded.DATA.forumPosts.length, 0);
});

