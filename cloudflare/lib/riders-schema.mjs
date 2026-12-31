import { encoder, hex } from "./http.mjs";

export async function derivePassword(password, salt, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const hash = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: encoder.encode(salt), hash: "SHA-256", iterations: 100000 }, key, 256);
  const mac = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", mac, hash));
}

export const isNewsId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(value);

export function createRateLimiter(q, now) {
  return (key, max) => {
    q("DELETE FROM limits WHERE expires<=?", now);
    return q("INSERT INTO limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET n=n+1 RETURNING n", key, now + 600000)[0].n > max;
  };
}

export function initRidersSchema(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS riders(id INTEGER PRIMARY KEY,nick TEXT,key TEXT UNIQUE,salt TEXT,pw TEXT,recovery TEXT,created INTEGER);
      CREATE TABLE IF NOT EXISTS rider_emails(uid INTEGER PRIMARY KEY,address TEXT NOT NULL UNIQUE);
      CREATE TRIGGER IF NOT EXISTS delete_rider_email AFTER DELETE ON riders BEGIN DELETE FROM rider_emails WHERE uid=OLD.id; END;
      CREATE TABLE IF NOT EXISTS mail_codes(address TEXT,purpose TEXT,hash TEXT,expires INTEGER,attempts INTEGER,PRIMARY KEY(address,purpose));
      UPDATE riders SET recovery=NULL WHERE recovery IS NOT NULL;
      CREATE TABLE IF NOT EXISTS corrections(kind TEXT,target TEXT,field TEXT,value TEXT,version INTEGER,PRIMARY KEY(kind,target,field));
      CREATE TABLE IF NOT EXISTS correction_log(id INTEGER PRIMARY KEY,kind TEXT,target TEXT,field TEXT,before_value TEXT,value TEXT,author TEXT,created INTEGER);
      CREATE TABLE IF NOT EXISTS forum_changes(seq INTEGER PRIMARY KEY,entry TEXT,action TEXT,created INTEGER);
      CREATE INDEX IF NOT EXISTS forum_change_by_id ON forum_changes(entry,action,created);
      CREATE TABLE IF NOT EXISTS forum_blocks(nick TEXT PRIMARY KEY,reason TEXT,created INTEGER);
      CREATE TABLE IF NOT EXISTS profile_visibility(nick TEXT PRIMARY KEY,public INTEGER,awards INTEGER);
      CREATE TABLE IF NOT EXISTS telegram_links(subject TEXT PRIMARY KEY,uid INTEGER UNIQUE);
      CREATE TABLE IF NOT EXISTS telegram_auth(state TEXT PRIMARY KEY,proof TEXT,verifier TEXT,uid INTEGER,expires INTEGER);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,expires INTEGER);
      CREATE TABLE IF NOT EXISTS entries(id TEXT PRIMARY KEY,kind TEXT,target TEXT,author TEXT,body TEXT,created INTEGER);
      CREATE TABLE IF NOT EXISTS hidden(entry TEXT PRIMARY KEY,report TEXT UNIQUE);
      CREATE TABLE IF NOT EXISTS decisions(report TEXT,entry TEXT,decision TEXT,reason TEXT,moderator TEXT,created INTEGER);
      CREATE INDEX IF NOT EXISTS by_author_kind ON entries(author,kind,created);
      CREATE INDEX IF NOT EXISTS by_session_user ON sessions(uid,expires);
      CREATE INDEX IF NOT EXISTS by_target ON entries(kind,target);
      CREATE INDEX IF NOT EXISTS bytime ON entries(created);
      CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,n INTEGER,expires INTEGER);
      CREATE TABLE IF NOT EXISTS respect(sender TEXT,recipient TEXT,PRIMARY KEY(sender,recipient));
      CREATE TABLE IF NOT EXISTS joins(event TEXT,author TEXT,PRIMARY KEY(event,author));
      CREATE TABLE IF NOT EXISTS news_likes(article TEXT,uid INTEGER,PRIMARY KEY(article,uid));
      CREATE INDEX IF NOT EXISTS news_likes_by_user ON news_likes(uid);
      CREATE TABLE IF NOT EXISTS rider_prefs(uid INTEGER PRIMARY KEY,payload TEXT,updated INTEGER);
      CREATE TABLE IF NOT EXISTS telegram_routes(key TEXT PRIMARY KEY,value TEXT,updated INTEGER);
      CREATE TABLE IF NOT EXISTS news_drafts(
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        created INTEGER NOT NULL,
        auto_publish_at INTEGER NOT NULL,
        resolved_at INTEGER,
        resolved_by TEXT,
        tg_chat_id TEXT,
        tg_message_id INTEGER
      );
      CREATE INDEX IF NOT EXISTS news_drafts_status_auto ON news_drafts(status, auto_publish_at);`);
}

// Для шапки нужны только пороги, а не список старых сообщений.
// На длинном архиве используем индекс автора и прерываем поиск после третьего ответа.
export function profileActivity(q, rows, viewer, requested) {
  const members = new Set(rows.map((r) => r.author));
  if (viewer) members.add(viewer);
  if (requested && !members.has(requested) && q(
    "SELECT 1 FROM entries WHERE author=? AND kind NOT IN ('closed','report') AND id NOT IN (SELECT entry FROM hidden) AND (kind!='reply' OR target NOT IN (SELECT entry FROM hidden)) LIMIT 1",
    requested,
  ).length) {
    members.add(requested);
  }
  const visibility = members.size
    ? q(
      "SELECT nick,public,awards FROM profile_visibility WHERE nick IN (SELECT value FROM json_each(?))",
      JSON.stringify([...members]),
    )
    : [];
  for (const row of visibility) {
    if (row.nick !== viewer && (!row.public || !row.awards)) members.delete(row.nick);
  }
  const awardCounts = members.size
    ? q(`SELECT a.value AS nick,
    EXISTS(SELECT 1 FROM entries WHERE author=a.value AND kind='post'
      AND id NOT IN (SELECT entry FROM hidden)) AS posts,
    (SELECT count(*) FROM (SELECT e.id FROM entries e JOIN entries p ON p.id=e.target
      WHERE e.author=a.value AND e.kind='reply' AND p.kind='post' AND p.author!=e.author
      AND e.id NOT IN (SELECT entry FROM hidden) AND p.id NOT IN (SELECT entry FROM hidden) LIMIT 3)) AS replies
    FROM json_each(?) a`, JSON.stringify([...members]))
    : [];
  const reputation = q(`SELECT r.recipient,count(*) AS total,max(r.sender=?) AS mine,
    COALESCE(v.public AND v.awards,1) OR r.recipient=? AS visible
    FROM respect r LEFT JOIN profile_visibility v ON v.nick=r.recipient GROUP BY r.recipient`, viewer, viewer)
    .filter((r) => r.visible || r.mine)
    .map(({ recipient, total, mine, visible }) => (visible ? { recipient, total, mine } : { recipient, mine }));
  return { visibility, awardCounts, reputation };
}
