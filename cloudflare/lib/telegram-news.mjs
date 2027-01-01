import {
  answerCallbackQuery,
  createForumTopic,
  editTelegramHtml,
  escapeTgHtml,
  formatMskDateTime,
  sendTelegramHtml,
} from "./telegram-notify.mjs";
import { NEWS_CATEGORY_LABELS } from "./riders-news-queue.mjs";

export const NEWS_TOPIC_SPEC = {
  key: "topic_news",
  name: "📰 Новости на проверку",
  color: 13338331,
  intro: "📰 <b>Подгруппа «Новости на проверку»</b>\nСюда прилетают свежие новости на одобрение. Если не отклонить за 1 час — новость автоматически публикуется на сайте.",
};

function truncateText(raw, maxLen = 350) {
  const text = String(raw ?? "").trim().replace(/\r\n/g, "\n");
  if (!text) return "";
  return text.length > maxLen ? text.slice(0, maxLen - 1).trimEnd() + "…" : text;
}

function escapeHref(url) {
  return escapeTgHtml(url).replaceAll('"', "&quot;");
}

function formatMskTime(ts) {
  try {
    return new Date(Number(ts) || Date.now()).toLocaleTimeString("ru-RU", {
      timeZone: "Europe/Moscow",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function resolveHttpsPreviewImage(payload, site) {
  const candidates = [payload?.image, payload?.imageUrl];
  for (const raw of candidates) {
    const val = typeof raw === "string" ? raw.trim() : "";
    if (!val) continue;
    if (val.startsWith("https://")) return val;
  }
  const rel = typeof payload?.image === "string" ? payload.image.trim() : "";
  const base = String(site || "").replace(/\/+$/, "");
  if (rel.startsWith("./") && base.startsWith("https://")) {
    return `${base}/${rel.slice(2)}`;
  }
  return "";
}

export function buildNewsModerationMessage(item, site) {
  const payload = item?.payload && typeof item.payload === "object" ? item.payload : (item || {});
  const id = String(item?.id || payload.id || "").trim();
  const status = item?.status || "pending";
  const title = truncateText(payload.title || "Без заголовка", 220);
  const categoryLabel = String(payload.categoryLabel || NEWS_CATEGORY_LABELS[payload.category] || "Новости").trim();
  const regionBadge = payload.region === "РФ" ? "🇷🇺 РФ" : "🌍 Мир";
  const source = truncateText(payload.source || "", 80);
  const summary = truncateText(payload.summary || "", 350);
  const sourceUrl = typeof payload.sourceUrl === "string" && /^https?:\/\//i.test(payload.sourceUrl.trim())
    ? payload.sourceUrl.trim()
    : "";
  const baseSite = String(site || "").replace(/\/+$/, "");
  const editUrl = baseSite && id ? `${baseSite}/#/admin/news?queue=${encodeURIComponent(id)}` : "";

  const metaParts = [escapeTgHtml(categoryLabel), regionBadge];
  if (source) metaParts.push(escapeTgHtml(source));

  const lines = [
    `<b>${escapeTgHtml(title)}</b>`,
    metaParts.join(" · "),
  ];
  if (summary) {
    lines.push("");
    lines.push(escapeTgHtml(summary));
  }
  if (sourceUrl) {
    lines.push("");
    lines.push(`🔗 <a href="${escapeHref(sourceUrl)}">Источник</a>`);
  }

  const rows = [];
  if (status === "approved") {
    const time = formatMskDateTime(item?.resolvedAt ?? item?.resolved_at ?? Date.now());
    const resolvedBy = item?.resolvedBy ?? item?.resolved_by ?? "";
    const isAuto = String(resolvedBy || "").startsWith("auto:");
    const autoHours = resolvedBy === "auto:3h" ? "3 ч" : "1 ч";
    const banner = isAuto
      ? `⏰ <b>Автоопубликовано (${autoHours} без отклонения)</b> · ${escapeTgHtml(time)} МСК`
      : `✅ <b>Опубликовано</b> · ${escapeTgHtml(resolvedBy || "Админ")} · ${escapeTgHtml(time)} МСК`;
    lines.push("", banner);
    const row = [{ text: "↩️ Снять с публикации", callback_data: `n:r:${id}` }];
    if (editUrl) row.push({ text: "✏️ В админке", url: editUrl });
    rows.push(row);
  } else if (status === "rejected") {
    const time = formatMskDateTime(item?.resolvedAt ?? item?.resolved_at ?? Date.now());
    const resolvedBy = item?.resolvedBy ?? item?.resolved_by ?? "Админ";
    lines.push("", `❌ <b>Отклонено</b> · ${escapeTgHtml(resolvedBy)} · ${escapeTgHtml(time)} МСК`);
    const row = [{ text: "↩️ Вернуть и опубликовать", callback_data: `n:a:${id}` }];
    if (editUrl) row.push({ text: "✏️ В админке", url: editUrl });
    rows.push(row);
  } else {
    const autoTime = formatMskTime(item?.autoPublishAt);
    const timeHint = autoTime ? ` (в ${escapeTgHtml(autoTime)} МСК)` : "";
    lines.push("", `⏰ Автопубликация через 1 ч${timeHint}, если не отклонить`);
    rows.push([
      { text: "✅ Опубликовать", callback_data: `n:a:${id}` },
      { text: "❌ Отклонить", callback_data: `n:r:${id}` },
    ]);
    if (editUrl) {
      rows.push([{ text: "✏️ Править в админке", url: editUrl }]);
    }
  }

  let html = lines.join("\n");
  if (html.length > 3900) html = html.slice(0, 3899) + "…";

  const previewUrl = resolveHttpsPreviewImage(payload, site);
  const linkPreviewOptions = previewUrl
    ? { is_disabled: false, url: previewUrl, prefer_large_media: true, show_above_text: true }
    : undefined;

  return {
    html,
    replyMarkup: rows.length ? { inline_keyboard: rows } : undefined,
    linkPreviewOptions,
  };
}

export function buildNewsDecisionLogHtml(item, { action, actor } = {}) {
  const payload = item?.payload && typeof item.payload === "object" ? item.payload : {};
  const title = truncateText(payload.title || "Без заголовка", 140);
  const resolvedBy = actor || item?.resolvedBy || item?.resolved_by || "Админ";
  const time = formatMskDateTime(item?.resolvedAt ?? item?.resolved_at ?? Date.now());
  if (String(resolvedBy || "").startsWith("auto:")) {
    const autoHours = resolvedBy === "auto:3h" ? "3 ч" : "1 ч";
    return [
      `⏰ <b>Автоопубликовано (${autoHours})</b> · Новости`,
      `<b>Новость:</b> ${escapeTgHtml(title)}`,
      `<b>Время:</b> ${escapeTgHtml(time)} МСК`,
    ].join("\n");
  }
  const verb = (action === "reject" || item?.status === "rejected") ? "❌ <b>Новость отклонена</b>" : "✅ <b>Новость опубликована</b>";
  return [
    `${verb} · Новости`,
    `<b>Новость:</b> ${escapeTgHtml(title)}`,
    `<b>Модератор:</b> ${escapeTgHtml(resolvedBy)} · ${escapeTgHtml(time)} МСК`,
  ].join("\n");
}

export async function syncAutoPublishedToTelegram(autoPublished, env, cfg, transport = null) {
  if (!Array.isArray(autoPublished) || !autoPublished.length || !cfg?.token) {
    return { updated: 0 };
  }
  let updated = 0;
  for (const item of autoPublished) {
    const chatId = item?.tgChatId ?? item?.tg_chat_id;
    const messageId = item?.tgMessageId ?? item?.tg_message_id;
    if (chatId && messageId) {
      const msg = buildNewsModerationMessage(item, cfg.site);
      const res = await editTelegramHtml({
        token: cfg.token,
        chatId,
        messageId,
        html: msg.html,
        replyMarkup: msg.replyMarkup,
        linkPreviewOptions: msg.linkPreviewOptions,
      }, transport).catch(() => ({ ok: false }));
      if (res?.ok) updated += 1;
    }
    if (cfg.topics?.log && cfg.primaryChatId) {
      await sendTelegramHtml({
        token: cfg.token,
        chatId: cfg.primaryChatId,
        threadId: cfg.topics.log,
        html: buildNewsDecisionLogHtml(item),
      }, transport).catch(() => {});
    }
  }
  return { updated };
}

export async function handleNewsCallback({ cb, match, actor, callRiders, cfg, transport }) {
  const chatId = cb?.message?.chat?.id != null ? String(cb.message.chat.id) : "";
  const messageId = cb?.message?.message_id;
  const decision = match[1] === "a" ? "approve" : "reject";
  const res = await callRiders("newsQueueDecide", { id: match[2], decision, actor });
  if (!res || !res.ok || !res.payload?.item) {
    const errText = res?.payload?.error || "Не удалось обновить новость";
    await answerCallbackQuery({ token: cfg.token, callbackQueryId: cb.id, text: errText, showAlert: true }, transport);
    return { ok: false };
  }
  const item = res.payload.item;
  const statusLabel = decision === "approve" ? "Опубликовано" : "Отклонено";
  await answerCallbackQuery({ token: cfg.token, callbackQueryId: cb.id, text: `✅ ${statusLabel}` }, transport);
  if (chatId && messageId) {
    const rebuilt = buildNewsModerationMessage(item, cfg.site);
    await editTelegramHtml({
      token: cfg.token,
      chatId,
      messageId,
      html: rebuilt.html,
      replyMarkup: rebuilt.replyMarkup,
      linkPreviewOptions: rebuilt.linkPreviewOptions,
    }, transport);
  }
  if (cfg.topics.log && cfg.primaryChatId) {
    await sendTelegramHtml({
      token: cfg.token,
      chatId: cfg.primaryChatId,
      threadId: cfg.topics.log,
      html: buildNewsDecisionLogHtml(item, { action: decision, actor }),
    }, transport);
  }
  return { ok: true };
}

export async function handleAddNewsTopic({ msg, callRiders, cfg, savedRoutes, transport }) {
  const chatId = String(msg.chat.id);
  const threadId = msg.message_thread_id || null;
  if (!msg.chat?.is_forum) {
    await sendTelegramHtml({
      token: cfg.token,
      chatId,
      threadId,
      html: "⚠️ Включи в настройках этой группы режим <b>«Темы» (Topics)</b> и выдай боту право <b>«Управление темами»</b>, затем повтори /add_news_topic.",
    }, transport);
    return;
  }
  const sameChat = !savedRoutes?.chat_id || savedRoutes.chat_id === chatId;
  if (sameChat && savedRoutes?.topic_news) {
    await sendTelegramHtml({
      token: cfg.token,
      chatId,
      threadId,
      html: `ℹ️ Подгруппа «${escapeTgHtml(NEWS_TOPIC_SPEC.name)}» уже привязана (ID: <code>${escapeTgHtml(savedRoutes.topic_news)}</code>).`,
    }, transport);
    return;
  }
  const res = await createForumTopic({ token: cfg.token, chatId, name: NEWS_TOPIC_SPEC.name, iconColor: NEWS_TOPIC_SPEC.color }, transport);
  if (!res.ok || !res.result?.message_thread_id) {
    await sendTelegramHtml({
      token: cfg.token,
      chatId,
      threadId,
      html: `❌ Не смог создать подгруппу «${escapeTgHtml(NEWS_TOPIC_SPEC.name)}».\n<i>${escapeTgHtml(res.error || "")}</i>`,
    }, transport);
    return;
  }
  const tid = res.result.message_thread_id;
  const nextRoutes = { ...savedRoutes, chat_id: savedRoutes?.chat_id || chatId, topic_news: String(tid) };
  await callRiders("telegramRoutesSet", { routes: nextRoutes });
  await sendTelegramHtml({ token: cfg.token, chatId, threadId: tid, html: NEWS_TOPIC_SPEC.intro }, transport);
  await sendTelegramHtml({
    token: cfg.token,
    chatId,
    threadId,
    html: `✅ Подгруппа «${escapeTgHtml(NEWS_TOPIC_SPEC.name)}» создана и привязана (ID: <code>${tid}</code>).`,
  }, transport);
}
