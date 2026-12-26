import { encoder, fail } from "./http.mjs";

export const MAX_PREFS_BYTES = 64 * 1024;
const MAX_DEPTH = 10;
const MAX_NODES = 4000;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "password", "recovery", "token"]);

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function validatePrefsPayload(payload) {
  if (!isPlainObject(payload)) {
    return { error: "Некорректный формат данных профиля.", status: 400 };
  }

  let nodes = 0;
  const walk = (value, depth) => {
    if (depth > MAX_DEPTH) return "Слишком глубокая структура данных профиля.";
    nodes += 1;
    if (nodes > MAX_NODES) return "Слишком много элементов в данных профиля.";

    if (value === null || typeof value === "boolean" || typeof value === "string") return null;
    if (typeof value === "number") {
      return Number.isFinite(value) ? null : "Некорректное числовое значение в данных профиля.";
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        const err = walk(value[i], depth + 1);
        if (err) return err;
      }
      return null;
    }
    if (isPlainObject(value)) {
      const keys = Object.keys(value);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        if (FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEYS.has(key.toLowerCase())) {
          return "Недопустимое поле в данных профиля.";
        }
        const err = walk(value[key], depth + 1);
        if (err) return err;
      }
      return null;
    }
    return "Некорректное значение в данных профиля.";
  };

  const structureError = walk(payload, 0);
  if (structureError) {
    return { error: structureError, status: 400 };
  }

  let serialized;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return { error: "Некорректный JSON данных профиля.", status: 400 };
  }
  if (typeof serialized !== "string") {
    return { error: "Некорректный формат данных профиля.", status: 400 };
  }

  const bytes = encoder.encode(serialized).byteLength;
  if (bytes > MAX_PREFS_BYTES) {
    return { error: "Размер данных профиля превышает 64 КБ.", status: 413 };
  }

  return { serialized, bytes };
}

export function handleProfileSync({ action, data, actor, me, admin = false, now, q, limited }) {
  if (!actor || !me) {
    return fail("Сессия изменилась. Обнови страницу и войди снова.", 401);
  }
  const ownerMatch = admin || actor.uid === 0;
  if (data.as !== undefined) {
    const matched = ownerMatch
      ? (!data.as || String(data.as).trim().toLowerCase() === String(me.nick || "").trim().toLowerCase())
      : data.as === me.nick;
    if (!matched) {
      return fail("Сессия изменилась. Обнови страницу и войди снова.", 401);
    }
  }

  if (action === "prefsGet") {
    if (limited("prefsRead:" + actor.uid, 120)) {
      return fail("Слишком много запросов, попробуй позже.", 429);
    }
    const row = q("SELECT payload, updated FROM rider_prefs WHERE uid=?", actor.uid)[0];
    if (!row) {
      return Response.json({ payload: null, updated: null });
    }
    let parsed = null;
    try {
      const decoded = JSON.parse(row.payload);
      if (isPlainObject(decoded)) parsed = decoded;
    } catch {
      parsed = null;
    }
    return Response.json({ payload: parsed, updated: row.updated ?? null });
  }

  if (action === "prefsSave") {
    if (limited("prefsSave:" + actor.uid, 60)) {
      return fail("Слишком много сохранений, попробуй позже.", 429);
    }
    const checked = validatePrefsPayload(data.payload);
    if (checked.error) {
      return fail(checked.error, checked.status);
    }
    q(
      "INSERT INTO rider_prefs(uid, payload, updated) VALUES(?, ?, ?) ON CONFLICT(uid) DO UPDATE SET payload=excluded.payload, updated=excluded.updated",
      actor.uid,
      checked.serialized,
      now,
    );
    return Response.json({ ok: true, updated: now, bytes: checked.bytes });
  }

  return fail("Неизвестная операция.");
}
