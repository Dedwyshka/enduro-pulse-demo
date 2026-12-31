import { resolveDeployment } from "./http.mjs";
import {
  buildDecisionLogHtml,
  buildModerationButtons,
  buildModerationNotification,
  classifyTelegramReason,
  describeTelegramTarget,
  escapeTgHtml,
  formatMskDateTime,
} from "./telegram-format.mjs";

export {
  buildDecisionLogHtml,
  buildModerationButtons,
  buildModerationNotification,
  classifyTelegramReason,
  describeTelegramTarget,
  escapeTgHtml,
  formatMskDateTime,
};

const TELEGRAM_API_BASE = "https://api.telegram.org";

export function parseAdminChatIds(raw) {
  return String(raw || "")
    .split(/[,\s;]+/)
    .map((x) => x.trim())
    .filter((x) => /^-?\d{5,20}$/.test(x));
}

function parsePositiveInt(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function telegramBotConfig(env, savedRoutes = {}) {
  const token = typeof env?.TELEGRAM_BOT_TOKEN === "string" ? env.TELEGRAM_BOT_TOKEN.trim() : "";
  const envChats = parseAdminChatIds(env?.TELEGRAM_ADMIN_CHAT_ID);
  const routeChat = parseAdminChatIds(savedRoutes?.chat_id)[0] || "";
  const chatIds = routeChat ? [routeChat, ...envChats.filter((c) => c !== routeChat)] : envChats;
  const adminUserIds = parseAdminChatIds(env?.TELEGRAM_ADMIN_USER_ID);
  const fallbackThread = parsePositiveInt(env?.TELEGRAM_ADMIN_THREAD_ID);
  const topics = {
    report: parsePositiveInt(savedRoutes?.topic_reports ?? env?.TELEGRAM_TOPIC_REPORTS) || fallbackThread,
    inaccuracy: parsePositiveInt(savedRoutes?.topic_inaccuracy ?? env?.TELEGRAM_TOPIC_INACCURACY) || fallbackThread,
    forum_media: parsePositiveInt(savedRoutes?.topic_media ?? env?.TELEGRAM_TOPIC_MEDIA) || fallbackThread,
    log: parsePositiveInt(savedRoutes?.topic_log ?? env?.TELEGRAM_TOPIC_LOG) || fallbackThread,
    news: parsePositiveInt(savedRoutes?.topic_news ?? env?.TELEGRAM_TOPIC_NEWS) || fallbackThread,
  };
  return {
    enabled: Boolean(token && chatIds.length),
    token,
    primaryChatId: routeChat || envChats[0] || "",
    chatIds,
    adminUserIds,
    topics,
    site: resolveDeployment(env).site,
  };
}

export async function telegramApiCall(token, method, payload, transport = null) {
  const doFetch = transport || globalThis.fetch;
  const response = await doFetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  let body = null;
  try { body = await response.json(); } catch {}
  if (!response.ok || body?.ok === false) {
    const code = body?.error_code || response.status;
    const desc = body?.description || "Telegram API error";
    return { ok: false, status: response.status, error: `HTTP ${code}: ${desc}` };
  }
  return { ok: true, result: body?.result ?? null };
}

export async function sendTelegramHtml({ token, chatId, threadId, html, replyMarkup, linkPreviewOptions }, transport = null) {
  const payload = { chat_id: chatId, text: html, parse_mode: "HTML" };
  if (linkPreviewOptions) payload.link_preview_options = linkPreviewOptions;
  else payload.disable_web_page_preview = true;
  if (threadId) payload.message_thread_id = threadId;
  if (replyMarkup) payload.reply_markup = replyMarkup;
  const res = await telegramApiCall(token, "sendMessage", payload, transport);
  return res.ok ? { ok: true, messageId: res.result?.message_id ?? null } : res;
}

export async function editTelegramHtml({ token, chatId, messageId, html, replyMarkup, linkPreviewOptions }, transport = null) {
  const payload = { chat_id: chatId, message_id: messageId, text: html, parse_mode: "HTML" };
  if (linkPreviewOptions) payload.link_preview_options = linkPreviewOptions;
  else payload.disable_web_page_preview = true;
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return telegramApiCall(token, "editMessageText", payload, transport);
}

export async function answerCallbackQuery({ token, callbackQueryId, text, showAlert = false }, transport = null) {
  return telegramApiCall(token, "answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text: String(text || "").slice(0, 190),
    show_alert: Boolean(showAlert),
  }, transport);
}

export async function createForumTopic({ token, chatId, name, iconColor }, transport = null) {
  const payload = { chat_id: chatId, name: String(name || "").slice(0, 128) };
  if (iconColor) payload.icon_color = iconColor;
  return telegramApiCall(token, "createForumTopic", payload, transport);
}

export function createTelegramNotifier(env, transport = null, savedRoutes = {}) {
  const cfg = telegramBotConfig(env, savedRoutes);
  return {
    enabled: cfg.enabled,
    config: cfg,
    async notify(event) {
      if (!cfg.enabled) return { skipped: true };
      const { html, replyMarkup, desc } = buildModerationNotification(event, cfg.site);
      const topicKind = event.type || desc.kind;
      const threadId = cfg.topics[topicKind] || cfg.topics.report || null;
      const targetChat = cfg.primaryChatId;
      const recipients = threadId && targetChat ? [{ chatId: targetChat, threadId }] : cfg.chatIds.map((chatId) => ({ chatId, threadId: null }));
      const results = await Promise.all(
        recipients.map(({ chatId, threadId: tid }) =>
          sendTelegramHtml({ token: cfg.token, chatId, threadId: tid, html, replyMarkup }, transport)
            .catch((err) => ({ ok: false, error: err?.message || "Network error" })),
        ),
      );
      return { skipped: false, ok: results.every((r) => r.ok), sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
    },
    async sendTest() {
      if (!cfg.enabled) return { skipped: true, ok: false, error: "Бот не настроен (нет TELEGRAM_BOT_TOKEN или TELEGRAM_ADMIN_CHAT_ID)." };
      const time = formatMskDateTime(Date.now());
      const html = [
        "✅ <b>Enduro Pulse · Модерка подключена</b>",
        "",
        "Тестовое уведомление дошло успешно. Сюда будут прилетать жалобы, неточности и медиа с форума.",
        time ? `\n<b>Время:</b> ${escapeTgHtml(time)} МСК` : "",
      ].join("\n");
      const replyMarkup = cfg.site ? { inline_keyboard: [[{ text: "🛠 Открыть модерку", url: `${cfg.site.replace(/\/+$/, "")}/#/admin/reports` }]] } : undefined;
      const targetChat = cfg.primaryChatId;
      const threadId = cfg.topics.log || cfg.topics.report || null;
      const res = await sendTelegramHtml({ token: cfg.token, chatId: targetChat, threadId, html, replyMarkup }, transport)
        .catch((err) => ({ ok: false, error: err?.message || "Network error" }));
      return { skipped: false, ok: res.ok, sent: res.ok ? 1 : 0, failed: res.ok ? 0 : 1, error: res.error };
    },
  };
}
