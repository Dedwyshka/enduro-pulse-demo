const MAX_MESSAGE_LEN = 3900;

export function escapeTgHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function truncateText(raw, maxLen = 600) {
  const clean = String(raw ?? "").trim().replace(/\r\n/g, "\n");
  if (!clean) return "";
  return clean.length > maxLen ? clean.slice(0, maxLen - 1).trimEnd() + "…" : clean;
}

export function formatMskDateTime(ts) {
  try {
    return new Date(Number(ts) || Date.now()).toLocaleString("ru-RU", {
      timeZone: "Europe/Moscow",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function classifyTelegramReason(text) {
  const t = String(text || "").toLowerCase();
  if (/мошен|развод|кидал|обман|фишинг/.test(t)) return "Мошенничество";
  if (/спам|реклам|гараж|куплю|продам|рассыл|бот/.test(t)) return "Спам";
  if (/оскорб|травл|мат|хам|груб/.test(t)) return "Оскорбление";
  if (/фейк|накрут|выдум|лож|недостовер/.test(t)) return "Фейк";
  if (/неактуал|устарел|закрыт|не работа/.test(t)) return "Неактуально";
  return "Нарушение правил";
}

const INACCURACY_SECTIONS = {
  rental: { section: "Прокаты МО", hashPrefix: "#/rentals/" },
  event: { section: "Прохваты и турниры", hashPrefix: "#/events/" },
  shop: { section: "Магазины", hashPrefix: "#/shops/item/" },
  news: { section: "Новости", hashPrefix: "#/news/" },
  forum: { section: "Форум", hashPrefix: "#/forum/" },
  site: { section: "Сайт и каталог", hashPrefix: "" },
};

function looksLikeEntityId(kind, id) {
  if (!id || kind === "site") return false;
  if (kind === "rental" || kind === "event") return /^[a-z0-9_-]{1,80}$/i.test(id) && !/^[а-яё]/i.test(id);
  if (kind === "shop" || kind === "news" || kind === "forum") return /^[a-z0-9_.:-]{2,80}$/i.test(id) && !/^[а-яё]/i.test(id);
  return false;
}

export function describeTelegramTarget(target, context) {
  const raw = String(target || "");
  const parts = raw.split(":");
  const prefix = parts[0] || "";
  const ctxKind = context?.kind || "";

  if (prefix === "inaccuracy" || ctxKind === "inaccuracy") {
    const sub = parts[1] || "site";
    const entityId = parts.slice(2).join(":");
    const meta = INACCURACY_SECTIONS[sub] || INACCURACY_SECTIONS.site;
    const openHash = meta.hashPrefix && looksLikeEntityId(sub, entityId) ? meta.hashPrefix + encodeURIComponent(entityId) : "";
    return { kind: "inaccuracy", typeLabel: "Неточность на сайте", section: meta.section, openHash };
  }
  if (prefix === "forum-media" || ctxKind === "forum_media") {
    const postId = prefix === "forum-media" ? parts.slice(1).join(":") : (context?.id || "");
    return { kind: "forum_media", typeLabel: "Медиа на проверку", section: "Форум", openHash: postId ? `#/forum/${encodeURIComponent(postId)}` : "" };
  }
  if (prefix === "review" || ["rentals", "products", "events"].includes(ctxKind)) {
    const sub = prefix === "review" ? parts[1] : ctxKind;
    const entityId = prefix === "review" ? parts[2] : (context?.target || "");
    if (sub === "rentals") return { kind: "report", typeLabel: "Жалоба на отзыв о прокате", section: "Прокаты МО", openHash: entityId ? `#/rentals/${encodeURIComponent(entityId)}` : "" };
    if (sub === "products") return { kind: "report", typeLabel: "Жалоба на отзыв о товаре", section: "Магазины", openHash: entityId ? `#/shops/item/${encodeURIComponent(entityId)}` : "" };
    if (sub === "events") return { kind: "report", typeLabel: "Жалоба на отзыв о событии", section: "Прохваты и турниры", openHash: entityId ? `#/events/${encodeURIComponent(entityId)}` : "" };
    return { kind: "report", typeLabel: "Жалоба на отзыв", section: "Отзывы", openHash: "" };
  }
  if (prefix === "comment" || ctxKind === "comment") {
    const newsId = prefix === "comment" ? parts[1] : (context?.target || "");
    return { kind: "report", typeLabel: "Жалоба на комментарий", section: "Новости", openHash: newsId ? `#/news/${encodeURIComponent(newsId)}` : "" };
  }
  if (prefix === "freply" || ctxKind === "reply") {
    const postId = prefix === "freply" ? parts[1] : (context?.target || "");
    return { kind: "report", typeLabel: "Жалоба на ответ в форуме", section: "Форум", openHash: postId ? `#/forum/${encodeURIComponent(postId)}` : "" };
  }
  if (prefix === "forum" || ctxKind === "post") {
    const postId = prefix === "forum" ? parts.slice(1).join(":") : (context?.id || "");
    return { kind: "report", typeLabel: "Жалоба на пост форума", section: "Форум", openHash: postId ? `#/forum/${encodeURIComponent(postId)}` : "" };
  }
  const direct = {
    rental: { typeLabel: "Жалоба на прокат", section: "Прокаты МО", hash: "#/rentals/" },
    rentals: { typeLabel: "Жалоба на прокат", section: "Прокаты МО", hash: "#/rentals/" },
    event: { typeLabel: "Жалоба на событие", section: "Прохваты и турниры", hash: "#/events/" },
    events: { typeLabel: "Жалоба на событие", section: "Прохваты и турниры", hash: "#/events/" },
    news: { typeLabel: "Жалоба на новость", section: "Новости", hash: "#/news/" },
    product: { typeLabel: "Жалоба на товар", section: "Магазины", hash: "#/shops/item/" },
    products: { typeLabel: "Жалоба на товар", section: "Магазины", hash: "#/shops/item/" },
  }[prefix];
  if (direct) {
    const entityId = parts.slice(1).join(":");
    return { kind: "report", typeLabel: direct.typeLabel, section: direct.section, openHash: entityId ? direct.hash + encodeURIComponent(entityId) : "" };
  }
  return { kind: "report", typeLabel: "Жалоба на материал", section: "Сайт", openHash: "" };
}

export function buildModerationButtons({ kind, rowid, hasContext, resolvedState, openHash, site }) {
  const rows = [];
  const validRow = Number.isInteger(rowid) && rowid > 0;
  if (validRow) {
    if (resolvedState === "hidden") {
      rows.push([
        { text: "♻️ Восстановить", callback_data: `m:r:${rowid}` },
        { text: "🗑 Удалить жалобу", callback_data: `m:x:${rowid}` },
      ]);
    } else if (!resolvedState) {
      if (kind === "inaccuracy") {
        rows.push([
          { text: "✅ Исправлено", callback_data: `m:f:${rowid}` },
          { text: "❌ Отклонить", callback_data: `m:d:${rowid}` },
        ]);
      } else if (kind === "forum_media") {
        rows.push([
          { text: "✅ Одобрить", callback_data: `m:a:${rowid}` },
          { text: "🚫 Скрыть пост", callback_data: `m:h:${rowid}` },
        ]);
      } else if (hasContext) {
        rows.push([
          { text: "🚫 Скрыть контент", callback_data: `m:h:${rowid}` },
          { text: "❌ Отклонить", callback_data: `m:d:${rowid}` },
        ]);
      } else {
        rows.push([
          { text: "✅ Закрыть", callback_data: `m:d:${rowid}` },
          { text: "🗑 Удалить", callback_data: `m:x:${rowid}` },
        ]);
      }
    }
  }
  const baseSite = String(site || "").replace(/\/+$/, "");
  if (baseSite) {
    const linkRow = [{ text: "🛠 Модерка", url: `${baseSite}/#/admin/reports` }];
    if (openHash) linkRow.push({ text: "🔗 Объект", url: `${baseSite}/${openHash}` });
    rows.push(linkRow);
  }
  return rows.length ? { inline_keyboard: rows } : undefined;
}

export function buildModerationNotification(event, site) {
  const desc = describeTelegramTarget(event.target, event.context);
  const kind = event.type || desc.kind;
  const time = formatMskDateTime(event.created);
  const lines = [];

  if (kind === "inaccuracy") {
    const title = truncateText(event.title || event.context?.title || "Без названия", 140);
    const details = truncateText(event.details || event.context?.text || event.text || "Описание не указано", 900);
    const contact = truncateText(event.contact || event.context?.contact || "", 90);
    const reporter = truncateText(event.author || "Гость", 80);

    lines.push(`⚠️ <b>Неточность на сайте</b> · ${escapeTgHtml(desc.section)}`);
    lines.push("");
    lines.push(`<b>Объект:</b> ${escapeTgHtml(title)}`);
    lines.push(`<b>Что неточно:</b>\n<blockquote>${escapeTgHtml(details)}</blockquote>`);
    lines.push(`<b>Отправитель:</b> ${escapeTgHtml(reporter)}`);
    if (contact) lines.push(`<b>Контакт:</b> ${escapeTgHtml(contact)}`);
    if (time) lines.push(`<b>Время:</b> ${escapeTgHtml(time)} МСК`);
  } else if (kind === "forum_media") {
    const author = truncateText(event.author || event.context?.author || "Участник клуба", 80);
    const postText = truncateText(event.text || event.context?.text || "", 700);
    const atts = Array.isArray(event.attachments) ? event.attachments : (Array.isArray(event.context?.attachments) ? event.context.attachments : []);
    const images = atts.filter((a) => a?.type === "image").length;
    const videos = atts.filter((a) => a?.type === "video").length;
    const summaryParts = [];
    if (images) summaryParts.push(`фото: ${images}`);
    if (videos) summaryParts.push(`видео: ${videos}`);
    const attSummary = summaryParts.length ? `${atts.length} (${summaryParts.join(", ")})` : String(atts.length || 1);

    lines.push(`🖼 <b>Медиа на проверку</b> · ${escapeTgHtml(desc.section)}`);
    lines.push("");
    lines.push(`<b>Автор поста:</b> ${escapeTgHtml(author)}`);
    lines.push(`<b>Вложений:</b> ${escapeTgHtml(attSummary)}`);
    if (postText) lines.push(`<b>Текст поста:</b>\n<blockquote>${escapeTgHtml(postText)}</blockquote>`);
    if (time) lines.push(`<b>Время:</b> ${escapeTgHtml(time)} МСК`);
  } else {
    const complaint = truncateText(event.text || "Причина не указана", 700);
    const reason = classifyTelegramReason(complaint);
    const reporter = truncateText(event.author || "Участник клуба", 80);
    const targetAuthor = truncateText(event.context?.author || "", 80);
    const targetQuote = truncateText(event.context?.text || "", 700);

    lines.push(`🚨 <b>Новая жалоба</b> · ${escapeTgHtml(reason)}`);
    lines.push(`<b>Категория:</b> ${escapeTgHtml(desc.typeLabel)} (${escapeTgHtml(desc.section)})`);
    lines.push("");
    lines.push(`<b>Описание жалобы</b> (${escapeTgHtml(reporter)}):\n<blockquote>${escapeTgHtml(complaint)}</blockquote>`);
    if (targetQuote || targetAuthor) {
      const authorPart = targetAuthor ? ` (${escapeTgHtml(targetAuthor)})` : "";
      lines.push(`<b>Объект жалобы</b>${authorPart}:\n<blockquote>${escapeTgHtml(targetQuote || "Без текста")}</blockquote>`);
    }
    if (time) lines.push(`<b>Время:</b> ${escapeTgHtml(time)} МСК`);
  }

  if (event.resolvedBanner) {
    lines.push("");
    lines.push(event.resolvedBanner);
  }

  let html = lines.join("\n");
  if (html.length > MAX_MESSAGE_LEN) html = html.slice(0, MAX_MESSAGE_LEN - 1) + "…";

  const replyMarkup = buildModerationButtons({
    kind,
    rowid: event.rowid,
    hasContext: Boolean(event.context?.id),
    resolvedState: event.resolvedState || null,
    openHash: desc.openHash,
    site,
  });
  return { html, replyMarkup, desc };
}

export function buildDecisionLogHtml(actionResult) {
  const desc = describeTelegramTarget(actionResult.target, actionResult.context);
  const time = formatMskDateTime(actionResult.resolvedAt);
  const subject = desc.kind === "inaccuracy"
    ? truncateText(actionResult.body?.title || actionResult.context?.title || "Объект на сайте", 100)
    : truncateText(actionResult.context?.text || actionResult.body?.text || desc.typeLabel, 120);
  return [
    `📋 <b>${escapeTgHtml(actionResult.statusLabel)}</b> · ${escapeTgHtml(desc.typeLabel)} (${escapeTgHtml(desc.section)})`,
    `<b>Объект:</b> ${escapeTgHtml(subject)}`,
    `<b>Модератор:</b> ${escapeTgHtml(actionResult.actor || "Админ")} · ${escapeTgHtml(time)} МСК`,
  ].join("\n");
}
