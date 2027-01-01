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
  createForumTopic,
  editTelegramHtml,
  sendTelegramHtml,
  telegramBotConfig,
} from "./telegram-notify.mjs";
import {
  NEWS_TOPIC_SPEC,
  buildNewsDecisionLogHtml,
  buildNewsModerationMessage,
  syncAutoPublishedToTelegram,
} from "./telegram-news.mjs";

const MAX_TG_PER_INGEST = 12;

async function callRiders(env, action, data = {}, moderator = true) {
  if (!env?.RIDERS) return null;
  const response = await env.RIDERS.getByName("community").fetch("https://riders/", {
    method: "POST",
    body: JSON.stringify({ moderator, action, data }),
  });
  const payload = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, payload };
}

async function loadTelegramState(env) {
  const routesRes = await callRiders(env, "telegramRoutesGet", {}, true).catch(() => null);
  const savedRoutes = routesRes?.ok ? (routesRes.payload?.routes || {}) : {};
  return { savedRoutes, cfg: telegramBotConfig(env, savedRoutes) };
}

async function ensureNewsTopic(env, savedRoutes, cfg, transport = null) {
  if (!cfg?.enabled || !cfg.primaryChatId) return null;
  if (cfg.topics.news) return cfg.topics.news;
  const createRes = await createForumTopic({
    token: cfg.token,
    chatId: cfg.primaryChatId,
    name: NEWS_TOPIC_SPEC.name,
    iconColor: NEWS_TOPIC_SPEC.color,
  }, transport).catch(() => null);
  const topicId = Number(createRes?.result?.message_thread_id);
  if (!createRes?.ok || !Number.isInteger(topicId) || topicId <= 0) return null;
  const nextRoutes = { ...savedRoutes, chat_id: savedRoutes.chat_id || cfg.primaryChatId, topic_news: String(topicId) };
  await callRiders(env, "telegramRoutesSet", { routes: nextRoutes }, true).catch(() => {});
  await sendTelegramHtml({
    token: cfg.token,
    chatId: cfg.primaryChatId,
    threadId: topicId,
    html: NEWS_TOPIC_SPEC.intro,
  }, transport).catch(() => {});
  return topicId;
}

async function authorizeAdminApi(request, url, env, secret, siteOrigin, allowedMethod) {
  const origin = request.headers.get("origin");
  if (origin && origin !== siteOrigin && origin !== url.origin) {
    return { response: new Response(null, { status: 403, headers: securityHeaders() }) };
  }
  const h = origin ? siteApiHeaders(origin) : securityHeaders();
  if (origin) h["Access-Control-Allow-Credentials"] = "true";
  if (request.method === "OPTIONS") return { response: siteApiPreflight(h) };
  if (request.method !== allowedMethod) {
    return { response: new Response(null, { status: 405, headers: { ...h, Allow: `${allowedMethod}, OPTIONS` } }) };
  }
  let isAdmin = false;
  try {
    const cookieOk = Boolean(await getSessionExpiry(cookieToken(request, cookieName), secret));
    const bearerOk = Boolean(await linkedExpiry(bearerToken(request), secret, "news.", env));
    isAdmin = origin === siteOrigin ? bearerOk : (cookieOk || bearerOk);
  } catch {
    return { response: Response.json({ ok: false, error: "Проверка сессии временно недоступна." }, { status: 503, headers: h }) };
  }
  if (!isAdmin) {
    return { response: Response.json({ ok: false, error: "Нет доступа." }, { status: 403, headers: h }) };
  }
  return { headers: h };
}

export async function handlePublicApprovedNews(request, url, env, siteOrigin, transport = null) {
  const origin = request.headers.get("origin");
  if (origin && origin !== siteOrigin && origin !== url.origin) {
    return new Response(null, { status: 403, headers: securityHeaders() });
  }
  const h = origin ? siteApiHeaders(origin) : securityHeaders();
  if (request.method === "OPTIONS") return siteApiPreflight(h);
  if (request.method !== "GET") {
    return new Response(null, { status: 405, headers: { ...h, Allow: "GET, OPTIONS" } });
  }
  const cacheHeaders = { ...h, "Cache-Control": "public, max-age=30" };
  const res = await callRiders(env, "newsQueuePublic", {}, false).catch(() => null);
  if (!res || !res.ok) {
    return Response.json(
      { approved: [], rejectedIds: [], pendingIds: [], updatedAt: Date.now() },
      { status: env?.RIDERS ? 503 : 200, headers: h },
    );
  }
  const { approved = [], rejectedIds = [], pendingIds = [], autoPublished = [], updatedAt = Date.now() } = res.payload || {};
  if (Array.isArray(autoPublished) && autoPublished.length) {
    try {
      const { cfg } = await loadTelegramState(env);
      await syncAutoPublishedToTelegram(autoPublished, env, cfg, transport);
    } catch {}
  }
  return Response.json({ approved, rejectedIds, pendingIds, updatedAt }, { headers: cacheHeaders });
}

export async function handleNewsQueueIngest(request, env, transport = null) {
  const h = securityHeaders({ "Content-Type": "application/json; charset=utf-8" });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { ...h, Allow: "POST" } });
  const expectedSecret = typeof env?.NEWS_INGEST_SECRET === "string" ? env.NEWS_INGEST_SECRET.trim() : "";
  if (!expectedSecret) {
    return Response.json({ ok: false, error: "Секрет загрузки новостей не настроен." }, { status: 503, headers: h });
  }
  if (!timingSafeEqual(bearerToken(request), expectedSecret)) {
    return Response.json({ ok: false, error: "Нет доступа." }, { status: 403, headers: h });
  }
  const rawBody = await readRequestText(request, 1024 * 1024);
  if (rawBody === null) return Response.json({ ok: false, error: "Слишком большой запрос." }, { status: 413, headers: h });
  let body;
  try { body = rawBody ? JSON.parse(rawBody) : {}; } catch {
    return Response.json({ ok: false, error: "Некорректный JSON." }, { status: 400, headers: h });
  }
  const res = await callRiders(env, "newsQueueIngest", {
    items: Array.isArray(body?.items) ? body.items : [],
    seedApprovedIds: Array.isArray(body?.seedApprovedIds) ? body.seedApprovedIds : [],
    ...(body?.autoPublishMs != null ? { autoPublishMs: body.autoPublishMs } : {}),
  }, true).catch(() => null);
  if (!res || !res.ok) {
    return Response.json({ ok: false, error: res?.payload?.error || "Очередь новостей недоступна." }, { status: res?.status || 503, headers: h });
  }

  const { inserted = [], unsentPending = [], autoPublished = [], approved = [], rejectedIds = [], pendingIds = [] } = res.payload || {};
  let sentToTelegram = 0;
  let topicCreated = false;
  try {
    const { savedRoutes, cfg } = await loadTelegramState(env);
    if (autoPublished.length) {
      await syncAutoPublishedToTelegram(autoPublished, env, cfg, transport).catch(() => {});
    }
    if (cfg.enabled && cfg.primaryChatId) {
      const hadTopic = Boolean(cfg.topics.news);
      const topicId = await ensureNewsTopic(env, savedRoutes, cfg, transport);
      topicCreated = !hadTopic && Boolean(topicId);
      const queueToSend = (Array.isArray(unsentPending) && unsentPending.length ? unsentPending : inserted).slice(0, MAX_TG_PER_INGEST);
      for (const item of queueToSend) {
        const msg = buildNewsModerationMessage(item, cfg.site);
        const tgRes = await sendTelegramHtml({
          token: cfg.token,
          chatId: cfg.primaryChatId,
          threadId: topicId || null,
          html: msg.html,
          replyMarkup: msg.replyMarkup,
          linkPreviewOptions: msg.linkPreviewOptions,
        }, transport).catch(() => ({ ok: false }));
        if (tgRes?.ok && tgRes.messageId) {
          await callRiders(env, "newsQueueSetTg", {
            id: item.id,
            chatId: cfg.primaryChatId,
            messageId: tgRes.messageId,
          }, true).catch(() => {});
          sentToTelegram += 1;
        }
      }
    }
  } catch {}

  return Response.json({
    ok: true,
    insertedCount: inserted.length,
    sentToTelegram,
    topicCreated,
    approved,
    rejectedIds,
    pendingIds,
  }, { headers: h });
}

export async function handleAdminNewsQueueList(request, url, env, secret, siteOrigin, transport = null) {
  const auth = await authorizeAdminApi(request, url, env, secret, siteOrigin, "GET");
  if (auth.response) return auth.response;
  const h = auth.headers;

  const res = await callRiders(env, "newsQueueList", {}, true).catch(() => null);
  if (!res || !res.ok) {
    return Response.json({ ok: false, error: res?.payload?.error || "Не удалось загрузить очередь новостей." }, { status: res?.status || 503, headers: h });
  }
  const { items = [], counts = { pending: 0, approved: 0, rejected: 0 }, autoPublished = [] } = res.payload || {};
  const { cfg } = await loadTelegramState(env);
  if (autoPublished.length) {
    await syncAutoPublishedToTelegram(autoPublished, env, cfg, transport).catch(() => {});
  }
  return Response.json({
    ok: true,
    items,
    counts,
    telegramTopicReady: Boolean(cfg.topics.news && cfg.primaryChatId),
  }, { headers: h });
}

export async function handleAdminNewsQueueAction(request, url, env, secret, siteOrigin, transport = null) {
  const auth = await authorizeAdminApi(request, url, env, secret, siteOrigin, "POST");
  if (auth.response) return auth.response;
  const h = auth.headers;

  const rawBody = await readRequestText(request, 64 * 1024);
  if (rawBody === null) return Response.json({ ok: false, error: "Слишком большой запрос." }, { status: 413, headers: h });
  let body;
  try { body = rawBody ? JSON.parse(rawBody) : {}; } catch {
    return Response.json({ ok: false, error: "Некорректный JSON." }, { status: 400, headers: h });
  }
  const action = typeof body?.action === "string" ? body.action.trim() : "";
  if (!["approve", "reject", "save"].includes(action)) {
    return Response.json({ ok: false, error: "Некорректное действие." }, { status: 400, headers: h });
  }
  const actor = env?.ADMIN_USERNAME || "Админ";
  const res = await callRiders(env, "newsQueueDecide", {
    id: body?.id,
    decision: action,
    actor,
    patch: body?.patch,
  }, true).catch(() => null);
  if (!res || !res.ok || !res.payload?.item) {
    return Response.json({ ok: false, error: res?.payload?.error || "Не удалось обновить новость." }, { status: res?.status || 503, headers: h });
  }

  const item = res.payload.item;
  let telegramUpdated = false;
  try {
    const { cfg } = await loadTelegramState(env);
    if (cfg.token && item.tgChatId && item.tgMessageId) {
      const msg = buildNewsModerationMessage(item, cfg.site);
      const editRes = await editTelegramHtml({
        token: cfg.token,
        chatId: item.tgChatId,
        messageId: item.tgMessageId,
        html: msg.html,
        replyMarkup: msg.replyMarkup,
        linkPreviewOptions: msg.linkPreviewOptions,
      }, transport).catch(() => ({ ok: false }));
      telegramUpdated = Boolean(editRes?.ok);
    }
    if ((action === "approve" || action === "reject") && cfg.token && cfg.topics.log && cfg.primaryChatId) {
      await sendTelegramHtml({
        token: cfg.token,
        chatId: cfg.primaryChatId,
        threadId: cfg.topics.log,
        html: buildNewsDecisionLogHtml(item, { action, actor }),
      }, transport).catch(() => {});
    }
  } catch {}

  return Response.json({ ok: true, item, telegramUpdated }, { headers: h });
}

export async function handleAdminNewsQueueInitTopic(request, url, env, secret, siteOrigin, transport = null) {
  const auth = await authorizeAdminApi(request, url, env, secret, siteOrigin, "POST");
  if (auth.response) return auth.response;
  const h = auth.headers;

  const { savedRoutes, cfg } = await loadTelegramState(env);
  if (!cfg.token || !cfg.primaryChatId) {
    return Response.json({ ok: false, error: "Telegram-бот или группа модерации не настроены." }, { status: 503, headers: h });
  }
  if (savedRoutes.topic_news) {
    return Response.json({ ok: true, topicId: Number(savedRoutes.topic_news), created: false }, { headers: h });
  }
  const createRes = await createForumTopic({
    token: cfg.token,
    chatId: cfg.primaryChatId,
    name: NEWS_TOPIC_SPEC.name,
    iconColor: NEWS_TOPIC_SPEC.color,
  }, transport).catch((err) => ({ ok: false, error: err?.message || "Network error" }));
  if (!createRes?.ok || !createRes.result?.message_thread_id) {
    return Response.json({ ok: false, error: createRes?.error || "Не удалось создать тему в Telegram." }, { status: 502, headers: h });
  }
  const topicId = Number(createRes.result.message_thread_id);
  const nextRoutes = { ...savedRoutes, chat_id: savedRoutes.chat_id || cfg.primaryChatId, topic_news: String(topicId) };
  await callRiders(env, "telegramRoutesSet", { routes: nextRoutes }, true);
  await sendTelegramHtml({
    token: cfg.token,
    chatId: cfg.primaryChatId,
    threadId: topicId,
    html: NEWS_TOPIC_SPEC.intro,
  }, transport).catch(() => {});
  return Response.json({ ok: true, topicId, created: true }, { headers: h });
}
