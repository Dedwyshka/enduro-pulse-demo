import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { CoverHistory, handleAdminRequest } from "./admin.mjs";
import { checkNewsAndDispatch } from "./news-watchdog.mjs";
import { telegramSubject } from "./telegram.mjs";
import { fixture, localApi } from "../tests/fixture.mjs";

const SITE_ORIGIN = "https://dedwyshka.github.io";
const ADMIN_ORIGIN = "https://admin.unit.test";

const sqliteAdapter = (db) => ({
  exec: (statement, ...params) => {
    const rows = db.prepare(statement).all(...params);
    return { toArray: () => rows };
  },
});

function createProxyClient(env) {
  return async (action, data = {}, { cookie = "", origin = SITE_ORIGIN, bearer = "", ip = "198.51.100.10" } = {}) => {
    const headers = {
      origin,
      "content-type": "application/json",
      "cf-connecting-ip": ip,
    };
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
    const body = response.headers.get("content-type")?.includes("json")
      ? await response.json()
      : await response.text();
    return {
      status: response.status,
      body,
      cookie: response.headers.get("set-cookie")?.split(";")[0] || "",
      rawSetCookie: response.headers.get("set-cookie") || "",
      headers: response.headers,
    };
  };
}

test("EP-16: граница 35ч 59м / 36ч для bump, независимость от паузы тем, защита чужих записей и блокировки", async (t) => {
  const start = Date.UTC(2026, 11, 20, 12, 0, 0);
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const { env, db } = fixture({ FORUM_POST_PAUSE_SECONDS: "60" });
  t.after(() => db.close());
  const api = localApi(env);

  const author = await api("register", { nick: "AuthorOne", password: crypto.randomUUID() });
  const other = await api("register", { nick: "OtherRider", password: crypto.randomUUID() });
  const asAuthor = (action, data) => api(action, { ...data, as: author.nick }, author.next);
  const asOther = (action, data) => api(action, { ...data, as: other.nick }, other.next);

  const post = await asAuthor("publish", { kind: "post", text: "Исходный пост", operation: "p1" });
  assert.equal(post.status, 200);
  const reply = await asOther("publish", { kind: "reply", target: post.id, text: "Ответ другого", operation: "r1" });
  assert.equal(reply.status, 200);

  // Во время активной паузы создания новой темы (60 с) поднятие существующей темы должно работать отдельно.
  assert.equal((await asAuthor("publish", { kind: "post", text: "Слишком рано", operation: "p2" })).status, 429);
  const firstBump = await asAuthor("bump", { target: post.id });
  assert.equal(firstBump.status, 200);

  // Чужие записи и ответы защищены от bump/edit/remove.
  assert.equal((await asOther("bump", { target: post.id })).status, 403);
  assert.equal((await asOther("bump", { target: reply.id })).status, 403);
  assert.equal((await asAuthor("editEntry", { target: reply.id, text: "Взлом" })).status, 403);
  assert.equal((await asAuthor("removeEntry", { target: reply.id })).status, 403);

  // Редактирование своей записи меняет текст и edited, не меняя created; повтор тем же текстом не меняет revision.
  const revBeforeNoop = (await api("revision")).revision;
  assert.equal((await asAuthor("editEntry", { target: post.id, text: "Исходный пост" })).status, 200);
  assert.equal((await api("revision")).revision, revBeforeNoop);
  assert.equal((await asAuthor("editEntry", { target: post.id, text: "Обновлённый пост" })).status, 200);
  assert.equal((await api("revision")).revision, revBeforeNoop + 1);

  // Через 35 ч 59 мин повторное поднятие отклоняется на сервере (429).
  t.mock.timers.tick(35 * 3600000 + 59 * 60000);
  db.exec("UPDATE sessions SET expires=expires+200000000");
  const revBeforeDeniedBump = (await api("revision")).revision;
  const deniedBump = await asAuthor("bump", { target: post.id });
  assert.equal(deniedBump.status, 429);
  assert.match(deniedBump.error, /Поднять тему можно .* МСК\./);
  assert.equal((await api("revision")).revision, revBeforeDeniedBump);

  // Ровно через 36 ч 00 мин повторное поднятие разрешено (200), дата created не меняется, дубля нет.
  t.mock.timers.tick(60000);
  const allowedBump = await asAuthor("bump", { target: post.id });
  assert.equal(allowedBump.status, 200);
  const loaded = await api("load");
  const loadedPost = loaded.entries.find((item) => item.id === post.id);
  assert.equal(loadedPost.created, post.created);
  assert.equal(loadedPost.bumped, start + 36 * 3600000);
  assert.equal(loadedPost.text, "Обновлённый пост");
  assert.equal(loaded.entries.filter((item) => item.kind === "post").length, 1);

  // Блокировка участника через редактор: запрещает publish/editEntry/bump, но оставляет report и removeEntry.
  const blockRes = await api(
    "editor",
    { kind: "users", target: other.nick, field: "blocked", value: "1", mode: "save", version: 0 },
    "",
    { admin: true },
  );
  assert.equal(blockRes.status, 200);
  assert.equal((await asOther("publish", { kind: "post", text: "Заблокирован", operation: "b1" })).status, 403);
  assert.equal((await asOther("editEntry", { target: reply.id, text: "Правка" })).status, 403);
  assert.equal((await asOther("publish", { kind: "report", target: "forum:" + post.id, text: "Жалоба" })).status, 200);
  assert.equal((await asOther("removeEntry", { target: reply.id })).status, 200);

  // После снятия блокировки (undo) публикации снова разрешены.
  const history = (await api("editor", { mode: "history" }, "", { admin: true })).history;
  assert.equal((await api("editor", { mode: "undo", id: history[0].id }, "", { admin: true })).status, 200);
  assert.equal((await asOther("publish", { kind: "post", text: "Снова в строю", operation: "b2" })).status, 200);

  // Скрытая тема не принимает ответы (404) и недоступна для правки (403).
  assert.equal((await asAuthor("removeEntry", { target: post.id })).status, 200);
  assert.equal((await asAuthor("editEntry", { target: post.id, text: "После удаления" })).status, 403);
  assert.equal((await asOther("publish", { kind: "reply", target: post.id, text: "В скрытую" })).status, 404);
});

test("EP-06 & EP-17: независимые роли (гость/участник/модератор/владелец), лимиты и точный таймер паузы", async (t) => {
  const start = Date.UTC(2026, 11, 20, 15, 0, 0);
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const ownerPass = crypto.randomUUID();
  const { env, db } = fixture({
    FORUM_POST_PAUSE_SECONDS: "60",
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(ownerPass).digest("hex"),
  });
  t.after(() => db.close());
  const proxy = createProxyClient(env);
  const api = localApi(env);

  // 1. Гость: только чтение, запись/модерация/редактор/отчёты запрещены.
  assert.equal((await proxy("load")).status, 200);
  assert.equal((await proxy("revision")).status, 200);
  assert.equal((await proxy("publish", { kind: "post", text: "Гость", as: "Ghost" })).status, 401);
  assert.equal((await proxy("editor", { mode: "history", admin: true })).status, 403);
  assert.equal((await proxy("reports", { moderator: true })).status, 403);
  assert.equal((await proxy("resolve", { moderator: true, target: "x", decision: "dismiss", reason: "r" })).status, 403);
  const guestReports = await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/reports`), env);
  assert.equal(guestReports.status, 303);
  assert.ok(guestReports.headers.get("location").endsWith("/#/admin/reports"));
  assert.equal((await handleAdminRequest(new Request(ADMIN_ORIGIN + "/reports", {method:"POST"}), env)).status,401);

  // 2. Участник: не может повысить привилегии полями admin/moderator в JSON.
  const member = await proxy("register", { nick: "MemberOne", password: crypto.randomUUID() });
  assert.equal(member.status, 200);
  assert.equal((await proxy("editor", { mode: "history", admin: true }, { cookie: member.cookie })).status, 403);
  assert.equal((await proxy("reports", { moderator: true }, { cookie: member.cookie })).status, 403);
  assert.equal((await proxy("resolve", { moderator: true, target: "x", decision: "hide", reason: "r" }, { cookie: member.cookie })).status, 403);

  // Точный таймер паузы создания тем (60 с): 0с -> 60с, 15.2с -> 45с, 59.5с -> 1с, 60.0с -> 200.
  const p1 = await proxy("publish", { as: "MemberOne", kind: "post", text: "Первая тема", operation: "op-1" }, { cookie: member.cookie });
  assert.equal(p1.status, 200);
  // Повтор той же операции не попадает под паузу и не создаёт дубль.
  const dup = await proxy("publish", { as: "MemberOne", kind: "post", text: "Первая тема", operation: "op-1" }, { cookie: member.cookie });
  assert.equal(dup.status, 200);
  assert.equal(dup.body.id, p1.body.id);
  assert.equal(dup.body.repeated, true);

  const w0 = await proxy("publish", { as: "MemberOne", kind: "post", text: "Вторая", operation: "op-2" }, { cookie: member.cookie });
  assert.equal(w0.status, 429);
  assert.equal(w0.body.retryAfter, 60);
  assert.match(w0.body.error, /60 с\./);

  t.mock.timers.tick(15200);
  const w15 = await proxy("publish", { as: "MemberOne", kind: "post", text: "Вторая", operation: "op-2" }, { cookie: member.cookie });
  assert.equal(w15.status, 429);
  assert.equal(w15.body.retryAfter, 45);
  assert.match(w15.body.error, /45 с\./);

  // Ответ и жалоба во время паузы создания тем не блокируются.
  assert.equal((await proxy("publish", { as: "MemberOne", kind: "reply", target: p1.body.id, text: "Уточнение" }, { cookie: member.cookie })).status, 200);
  const rep = await proxy("publish", { as: "MemberOne", kind: "report", target: "forum:" + p1.body.id, text: "Проверка" }, { cookie: member.cookie });
  assert.equal(rep.status, 200);

  t.mock.timers.tick(44300); // итого 59.5 с
  const w59 = await proxy("publish", { as: "MemberOne", kind: "post", text: "Вторая", operation: "op-2" }, { cookie: member.cookie });
  assert.equal(w59.status, 429);
  assert.equal(w59.body.retryAfter, 1);

  t.mock.timers.tick(500); // ровно 60.0 с
  const p2 = await proxy("publish", { as: "MemberOne", kind: "post", text: "Вторая", operation: "op-2" }, { cookie: member.cookie });
  assert.equal(p2.status, 200);

  // 3. Модератор (отдельный внутренний флаг moderator=true, admin=false): может reports/resolve, но НЕ editor.
  assert.equal((await api("reports", {}, "", { moderator: true })).status, 200);
  assert.equal((await api("editor", { mode: "history" }, "", { moderator: true })).status, 403);
  assert.equal((await api("publish", { as: "MemberOne", kind: "post", text: "Подлог" }, "", { moderator: true })).status, 401);
  assert.equal(
    (await api("resolve", { target: rep.body.id, decision: "dismiss", reason: "Ошибочная жалоба" }, "", { moderator: true })).status,
    200,
  );

  // 4. Владелец через /api/admin/session получает доступ к editor (и не может заблокировать сам себя).
  const ownerSession = await handleAdminRequest(
    new Request(`${ADMIN_ORIGIN}/api/admin/session`, {
      method: "POST",
      headers: { origin: SITE_ORIGIN },
      body: new URLSearchParams({ username: "Owner", password: ownerPass }),
    }),
    env,
  );
  const { token: ownerToken } = await ownerSession.json();
  assert.equal((await proxy("editor", { mode: "history" }, { bearer: ownerToken })).status, 200);
  assert.equal(
    (await proxy("editor", { kind: "users", target: "Owner", field: "blocked", value: "1", mode: "save", version: 0 }, { bearer: ownerToken })).status,
    400,
  );

  // 5. Лимит auth-попыток по нику (12 попыток за 10 мин -> 13-я 429) и восстановление после окна 10 мин.
  for (let i = 0; i < 12; i += 1) {
    const attempt = await proxy("login", { nick: "LockedNick", password: "wrong-password-1234" }, { ip: `198.51.100.${20 + i}` });
    assert.equal(attempt.status, 401);
  }
  const blockedAttempt = await proxy("login", { nick: "LockedNick", password: "wrong-password-1234" }, { ip: "198.51.100.99" });
  assert.equal(blockedAttempt.status, 429);

  t.mock.timers.tick(600001); // окно 10 мин истекло
  const afterWindow = await proxy("login", { nick: "LockedNick", password: "wrong-password-1234" }, { ip: "198.51.100.99" });
  assert.equal(afterWindow.status, 401);
});

test("EP-05: просроченная и повторно использованная ссылка/код Telegram, просроченный JWT и отзыв сессии logoutAll", async (t) => {
  const start = Date.UTC(2026, 11, 20, 18, 0, 0);
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const { env, db } = fixture({
    TELEGRAM_CLIENT_ID: "tg-client-1",
    TELEGRAM_CLIENT_SECRET: crypto.randomUUID(),
  });
  t.after(() => db.close());

  const keys = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  let tokenMode = "valid";
  let sub = "tg-user-500";

  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).endsWith("jwks.json")) {
      return Response.json({ keys: [{ ...jwk, kid: "k1" }] });
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const kid = tokenMode === "unknown-kid" ? "missing-kid" : "k1";
    const exp = tokenMode === "expired-jwt" ? nowSec - 10 : nowSec + 120;
    const msg = encode({ alg: "RS256", kid }) + "." + encode({
      iss: "https://oauth.telegram.org",
      aud: "tg-client-1",
      sub,
      iat: nowSec,
      exp,
    });
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keys.privateKey, Buffer.from(msg));
    return Response.json({ id_token: `${msg}.${Buffer.from(sig).toString("base64url")}` });
  });

  const proxy = createProxyClient(env);

  // 1. Просроченная ссылка Telegram (> 5 минут) отклоняется.
  const expiredStart = await proxy("telegramBegin", {});
  assert.equal(expiredStart.status, 200);
  t.mock.timers.tick(300001);
  const expiredFinish = await proxy("telegramFinish", {
    state: expiredStart.body.state,
    proof: expiredStart.body.proof,
    code: "auth-code-1",
  });
  assert.equal(expiredFinish.status, 401);

  // 2. Успешный вход и запрет повторного использования той же ссылки/кода.
  const freshStart = await proxy("telegramBegin", {});
  assert.equal(freshStart.status, 200);
  // Неверный proof отклоняется, не тратя валидную запись? Проверим сначала валидный вызов и повторный.
  const badProof = await proxy("telegramFinish", {
    state: freshStart.body.state,
    proof: "0".repeat(48),
    code: "auth-code-2",
  });
  assert.equal(badProof.status, 401);

  const okFinish = await proxy("telegramFinish", {
    state: freshStart.body.state,
    proof: freshStart.body.proof,
    code: "auth-code-2",
  });
  assert.equal(okFinish.status, 200);
  assert.ok(okFinish.cookie.startsWith("__Host-rider="));
  assert.equal(okFinish.body.next, undefined);

  const reusedFinish = await proxy("telegramFinish", {
    state: freshStart.body.state,
    proof: freshStart.body.proof,
    code: "auth-code-2",
  });
  assert.equal(reusedFinish.status, 401);

  // 3. Просроченный JWT (exp <= now) и неизвестный kid отклоняются с 401.
  for (const mode of ["expired-jwt", "unknown-kid"]) {
    tokenMode = mode;
    const s = await proxy("telegramBegin", {});
    const res = await proxy("telegramFinish", { state: s.body.state, proof: s.body.proof, code: "code" });
    assert.equal(res.status, 401);
  }
  tokenMode = "valid";

  // 4. Отзыв всех сессий logoutAll: обе сессии пользователя A аннулированы, сессия пользователя B жива,
  // а незавершённая привязка Telegram после logoutAll отклоняется.
  const passA = crypto.randomUUID();
  const userA1 = await proxy("register", { nick: "PilotAlpha", password: passA });
  const userA2 = await proxy("login", { nick: "PilotAlpha", password: passA });
  const userB = await proxy("register", { nick: "PilotBeta", password: crypto.randomUUID() });

  const linkStart = await proxy("telegramBegin", { link: true, as: "PilotAlpha" }, { cookie: userA1.cookie });
  assert.equal(linkStart.status, 200);

  const outAll = await proxy("logoutAll", { as: "PilotAlpha" }, { cookie: userA1.cookie });
  assert.equal(outAll.status, 200);
  assert.match(outAll.rawSetCookie, /__Host-rider=;.*Max-Age=0/);

  assert.equal((await proxy("load", {}, { cookie: userA1.cookie })).body.me, undefined);
  assert.equal((await proxy("load", {}, { cookie: userA2.cookie })).body.me, undefined);
  assert.equal((await proxy("publish", { as: "PilotAlpha", kind: "post", text: "После выхода" }, { cookie: userA2.cookie })).status, 401);
  assert.equal((await proxy("load", {}, { cookie: userB.cookie })).body.me.nick, "PilotBeta");

  // Завершение привязки после logoutAll отклоняется (сессия отозвана).
  sub = "tg-user-501";
  const linkAfterLogout = await proxy(
    "telegramFinish",
    { state: linkStart.body.state, proof: linkStart.body.proof, code: "code-link" },
    { cookie: userA1.cookie },
  );
  assert.equal(linkAfterLogout.status, 401);
});

test("EP-18: отсутствие дублей событий при повторе и изоляция данных других пользователей", async (t) => {
  const { env, db } = fixture();
  t.after(() => db.close());
  const api = localApi(env);

  const a = await api("register", { nick: "RiderOne", password: crypto.randomUUID() });
  const b = await api("register", { nick: "RiderTwo", password: crypto.randomUUID() });
  const c = await api("register", { nick: "RiderThree", password: crypto.randomUUID() });

  const post = await api("publish", { as: a.nick, kind: "post", text: "Выезд в субботу", operation: "op-post" }, a.next);
  const replyPayload = { as: b.nick, kind: "reply", target: post.id, text: "@RiderOne еду!", replyTo: a.nick, operation: "op-reply" };

  const r1 = await api("publish", replyPayload, b.next);
  const revAfterFirst = (await api("revision")).revision;
  const changesCountFirst = db.prepare("SELECT count(*) n FROM forum_changes").get().n;

  // Повторный запрос после обрыва сети не дублирует запись и не двигает revision.
  const r2 = await api("publish", replyPayload, b.next);
  assert.equal(r2.id, r1.id);
  assert.equal(r2.repeated, true);
  assert.equal((await api("revision")).revision, revAfterFirst);
  assert.equal(db.prepare("SELECT count(*) n FROM forum_changes").get().n, changesCountFirst);
  assert.equal(db.prepare("SELECT count(*) n FROM entries WHERE kind='reply'").get().n, 1);

  // Приватная жалоба и голос уважения при скрытых наградах не раскрываются посторонним.
  await api("publish", { as: b.nick, kind: "report", target: "forum:" + post.id, text: "Секретный текст жалобы" }, b.next);
  await api("respect", { as: b.nick, target: a.nick, vote: true }, b.next);
  await api("join", { as: a.nick, target: "race-1", join: true }, a.next);
  await api("visibility", { as: a.nick, public: true, awards: false }, a.next);

  const loadForOther = await api("load", { profile: a.nick }, c.next);
  assert.doesNotMatch(JSON.stringify(loadForOther), /Секретный текст жалобы/);
  assert.equal(loadForOther.awardCounts.some((row) => row.nick === a.nick), false);
  assert.equal(loadForOther.reputation.some((row) => row.recipient === a.nick), false);
  assert.deepEqual(loadForOther.joins, [{ event: "race-1", count: 1, mine: false }]);

  // Голосовавший B видит только свой флаг mine, без общего счётчика total.
  const loadForVoter = await api("load", { profile: a.nick }, b.next);
  assert.deepEqual(loadForVoter.reputation, [{ recipient: a.nick, mine: 1 }]);

  // Сам A видит и свои награды, и репутацию, и отметку участия.
  const loadForOwner = await api("load", { profile: a.nick }, a.next);
  assert.equal(loadForOwner.awardCounts.some((row) => row.nick === a.nick), true);
  assert.deepEqual(loadForOwner.reputation, [{ recipient: a.nick, total: 1, mine: 0 }]);
  assert.deepEqual(loadForOwner.joins, [{ event: "race-1", count: 1, mine: true }]);
});

test("EP-25 & EP-26: совместимость старого клиента и отсутствие утечек токенов, контактов и текстов чатов", async () => {
  const ownerPass = crypto.randomUUID();
  const db = new DatabaseSync(":memory:");
  const { env, db: ridersDb } = fixture({
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(ownerPass).digest("hex"),
  });
  const historyObj = new CoverHistory({ storage: { sql: sqliteAdapter(db) } });
  env.COVER_HISTORY = { getByName: () => historyObj };
  try {
    const proxy = createProxyClient(env);

    // 1. Старый клиент: минимальный load `{}` и publish без operation/sticker/motif работают без ошибок.
    const legacyLoad = await proxy("load", {});
    assert.equal(legacyLoad.status, 200);
    for (const key of ["entries", "reputation", "joins", "ratings", "hiddenIds", "visibility", "awardCounts", "revision", "corrections"]) {
      assert.ok(key in legacyLoad.body, "отсутствует поле " + key);
    }

    const reg = await proxy("register", { nick: "LegacyPilot", password: "very-secret-password-123" });
    assert.equal(reg.status, 200);
    // Сырой токен сессии (next) вырезан из JSON и ушёл только в HttpOnly cookie.
    assert.equal(reg.body.next, undefined);
    assert.match(reg.rawSetCookie, /HttpOnly; Secure/);

    const legacyPost = await proxy("publish", { as: "LegacyPilot", kind: "post", text: "Приватный чат: мой телефон +79990001122" }, { cookie: reg.cookie });
    assert.equal(legacyPost.status, 200);
    assert.ok(legacyPost.body.id);

    // В ответе load нет секретов env, хешей паролей, соли, кодов восстановления и ADMIN_EMAIL.
    const dump = JSON.stringify((await proxy("load", {}, { cookie: reg.cookie })).body);
    for (const leaked of ["very-secret-password-123", env.ADMIN_EMAIL, env.ADMIN_SESSION_SECRET, reg.body.recovery, reg.cookie.split("=")[1]]) {
      assert.ok(!dump.includes(leaked), "утечка в load");
    }

    // 2. CoverHistory: старый формат без outcome работает; лишние поля и query/hash с токенами вырезаются.
    const ownerRes = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/admin/session`, {
        method: "POST",
        headers: { origin: SITE_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password: ownerPass }),
      }),
      env,
    );
    const { token } = await ownerRes.json();
    const batchId = crypto.randomUUID();
    const saveHistory = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/admin/cover-history`, {
        method: "POST",
        headers: {
          origin: SITE_ORIGIN,
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          id: batchId,
          entries: [
            { title: "Старый формат", source: "RSS", reason: "HTTP 404" },
            {
              title: "С очисткой",
              source: "Enduro21",
              reason: "Тайм-аут",
              outcome: "failed",
              url: "https://media.example.org/img/pic.jpg?token=SECRET_TOK&phone=79990001122#chat=private",
              token: "SECRET_TOK",
              cookie: "session=SECRET",
              email: "user@private.test",
              chatText: "Не должно попасть в журнал",
              searchQuery: "секретный запрос",
            },
          ],
        }),
      }),
      env,
    );
    assert.equal(saveHistory.status, 200);
    const saved = await saveHistory.json();
    const savedJson = JSON.stringify(saved);
    assert.equal(saved.entries[1].url, "https://media.example.org/img/pic.jpg");
    for (const forbidden of ["SECRET_TOK", "79990001122", "user@private.test", "Не должно попасть в журнал", "секретный запрос", "session=SECRET"]) {
      assert.ok(!savedJson.includes(forbidden), "утечка в CoverHistory: " + forbidden);
    }

    // 3. Watchdog не возвращает GITHUB_ACTIONS_TOKEN в отчёте.
    const ghToken = "ghp_super_secret_token_value";
    const watchdogRes = await checkNewsAndDispatch(
      {
        GITHUB_ACTIONS_TOKEN: ghToken,
        NEWS_FEED_URL: "https://example.test/assets/live-news.json",
        GITHUB_REPOSITORY: "example/project",
      },
      Date.parse("2026-12-20T12:00:00Z"),
      async (url, opts) => {
        if (String(url).includes("example.test")) return Response.json({ checkedAt: "2026-12-20T10:00:00Z", items: [] });
        if (opts?.method === "POST") return new Response(null, { status: 204 });
        return Response.json({ workflow_runs: [] });
      },
    );
    assert.equal(watchdogRes.action, "dispatched");
    assert.ok(!JSON.stringify(watchdogRes).includes(ghToken));

    // 4. /reports экранирует HTML и не раскрывает жалобы без сессии владельца.
    await proxy("publish", { as: "LegacyPilot", kind: "report", target: "forum:" + legacyPost.body.id, text: '<script>alert("xss")</script>' }, { cookie: reg.cookie });
    const guestPage = await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/reports`), env);
    assert.ok(!(await guestPage.text()).includes("xss"));

    const ownerLogin = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/login`, {
        method: "POST",
        headers: { origin: ADMIN_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password: ownerPass }),
      }),
      env,
    );
    const ownerCookie = ownerLogin.headers.get("set-cookie").split(";")[0];
    const adminReports = await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/reports`, { headers: { cookie: ownerCookie } }), env);
    assert.equal(adminReports.headers.get("cache-control"), "no-store");
    assert.equal(adminReports.headers.get("x-frame-options"), "DENY");
    assert.equal(adminReports.headers.get("referrer-policy"), "same-origin");
    const reportsHtml = await adminReports.text();
    assert.ok(!reportsHtml.includes("<script>alert"));
    assert.ok(reportsHtml.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
  } finally {
    db.close();
    ridersDb.close();
  }
});

test("Hardening: невалидный JSON/массивы, 413/503, security-заголовки, watchdog и Telegram edge cases", async () => {
  const ownerPass = crypto.randomUUID();
  const db = new DatabaseSync(":memory:");
  const { env, db: ridersDb } = fixture({
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(ownerPass).digest("hex"),
  });
  const historyObj = new CoverHistory({ storage: { sql: sqliteAdapter(db) } });
  env.COVER_HISTORY = { getByName: () => historyObj };
  try {
    // 1. 403 на чужом Origin несёт security-заголовки.
    const badOrigin = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/load`, {
        method: "POST",
        headers: { origin: "https://evil.invalid", "content-type": "application/json" },
        body: "{}",
      }),
      env,
    );
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.headers.get("x-content-type-options"), "nosniff");
    assert.equal(badOrigin.headers.get("x-frame-options"), "DENY");
    assert.equal(badOrigin.headers.get("cache-control"), "no-store");

    // 2. application/json; charset=utf-8 принимается, массив -> 400, >20KB -> 413.
    const utf8Res = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/revision`, {
        method: "POST",
        headers: { origin: SITE_ORIGIN, "content-type": "application/json; charset=utf-8" },
        body: "{}",
      }),
      env,
    );
    assert.equal(utf8Res.status, 200);

    const arrRes = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/load`, {
        method: "POST",
        headers: { origin: SITE_ORIGIN, "content-type": "application/json" },
        body: "[]",
      }),
      env,
    );
    assert.equal(arrRes.status, 400);

    const bigRes = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/load`, {
        method: "POST",
        headers: { origin: SITE_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(21000) }),
      }),
      env,
    );
    assert.equal(bigRes.status, 413);

    // 3. DO Riders и CoverHistory не падают с 500 на битом JSON или data:null.
    const doStub = env.RIDERS.getByName("community");
    const badDo = await doStub.fetch(new Request("https://riders/", { method: "POST", body: "{broken" }));
    assert.equal(badDo.status, 400);
    const nullDataDo = await doStub.fetch(new Request("https://riders/", {
      method: "POST",
      body: JSON.stringify({ action: "load", data: null, ip: "127.0.0.1" }),
    }));
    assert.equal(nullDataDo.status, 200);

    const badRedeem = await historyObj.fetch(new Request("https://internal/redeem-site-connection", {
      method: "POST",
      body: "not-json",
    }));
    assert.equal(badRedeem.status, 400);

    // 4. /reports без env.RIDERS -> 503, oversized POST -> 413.
    const loginRes = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/login`, {
        method: "POST",
        headers: { origin: ADMIN_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password: ownerPass }),
      }),
      env,
    );
    const ownerCookie = loginRes.headers.get("set-cookie").split(";")[0];
    const noRidersEnv = { ...env, RIDERS: undefined };
    const reports503 = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/reports`, { headers: { cookie: ownerCookie } }),
      noRidersEnv,
    );
    assert.equal(reports503.status, 503);

    const reports413 = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/reports`, {
        method: "POST",
        headers: { origin: ADMIN_ORIGIN, cookie: ownerCookie, "content-type": "application/x-www-form-urlencoded" },
        body: "id=1&reason=" + "a".repeat(9000),
      }),
      env,
    );
    assert.equal(reports413.status, 413);

    // 5. Watchdog валидирует GITHUB_REPOSITORY и терпит отсутствие workflow_runs.
    await assert.rejects(
      checkNewsAndDispatch(
        {
          GITHUB_ACTIONS_TOKEN: "tok",
          NEWS_FEED_URL: "https://example.test/assets/live-news.json",
          GITHUB_REPOSITORY: "../bad/repo",
        },
        Date.parse("2026-12-20T12:00:00Z"),
        async () => Response.json({ checkedAt: "2026-12-20T10:00:00Z", items: [] }),
      ),
      /Missing or invalid GITHUB_REPOSITORY/,
    );
    const wdOk = await checkNewsAndDispatch(
      {
        GITHUB_ACTIONS_TOKEN: "tok",
        NEWS_FEED_URL: "https://example.test/assets/live-news.json",
        GITHUB_REPOSITORY: "example/project",
      },
      Date.parse("2026-12-20T12:00:00Z"),
      async (url, opts) => {
        if (String(url).includes("example.test")) return Response.json({ checkedAt: "2026-12-20T10:00:00Z", items: [] });
        if (opts?.method === "POST") return new Response(null, { status: 204 });
        return Response.json({});
      },
    );
    assert.equal(wdOk.action, "dispatched");

    // 6. telegramSubject бросает чистый Error("JWT") на битом id_token.
    await assert.rejects(
      telegramSubject(
        { client: "c1", secret: "s1", redirect: "https://example.test/", code: "abc", verifier: "ver" },
        async () => Response.json({ id_token: "!!!.!!!.!!!" }),
      ),
      /^Error: JWT$/,
    );

    // 7. Строгий роутинг /api/riders/<action>: вложенные пути -> 404.
    for (const badPath of ["/api/riders/", "/api/riders/a/b/login", "/api/riders/load/extra", "/api/riders/load123"]) {
      const res = await handleAdminRequest(
        new Request(`${ADMIN_ORIGIN}${badPath}`, {
          method: "POST",
          headers: { origin: SITE_ORIGIN, "content-type": "application/json" },
          body: "{}",
        }),
        env,
      );
      assert.equal(res.status, 404, badPath);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    }

    // 8. Забаненный пользователь не может редактировать старые отзывы (editReview -> 403).
    const api = localApi(env);
    const bannedUser = await api("register", { nick: "ReviewUser", password: crypto.randomUUID() });
    const rev = await api("publish", { as: bannedUser.nick, kind: "rentals", target: "r1", rating: 5, text: "Норм" }, bannedUser.next);
    assert.equal(rev.status, 200);
    await api("editor", { kind: "users", target: bannedUser.nick, field: "blocked", value: "1", mode: "save", version: 0 }, "", { admin: true });
    const blockedEdit = await api("editReview", { as: bannedUser.nick, target: rev.id, rating: 1, text: "Спам после бана" }, bannedUser.next);
    assert.equal(blockedEdit.status, 403);
    const hist = (await api("editor", { mode: "history" }, "", { admin: true })).history;
    await api("editor", { mode: "undo", id: hist[0].id }, "", { admin: true });
    const unblockedEdit = await api("editReview", { as: bannedUser.nick, target: rev.id, rating: 4, text: "Ок после разбана" }, bannedUser.next);
    assert.equal(unblockedEdit.status, 200);
  } finally {
    db.close();
    ridersDb.close();
  }
});

test("Hardening: прокси /assets/* в admin-entry.mjs (security headers, SVG sandbox, 502) и граница remaining<=0", async (t) => {
  const start = Date.UTC(2026, 11, 20, 20, 0, 0);
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const ownerPass = crypto.randomUUID();
  const { env, db: ridersDb } = fixture({
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(ownerPass).digest("hex"),
  });
  t.after(() => ridersDb.close());

  // 1. admin-entry.mjs проксирует /assets/* с securityHeaders, SVG sandbox, таймаутом и 502 при сбое сети.
  const adminWorker = (await import("./admin-entry.mjs")).default;
  const login = await adminWorker.fetch(
    new Request(`${ADMIN_ORIGIN}/login`, {
      method: "POST",
      headers: { origin: ADMIN_ORIGIN },
      body: new URLSearchParams({ username: "Owner", password: ownerPass }),
    }),
    env,
  );
  const adminCookie = login.headers.get("set-cookie").split(";")[0];

  let fetchMode = "ok";
  let seenSignal = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    seenSignal = Boolean(init?.signal);
    if (fetchMode === "fail") throw new TypeError("network error");
    if (String(url).endsWith(".svg")) {
      return new Response("<svg xmlns='http://www.w3.org/2000/svg'/>", { headers: { "Content-Type": "image/svg+xml" } });
    }
    return new Response('{"items":[]}', { headers: { "Content-Type": "application/json" } });
  });

  const svgRes = await adminWorker.fetch(
    new Request(`${ADMIN_ORIGIN}/assets/test-icon.svg`, { headers: { cookie: adminCookie } }),
    env,
  );
  assert.equal(svgRes.status, 200);
  assert.equal(seenSignal, true);
  assert.equal(svgRes.headers.get("cache-control"), "no-store");
  assert.equal(svgRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(svgRes.headers.get("x-frame-options"), "DENY");
  assert.equal(svgRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");

  fetchMode = "fail";
  const failRes = await adminWorker.fetch(
    new Request(`${ADMIN_ORIGIN}/assets/live-news.json`, { headers: { cookie: adminCookie } }),
    env,
  );
  assert.equal(failRes.status, 502);
  assert.equal(failRes.headers.get("cache-control"), "no-store");
  assert.equal(failRes.headers.get("x-content-type-options"), "nosniff");

  const traversalRes = await adminWorker.fetch(
    new Request(`${ADMIN_ORIGIN}/assets/%2e%2e/secret.json`, { headers: { cookie: adminCookie } }),
    env,
  );
  assert.equal(traversalRes.status, 404);
  assert.equal(traversalRes.headers.get("x-content-type-options"), "nosniff");

  // 2. Граница секунды в handleBrowserSession: если remaining <= 0 к моменту выпуска токена -> 401.
  const { createSession, browserCookieName } = await import("./lib/admin-auth.mjs");
  const { token: shortBrowserToken } = await createSession(env.ADMIN_SESSION_SECRET, 1, "browser.");
  const tickingEnv = {
    ...env,
    RIDERS: {
      getByName: () => ({
        fetch: async () => {
          t.mock.timers.tick(1500);
          return Response.json({ revoked: false });
        },
      }),
    },
  };
  const edgeRes = await handleAdminRequest(
    new Request(`${ADMIN_ORIGIN}/api/admin/browser-session`, {
      method: "GET",
      headers: { origin: SITE_ORIGIN, cookie: `${browserCookieName}=${shortBrowserToken}` },
    }),
    tickingEnv,
  );
  assert.equal(edgeRes.status, 401);
});
