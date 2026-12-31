import {
  bearerToken,
  cookieToken,
  readRequestText,
  securityHeaders,
  siteApiHeaders,
  siteApiPreflight,
  timingSafeEqual,
} from "./http.mjs";
import { cookieName, getSessionExpiry, linkedExpiry } from "./admin-auth.mjs";
import {
  answerCallbackQuery,
  buildDecisionLogHtml,
  buildModerationNotification,
  classifyTelegramReason,
  createForumTopic,
  createTelegramNotifier,
  describeTelegramTarget,
  editTelegramHtml,
  escapeTgHtml,
  formatMskDateTime,
  sendTelegramHtml,
  telegramBotConfig,
} from "./telegram-notify.mjs";
import {
  NEWS_TOPIC_SPEC,
  handleAddNewsTopic,
  handleNewsCallback,
} from "./telegram-news.mjs";

const FORUM_TOPIC_SPECS = [
  { key: "topic_reports", name: "🚨 Жалобы", color: 16749490, intro: "🚨 <b>Подгруппа «Жалобы»</b>\nСюда прилетают жалобы на отзывы, комментарии и посты с кнопками «Скрыть» / «Отклонить»." },
  { key: "topic_inaccuracy", name: "⚠️ Неточности", color: 16766590, intro: "⚠️ <b>Подгруппа «Неточности»</b>\nСюда прилетают сообщения о неточностях в карточках и на сайте с кнопками «Исправлено» / «Отклонить»." },
  { key: "topic_media", name: "🖼 Медиа форума", color: 7322096, intro: "🖼 <b>Подгруппа «Медиа форума»</b>\nСюда прилетают фото и видео из новых постов на проверку." },
  { key: "topic_log", name: "📋 Журнал решений", color: 9367192, intro: "📋 <b>Подгруппа «Журнал решений»</b>\nСюда автоматически пишутся все действия модераторов из Telegram." },
  NEWS_TOPIC_SPEC,
];

function safeParseBody(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function callRiders(env, action, data = {}) {
  if (!env.RIDERS) return null;
  const response = await env.RIDERS.getByName("community").fetch("https://riders/", {
    method: "POST",
    body: JSON.stringify({ moderator: true, action, data }),
  });
  const payload = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, payload };
}

function summarizeReportLine(row, idx) {
  const body = safeParseBody(row.body);
  const desc = describeTelegramTarget(row.target, row.context);
  const time = formatMskDateTime(row.created);
  const reporter = row.author || "Гость";
  if (desc.kind === "inaccuracy") {
    const title = String(body.title || row.context?.title || "Объект не указан").trim().slice(0, 80);
    const details = String(body.details || row.context?.text || body.text || "").trim().slice(0, 140);
    return `${idx + 1}. ⚠️ <b>Неточность</b> (${escapeTgHtml(desc.section)})\n   <b>${escapeTgHtml(title)}</b> — ${escapeTgHtml(details)}\n   <i>${escapeTgHtml(reporter)} · ${escapeTgHtml(time)} МСК</i>`;
  }
  if (desc.kind === "forum_media") {
    const quote = String(row.context?.text || body.text || "Медиавложения").trim().slice(0, 120);
    return `${idx + 1}. 🖼 <b>Медиа форума</b>\n   «${escapeTgHtml(quote)}»\n   <i>${escapeTgHtml(reporter)} · ${escapeTgHtml(time)} МСК</i>`;
  }
  const text = String(body.text || "Без описания").trim().slice(0, 140);
  const reason = classifyTelegramReason(text);
  return `${idx + 1}. 🚨 <b>${escapeTgHtml(reason)}</b> · ${escapeTgHtml(desc.typeLabel)}\n   «${escapeTgHtml(text)}»\n   <i>${escapeTgHtml(reporter)} · ${escapeTgHtml(time)} МСК</i>`;
}

function formatActor(from) {
  if (!from || typeof from !== "object") return "Админ";
  if (from.username) return "@" + from.username;
  const full = [from.first_name, from.last_name].filter(Boolean).join(" ").trim();
  return full || String(from.id || "Админ");
}

function isAuthorizedSender(cfg, chatId, userId) {
  if (chatId && cfg.chatIds.includes(chatId)) return true;
  if (userId && cfg.adminUserIds.includes(userId)) return true;
  return false;
}

async function handleCallbackAction(cb, env, cfg, transport) {
  const chatId = cb?.message?.chat?.id != null ? String(cb.message.chat.id) : "";
  const messageId = cb?.message?.message_id;
  const userId = cb?.from?.id != null ? String(cb.from.id) : "";
  if (!isAuthorizedSender(cfg, chatId, userId)) {
    await answerCallbackQuery({ token: cfg.token, callbackQueryId: cb.id, text: "Нет прав доступа", showAlert: true }, transport);
    return { ignored: true };
  }
  const rawData = String(cb.data || "");
  const newsMatch = /^n:([ar]):([A-Za-z0-9_-]{1,120})$/.exec(rawData);
  if (newsMatch) {
    return handleNewsCallback({
      cb,
      match: newsMatch,
      actor: formatActor(cb.from),
      callRiders: (action, data) => callRiders(env, action, data),
      cfg,
      transport,
    });
  }
  const match = /^m:([hrdfax]):(\d+)$/.exec(rawData);
  if (!match) {
    await answerCallbackQuery({ token: cfg.token, callbackQueryId: cb.id, text: "Неизвестная кнопка" }, transport);
    return { ignored: true };
  }
  const [, op, rawRowid] = match;
  const actor = formatActor(cb.from);
  const res = await callRiders(env, "telegramAction", { op, rowid: Number(rawRowid), actor });
  if (!res || !res.ok) {
    const errText = res?.payload?.error || "Не удалось выполнить действие";
    await answerCallbackQuery({ token: cfg.token, callbackQueryId: cb.id, text: errText, showAlert: true }, transport);
    return { ok: false };
  }
  const info = res.payload;
  await answerCallbackQuery({ token: cfg.token, callbackQueryId: cb.id, text: `✅ ${info.statusLabel}` }, transport);

  if (chatId && messageId) {
    const time = formatMskDateTime(info.resolvedAt);
    const resolvedState = info.decision === "hide" ? "hidden" : "done";
    const resolvedBanner = `✅ <b>Решение:</b> ${escapeTgHtml(info.statusLabel)} · ${escapeTgHtml(actor)} · ${escapeTgHtml(time)} МСК`;
    const rebuilt = buildModerationNotification({
      rowid: info.rowid,
      target: info.target,
      author: info.author,
      text: info.body?.text,
      title: info.body?.title,
      details: info.body?.details,
      contact: info.body?.contact,
      attachments: info.body?.attachments,
      context: info.context,
      created: info.created,
      resolvedState,
      resolvedBanner,
    }, cfg.site);
    await editTelegramHtml({
      token: cfg.token,
      chatId,
      messageId,
      html: rebuilt.html,
      replyMarkup: rebuilt.replyMarkup,
    }, transport);
  }

  if (cfg.topics.log && cfg.primaryChatId) {
    await sendTelegramHtml({
      token: cfg.token,
      chatId: cfg.primaryChatId,
      threadId: cfg.topics.log,
      html: buildDecisionLogHtml(info),
    }, transport);
  }
  return { ok: true };
}

async function handleInitTopics(msg, env, cfg, savedRoutes, transport) {
  const chatId = String(msg.chat.id);
  const threadId = msg.message_thread_id || null;
  if (!msg.chat?.is_forum) {
    await sendTelegramHtml({
      token: cfg.token,
      chatId,
      threadId,
      html: "⚠️ Сначала включи в настройках этой группы режим <b>«Темы» (Topics)</b> и выдай боту права администратора (<b>«Управление темами»</b>), потом снова напиши /init_topics.",
    }, transport);
    return;
  }
  const sameChat = !savedRoutes?.chat_id || savedRoutes.chat_id === chatId;
  const mergedRoutes = sameChat ? { ...savedRoutes, chat_id: chatId } : { chat_id: chatId };
  const summaryLines = ["✅ <b>Подгруппы модерации готовы и привязаны:</b>", ""];
  let createdCount = 0;
  for (const spec of FORUM_TOPIC_SPECS) {
    if (sameChat && mergedRoutes[spec.key]) {
      summaryLines.push(`• ${escapeTgHtml(spec.name)} — уже привязана (ID: <code>${escapeTgHtml(mergedRoutes[spec.key])}</code>)`);
      continue;
    }
    const res = await createForumTopic({ token: cfg.token, chatId, name: spec.name, iconColor: spec.color }, transport);
    if (!res.ok || !res.result?.message_thread_id) {
      await sendTelegramHtml({
        token: cfg.token,
        chatId,
        threadId,
        html: `❌ Не смог создать подгруппу «${escapeTgHtml(spec.name)}». Проверь, что бот — админ с правом <b>«Управление темами»</b>.\n<i>${escapeTgHtml(res.error || "")}</i>`,
      }, transport);
      return;
    }
    const tid = res.result.message_thread_id;
    mergedRoutes[spec.key] = String(tid);
    createdCount += 1;
    summaryLines.push(`• ${escapeTgHtml(spec.name)} (ID: <code>${tid}</code>)`);
    await sendTelegramHtml({ token: cfg.token, chatId, threadId: tid, html: spec.intro }, transport);
  }
  if (createdCount > 0 || !sameChat || savedRoutes?.chat_id !== chatId) {
    await callRiders(env, "telegramRoutesSet", { routes: mergedRoutes });
  }
  summaryLines.push("", createdCount > 0
    ? "Теперь все новые жалобы, неточности, медиа и новости будут раскладываться по своим подгруппам!"
    : "Все 5 подгрупп уже были настроены — дубликаты не создавались.");
  await sendTelegramHtml({ token: cfg.token, chatId, threadId, html: summaryLines.join("\n") }, transport);
}

export async function handleTelegramWebhook(request, env, transport = null) {
  const h = securityHeaders({ "Content-Type": "application/json; charset=utf-8" });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: h });

  const routesRes = await callRiders(env, "telegramRoutesGet").catch(() => null);
  const savedRoutes = routesRes?.ok ? (routesRes.payload?.routes || {}) : {};
  const cfg = telegramBotConfig(env, savedRoutes);
  const expectedSecret = typeof env?.TELEGRAM_WEBHOOK_SECRET === "string" ? env.TELEGRAM_WEBHOOK_SECRET.trim() : "";
  if (!cfg.token || !expectedSecret || (!cfg.chatIds.length && !cfg.adminUserIds.length)) {
    return Response.json({ ok: false, error: "Webhook не настроен." }, { status: 503, headers: h });
  }
  const providedSecret = request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!timingSafeEqual(providedSecret, expectedSecret)) {
    return Response.json({ ok: false }, { status: 403, headers: h });
  }
  const rawBody = await readRequestText(request, 32 * 1024);
  if (rawBody === null) return Response.json({ ok: false }, { status: 413, headers: h });
  let update;
  try { update = JSON.parse(rawBody); } catch { return Response.json({ ok: false }, { status: 400, headers: h }); }

  if (update?.callback_query) {
    const cbRes = await handleCallbackAction(update.callback_query, env, cfg, transport);
    return Response.json({ ok: true, ...cbRes }, { headers: h });
  }

  const msg = update?.message;
  const chatId = msg?.chat?.id != null ? String(msg.chat.id) : "";
  const userId = msg?.from?.id != null ? String(msg.from.id) : "";
  const text = typeof msg?.text === "string" ? msg.text.trim() : "";
  if (!chatId || !text || !isAuthorizedSender(cfg, chatId, userId)) {
    return Response.json({ ok: true, ignored: true }, { headers: h });
  }

  const cmd = text.split(/\s+/)[0].split("@")[0].toLowerCase();
  const baseSite = cfg.site.replace(/\/+$/, "");
  const replyMarkup = baseSite ? { inline_keyboard: [[{ text: "🛠 Открыть модерку", url: `${baseSite}/#/admin/reports` }]] } : undefined;
  const threadId = msg?.message_thread_id || null;

  if (cmd === "/id") {
    const html = [
      `<b>Chat ID:</b> <code>${escapeTgHtml(chatId)}</code>`,
      `<b>User ID:</b> <code>${escapeTgHtml(userId)}</code>`,
      `<b>Topic ID:</b> <code>${threadId || "нет (общий чат)"}</code>`,
      `<b>Темы (Topics):</b> ${msg.chat?.is_forum ? "включены ✅" : "выключены"}`,
    ].join("\n");
    await sendTelegramHtml({ token: cfg.token, chatId, threadId, html }, transport);
    return Response.json({ ok: true }, { headers: h });
  }

  if (cmd === "/init_topics") {
    await handleInitTopics(msg, env, cfg, savedRoutes, transport);
    return Response.json({ ok: true }, { headers: h });
  }

  if (cmd === "/add_news_topic") {
    await handleAddNewsTopic({ msg, callRiders: (action, data) => callRiders(env, action, data), cfg, savedRoutes, transport });
    return Response.json({ ok: true }, { headers: h });
  }

  if (cmd === "/start" || cmd === "/help") {
    const html = [
      "🤖 <b>Бот модерации ENDURO.PULSE</b>",
      "",
      "Автоматически раскладывает обращения по подгруппам и даёт кнопки модерации в 1 тап:",
      "• 🚨 Жалобы — скрыть контент или отклонить",
      "• ⚠️ Неточности — отметить исправленным или отклонить",
      "• 🖼 Медиа форума — одобрить или скрыть пост",
      "• 📰 Новости на проверку — опубликовать или отклонить (автопубликация через 3 ч)",
      "• 📋 Журнал решений — лог всех действий",
      "",
      "<b>Команды:</b>",
      "/reports — список открытых обращений",
      "/status — сводка очереди модерации и новостей",
      "/init_topics — создать недостающие подгруппы (без дублей)",
      "/add_news_topic — создать тему «📰 Новости на проверку»",
      "/id — показать ID чата и топика",
    ].join("\n");
    await sendTelegramHtml({ token: cfg.token, chatId, threadId, html, replyMarkup }, transport);
    return Response.json({ ok: true }, { headers: h });
  }

  if (cmd === "/status" || cmd === "/reports") {
    const [res, newsRes] = await Promise.all([
      callRiders(env, "reports").catch(() => null),
      cmd === "/status" ? callRiders(env, "newsQueueList").catch(() => null) : Promise.resolve(null),
    ]);
    const reports = res?.ok && Array.isArray(res.payload?.reports) ? res.payload.reports : null;
    if (!reports) {
      await sendTelegramHtml({ token: cfg.token, chatId, threadId, html: "⚠️ Не удалось загрузить очередь модерации.", replyMarkup }, transport);
      return Response.json({ ok: true }, { headers: h });
    }
    const inaccuracies = reports.filter((r) => String(r.target || "").startsWith("inaccuracy:")).length;
    const media = reports.filter((r) => String(r.target || "").startsWith("forum-media:")).length;
    const complaints = reports.length - inaccuracies - media;
    if (cmd === "/status") {
      const pendingNews = newsRes?.ok ? Number(newsRes.payload?.counts?.pending || 0) : 0;
      const html = (reports.length || pendingNews)
        ? [
          `📊 <b>Очередь модерации: ${reports.length}</b>`,
          `• 🚨 Жалобы: <b>${complaints}</b>`,
          `• ⚠️ Неточности: <b>${inaccuracies}</b>`,
          `• 🖼 Медиа форума: <b>${media}</b>`,
          `• 📰 Новости на проверке: <b>${pendingNews}</b>`,
        ].join("\n")
        : "✅ <b>В модерке чисто</b> — открытых жалоб, неточностей и новостей на проверке нет.";
      await sendTelegramHtml({ token: cfg.token, chatId, threadId, html, replyMarkup }, transport);
      return Response.json({ ok: true }, { headers: h });
    }
    const html = reports.length
      ? `📋 <b>Открытые обращения (${reports.length}):</b>\n\n${reports.slice(0, 8).map(summarizeReportLine).join("\n\n")}${reports.length > 8 ? `\n\n<i>И ещё ${reports.length - 8} в панели модерации…</i>` : ""}`
      : "✅ <b>В модерке чисто</b> — открытых жалоб и неточностей нет.";
    await sendTelegramHtml({ token: cfg.token, chatId, threadId, html, replyMarkup }, transport);
    return Response.json({ ok: true }, { headers: h });
  }

  return Response.json({ ok: true, ignored: true }, { headers: h });
}

export async function handleAdminTelegramTest(request, url, env, secret, siteOrigin, transport = null) {
  const origin = request.headers.get("origin");
  if (origin && origin !== siteOrigin && origin !== url.origin) return new Response(null, { status: 403, headers: securityHeaders() });
  const h = origin ? siteApiHeaders(origin) : securityHeaders();
  if (origin) h["Access-Control-Allow-Credentials"] = "true";
  if (request.method === "OPTIONS") return siteApiPreflight(h);
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...h, Allow: "POST, OPTIONS" } });

  let isAdmin = false;
  try {
    const cookieOk = Boolean(await getSessionExpiry(cookieToken(request, cookieName), secret));
    const bearerOk = Boolean(await linkedExpiry(bearerToken(request), secret, "news.", env));
    isAdmin = origin === siteOrigin ? bearerOk : (cookieOk || bearerOk);
  } catch {
    return Response.json({ error: "Проверка сессии временно недоступна." }, { status: 503, headers: h });
  }
  if (!isAdmin) return Response.json({ error: "Нет доступа." }, { status: 403, headers: h });

  const routesRes = await callRiders(env, "telegramRoutesGet").catch(() => null);
  const savedRoutes = routesRes?.ok ? (routesRes.payload?.routes || {}) : {};
  const notifier = createTelegramNotifier(env, transport, savedRoutes);
  const result = await notifier.sendTest();
  if (!result.ok) {
    return Response.json({ ok: false, error: result.error || "Не удалось отправить сообщение в Telegram." }, { status: result.skipped ? 503 : 502, headers: h });
  }
  return Response.json({ ok: true, sent: result.sent }, { headers: h });
}
