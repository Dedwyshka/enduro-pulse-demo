import { clean, fail, sha256Hex } from "./http.mjs";
import { reportContext } from "./riders-moderation.mjs";

export { handleCommunityRead, handleNewsLikes } from "./riders-community-read.mjs";

function sanitizeForumTags(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const tag = clean(String(item || ""), 32);
    if (!tag) continue;
    const normalized = tag.startsWith("#") ? tag : "#" + tag;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
    if (out.length >= 12) break;
  }
  return out;
}

function isSafeAttachmentUrl(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 65536) return false;
  if (s.startsWith("./assets/")) return true;
  if (/^data:(?:image|video)\/[a-z0-9.+-]+;base64,/i.test(s)) return true;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function sanitizeForumAttachments(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const type = item.type === "video" ? "video" : item.type === "image" ? "image" : "";
    const url = typeof item.url === "string" ? item.url.trim() : "";
    if (!type || !isSafeAttachmentUrl(url)) continue;
    const att = {
      id: clean(item.id, 64) || crypto.randomUUID(),
      type,
      url,
      source: item.source === "file" ? "file" : "url",
      status: "pending",
    };
    const name = clean(item.name, 160);
    if (name) att.name = name;
    const poster = typeof item.poster === "string" ? item.poster.trim() : "";
    if (poster && isSafeAttachmentUrl(poster)) att.poster = poster;
    out.push(att);
    if (out.length >= 4) break;
  }
  return out;
}

export async function handleForumWrite({ action, data, me, now, q, storage, postPause, notify }) {
  const target = clean(data.target, 200);
  const kind = data.kind;
  const blocked = () => q("SELECT 1 FROM forum_blocks WHERE nick=?", me.nick).length;
  if (action === "respect" && target && target !== me.nick) {
    if (blocked()) return fail("Публикации ограничены модератором.", 403);
    if (typeof data.vote !== "boolean") return fail("Проверь действие.");
    if (
      data.vote
      && !q(
        `SELECT 1 FROM entries e WHERE e.author=? AND e.kind IN ('post','reply')
        AND e.id NOT IN (SELECT entry FROM hidden)
        AND (e.kind='post' OR EXISTS(SELECT 1 FROM entries p WHERE p.id=e.target AND p.kind='post'
          AND p.id NOT IN (SELECT entry FROM hidden))) LIMIT 1`,
        target,
      ).length
    ) {
      return fail("Нет публикаций этого райдера");
    }
    if (data.vote) q("INSERT OR IGNORE INTO respect VALUES(?,?)", me.nick, target);
    else q("DELETE FROM respect WHERE sender=? AND recipient=?", me.nick, target);
    return Response.json({ ok: true });
  }
  if (action === "join" && target) {
    if (blocked()) return fail("Публикации ограничены модератором.", 403);
    if (target.length > 120 || /[\u0000-\u001f]/.test(target)) return fail("Проверь событие.");
    if (data.join) {
      if (
        q("SELECT count(*) AS n FROM joins WHERE author=?", me.nick)[0].n >= 200
        && !q("SELECT 1 FROM joins WHERE event=? AND author=?", target, me.nick).length
      ) {
        return fail("Достигнут лимит отметок участия.", 409);
      }
      q("INSERT OR IGNORE INTO joins VALUES(?,?)", target, me.nick);
    } else q("DELETE FROM joins WHERE event=? AND author=?", target, me.nick);
    return Response.json({ ok: true });
  }
  if (["editEntry", "removeEntry", "bump"].includes(action)) {
    const row = q(
      "SELECT * FROM entries WHERE id=? AND author=? AND kind IN ('post','reply') AND id NOT IN (SELECT entry FROM hidden)",
      target,
      me.nick,
    )[0];
    if (!row || (action === "bump" && row.kind !== "post")) return fail("Нет доступа к записи.", 403);
    if (action !== "removeEntry" && blocked()) return fail("Публикации ограничены модератором.", 403);
    const body = JSON.parse(row.body);
    if (action === "bump") {
      const last = q("SELECT max(created) ts FROM forum_changes WHERE action='bump' AND entry=?", target)[0].ts;
      if (last !== null && now - last < 36 * 3600000) {
        return fail("Поднять тему можно " + new Date(last + 36 * 3600000).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" }) + " МСК.", 429);
      }
    }
    if (action === "editEntry") {
      const text = clean(data.text, 4001);
      if (!text || text.length > 4000) return fail("Нужно от 1 до 4000 символов.");
      if (body.text === text) return Response.json({ ok: true });
      body.text = text;
      body.edited = now;
    }
    storage.transactionSync(() => {
      if (action === "editEntry") q("UPDATE entries SET body=? WHERE id=?", JSON.stringify(body), target);
      if (action === "removeEntry") q("INSERT INTO hidden VALUES(?,?)", target, "author:" + target);
      q("INSERT INTO forum_changes(entry,action,created) VALUES(?,?,?)", target, action, now);
    });
    return Response.json({ ok: true });
  }
  const summary = (reviewKind, reviewTarget) => q(
    "SELECT kind,target,count(*) AS total,sum(json_extract(body,'$.rating')) AS points FROM entries WHERE kind=? AND target=? AND id NOT IN (SELECT entry FROM hidden) GROUP BY kind,target",
    reviewKind,
    reviewTarget,
  )[0];
  if (action === "editReview") {
    if (blocked()) return fail("Публикации ограничены модератором.", 403);
    const row = q(
      "SELECT * FROM entries WHERE id=? AND author=? AND kind IN ('products','events','rentals') AND id NOT IN (SELECT entry FROM hidden)",
      target,
      me.nick,
    )[0];
    if (!row) return fail("Отзыв недоступен.", 403);
    const text = clean(data.text, 4001);
    if (text.length > 4000 || ![1, 2, 3, 4, 5].includes(data.rating)) return fail("Проверь текст и оценку.");
    const body = { ...JSON.parse(row.body), text, rating: data.rating };
    q("UPDATE entries SET body=? WHERE id=?", JSON.stringify(body), target);
    return Response.json({ id: target, summary: summary(row.kind, row.target) });
  }
  if (action !== "publish" || !["post", "reply", "comment", "report", "products", "rentals", "events"].includes(kind)) {
    return fail("Неизвестная операция.");
  }
  const text = clean(data.text, 4001);
  if (blocked() && kind !== "report") return fail("Публикации ограничены модератором.", 403);
  const review = ["products", "events", "rentals"].includes(kind);
  if (review && ![1, 2, 3, 4, 5].includes(data.rating)) return fail("Поставь оценку от 1 до 5.");
  if ((!review && !text) || text.length > 4000 || (!target && kind !== "post")) {
    return fail("Проверь текст (1–4000 символов) и получателя.");
  }
  const body = {
    text,
    replyTo: clean(data.replyTo, 32),
    tag: clean(data.tag, 32),
    motif: ["bike", "gear", "map"].includes(data.motif) ? data.motif : null,
    rating: [1, 2, 3, 4, 5].includes(data.rating) ? data.rating : 5,
  };
  if (kind === "post") {
    const tags = sanitizeForumTags(data.tags);
    if (tags.length) body.tags = tags;
    const attachments = sanitizeForumAttachments(data.attachments);
    if (attachments.length) body.attachments = attachments;
  }
  if (kind === "reply" && ["trail", "flag", "tools"].includes(data.sticker)) body.sticker = data.sticker;
  const operation = clean(data.operation, 64);
  const id = operation ? await sha256Hex(JSON.stringify([me.nick, operation])) : crypto.randomUUID();
  const previous = q("SELECT * FROM entries WHERE id=?", id)[0];
  if (previous) {
    if (
      (previous.kind !== kind && !(previous.kind === "closed" && kind === "report"))
      || previous.target !== target
      || previous.body !== JSON.stringify(body)
    ) {
      return fail("Данные операции изменились.", 409);
    }
    return Response.json({ id, created: previous.created, repeated: true, summary: review ? summary(kind, target) : undefined });
  }
  if (kind === "post") {
    const last = q("SELECT created FROM entries WHERE kind='post' AND author=? ORDER BY created DESC LIMIT 1", me.nick)[0];
    const wait = last ? Math.ceil((last.created + postPause - Date.now()) / 1000) : 0;
    if (wait > 0) return Response.json({ error: "До следующей темы осталось " + wait + " с.", retryAfter: wait }, { status: 429 });
  }
  if (kind === "reply" && !q("SELECT id FROM entries WHERE id=? AND kind='post' AND id NOT IN (SELECT entry FROM hidden)", target).length) {
    return fail("Тема недоступна.", 404);
  }
  if (kind === "report") {
    const existingReport = q("SELECT id,created FROM entries WHERE kind='report' AND author=? AND target=? LIMIT 1", me.nick, target)[0];
    if (existingReport) {
      return Response.json({ id: existingReport.id, created: existingReport.created, repeated: true });
    }
  }
  storage.transactionSync(() => {
    q("INSERT INTO entries VALUES(?,?,?,?,?,?)", id, kind, target, me.nick, JSON.stringify(body), now);
    if (kind === "post" || kind === "reply") q("INSERT INTO forum_changes(entry,action,created) VALUES(?,?,?)", id, "publish", now);
    if (kind === "post" && Array.isArray(body.attachments) && body.attachments.length) {
      const mediaReportId = "media-" + id;
      const mediaBody = JSON.stringify({
        text: "Проверка медиавложений",
        reasonCode: "media",
        attachments: body.attachments,
      });
      q("INSERT OR IGNORE INTO entries VALUES(?,?,?,?,?,?)", mediaReportId, "report", "forum-media:" + id, me.nick, mediaBody, now);
    }
  });
  if (typeof notify === "function") {
    if (kind === "report") {
      const rowid = q("SELECT rowid FROM entries WHERE id=?", id)[0]?.rowid ?? null;
      notify({
        type: "report",
        id,
        rowid,
        target,
        author: me.nick,
        text,
        created: now,
        context: reportContext(q, { target }),
      });
    } else if (kind === "post" && Array.isArray(body.attachments) && body.attachments.length) {
      const mediaId = "media-" + id;
      const rowid = q("SELECT rowid FROM entries WHERE id=?", mediaId)[0]?.rowid ?? null;
      notify({
        type: "forum_media",
        id: mediaId,
        rowid,
        target: "forum-media:" + id,
        author: me.nick,
        text,
        attachments: body.attachments,
        created: now,
      });
    }
  }
  return Response.json({ id, created: now, summary: review ? summary(kind, target) : undefined });
}
