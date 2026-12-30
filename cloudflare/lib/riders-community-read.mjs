import { clean, fail } from "./http.mjs";
import { isNewsId, profileActivity } from "./riders-schema.mjs";
import { publicEdits } from "../editor.mjs";

function safeJsonObject(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function handleNewsLikes({ action, data, actor, ip, q, limited }) {
  const articleStats = (id) => ({
    article: id,
    likes: q("SELECT count(*) AS n FROM news_likes WHERE article=?", id)[0].n,
    liked: !!actor && !!q("SELECT 1 FROM news_likes WHERE article=? AND uid=?", id, actor.uid).length,
  });
  if (action === "newsStats") {
    if (limited("newsStats:" + (ip || "local"), 300)) {
      return fail("Слишком много запросов. Повтори позже.", 429);
    }
    if (!Array.isArray(data.articles) || data.articles.length > 80 || !data.articles.every(isNewsId)) {
      return fail("Проверь список новостей.");
    }
    const stats = q(
      `SELECT value AS article,
        (SELECT count(*) FROM news_likes WHERE article=value) AS likes,
        EXISTS(SELECT 1 FROM news_likes WHERE article=value AND uid=?) AS liked
        FROM json_each(?)`,
      actor?.uid ?? -1,
      JSON.stringify([...new Set(data.articles)]),
    ).map((row) => ({ ...row, liked: Boolean(row.liked) }));
    return Response.json({ stats });
  }
  if (!actor) return fail("Войди, чтобы действие было учтено.", 401);
  const article = data.article;
  const uid = actor.uid;
  if (!isNewsId(article) || typeof data.active !== "boolean") return fail("Проверь действие.");
  if (limited("news:" + uid, 100)) return fail("Слишком много действий, попробуй позже.", 429);
  if (data.active) {
    if (
      q("SELECT count(*) AS n FROM news_likes WHERE uid=?", uid)[0].n >= 500
      && !q("SELECT 1 FROM news_likes WHERE article=? AND uid=?", article, uid).length
    ) {
      return fail("Достигнут лимит понравившихся новостей.", 409);
    }
    q("INSERT OR IGNORE INTO news_likes VALUES(?,?)", article, uid);
  } else {
    q("DELETE FROM news_likes WHERE article=? AND uid=?", article, uid);
  }
  return Response.json({ stat: articleStats(article) });
}

export function handleCommunityRead({ action, data, me, ip, q, telegram, limited }) {
  if (action === "revision") {
    if (limited("poll:" + ip, 900)) return fail("Повтори позже.", 429);
    return Response.json({ revision: q("SELECT max(seq) n FROM forum_changes")[0].n || 0 });
  }
  if (limited("read:" + ip, 600)) return fail("Слишком много обновлений. Повтори позже.", 429);
  const cursor = clean(data.cursor, 200);
  const rows = q(
    "SELECT * FROM entries WHERE kind NOT IN ('report','closed') AND id NOT IN (SELECT entry FROM hidden) AND (kind!='reply' OR target NOT IN (SELECT entry FROM hidden)) AND (?='' OR (created,id)<(SELECT created,id FROM entries WHERE id=? AND kind NOT IN ('closed','report'))) ORDER BY created DESC,id DESC LIMIT 2001",
    cursor,
    cursor,
  );
  const nextCursor = rows.length > 2000 ? rows[1999].id : null;
  rows.length = Math.min(rows.length, 2000);
  const ids = new Set(rows.map((x) => x.id));
  const missing = [...new Set(rows.filter((x) => x.kind === "reply" && !ids.has(x.target)).map((x) => x.target))];
  if (missing.length) {
    rows.push(
      ...q(
        "SELECT * FROM entries WHERE kind='post' AND id NOT IN (SELECT entry FROM hidden) AND id IN (SELECT value FROM json_each(?)) ORDER BY created DESC,id DESC",
        JSON.stringify(missing),
      ),
    );
  }
  const revision = q("SELECT max(seq) n FROM forum_changes")[0].n || 0;
  const changes = q("SELECT entry,max(created) bumped FROM forum_changes WHERE action='bump' GROUP BY entry ORDER BY bumped DESC LIMIT 2000");
  const bumps = new Map(changes.map((r) => [r.entry, r.bumped]));
  const entries = rows.map((x) => ({
    ...safeJsonObject(x.body),
    id: x.id,
    kind: x.kind,
    target: x.target,
    author: x.author,
    created: x.created,
    bumped: bumps.get(x.id),
  }));
  const ratings = q(
    "SELECT kind,target,count(*) AS total,sum(json_extract(body,'$.rating')) AS points FROM entries WHERE id NOT IN (SELECT entry FROM hidden) AND kind IN ('products','events','rentals') GROUP BY kind,target",
  );
  const { visibility, awardCounts, reputation } = profileActivity(q, rows, me?.nick || "", clean(data.profile, 64));
  const joins = q("SELECT event,count(*) AS count,max(author=?) AS mine FROM joins GROUP BY event ORDER BY event LIMIT 2000", me?.nick || "")
    .map(({ event, count, mine }) => (me ? { event, count, mine: Boolean(mine) } : { event, count }));
  const hiddenIds = q("SELECT entry FROM hidden LIMIT 5000").map((row) => row.entry);
  return Response.json({
    me,
    entries,
    reputation,
    joins,
    ratings,
    nextCursor,
    hiddenIds,
    visibility,
    awardCounts,
    revision,
    corrections: publicEdits(q),
    telegramEnabled: !!telegram,
  });
}
