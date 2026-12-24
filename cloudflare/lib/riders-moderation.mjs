import { clean, fail, randomHex } from "./http.mjs";

const MODERATABLE_KINDS = new Set(["post", "reply", "comment", "products", "events", "rentals"]);

function reportContext(q, row) {
  const parts = row.target.split(":");
  const type = parts.shift();
  const id = parts.pop();
  const kind = type === "review" ? parts.shift() : ({ forum: "post", freply: "reply", comment: "comment" })[type];
  if (!id || !MODERATABLE_KINDS.has(kind)) return;
  const source = q("SELECT * FROM entries WHERE id=? AND kind=?", id, kind)[0];
  if (!source || (kind !== "post" && source.target !== parts.join(":"))) return;
  const hidden = q("SELECT report FROM hidden WHERE entry=?", id)[0];
  return { ...JSON.parse(source.body), id, author: source.author, kind, hiddenBy: hidden?.report };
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
    for (const row of reports) row.context = reportContext(q, row);
    const decisions = q("SELECT * FROM decisions ORDER BY rowid DESC LIMIT 50");
    return Response.json({ reports, nextCursor, decisions });
  }

  const decision = data.decision;
  const reason = clean(data.reason, 500);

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
