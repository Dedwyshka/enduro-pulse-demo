import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAdminRequest } from "./admin.mjs";
import { fixture } from "../tests/fixture.mjs";
import { AUTO_PUBLISH_MS } from "./lib/riders-news-queue.mjs";

const SITE_ORIGIN = "https://dedwyshka.github.io";
const ADMIN_ORIGIN = "https://unit.test";

function captureTelegramFetch(t, startTopicId = 200) {
  const calls = [];
  let topicSeq = startTopicId;
  let msgSeq = 500;
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    const u = String(url);
    const methodName = u.split("/").pop();
    calls.push({ url: u, methodName, method: opts.method, body });
    if (methodName === "createForumTopic") return Response.json({ ok: true, result: { message_thread_id: ++topicSeq, name: body?.name } });
    if (methodName === "sendMessage") return Response.json({ ok: true, result: { message_id: ++msgSeq } });
    return Response.json({ ok: true, result: true });
  });
  return calls;
}

const hookPost = (env, body, secret = "hook-secret") => handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/telegram/webhook`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
  body: JSON.stringify(body),
}), env);

const ingestPost = (env, body, token) => handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/news-queue/ingest`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: JSON.stringify(body),
}), env);

async function loginAsOwner(env, password) {
  const res = await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/login`, {
    method: "POST",
    headers: { origin: ADMIN_ORIGIN },
    body: new URLSearchParams({ username: "Owner", password }),
  }), env);
  assert.equal(res.status, 303);
  return res.headers.get("set-cookie").split(";")[0];
}

test("NQ-01 идемпотентный /init_topics не плодит дубли 4 старых тем и создаёт только «📰 Новости на проверку»", async (t) => {
  const calls = captureTelegramFetch(t, 300);
  const { db, env } = fixture({
    TELEGRAM_BOT_TOKEN: "12345:TEST",
    TELEGRAM_ADMIN_USER_ID: "777888999",
    TELEGRAM_WEBHOOK_SECRET: "hook-secret",
  });
  try {
    const now = Date.now();
    for (const [k, v] of [["chat_id", "-1001234567890"], ["topic_reports", "11"], ["topic_inaccuracy", "12"], ["topic_media", "13"], ["topic_log", "14"]]) {
      db.prepare("INSERT INTO telegram_routes(key, value, updated) VALUES(?, ?, ?)").run(k, v, now);
    }
    const initMsg = {
      message: { chat: { id: -1001234567890, type: "supergroup", is_forum: true }, from: { id: 777888999, username: "Dedwyshka" }, text: "/init_topics" },
    };
    assert.equal((await hookPost(env, initMsg)).status, 200);
    const created = calls.filter((c) => c.methodName === "createForumTopic");
    assert.equal(created.length, 1);
    assert.equal(created[0].body.name, "📰 Новости на проверку");

    const routes = Object.fromEntries(db.prepare("SELECT key, value FROM telegram_routes").all().map((r) => [r.key, r.value]));
    assert.deepEqual(routes, {
      chat_id: "-1001234567890",
      topic_reports: "11",
      topic_inaccuracy: "12",
      topic_media: "13",
      topic_log: "14",
      topic_news: "301",
    });

    calls.length = 0;
    await hookPost(env, initMsg);
    assert.equal(calls.filter((c) => c.methodName === "createForumTopic").length, 0);
    assert.match(calls.at(-1).body.text, /дубликаты не создавались/i);
  } finally {
    db.close();
  }
});

test("NQ-02 /add_news_topic создаёт только тему новостей, а /help и /status знают про очередь новостей", async (t) => {
  const calls = captureTelegramFetch(t, 400);
  const { db, env } = fixture({
    TELEGRAM_BOT_TOKEN: "12345:TEST",
    TELEGRAM_ADMIN_USER_ID: "777888999",
    TELEGRAM_WEBHOOK_SECRET: "hook-secret",
    NEWS_INGEST_SECRET: "ingest-key-123",
  });
  try {
    const addMsg = {
      message: { chat: { id: -1005555555555, type: "supergroup", is_forum: true }, from: { id: 777888999, username: "Dedwyshka" }, text: "/add_news_topic" },
    };
    await hookPost(env, addMsg);
    const created = calls.filter((c) => c.methodName === "createForumTopic");
    assert.equal(created.length, 1);
    assert.equal(created[0].body.name, "📰 Новости на проверку");

    calls.length = 0;
    await hookPost(env, addMsg);
    assert.equal(calls.filter((c) => c.methodName === "createForumTopic").length, 0);
    assert.match(calls[0].body.text, /уже привязана.*401/i);

    calls.length = 0;
    await hookPost(env, { message: { chat: { id: -1005555555555 }, from: { id: 777888999 }, text: "/help" } });
    assert.match(calls[0].body.text, /\/add_news_topic/);
    assert.match(calls[0].body.text, /Новости на проверку/);

    await ingestPost(env, { items: [{ id: "news_status_1", title: "Новый KTM 300 EXC", category: "new_bikes", region: "Мир" }] }, "ingest-key-123");
    calls.length = 0;
    await hookPost(env, { message: { chat: { id: -1005555555555 }, from: { id: 777888999 }, text: "/status" } });
    assert.match(calls[0].body.text, /Новости на проверке:.*1/);
  } finally {
    db.close();
  }
});

test("NQ-03 ingest с seedApprovedIds, дедупом по sourceUrl, cap 12, отправкой в topic_news и callback n:a / n:r", async (t) => {
  const calls = captureTelegramFetch(t, 600);
  const { db, env } = fixture({
    TELEGRAM_BOT_TOKEN: "12345:TEST",
    TELEGRAM_ADMIN_USER_ID: "777888999",
    TELEGRAM_WEBHOOK_SECRET: "hook-secret",
    NEWS_INGEST_SECRET: "super-ingest-secret",
  });
  try {
    assert.equal((await ingestPost(env, {}, "wrong")).status, 403);
    assert.equal((await ingestPost({ ...env, NEWS_INGEST_SECRET: "" }, {}, "x")).status, 503);

    await hookPost(env, {
      message: { chat: { id: -100999888777, type: "supergroup", is_forum: true }, from: { id: 777888999, username: "Dedwyshka" }, text: "/init_topics" },
    });
    calls.length = 0;

    const ingestRes = await ingestPost(env, {
      seedApprovedIds: ["old_article_1"],
      items: [
        { id: "old_article_1", title: "Старая статья", sourceUrl: "https://example.com/old-1" },
        {
          id: "fresh_ru_1",
          title: "Этап ЧР в Геленджике <2026>",
          summary: "Свыше 200 райдеров выйдут на старт горного пролога.",
          category: "tournaments",
          categoryLabel: "Турниры",
          region: "РФ",
          source: "EnduroRU",
          sourceUrl: "https://example.com/gelendzhik-2026",
          image: "https://cdn.example.com/cover1.jpg",
          publishedAt: "2026-12-31T08:00:00Z",
        },
        { id: "fresh_ru_1_dup", title: "Дубль по ссылке", sourceUrl: "https://example.com/gelendzhik-2026/" },
        {
          id: "fresh_world_2",
          title: "Beta представила RR 300",
          summary: "Новая подвеска и облегчённая рама.",
          category: "new_bikes",
          region: "Мир",
          source: "Enduro21",
          sourceUrl: "https://example.com/beta-rr-300",
          image: "./assets/live-news/beta.jpg",
          imageUrl: "https://dedwyshka.github.io/enduro-pulse-demo/assets/live-news/beta.jpg",
        },
      ],
    }, "super-ingest-secret");
    assert.equal(ingestRes.status, 200);
    const ingestJson = await ingestRes.json();
    assert.equal(ingestJson.ok, true);
    assert.equal(ingestJson.insertedCount, 2);
    assert.equal(ingestJson.sentToTelegram, 2);
    assert.deepEqual(ingestJson.pendingIds.sort(), ["fresh_ru_1", "fresh_world_2"]);
    assert.equal(ingestJson.approved.length, 0);

    const sentMsgs = calls.filter((c) => c.methodName === "sendMessage" && c.body.message_thread_id === 605);
    assert.equal(sentMsgs.length, 2);
    assert.match(sentMsgs[0].body.text, /Геленджике &lt;2026&gt;/);
    assert.match(sentMsgs[0].body.text, /🇷🇺 РФ/);
    assert.match(sentMsgs[0].body.text, /Автопубликация через 1 ч/);
    assert.equal(sentMsgs[0].body.link_preview_options?.url, "https://cdn.example.com/cover1.jpg");
    assert.equal(sentMsgs[0].body.link_preview_options?.show_above_text, true);
    assert.equal(sentMsgs[0].body.reply_markup.inline_keyboard[0][0].callback_data, "n:a:fresh_ru_1");
    assert.equal(sentMsgs[0].body.reply_markup.inline_keyboard[0][1].callback_data, "n:r:fresh_ru_1");
    assert.equal(sentMsgs[0].body.reply_markup.inline_keyboard[1][0].url, "https://dedwyshka.github.io/enduro-pulse-demo/#/admin/news?queue=fresh_ru_1");
    assert.equal(sentMsgs[1].body.link_preview_options?.url, "https://dedwyshka.github.io/enduro-pulse-demo/assets/live-news/beta.jpg");

    const row1 = db.prepare("SELECT tg_chat_id, tg_message_id FROM news_drafts WHERE id=?").get("fresh_ru_1");
    assert.equal(row1.tg_chat_id, "-100999888777");
    assert.ok(row1.tg_message_id > 500);

    calls.length = 0;
    await hookPost(env, {
      callback_query: { id: "cb-1", from: { id: 777888999, username: "Dedwyshka" }, message: { message_id: row1.tg_message_id, chat: { id: -100999888777 } }, data: "n:a:fresh_ru_1" },
    });
    assert.match(calls.find((c) => c.methodName === "answerCallbackQuery").body.text, /Опубликовано/);
    const editApproved = calls.find((c) => c.methodName === "editMessageText");
    assert.match(editApproved.body.text, /Опубликовано.*@Dedwyshka/);
    assert.equal(editApproved.body.reply_markup.inline_keyboard[0][0].callback_data, "n:r:fresh_ru_1");
    assert.match(calls.find((c) => c.methodName === "sendMessage" && c.body.message_thread_id === 604).body.text, /Новость опубликована/);

    calls.length = 0;
    await hookPost(env, {
      callback_query: { id: "cb-2", from: { id: 777888999, username: "Dedwyshka" }, message: { message_id: row1.tg_message_id, chat: { id: -100999888777 } }, data: "n:r:fresh_ru_1" },
    });
    const editRejected = calls.find((c) => c.methodName === "editMessageText");
    assert.match(editRejected.body.text, /Отклонено.*@Dedwyshka/);
    assert.equal(editRejected.body.reply_markup.inline_keyboard[0][0].callback_data, "n:a:fresh_ru_1");

    // Проверяем лимит max 12 постов в ТГ за один вызов ingest
    const bulkItems = Array.from({ length: 15 }, (_, i) => ({ id: `bulk_${i}`, title: `Новость ${i}` }));
    const bulkJson = await (await ingestPost(env, { items: bulkItems }, "super-ingest-secret")).json();
    assert.equal(bulkJson.insertedCount, 15);
    assert.equal(bulkJson.sentToTelegram, 12);
  } finally {
    db.close();
  }
});

test("NQ-04 автопубликация через 1 час (auto:1h) с обновлением поста в ТГ и публичный GET /api/news/approved", async (t) => {
  const start = Date.UTC(2026, 11, 31, 9, 0, 0);
  const clock = t.mock.method(Date, "now", () => start);
  const calls = captureTelegramFetch(t, 700);
  const { db, env } = fixture({
    TELEGRAM_BOT_TOKEN: "12345:TEST",
    TELEGRAM_ADMIN_CHAT_ID: "-100777666555",
    TELEGRAM_TOPIC_NEWS: "705",
    TELEGRAM_TOPIC_LOG: "704",
    NEWS_INGEST_SECRET: "ingest-3h-secret",
  });
  try {
    await ingestPost(env, {
      items: [{
        id: "auto_3h_item",
        title: "Гонка «Буйные есть» открыла регистрацию",
        summary: "Трасса обновлена, добавлен класс «Хобби».",
        category: "tournaments",
        region: "РФ",
        source: "XEnduro",
        sourceUrl: "https://example.com/buynye",
        image: "https://cdn.example.com/buynye.jpg",
      }],
    }, "ingest-3h-secret");

    clock.mock.mockImplementation(() => start + AUTO_PUBLISH_MS - 60 * 1000);
    const beforeRes = await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/news/approved`, { method: "GET", headers: { origin: SITE_ORIGIN } }), env);
    assert.equal(beforeRes.status, 200);
    assert.equal(beforeRes.headers.get("access-control-allow-origin"), SITE_ORIGIN);
    assert.equal(beforeRes.headers.get("cache-control"), "public, max-age=30");
    assert.deepEqual((await beforeRes.json()).pendingIds, ["auto_3h_item"]);

    assert.equal((await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/news/approved`, { method: "OPTIONS", headers: { origin: SITE_ORIGIN } }), env)).status, 204);
    assert.equal((await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/news/approved`, { method: "GET", headers: { origin: "https://evil.example" } }), env)).status, 403);

    calls.length = 0;
    clock.mock.mockImplementation(() => start + AUTO_PUBLISH_MS + 1000);
    const afterJson = await (await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/news/approved`, { method: "GET", headers: { origin: SITE_ORIGIN } }), env)).json();
    assert.equal(afterJson.pendingIds.length, 0);
    assert.equal(afterJson.approved.length, 1);
    assert.equal(afterJson.approved[0].id, "auto_3h_item");

    const row = db.prepare("SELECT status, resolved_by FROM news_drafts WHERE id=?").get("auto_3h_item");
    assert.deepEqual({ status: row.status, resolved_by: row.resolved_by }, { status: "approved", resolved_by: "auto:1h" });
    assert.match(calls.find((c) => c.methodName === "editMessageText").body.text, /Автоопубликовано \(1 ч без отклонения\)/);
    assert.match(calls.find((c) => c.methodName === "sendMessage" && c.body.message_thread_id === 704).body.text, /Автоопубликовано \(1 ч\)/);
  } finally {
    db.close();
  }
});

test("NQ-05 админский API: init-topic, GET /api/admin/news-queue, правка + одобрение с синхронным обновлением в ТГ", async (t) => {
  const calls = captureTelegramFetch(t, 800);
  const password = crypto.randomUUID();
  const { db, env } = fixture({
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(password).digest("hex"),
    TELEGRAM_BOT_TOKEN: "12345:TEST",
    TELEGRAM_ADMIN_CHAT_ID: "-100333222111",
    TELEGRAM_TOPIC_LOG: "88",
    NEWS_INGEST_SECRET: "ingest-admin-secret",
  });
  try {
    assert.equal((await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/news-queue`, { method: "GET", headers: { origin: ADMIN_ORIGIN } }), env)).status, 403);
    const cookie = await loginAsOwner(env, password);

    const listBefore = await (await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/news-queue`, { method: "GET", headers: { origin: ADMIN_ORIGIN, cookie } }), env)).json();
    assert.equal(listBefore.telegramTopicReady, false);

    const init1 = await (await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/news-queue/init-topic`, { method: "POST", headers: { origin: ADMIN_ORIGIN, cookie } }), env)).json();
    assert.deepEqual(init1, { ok: true, topicId: 801, created: true });
    const init2 = await (await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/news-queue/init-topic`, { method: "POST", headers: { origin: ADMIN_ORIGIN, cookie } }), env)).json();
    assert.deepEqual(init2, { ok: true, topicId: 801, created: false });

    await ingestPost(env, {
      items: [{
        id: "edit_me_1",
        title: "Черновой заголовок",
        summary: "Черновой текст",
        category: "new_bikes",
        region: "Мир",
        image: "https://cdn.example.com/old.jpg",
        images: ["https://cdn.example.com/old.jpg", "https://cdn.example.com/extra.jpg"],
      }],
    }, "ingest-admin-secret");

    calls.length = 0;
    const saveJson = await (await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/news-queue/action`, {
      method: "POST",
      headers: { origin: ADMIN_ORIGIN, cookie, "content-type": "application/json" },
      body: JSON.stringify({
        id: "edit_me_1",
        action: "save",
        patch: { title: "Отредактированный заголовок", summary: "Исправленный лид", category: "ru_scene", region: "РФ", image: "https://cdn.example.com/new-cover.jpg" },
      }),
    }), env)).json();
    assert.equal(saveJson.ok, true);
    assert.equal(saveJson.telegramUpdated, true);
    assert.equal(saveJson.item.status, "pending");
    assert.equal(saveJson.item.payload.categoryLabel, "РФ-сцена");
    assert.deepEqual(saveJson.item.payload.images, ["https://cdn.example.com/new-cover.jpg", "https://cdn.example.com/extra.jpg"]);

    const { token: siteBearer } = await (await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/session`, {
      method: "POST",
      headers: { origin: SITE_ORIGIN },
      body: new URLSearchParams({ username: "Owner", password }),
    }), env)).json();

    calls.length = 0;
    const approveRes = await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/news-queue/action`, {
      method: "POST",
      headers: { origin: SITE_ORIGIN, authorization: `Bearer ${siteBearer}`, "content-type": "application/json" },
      body: JSON.stringify({ id: "edit_me_1", action: "approve" }),
    }), env);
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.headers.get("access-control-allow-origin"), SITE_ORIGIN);
    const approveJson = await approveRes.json();
    assert.equal(approveJson.telegramUpdated, true);
    assert.equal(approveJson.item.status, "approved");
    assert.equal(approveJson.item.resolvedBy, "Owner");

    const tgEdit = calls.find((c) => c.methodName === "editMessageText");
    assert.match(tgEdit.body.text, /Отредактированный заголовок/);
    assert.match(tgEdit.body.text, /Опубликовано.*Owner/);
    assert.equal(tgEdit.body.link_preview_options?.url, "https://cdn.example.com/new-cover.jpg");
    assert.ok(calls.find((c) => c.methodName === "sendMessage" && c.body.message_thread_id === 88));

    const listAfter = await (await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/api/admin/news-queue`, {
      method: "GET",
      headers: { origin: SITE_ORIGIN, authorization: `Bearer ${siteBearer}` },
    }), env)).json();
    assert.equal(listAfter.telegramTopicReady, true);
    assert.deepEqual(listAfter.counts, { pending: 0, approved: 1, rejected: 0 });
    assert.equal(listAfter.items[0].payload.title, "Отредактированный заголовок");
  } finally {
    db.close();
  }
});

test("NQ-06: ingest сам создаёт подгруппу «Новости на проверку» если её ещё нет и досылает неотправленные pending", async (t) => {
  const calls = captureTelegramFetch(t, 400);
  const { db, env } = fixture({
    TELEGRAM_BOT_TOKEN: "12345:TEST",
    TELEGRAM_ADMIN_CHAT_ID: "-1001234567890",
    NEWS_INGEST_SECRET: "auto-topic-secret",
  });
  try {
    const now = Date.now();
    for (const [k, v] of [["chat_id", "-1001234567890"], ["topic_reports", "10"], ["topic_log", "88"]]) {
      db.prepare("INSERT INTO telegram_routes(key, value, updated) VALUES(?, ?, ?)").run(k, v, now);
    }
    const res = await ingestPost(env, {
      items: [{ id: "auto_topic_news_1", title: "Свежая новость без ручного /add_news_topic", source: "Enduro21" }],
    }, "auto-topic-secret");
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.topicCreated, true);
    assert.equal(json.sentToTelegram, 1);

    const createdTopic = calls.find((c) => c.methodName === "createForumTopic");
    assert.ok(createdTopic, "Воркер должен сам создать тему новостей");
    assert.match(createdTopic.body.name, /Новости на проверку/);

    const sentNews = calls.find((c) => c.methodName === "sendMessage" && /Свежая новость без ручного/.test(c.body.text));
    assert.ok(sentNews, "Новость должна уйти в только что созданную тему");
    assert.equal(sentNews.body.message_thread_id, 401);
  } finally {
    db.close();
  }
});
