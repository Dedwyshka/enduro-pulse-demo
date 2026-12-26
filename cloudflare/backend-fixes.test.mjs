import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { handleAdminRequest } from "./admin.mjs";
import { fixture } from "../tests/fixture.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const SITE_ORIGIN = "https://dedwyshka.github.io";
const ADMIN_ORIGIN = "https://admin.unit.test";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); },
  };
}

function createClient(env) {
  return async (action, data = {}, { cookie = "", bearer = "", origin = SITE_ORIGIN } = {}) => {
    const headers = { origin, "content-type": "application/json" };
    if (cookie) headers.cookie = cookie;
    if (bearer) headers.authorization = "Bearer " + bearer;
    const response = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/${action}`, {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      }),
      env,
    );
    return {
      status: response.status,
      body: await response.json(),
      cookie: response.headers.get("set-cookie")?.split(";")[0] || "",
    };
  };
}

test("п. 12/13 Worker: владелец публикует комментарий и синкает prefs без 401 при разном регистре или без as", async () => {
  const ownerPass = crypto.randomUUID();
  const { env, db } = fixture({
    FORUM_POST_PAUSE_SECONDS: "0",
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(ownerPass).digest("hex"),
  });
  try {
    const call = createClient(env);
    // Гость по-прежнему получает 401 на publish и prefsSave
    assert.equal((await call("publish", { kind: "comment", target: "n1", text: "Гость", as: "Owner" })).status, 401);
    assert.equal((await call("prefsSave", { payload: { garage: [] }, as: "Owner" })).status, 401);

    // Авторизованный владелец
    const login = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/admin/session`, {
        method: "POST",
        headers: { origin: SITE_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password: ownerPass }),
      }),
      env,
    );
    assert.equal(login.status, 200);
    const { token } = await login.json();

    // Публикация комментария с другим регистром `as` и без `as`
    const c1 = await call("publish", { kind: "comment", target: "n1", text: "Комментарий 1", as: "owner" }, { bearer: token });
    assert.equal(c1.status, 200);
    assert.ok(c1.body.id);

    const c2 = await call("publish", { kind: "comment", target: "n1", text: "Комментарий 2" }, { bearer: token });
    assert.equal(c2.status, 200);
    assert.ok(c2.body.id);

    // prefsSave / prefsGet для владельца с другим регистром `as`
    const ps = await call("prefsSave", { as: "OWNER", payload: { garage: [{ model: "KTM 300 EXC", year: 2025 }] } }, { bearer: token });
    assert.equal(ps.status, 200);
    const pg = await call("prefsGet", { as: "owner" }, { bearer: token });
    assert.equal(pg.status, 200);
    assert.equal(pg.body.payload.garage[0].model, "KTM 300 EXC");
  } finally {
    db.close();
  }
});

test("п. 11 & п. 20 Worker: deleteReport удаляет жалобу, а пост с attachments автосоздаёт forum-media репорт", async () => {
  const ownerPass = crypto.randomUUID();
  const { env, db } = fixture({
    FORUM_POST_PAUSE_SECONDS: "0",
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(ownerPass).digest("hex"),
  });
  try {
    const call = createClient(env);
    const rider = await call("register", { nick: "MediaRider", password: crypto.randomUUID() });
    assert.equal(rider.status, 200);

    const post = await call("publish", {
      as: "MediaRider",
      kind: "post",
      text: "Свежий прохват #маршруты #ktm",
      tags: ["#маршруты", "#ktm"],
      attachments: [
        { id: "att-1", type: "image", url: "https://example.test/photo.jpg", name: "photo.jpg", source: "url" },
      ],
    }, { cookie: rider.cookie });
    assert.equal(post.status, 200);

    // Пост сохранён с tags и attachments
    const loaded = await call("load");
    const savedPost = loaded.body.entries.find((e) => e.id === post.body.id);
    assert.deepEqual(savedPost.tags, ["#маршруты", "#ktm"]);
    assert.equal(savedPost.attachments.length, 1);
    assert.equal(savedPost.attachments[0].url, "https://example.test/photo.jpg");

    // Логин владельца
    const login = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/admin/session`, {
        method: "POST",
        headers: { origin: SITE_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password: ownerPass }),
      }),
      env,
    );
    const { token } = await login.json();

    // Автоматически создана жалоба forum-media:<postId>
    const reps = await call("reports", {}, { bearer: token });
    assert.equal(reps.status, 200);
    const mediaRep = reps.body.reports.find((r) => r.target === "forum-media:" + post.body.id);
    assert.ok(mediaRep, "Должна существовать запись модерации forum-media:<postId>");
    assert.equal(mediaRep.context?.kind, "forum_media");
    assert.equal(mediaRep.context?.attachments?.[0]?.url, "https://example.test/photo.jpg");

    // Райдер не может удалить жалобу (403)
    assert.equal((await call("resolve", { target: mediaRep.id, decision: "deleteReport" }, { cookie: rider.cookie })).status, 403);

    // Владелец удаляет жалобу без обязательного reason -> 200, жалоба исчезает из списка
    const del = await call("resolve", { target: mediaRep.id, decision: "deleteReport" }, { bearer: token });
    assert.equal(del.status, 200);
    assert.equal(del.body.ok, true);
    assert.equal(del.body.deleted, mediaRep.id);

    const repsAfter = await call("reports", {}, { bearer: token });
    assert.equal(repsAfter.body.reports.some((r) => r.id === mediaRep.id), false);
    assert.equal((await call("resolve", { target: mediaRep.id, decision: "deleteReport" }, { bearer: token })).status, 404);
  } finally {
    db.close();
  }
});

test("п. 12/13 Client (riders.js): комментарий владельца сохраняется локально без ошибки сервера и переживает перезагрузку", async () => {
  const storage = makeMemoryStorage();
  const toasts = [];
  let fetchCalls = 0;

  function bootClub(href = "https://dedwyshka.github.io/enduro-pulse-demo/#/news", fetchImpl = null) {
    const loc = new URL(href);
    const DATA = { news: [{ id: "n1", title: "Новость", comments: [] }], forumPosts: [], products: [], rentals: [], events: [] };
    const state = { session: { nick: "Dedwyshka", serverOwner: true }, favorites: { events: [] }, wishlist: [], seen: {}, notifications: [], channelsConfig: { site: true } };
    const scope = vm.createContext({
      window: { localStorage: storage, location: loc },
      localStorage: storage,
      location: loc,
      document: { querySelector: () => null, addEventListener() {} },
      crypto,
      URL,
      fetch: async (...args) => {
        fetchCalls++;
        if (fetchImpl) return fetchImpl(...args);
        throw new Error("Network should not be called without owner token");
      },
    });
    vm.runInContext(read("assets/riders.js"), scope, { filename: "assets/riders.js" });
    const club = scope.window.createRiderClub({
      state,
      DATA,
      esc: String,
      showToast: (m) => toasts.push(m),
      saveUserData() {},
      renderNotifications() {},
      access: () => "",
      endpoint: "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev/api/riders/",
    });
    return { club, DATA, state };
  }

  const first = bootClub();
  const form = { dataset: {} };
  const res = await first.club.publish(form, "comment", "n1", "Отличный трек!", { replyTo: null });
  assert.ok(res && res.id);
  assert.equal(res.local, true);
  assert.equal(fetchCalls, 0);
  assert.equal(toasts.length, 0);
  assert.equal(first.DATA.news[0].comments.length, 1);
  assert.equal(first.DATA.news[0].comments[0].text, "Отличный трек!");

  // После «перезагрузки» комментарий восстанавливается из localStorage
  const reloaded = bootClub();
  reloaded.club.merge();
  assert.equal(reloaded.DATA.news[0].comments.length, 1);
  assert.equal(reloaded.DATA.news[0].comments[0].text, "Отличный трек!");

  // Удаление комментария чистит и DATA, и localStorage
  reloaded.club.removeHidden([res.id]);
  assert.equal(reloaded.DATA.news[0].comments.length, 0);
  const third = bootClub();
  third.club.merge();
  assert.equal(third.DATA.news[0].comments.length, 0);

  // Даже если сервер вернул 401 «Сессия изменилась», владелец не видит эту ошибку и комментарий сохраняется
  const withToken = (() => {
    const loc = new URL("https://dedwyshka.github.io/enduro-pulse-demo/#/news");
    const DATA = { news: [{ id: "n1", title: "Новость", comments: [] }], forumPosts: [], products: [], rentals: [], events: [] };
    const state = { session: { nick: "Dedwyshka", serverOwner: true }, favorites: { events: [] }, wishlist: [], seen: {}, notifications: [], channelsConfig: { site: true } };
    const scope = vm.createContext({
      window: { localStorage: storage, location: loc },
      localStorage: storage,
      location: loc,
      document: { querySelector: () => null, addEventListener() {} },
      crypto,
      URL,
      fetch: async () => new Response(JSON.stringify({ error: "Сессия изменилась. Обнови страницу и войди снова." }), { status: 401, headers: { "content-type": "application/json" } }),
    });
    vm.runInContext(read("assets/riders.js"), scope, { filename: "assets/riders.js" });
    return {
      club: scope.window.createRiderClub({
        state, DATA, esc: String, showToast: (m) => toasts.push(m), saveUserData() {}, renderNotifications() {},
        access: () => "expired-token",
        endpoint: "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev/api/riders/",
      }),
      DATA,
    };
  })();
  const fallbackRes = await withToken.club.publish({ dataset: {} }, "comment", "n1", "После 401 всё равно работает");
  assert.ok(fallbackRes && fallbackRes.id);
  assert.equal(toasts.some((m) => /Сессия изменилась/i.test(m)), false);
  assert.equal(withToken.DATA.news[0].comments.length, 1);
});

test("п. 2 Журнал обложек: локальное сохранение и отображение аудита без токена и без сетевых запросов на localhost", async () => {
  const localStorage = makeMemoryStorage();
  const sessionStorage = makeMemoryStorage();
  let fetchCalled = false;
  const adminSession = {
    NEWS_ADMIN_SESSION_URL: "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev/api/admin/session",
    dedicatedNewsAdmin: false,
    newsAdminToken: "",
    isLocalOrigin: () => true,
    canViewNewsCoverLog: () => true,
    clearSiteAdminSession() {},
    newsCoverHistory: { batches: [], nextBefore: null, pending: [], started: false, loaded: false, reading: false, readError: false, writing: false, writeError: false },
  };
  const env = vm.createContext({
    EnduroModules: {},
    URL,
    Intl,
    Date,
    localStorage,
    sessionStorage,
    document: { activeElement: null },
    fetch: async () => { fetchCalled = true; throw new Error("No network on local origin"); },
  });
  vm.runInContext(read("assets/app/admin-history.js"), env, { filename: "admin-history.js" });
  vm.runInContext(read("assets/app/news-view.js"), env, { filename: "news-view.js" });

  const viewRoot = { querySelector: () => null };
  const histApi = env.EnduroModules.adminHistory({ viewRoot, adminSession, renderNewsCoverLog: () => "" });
  const newsView = env.EnduroModules.newsView({
    NEWS_PER_PAGE: 15,
    state: {},
    viewRoot,
    esc: String,
    getEntityImages: (n) => n.images || (n.image ? [n.image] : []),
    getSortedNews: () => [{ id: "n1", title: "Новость 1", image: "./assets/news/n1.jpg" }],
    adminSession,
    canViewNewsCoverLog: () => true,
  });

  adminSession.newsCoverHistory.pending.push({
    id: "batch-1",
    recordedAt: Date.now(),
    entries: [{ title: "Автопроверка обложек ленты", source: "Контроль качества (≥640×360)", reason: "Проверено новостей: 1 · с обложками: 1 · без обложки: 0 · отклонено: 0", outcome: "ok" }],
  });
  await histApi.saveNewsCoverHistory();
  assert.equal(fetchCalled, false);
  assert.equal(adminSession.newsCoverHistory.batches.length, 1);
  assert.equal(adminSession.newsCoverHistory.pending.length, 0);

  const html = newsView.renderNewsCoverLog();
  assert.match(html, /Журнал обложек \(1\)/);
  assert.match(html, /Автопроверка обложек ленты/);
  assert.match(html, /Все обложки прошли контроль/);
  assert.match(html, /В ленте: <strong>1<\/strong>/);
});

test("п. 5 Календарь: прохваты МО и РФ (включая маршрутные прохваты и GPS-квесты) корректно классифицируются", () => {
  const env = vm.createContext({
    EnduroModules: {},
    window: { localStorage: makeMemoryStorage() },
    document: { querySelector: () => null },
  });
  vm.runInContext(read("assets/app/calendar.js"), env, { filename: "calendar.js" });
  const DATA = { events: [], channels: [] };
  const state = { raceStatus: "" };
  const cal = env.EnduroModules.calendar({
    DATA,
    state,
    feedUrl: (u) => u,
    club: { evaluate() {} },
  });

  // Вызовем через гидратацию кеша, чтобы прогнать applyLiveRacesAndLocals -> mapLiveRaceToEvent
  env.window.localStorage.setItem("enduro-pulse-live-races-v2", JSON.stringify({
    checkedAt: "2026-12-26T17:00:00Z",
    items: [
      { id: "p18-kolomna", title: "Палаточный тур в Коломну", discipline: "Эндуро-прохват", startDate: "2027-06-12", region: "Московская область", city: "Коломна", isMskMo: true, registrationStatus: "announced" },
      { id: "p18-tver", title: "Тверской хайвэй", discipline: "Эндуро-прохват", startDate: "2027-07-10", region: "Тверская область", isMskMo: false, registrationStatus: "announced" },
      { id: "ec-1290", title: 'Новогодний квест "ХолодОк"', discipline: "Эндуро", summary: "Командный квест по GPS-ориентированию", startDate: "2027-01-04", region: "Краснодарский край", isMskMo: false, registrationStatus: "open" },
      { id: "ec-1285", title: "SUPER ENDURO", discipline: "Суперэндуро", startDate: "2026-12-27", region: "Краснодарский край", isMskMo: false, registrationStatus: "open" },
    ],
  }));
  cal.hydrateCachedRacesAndLocals();

  const byId = new Map(DATA.events.map((e) => [e.id, e]));
  assert.equal(byId.get("p18-kolomna")?.type, "Прохват МО");
  assert.equal(byId.get("p18-tver")?.type, "Прохват РФ");
  assert.equal(byId.get("ec-1290")?.type, "Прохват РФ");
  assert.equal(byId.get("ec-1285")?.type, "Турнир РФ");
});
