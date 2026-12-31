import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAdminRequest } from "./admin.mjs";
import { fixture } from "../tests/fixture.mjs";
import {
  buildModerationNotification,
  parseAdminChatIds,
} from "./lib/telegram-notify.mjs";

function captureTelegramFetch(t, responder) {
  const calls = [];
  let topicSeq = 100;
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    const u = String(url);
    const methodName = u.split("/").pop();
    calls.push({ url: u, methodName, method: opts.method, body });
    if (responder) return responder({ url: u, methodName, opts, body, calls });
    if (methodName === "createForumTopic") {
      topicSeq += 1;
      return Response.json({ ok: true, result: { message_thread_id: topicSeq, name: body?.name } });
    }
    return Response.json({ ok: true, result: { message_id: calls.length } });
  });
  return calls;
}

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 25));

test("TG-01 парсинг chat_id поддерживает один или несколько чатов и отсеивает мусор", () => {
  assert.deepEqual(parseAdminChatIds("123456789, -1001234567890 ; bad 42"), ["123456789", "-1001234567890"]);
  assert.deepEqual(parseAdminChatIds(""), []);
});

test("TG-02 HTML-экранирование, отсутствие сырых ID и 2 ряда кнопок (действия + ссылки)", () => {
  const rep = buildModerationNotification({
    type: "report",
    rowid: 17,
    target: "review:rentals:r1:rev-uuid-99",
    author: "Rider<One>",
    text: "Спам & реклама <script>alert(1)</script>",
    created: Date.UTC(2026, 11, 30, 6, 30),
    context: { id: "rev-uuid-99", kind: "rentals", target: "r1", author: "Bad<User>", text: "Купи гараж <b>дёшево</b>" },
  }, "https://dedwyshka.github.io/enduro-pulse-demo");

  assert.match(rep.html, /Новая жалоба.*Спам/);
  assert.match(rep.html, /Жалоба на отзыв о прокате/);
  assert.match(rep.html, /Rider&lt;One&gt;/);
  assert.match(rep.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(rep.html, /review:rentals:r1|rev-uuid-99|<script>/);
  assert.equal(rep.replyMarkup.inline_keyboard[0][0].callback_data, "m:h:17");
  assert.equal(rep.replyMarkup.inline_keyboard[0][1].callback_data, "m:d:17");
  assert.equal(rep.replyMarkup.inline_keyboard[1][0].url, "https://dedwyshka.github.io/enduro-pulse-demo/#/admin/reports");
  assert.equal(rep.replyMarkup.inline_keyboard[1][1].url, "https://dedwyshka.github.io/enduro-pulse-demo/#/rentals/r1");

  const inacc = buildModerationNotification({
    type: "inaccuracy",
    rowid: 22,
    target: "inaccuracy:event:ev-42",
    author: "Гость",
    title: "Осенний прохват <МО>",
    details: "Дата перенесена на 15 октября",
    contact: "@motofan",
    created: Date.UTC(2026, 11, 30, 6, 35),
  }, "https://dedwyshka.github.io/enduro-pulse-demo");

  assert.match(inacc.html, /Неточность на сайте.*Прохваты и турниры/);
  assert.match(inacc.html, /Осенний прохват &lt;МО&gt;/);
  assert.equal(inacc.replyMarkup.inline_keyboard[0][0].callback_data, "m:f:22");
  assert.equal(inacc.replyMarkup.inline_keyboard[0][1].callback_data, "m:d:22");
  assert.equal(inacc.replyMarkup.inline_keyboard[1][1].url, "https://dedwyshka.github.io/enduro-pulse-demo/#/events/ev-42");
});

test("TG-03 жалоба, неточность и пост с медиа шлют уведомления без дублей при повторе", async (t) => {
  const calls = captureTelegramFetch(t);
  const { env } = fixture({
    TELEGRAM_BOT_TOKEN: "12345:TEST_TOKEN",
    TELEGRAM_ADMIN_CHAT_ID: "987654321",
  });

  const callApi = async (action, data = {}, cookie = "") => {
    const res = await handleAdminRequest(new Request("https://unit.test/api/riders/" + action, {
      method: "POST",
      headers: { origin: "https://dedwyshka.github.io", "content-type": "application/json", cookie },
      body: JSON.stringify(data),
    }), env);
    return { status: res.status, body: await res.json(), cookie: res.headers.get("set-cookie")?.split(";")[0] };
  };

  const reg = await callApi("register", { nick: "MotoTester", password: crypto.randomUUID() });
  assert.equal(reg.status, 200);

  const post = await callApi("publish", {
    as: "MotoTester",
    kind: "post",
    text: "Фото с карьера под Дмитровом",
    attachments: [{ type: "image", url: "https://example.com/photo.jpg", source: "url" }],
  }, reg.cookie);
  assert.equal(post.status, 200);
  await flushMicrotasks();
  assert.equal(calls.length, 1);
  assert.match(calls[0].body.text, /Медиа на проверку/);
  assert.match(calls[0].body.reply_markup.inline_keyboard[0][0].callback_data, /^m:a:\d+$/);

  const report = await callApi("publish", {
    as: "MotoTester",
    kind: "report",
    target: "forum:" + post.body.id,
    text: "Оскорбление — хамит в описании",
  }, reg.cookie);
  assert.equal(report.status, 200);
  await flushMicrotasks();
  assert.equal(calls.length, 2);
  assert.match(calls[1].body.text, /Новая жалоба.*Оскорбление/);
  assert.match(calls[1].body.text, /Фото с карьера под Дмитровом/);
  assert.match(calls[1].body.reply_markup.inline_keyboard[0][0].callback_data, /^m:h:\d+$/);

  const dupReport = await callApi("publish", {
    as: "MotoTester",
    kind: "report",
    target: "forum:" + post.body.id,
    text: "Оскорбление — хамит в описании",
  }, reg.cookie);
  assert.equal(dupReport.body.repeated, true);
  await flushMicrotasks();
  assert.equal(calls.length, 2);

  const op = crypto.randomUUID();
  const inacc = await callApi("inaccuracy", {
    target: "inaccuracy:rental:r1",
    title: "Прокат «Химки Эндуро»",
    details: "Телефон сменился, старый не отвечает",
    contact: "@rider_msk",
    operation: op,
  });
  assert.equal(inacc.status, 200);
  await flushMicrotasks();
  assert.equal(calls.length, 3);
  assert.match(calls[2].body.text, /Неточность на сайте.*Прокаты МО/);

  const dupInacc = await callApi("inaccuracy", {
    target: "inaccuracy:rental:r1",
    title: "Прокат «Химки Эндуро»",
    details: "Телефон сменился, старый не отвечает",
    contact: "@rider_msk",
    operation: op,
  });
  assert.equal(dupInacc.body.repeated, true);
  await flushMicrotasks();
  assert.equal(calls.length, 3);
});

test("TG-04 падение Telegram API не ломает сохранение жалобы", async (t) => {
  captureTelegramFetch(t, async () => {
    throw new Error("Telegram timeout");
  });
  const { env } = fixture({
    TELEGRAM_BOT_TOKEN: "12345:TEST_TOKEN",
    TELEGRAM_ADMIN_CHAT_ID: "987654321",
  });
  const res = await handleAdminRequest(new Request("https://unit.test/api/riders/inaccuracy", {
    method: "POST",
    headers: { origin: "https://dedwyshka.github.io", "content-type": "application/json" },
    body: JSON.stringify({
      target: "inaccuracy:site:main",
      title: "Главная страница",
      details: "Битая ссылка в подвале",
      contact: "",
      operation: crypto.randomUUID(),
    }),
  }), env);
  assert.equal(res.status, 200);
  await flushMicrotasks();
});

test("TG-05 /init_topics создаёт 4 подгруппы и маршрутизирует уведомления по топикам + кнопки модерации", async (t) => {
  const calls = captureTelegramFetch(t);
  const { db, env } = fixture({
    TELEGRAM_BOT_TOKEN: "12345:TEST_TOKEN",
    TELEGRAM_ADMIN_USER_ID: "777888999",
    TELEGRAM_WEBHOOK_SECRET: "super-secret-hook",
  });

  const postHook = (body, secretHeader = "super-secret-hook") => handleAdminRequest(new Request("https://unit.test/api/telegram/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(secretHeader ? { "x-telegram-bot-api-secret-token": secretHeader } : {}),
    },
    body: JSON.stringify(body),
  }), env);

  // Неверный секрет -> 403
  assert.equal((await postHook({ message: { chat: { id: -1001234567890 }, from: { id: 777888999 }, text: "/status" } }, "wrong")).status, 403);

  // Чужой юзер в чужом чате -> игнор
  const alien = await postHook({ message: { chat: { id: 999999999 }, from: { id: 111222333 }, text: "/init_topics" } });
  assert.equal((await alien.json()).ignored, true);
  assert.equal(calls.length, 0);

  // Админ запускает /init_topics в группе-форуме
  const initRes = await postHook({
    message: {
      chat: { id: -1001234567890, type: "supergroup", is_forum: true },
      from: { id: 777888999, username: "Dedwyshka" },
      text: "/init_topics",
    },
  });
  assert.equal(initRes.status, 200);
  const topicCreates = calls.filter((c) => c.methodName === "createForumTopic");
  assert.equal(topicCreates.length, 5);
  assert.deepEqual(topicCreates.map((c) => c.body.name), ["🚨 Жалобы", "⚠️ Неточности", "🖼 Медиа форума", "📋 Журнал решений", "📰 Новости на проверку"]);
  // Топики получили ID 101 (reports), 102 (inaccuracy), 103 (media), 104 (log), 105 (news)
  calls.length = 0;

  // Создаём пост с медиа, жалобу и неточность -> проверяем что каждая полетела в СВОЙ топик!
  const callApi = async (action, data = {}, cookie = "") => {
    const res = await handleAdminRequest(new Request("https://unit.test/api/riders/" + action, {
      method: "POST",
      headers: { origin: "https://dedwyshka.github.io", "content-type": "application/json", cookie },
      body: JSON.stringify(data),
    }), env);
    return { status: res.status, body: await res.json(), cookie: res.headers.get("set-cookie")?.split(";")[0] };
  };
  const reg = await callApi("register", { nick: "PilotX", password: crypto.randomUUID() });
  const post = await callApi("publish", {
    as: "PilotX",
    kind: "post",
    text: "Фотка с прохвата",
    attachments: [{ type: "image", url: "https://example.com/1.jpg", source: "url" }],
  }, reg.cookie);
  await flushMicrotasks();
  assert.equal(calls.at(-1).body.chat_id, "-1001234567890");
  assert.equal(calls.at(-1).body.message_thread_id, 103); // Медиа

  await callApi("publish", { as: "PilotX", kind: "report", target: "forum:" + post.body.id, text: "Спам в посте" }, reg.cookie);
  await flushMicrotasks();
  const reportMsg = calls.at(-1).body;
  assert.equal(reportMsg.message_thread_id, 101); // Жалобы
  const hideCb = reportMsg.reply_markup.inline_keyboard[0][0].callback_data;
  assert.match(hideCb, /^m:h:\d+$/);

  await callApi("inaccuracy", {
    target: "inaccuracy:shop:s1",
    title: "Шлем Airoh",
    details: "Цена выросла",
    contact: "",
    operation: crypto.randomUUID(),
  });
  await flushMicrotasks();
  const inaccMsg = calls.at(-1).body;
  assert.equal(inaccMsg.message_thread_id, 102); // Неточности
  const fixCb = inaccMsg.reply_markup.inline_keyboard[0][0].callback_data;
  assert.match(fixCb, /^m:f:\d+$/);

  // Админ жмёт кнопку "🚫 Скрыть контент" прямо в Telegram!
  calls.length = 0;
  const cbHide = await postHook({
    callback_query: {
      id: "cb-1",
      from: { id: 777888999, username: "Dedwyshka" },
      message: { message_id: 50, chat: { id: -1001234567890 } },
      data: hideCb,
    },
  });
  assert.equal(cbHide.status, 200);
  // Пост скрыт в БД
  assert.equal(db.prepare("SELECT count(*) AS n FROM hidden WHERE entry=?").get(post.body.id).n, 1);
  // Ответили на callback, обновили карточку с кнопкой "Восстановить", и написали в Журнал решений (104)!
  const ansCall = calls.find((c) => c.methodName === "answerCallbackQuery");
  const editCall = calls.find((c) => c.methodName === "editMessageText");
  const logCall = calls.find((c) => c.methodName === "sendMessage" && c.body.message_thread_id === 104);
  assert.match(ansCall.body.text, /Скрыто/);
  assert.match(editCall.body.text, /Решение:.*Скрыто.*@Dedwyshka/);
  const restoreCb = editCall.body.reply_markup.inline_keyboard[0][0].callback_data;
  const deleteCb = editCall.body.reply_markup.inline_keyboard[0][1].callback_data;
  assert.match(restoreCb, /^m:r:\d+$/);
  assert.match(deleteCb, /^m:x:\d+$/);
  assert.ok(logCall, "Решение должно записаться в топик Журнал решений");
  assert.match(logCall.body.text, /Скрыто/);

  // Админ жмёт "♻️ Восстановить контент"
  calls.length = 0;
  await postHook({
    callback_query: {
      id: "cb-2",
      from: { id: 777888999, username: "Dedwyshka" },
      message: { message_id: 50, chat: { id: -1001234567890 } },
      data: restoreCb,
    },
  });
  assert.equal(db.prepare("SELECT count(*) AS n FROM hidden WHERE entry=?").get(post.body.id).n, 0);
  const editAfterRestore = calls.find((c) => c.methodName === "editMessageText");
  assert.match(editAfterRestore.body.text, /Восстановлено/);
  assert.equal(editAfterRestore.body.reply_markup.inline_keyboard.length, 1); // остались только ссылки

  // Админ жмёт "✅ Исправлено" на неточности
  calls.length = 0;
  await postHook({
    callback_query: {
      id: "cb-3",
      from: { id: 777888999, username: "Dedwyshka" },
      message: { message_id: 51, chat: { id: -1001234567890 } },
      data: fixCb,
    },
  });
  assert.match(calls.find((c) => c.methodName === "editMessageText").body.text, /Исправлено/);

  // Команды /status и /reports работают
  calls.length = 0;
  await postHook({ message: { chat: { id: -1001234567890 }, from: { id: 777888999 }, text: "/status" } });
  assert.match(calls[0].body.text, /Очередь модерации: 1/); // осталась 1 медиа-заявка
  await postHook({ message: { chat: { id: -1001234567890 }, from: { id: 777888999 }, text: "/reports" } });
  assert.match(calls[1].body.text, /Открытые обращения \(1\)/);
});

test("TG-06 /api/admin/telegram-test требует админ-сессию и шлёт тестовое уведомление", async (t) => {
  const calls = captureTelegramFetch(t);
  const password = crypto.randomUUID();
  const { env } = fixture({
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(password).digest("hex"),
    TELEGRAM_BOT_TOKEN: "12345:TEST_TOKEN",
    TELEGRAM_ADMIN_CHAT_ID: "555000111",
  });

  const unauth = await handleAdminRequest(new Request("https://unit.test/api/admin/telegram-test", {
    method: "POST",
    headers: { origin: "https://unit.test" },
  }), env);
  assert.equal(unauth.status, 403);

  const login = await handleAdminRequest(new Request("https://unit.test/login", {
    method: "POST",
    headers: { origin: "https://unit.test" },
    body: new URLSearchParams({ username: "Owner", password }),
  }), env);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const okRes = await handleAdminRequest(new Request("https://unit.test/api/admin/telegram-test", {
    method: "POST",
    headers: { origin: "https://unit.test", cookie },
  }), env);
  assert.equal(okRes.status, 200);
  const json = await okRes.json();
  assert.equal(json.ok, true);
  assert.equal(json.sent, 1);
  assert.equal(calls.length, 1);
  assert.match(calls[0].body.text, /Модерка подключена/);
});
