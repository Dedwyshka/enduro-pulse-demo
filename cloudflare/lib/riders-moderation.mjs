import { clean, fail, randomHex, sha256Hex } from "./http.mjs";

const MODERATABLE_KINDS = new Set(["post", "reply", "comment", "products", "events", "rentals"]);

function safeJsonObject(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// Принимаем только сообщения о неточности. Автор определяется сессией.
export async function submitInaccuracy({ data, me, ip, now, limited, q, notify }) {
  if (data.as && data.as !== me?.nick) return fail("Сессия изменилась. Войдите снова.", 401);
  if (limited(me ? "inaccuracy:user:" + me.nick : "inaccuracy:guest:" + ip, me ? 30 : 6)) return fail("Слишком много сообщений. Повторите позже.", 429);
  const title = clean(data.title, 120), details = clean(data.details, 1000), contact = clean(data.contact, 80);
  const target = clean(data.target, 200), op = clean(data.operation, 37);
  if (!title || !details || !/^inaccuracy:(rental|event|shop|news|forum|site):[^\s]+$/.test(target)
    || target !== data.target || !/^[a-f0-9-]{36}$/i.test(op)) return fail("Проверьте данные сообщения.");
  const author = me?.nick || "Гость";
  const id = await sha256Hex(JSON.stringify(["inaccuracy", me?.nick || null, op]));
  const body = JSON.stringify({ text: title + " · " + details, title, details, contact });
  const previous = q("SELECT target,body FROM entries WHERE id=?", id)[0];
  if (previous) {
    if (previous.target !== target || previous.body !== body) return fail("Данные операции изменились.", 409);
    return Response.json({ id, repeated: true });
  }
  q("INSERT INTO entries VALUES(?,?,?,?,?,?)", id, "report", target, author, body, now);
  const rowid = q("SELECT rowid FROM entries WHERE id=?", id)[0]?.rowid ?? null;
  if (typeof notify === "function") {
    notify({
      type: "inaccuracy",
      id,
      rowid,
      target,
      author,
      title,
      details,
      contact,
      created: now,
    });
  }
  return Response.json({ id });
}

export function reportContext(q, row) {
  const parts = row.target.split(":");
  const type = parts.shift();
  const id = parts.pop();
  if (type === "forum-media" && id) {
    const source = q("SELECT * FROM entries WHERE id=? AND kind='post'", id)[0];
    if (!source) return;
    const hidden = q("SELECT report FROM hidden WHERE entry=?", id)[0];
    return { ...safeJsonObject(source.body), id, author: source.author, kind: "forum_media", hiddenBy: hidden?.report };
  }
  const kind = type === "review" ? parts.shift() : ({ forum: "post", freply: "reply", comment: "comment" })[type];
  if (!id || !MODERATABLE_KINDS.has(kind)) return;
  const source = q("SELECT * FROM entries WHERE id=? AND kind=?", id, kind)[0];
  if (!source || (kind !== "post" && source.target !== parts.join(":"))) return;
  const hidden = q("SELECT report FROM hidden WHERE entry=?", id)[0];
  return { ...safeJsonObject(source.body), id, author: source.author, kind, hiddenBy: hidden?.report };
}

function enrichDecision(q, decisionRow) {
  const enriched = { ...decisionRow };
  if (decisionRow.report && !String(decisionRow.report).startsWith("direct:")) {
    const rep = q("SELECT target FROM entries WHERE id=? AND kind IN ('report','closed')", decisionRow.report)[0];
    if (rep?.target) enriched.target = rep.target;
  }
  if (decisionRow.entry) {
    const src = q("SELECT id,kind,target,author,body FROM entries WHERE id=?", decisionRow.entry)[0];
    if (src) {
      enriched.context = { ...safeJsonObject(src.body), id: src.id, author: src.author, kind: src.kind };
      if (!enriched.target) {
        if (src.kind === "post") enriched.target = `forum:${src.id}`;
        else if (src.kind === "reply") enriched.target = `freply:${src.target}:${src.id}`;
        else if (src.kind === "comment") enriched.target = `comment:${src.target}:${src.id}`;
        else if (["rentals", "products", "events"].includes(src.kind)) enriched.target = `review:${src.kind}:${src.target}:${src.id}`;
      }
    }
  }
  return enriched;
}

export function handleModeration({ action, data, moderator, now, q, storage, owner }) {
  if (!moderator) return fail("Нет доступа", 403);
  if (action === "reports") {
    const cursor = clean(data.cursor, 200);
    const reports = q(
      "SELECT * FROM entries WHERE kind='report' AND (?='' OR (created,id)<(SELECT created,id FROM entries WHERE id=?)) ORDER BY created DESC,id DESC LIMIT 201",
      cursor,
      cursor,
    );
    const nextCursor = reports.length > 200 ? reports[199].id : null;
    reports.length = Math.min(200, reports.length);
    for (const row of reports) {
      if (row.target.startsWith("inaccuracy:")) {
        const {title,details,contact} = safeJsonObject(row.body);
        row.reasonCode = "inaccuracy";
        row.context = { kind: "inaccuracy", title, text: details, contact };
      } else row.context = reportContext(q, row);
    }
    const decisions = q("SELECT * FROM decisions ORDER BY rowid DESC LIMIT 50").map((d) => enrichDecision(q, d));
    return Response.json({ reports, nextCursor, decisions });
  }

  const decision = data.decision;
  const reason = clean(data.reason, 500);

  if (decision === "deleteReport") {
    const reportId = clean(data.target || data.reportId, 200);
    if (!reportId) return fail("Проверь жалобу.");
    const existing = q("SELECT * FROM entries WHERE id=? AND kind IN ('report','closed')", reportId)[0];
    if (!existing) return fail("Жалоба не найдена.", 404);
    const source = reportContext(q, existing);
    const finalReason = reason || "Жалоба удалена модератором";
    storage.transactionSync(() => {
      q("DELETE FROM entries WHERE id=? AND kind IN ('report','closed')", reportId);
      q("INSERT INTO decisions VALUES(?,?,?,?,?,?)", reportId, source?.id || null, "deleteReport", finalReason, owner, now);
    });
    return Response.json({ ok: true, deleted: reportId });
  }

  if (decision === "hideDirect" || decision === "restoreDirect") {
    const entryId = clean(data.entryId || data.target, 200);
    if (!entryId) return fail("Проверь материал.");
    if (!reason) return fail("Укажите причину решения.");

    if (decision === "hideDirect") {
      const source = q(
        "SELECT id,kind FROM entries WHERE id=? AND kind IN ('post','reply','comment','products','events','rentals')",
        entryId,
      )[0];
      if (!source) return fail("Материал не найден.", 404);
      const already = q("SELECT report FROM hidden WHERE entry=?", entryId)[0];
      if (already) return fail("Решение уже изменилось.", 409);
      const directKey = `direct:${entryId}:${now}:${randomHex(4)}`;
      storage.transactionSync(() => {
        q("INSERT INTO hidden VALUES(?,?)", entryId, directKey);
        q("INSERT INTO forum_changes(entry,action,created) VALUES(?,?,?)", entryId, "hide", now);
        q("INSERT INTO decisions VALUES(?,?,?,?,?,?)", directKey, entryId, "hide", reason, owner, now);
      });
      return Response.json({ ok: true, id: entryId, hiddenBy: directKey });
    }

    const existing = q("SELECT report FROM hidden WHERE entry=?", entryId)[0];
    if (!existing) return fail("Решение уже изменилось.", 409);
    storage.transactionSync(() => {
      q("DELETE FROM hidden WHERE entry=?", entryId);
      q("UPDATE entries SET kind='closed' WHERE id=? AND kind='report'", existing.report);
      q("INSERT INTO forum_changes(entry,action,created) VALUES(?,?,?)", entryId, "restore", now);
      q("INSERT INTO decisions VALUES(?,?,?,?,?,?)", existing.report, entryId, "restore", reason, owner, now);
    });
    return Response.json({ ok: true, id: entryId });
  }

  const report = clean(data.target, 200);
  const row = q("SELECT * FROM entries WHERE kind='report' AND id=?", report)[0];
  if (!row || !["dismiss", "hide", "restore"].includes(decision)) return fail("Проверь жалобу.");
  const source = reportContext(q, row);
  if (!reason) return fail("Укажите причину решения.");
  if (decision !== "dismiss" && !source) return fail("Материал не найден.");
  if (decision === "restore" ? source.hiddenBy !== report : source?.hiddenBy === report || (decision === "hide" && source?.hiddenBy)) {
    return fail("Решение уже изменилось.", 409);
  }
  storage.transactionSync(() => {
    if (decision === "hide") q("INSERT INTO hidden VALUES(?,?)", source.id, report);
    else {
      if (decision === "restore") q("DELETE FROM hidden WHERE report=?", report);
      q("UPDATE entries SET kind='closed' WHERE id=?", report);
    }
    if (source) q("INSERT INTO forum_changes(entry,action,created) VALUES(?,?,?)", source.id, decision, now);
    q("INSERT INTO decisions VALUES(?,?,?,?,?,?)", report, source?.id || null, decision, reason, owner, now);
  });
  return Response.json({ ok: true });
}

const ROUTE_KEYS = new Set(["chat_id", "topic_reports", "topic_inaccuracy", "topic_media", "topic_log", "topic_news"]);

export function readTelegramRoutes(q) {
  const rows = q("SELECT key,value FROM telegram_routes");
  const out = {};
  for (const row of rows) {
    if (ROUTE_KEYS.has(row.key) && row.value) out[row.key] = String(row.value);
  }
  return out;
}

export function handleTelegramRoutes({ action, data, moderator, now, q }) {
  if (!moderator) return fail("Нет доступа", 403);
  if (action === "telegramRoutesGet") {
    return Response.json({ routes: readTelegramRoutes(q) });
  }
  const incoming = data.routes && typeof data.routes === "object" ? data.routes : {};
  for (const [key, rawVal] of Object.entries(incoming)) {
    if (!ROUTE_KEYS.has(key)) continue;
    const val = clean(String(rawVal ?? ""), 64);
    if (!val) q("DELETE FROM telegram_routes WHERE key=?", key);
    else q("INSERT INTO telegram_routes VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated=excluded.updated", key, val, now);
  }
  return Response.json({ ok: true, routes: readTelegramRoutes(q) });
}

const TG_OP_META = {
  h: { decision: "hide", label: "Скрыто", defaultReason: "Скрыто модератором из Telegram" },
  r: { decision: "restore", label: "Восстановлено", defaultReason: "Восстановлено модератором из Telegram" },
  d: { decision: "dismiss", label: "Отклонено", defaultReason: "Отклонено модератором из Telegram" },
  f: { decision: "dismiss", label: "Исправлено", defaultReason: "Неточность исправлена (Telegram)" },
  a: { decision: "dismiss", label: "Одобрено", defaultReason: "Медиа одобрено модератором (Telegram)" },
  x: { decision: "deleteReport", label: "Удалено", defaultReason: "Жалоба удалена из Telegram" },
};

export async function handleTelegramModerationAction({ data, moderator, now, q, storage, owner }) {
  if (!moderator) return fail("Нет доступа", 403);
  const op = clean(String(data.op || ""), 4);
  const meta = TG_OP_META[op];
  const rowid = Number(data.rowid);
  if (!meta || !Number.isInteger(rowid) || rowid <= 0) return fail("Некорректное действие.", 400);

  const row = q("SELECT rowid,* FROM entries WHERE rowid=? AND kind IN ('report','closed')", rowid)[0];
  if (!row) return fail("Обращение уже удалено или не найдено.", 404);
  const source = row.target.startsWith("inaccuracy:")
    ? { kind: "inaccuracy", ...safeJsonObject(row.body) }
    : reportContext(q, row);
  const actorTag = clean(String(data.actor || owner || "Админ"), 64);
  const reason = `${meta.defaultReason} (${actorTag})`;

  const result = handleModeration({
    action: "resolve",
    data: { target: row.id, decision: meta.decision, reason },
    moderator: true,
    now,
    q,
    storage,
    owner,
  });
  if (!result.ok) {
    const errBody = await result.json().catch(() => ({}));
    return fail(errBody.error || "Решение уже изменилось.", result.status);
  }
  return Response.json({
    ok: true,
    op,
    rowid,
    reportId: row.id,
    target: row.target,
    author: row.author,
    body: safeJsonObject(row.body),
    context: source || null,
    decision: meta.decision,
    statusLabel: meta.label,
    actor: actorTag,
    created: row.created,
    resolvedAt: now,
  });
}
