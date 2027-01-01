import { clean, fail } from "./http.mjs";
import { isNewsId } from "./riders-schema.mjs";

export const AUTO_PUBLISH_MS = 3 * 60 * 60 * 1000;
const MAX_AUTO_PUBLISH_MS = 7 * 24 * 60 * 60 * 1000;
const DEDUP_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_INGEST_ITEMS = 200;
const MAX_SEED_IDS = 500;

export const NEWS_CATEGORY_LABELS = {
  new_bikes: "Новые байки",
  adv_tour: "Турэндуро",
  tournaments: "Турниры",
  ru_scene: "РФ-сцена",
  gear_parts: "Экип и запчасти",
};

function safeJsonObject(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function cleanHttpUrl(raw, maxLen = 1000) {
  const val = clean(raw, maxLen);
  if (!val) return "";
  try {
    const parsed = new URL(val);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return val;
  } catch {}
  return "";
}

function cleanImageRef(raw, maxLen = 1000) {
  const val = clean(raw, maxLen);
  if (!val) return "";
  if (val.startsWith("./") && !/\s/.test(val)) return val;
  return cleanHttpUrl(val, maxLen);
}

function normalizeUrlKey(raw) {
  const val = cleanHttpUrl(raw, 1000);
  if (!val) return "";
  try {
    const u = new URL(val);
    return (u.origin.toLowerCase() + u.pathname.replace(/\/+$/, "") + u.search).slice(0, 1000);
  } catch {
    return val.replace(/\/+$/, "");
  }
}

export function normalizeNewsPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!isNewsId(id)) return null;
  const title = clean(raw.title, 300);
  const summary = clean(raw.summary, 1500);
  const category = clean(raw.category, 64);
  const categoryLabel = clean(raw.categoryLabel, 80) || NEWS_CATEGORY_LABELS[category] || "";
  const region = clean(raw.region, 32);
  const source = clean(raw.source, 120);
  const sourceUrl = cleanHttpUrl(raw.sourceUrl, 1000);
  const image = cleanImageRef(raw.image, 1000);
  const imageUrl = cleanHttpUrl(raw.imageUrl, 1000);
  const rawImages = Array.isArray(raw.images) ? raw.images : [];
  const images = [];
  for (const entry of rawImages) {
    const ref = cleanImageRef(entry, 1000);
    if (ref && !images.includes(ref)) images.push(ref);
    if (images.length >= 6) break;
  }
  if (image && !images.includes(image)) images.unshift(image);
  const published = clean(raw.published, 64);
  const publishedAt = clean(raw.publishedAt, 64);
  const date = clean(raw.date, 64);

  const payload = {
    id,
    title,
    summary,
    category,
    categoryLabel,
    region,
    source,
    sourceUrl,
    image: image || images[0] || "",
    images,
    published,
    publishedAt,
    date,
  };
  if (imageUrl) payload.imageUrl = imageUrl;
  return payload;
}

function formatDraftRow(row) {
  const payload = safeJsonObject(row.payload);
  return {
    id: row.id,
    status: row.status,
    payload,
    created: row.created,
    autoPublishAt: row.auto_publish_at,
    resolvedAt: row.resolved_at ?? null,
    resolvedBy: row.resolved_by ?? null,
    tgChatId: row.tg_chat_id ?? null,
    tgMessageId: row.tg_message_id ?? null,
  };
}

export function promoteExpiredNewsDrafts(q, now) {
  const expired = q(
    "SELECT * FROM news_drafts WHERE status='pending' AND auto_publish_at<=? ORDER BY created DESC",
    now,
  );
  if (!expired.length) return [];
  q(
    "UPDATE news_drafts SET status='approved', resolved_at=?, resolved_by='auto:3h' WHERE status='pending' AND auto_publish_at<=?",
    now,
    now,
  );
  return expired.map((row) => ({
    ...formatDraftRow({ ...row, status: "approved", resolved_at: now, resolved_by: "auto:3h" }),
    tg_chat_id: row.tg_chat_id ?? null,
    tg_message_id: row.tg_message_id ?? null,
    resolved_at: now,
    resolved_by: "auto:3h",
  }));
}

function readPublicSnapshot(q) {
  const approvedRows = q(
    "SELECT payload FROM news_drafts WHERE status='approved' ORDER BY COALESCE(resolved_at, created) DESC, created DESC",
  );
  const approved = [];
  for (const row of approvedRows) {
    const payload = safeJsonObject(row.payload);
    if (typeof payload.title === "string" && payload.title.trim()) {
      approved.push(payload);
      if (approved.length >= 60) break;
    }
  }
  const rejectedIds = q("SELECT id FROM news_drafts WHERE status='rejected' ORDER BY created DESC").map((r) => r.id);
  const pendingIds = q("SELECT id FROM news_drafts WHERE status='pending' ORDER BY created DESC").map((r) => r.id);
  return { approved, rejectedIds, pendingIds };
}

function resolveAutoPublishMs(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= MAX_AUTO_PUBLISH_MS ? Math.floor(n) : AUTO_PUBLISH_MS;
}

function applyDraftPatch(current, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return current;
  const next = { ...current };
  if (typeof patch.title === "string") {
    const title = clean(patch.title, 300);
    if (title) next.title = title;
  }
  if (typeof patch.summary === "string") {
    next.summary = clean(patch.summary, 1500);
  }
  if (typeof patch.category === "string") {
    const category = clean(patch.category, 64);
    next.category = category;
    if (typeof patch.categoryLabel !== "string" && NEWS_CATEGORY_LABELS[category]) {
      next.categoryLabel = NEWS_CATEGORY_LABELS[category];
    }
  }
  if (typeof patch.categoryLabel === "string") {
    const label = clean(patch.categoryLabel, 80);
    if (label) next.categoryLabel = label;
  }
  if (typeof patch.region === "string") {
    next.region = clean(patch.region, 32);
  }
  if (typeof patch.image === "string") {
    const trimmed = patch.image.trim();
    if (!trimmed) {
      next.image = "";
      next.images = [];
      delete next.imageUrl;
    } else {
      const ref = cleanImageRef(trimmed, 1000);
      if (ref) {
        next.image = ref;
        const rest = Array.isArray(next.images) ? next.images.slice(1).filter((u) => u && u !== ref) : [];
        next.images = [ref, ...rest].slice(0, 6);
        if (ref.startsWith("https://") || ref.startsWith("http://")) {
          next.imageUrl = ref;
        } else {
          delete next.imageUrl;
        }
      }
    }
  }
  return next;
}

export function handleNewsQueue({ action, data, moderator, now, q, owner }) {
  if (action === "newsQueuePublic") {
    const autoPublished = promoteExpiredNewsDrafts(q, now);
    const { approved, rejectedIds, pendingIds } = readPublicSnapshot(q);
    return Response.json({ ok: true, approved, rejectedIds, pendingIds, autoPublished, updatedAt: now });
  }

  if (!moderator) return fail("Нет доступа", 403);

  if (action === "newsQueueIngest") {
    const autoPublished = promoteExpiredNewsDrafts(q, now);
    const autoPublishMs = resolveAutoPublishMs(data.autoPublishMs);

    const seedIds = Array.isArray(data.seedApprovedIds) ? data.seedApprovedIds.slice(0, MAX_SEED_IDS) : [];
    for (const rawId of seedIds) {
      const id = typeof rawId === "string" ? rawId.trim() : "";
      if (!isNewsId(id)) continue;
      q(
        "INSERT OR IGNORE INTO news_drafts(id, status, payload, created, auto_publish_at, resolved_at, resolved_by) VALUES(?, 'approved', '{}', ?, ?, ?, 'seed')",
        id,
        now,
        now,
        now,
      );
    }

    const recentRows = q("SELECT id, payload FROM news_drafts WHERE created>=?", now - DEDUP_WINDOW_MS);
    const recentUrls = new Set();
    for (const row of recentRows) {
      const key = normalizeUrlKey(safeJsonObject(row.payload).sourceUrl);
      if (key) recentUrls.add(key);
    }

    const items = Array.isArray(data.items) ? data.items.slice(0, MAX_INGEST_ITEMS) : [];
    const inserted = [];
    for (const rawItem of items) {
      const normalized = normalizeNewsPayload(rawItem);
      if (!normalized || !normalized.title) continue;
      const exists = q("SELECT 1 FROM news_drafts WHERE id=?", normalized.id)[0];
      if (exists) continue;
      const urlKey = normalizeUrlKey(normalized.sourceUrl);
      if (urlKey && recentUrls.has(urlKey)) continue;

      const autoAt = now + autoPublishMs;
      q(
        "INSERT INTO news_drafts(id, status, payload, created, auto_publish_at) VALUES(?, 'pending', ?, ?, ?)",
        normalized.id,
        JSON.stringify(normalized),
        now,
        autoAt,
      );
      if (urlKey) recentUrls.add(urlKey);
      inserted.push({
        id: normalized.id,
        status: "pending",
        payload: normalized,
        created: now,
        autoPublishAt: autoAt,
        resolvedAt: null,
        resolvedBy: null,
        tgChatId: null,
        tgMessageId: null,
      });
    }

    const unsentPending = q(
      "SELECT * FROM news_drafts WHERE status='pending' AND tg_message_id IS NULL ORDER BY created ASC LIMIT ?",
      MAX_INGEST_ITEMS,
    ).map(formatDraftRow);
    const { approved, rejectedIds, pendingIds } = readPublicSnapshot(q);
    return Response.json({ ok: true, inserted, unsentPending, autoPublished, approved, rejectedIds, pendingIds });
  }

  if (action === "newsQueueSetTg") {
    const id = typeof data.id === "string" ? data.id.trim() : "";
    const chatId = clean(String(data.chatId ?? ""), 64);
    const messageId = Number(data.messageId);
    if (!isNewsId(id) || !chatId || !Number.isInteger(messageId) || messageId <= 0) {
      return fail("Некорректные данные Telegram-сообщения.", 400);
    }
    q("UPDATE news_drafts SET tg_chat_id=?, tg_message_id=? WHERE id=?", chatId, messageId, id);
    return Response.json({ ok: true });
  }

  if (action === "newsQueueList") {
    const autoPublished = promoteExpiredNewsDrafts(q, now);
    const pendingRows = q("SELECT * FROM news_drafts WHERE status='pending' ORDER BY created DESC").map(formatDraftRow);
    const allApproved = q("SELECT * FROM news_drafts WHERE status='approved' ORDER BY created DESC")
      .map(formatDraftRow)
      .filter((item) => typeof item.payload?.title === "string" && item.payload.title.trim());
    const rejectedTotal = q("SELECT count(*) AS n FROM news_drafts WHERE status='rejected'")[0]?.n || 0;
    const rejectedRows = q("SELECT * FROM news_drafts WHERE status='rejected' ORDER BY created DESC LIMIT 40").map(formatDraftRow);
    const items = [...pendingRows, ...allApproved.slice(0, 40), ...rejectedRows]
      .sort((a, b) => (b.created - a.created) || String(b.id).localeCompare(String(a.id)));
    return Response.json({
      ok: true,
      items,
      counts: {
        pending: pendingRows.length,
        approved: allApproved.length,
        rejected: rejectedTotal,
      },
      autoPublished,
    });
  }

  if (action === "newsQueueDecide") {
    const id = typeof data.id === "string" ? data.id.trim() : "";
    const decision = clean(String(data.decision || ""), 16);
    if (!isNewsId(id) || !["approve", "reject", "save"].includes(decision)) {
      return fail("Некорректное действие для новости.", 400);
    }
    const row = q("SELECT * FROM news_drafts WHERE id=?", id)[0];
    if (!row) return fail("Новость не найдена в очереди.", 404);

    const updatedPayload = applyDraftPatch(safeJsonObject(row.payload), data.patch);
    const actor = clean(String(data.actor || owner || "Админ"), 64);

    if (decision === "save") {
      q("UPDATE news_drafts SET payload=? WHERE id=?", JSON.stringify(updatedPayload), id);
    } else {
      const nextStatus = decision === "approve" ? "approved" : "rejected";
      q(
        "UPDATE news_drafts SET status=?, payload=?, resolved_at=?, resolved_by=? WHERE id=?",
        nextStatus,
        JSON.stringify(updatedPayload),
        now,
        actor,
        id,
      );
    }
    const fresh = q("SELECT * FROM news_drafts WHERE id=?", id)[0];
    return Response.json({ ok: true, item: formatDraftRow(fresh) });
  }

  return fail("Неизвестное действие очереди новостей.", 400);
}
