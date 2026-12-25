import { clean, fail, randomHex, sha256Hex, timingSafeEqual } from "./http.mjs";
import { derivePassword } from "./riders-schema.mjs";
import { beginTelegram, telegramSubject } from "../telegram.mjs";

// Only the Worker can set adminControl. Public request fields stay inside data.
export function handleAdminControl({ q, now, session, limited, adminControl, data, ip }) {
  if (adminControl === "attempt") return Response.json({ allowed: !limited("owner:" + ip, 10) });
  if (adminControl === "otp") return Response.json({ allowed: !limited("owner-code:" + data.step, 1) });
  const key = "revoked:" + session;
  if (adminControl === "revoke") {
    const expires = Number(data.expires);
    if (!Number.isFinite(expires)) return fail("Некорректный срок отзыва.", 400);
    q("DELETE FROM limits WHERE expires<=?", now);
    q("INSERT OR REPLACE INTO limits VALUES(?,1,?)", key, expires);
  }
  return Response.json({ revoked: !!q("SELECT 1 FROM limits WHERE key=? AND expires>?", key, now).length });
}

export async function handleTelegramAuth({ action, data, actor, admin, ip, now, session, q, storage, telegram, limited }) {
  if (!telegram || admin) return fail("Вход через Telegram не настроен.", 503);
  if (limited("tg:" + ip, 20)) return fail("Повтори позже.", 429);
  q("DELETE FROM telegram_auth WHERE expires<=?", now);
  if (action === "telegramBegin") {
    if (actor && (!data.link || data.as !== actor.nick)) return fail("Сначала выйди из профиля.", 409);
    if (data.link && !actor) return fail("Сначала войди в профиль.", 401);
    const state = randomHex();
    const proof = randomHex();
    const verifier = randomHex();
    const url = await beginTelegram(telegram.client, telegram.redirect, state, verifier);
    q("INSERT INTO telegram_auth VALUES(?,?,?,?,?)", state, await sha256Hex(proof), verifier, actor?.uid ?? null, now + 300000);
    return Response.json({ state, proof, url });
  }
  const auth = q(
    "DELETE FROM telegram_auth WHERE state=? AND proof=? AND expires>? RETURNING *",
    clean(data.state, 64),
    await sha256Hex(clean(data.proof, 64)),
    now,
  )[0];
  if (!auth || auth.uid !== (actor?.uid ?? null) || !data.code) return fail("Вход отменён или срок запроса истёк.", 401);
  let subject;
  try {
    subject = await sha256Hex(await telegramSubject({ ...telegram, code: clean(data.code, 2048), verifier: auth.verifier }));
  } catch {
    return fail("Telegram не подтвердил вход. Повтори попытку.", 401);
  }
  const next = randomHex();
  const hash = await sha256Hex(next);
  const recovery = randomHex();
  const rh = await sha256Hex(recovery);
  const linked = q("SELECT nick,created,id FROM telegram_links JOIN riders ON uid=id WHERE subject=?", subject)[0];
  if (actor) {
    if (!q("SELECT 1 FROM sessions WHERE token=? AND uid=? AND expires>?", session, auth.uid, Date.now()).length) {
      return fail("Войди повторно.", 401);
    }
    if (linked?.id === actor.uid) return Response.json({ linked: true });
    if (linked || q("SELECT 1 FROM telegram_links WHERE uid=?", actor.uid).length) return fail("Привязка уже существует.", 409);
    q("INSERT INTO telegram_links VALUES(?,?)", subject, actor.uid);
    return Response.json({ linked: true });
  }
  const nick = linked?.nick || "Rider_" + randomHex().slice(0, 14);
  storage.transactionSync(() => {
    if (!linked) {
      q("INSERT INTO riders(nick,key,salt,pw,recovery,created) VALUES(?,?,?,?,?,?)", nick, nick.toLowerCase(), randomHex(), randomHex(), rh, now);
      q("INSERT INTO telegram_links SELECT ?,id FROM riders WHERE nick=?", subject, nick);
    }
    q("DELETE FROM sessions WHERE expires<=?", now);
    q("INSERT INTO sessions SELECT ?,id,? FROM riders WHERE nick=?", hash, now + 86400000, nick);
  });
  return Response.json({ nick, next, maxAge: 86400, created: linked?.created || now, recovery: linked ? undefined : recovery });
}

export async function handleAccountAuth({ action, data, ip, now, session, q, storage, secret, owner, limited }) {
  if (action === "logout") {
    q("DELETE FROM sessions WHERE token=? OR expires<=?", session, now);
    return Response.json({ clear: true });
  }
  const nick = clean(data.nick, 33);
  const key = nick.toLowerCase();
  const pass = data.password;
  if (limited("ip:" + ip, 30) || limited("nick:" + key, 12)) {
    return fail("Слишком много попыток. Попробуй через 10 минут.", 429);
  }
  const reservedNicks = new Set([
    ...Object.getOwnPropertyNames(Object.prototype).map((name) => name.toLowerCase()),
    "prototype",
    (owner || "").toLowerCase(),
  ]);
  if (!/^[\p{L}][\p{L}0-9_-]{2,31}$/u.test(nick) || reservedNicks.has(key)) {
    return fail("Выбери другой ник. От 3 до 32 букв, цифр, дефисов или подчёркиваний, первая — буква.");
  }
  if (typeof pass !== "string" || pass.length < 12 || pass.length > 128) {
    return fail("Пароль должен содержать от 12 до 128 символов.");
  }
  const row = q("SELECT * FROM riders WHERE key=?", key)[0];
  const invalid = () => fail("Проверь ник, пароль или резервный код.", 401);
  if (action === "register" && row) return fail("Этот ник уже занят.");
  if (action === "recover" && (!row || !timingSafeEqual(row.recovery, await sha256Hex(clean(data.code, 64))))) return invalid();
  const salt = action === "login" && row ? row.salt : randomHex();
  const pw = await derivePassword(pass, salt, secret);
  const recovery = action === "login" ? null : randomHex();
  const rh = recovery && (await sha256Hex(recovery));
  const next = randomHex();
  const th = await sha256Hex(next);
  const days = data.remember ? 30 : 1;
  const current = q("SELECT * FROM riders WHERE key=?", key)[0];
  if (action === "login" && (!current || !timingSafeEqual(current.pw, pw))) return invalid();
  if (action === "register" && current) return fail("Этот ник уже занят.");
  if (action === "recover" && !timingSafeEqual(current?.recovery, row.recovery)) return invalid();
  storage.transactionSync(() => {
    if (action === "register") {
      q("INSERT INTO riders(nick,key,salt,pw,recovery,created) VALUES(?,?,?,?,?,?)", nick, key, salt, pw, rh, now);
    }
    if (action === "recover") {
      q("UPDATE riders SET salt=?,pw=?,recovery=? WHERE id=?", salt, pw, rh, row.id);
      q("DELETE FROM sessions WHERE uid=?", row.id);
    }
    q("DELETE FROM sessions WHERE token=? OR expires<=?", session, now);
    q("INSERT INTO sessions SELECT ?,id,? FROM riders WHERE key=?", th, now + days * 86400000, key);
  });
  return Response.json({ nick: current?.nick || nick, created: current?.created || now, recovery, next });
}

export async function handleAccountSecurity({ action, data, actor, me, admin, session, q, secret, limited }) {
  if (action === "visibility") {
    if (typeof data.public !== "boolean" || typeof data.awards !== "boolean") return fail("Проверь видимость профиля.");
    q("INSERT OR REPLACE INTO profile_visibility VALUES(?,?,?)", me.nick, +data.public, +data.awards);
    return Response.json({ ok: true });
  }
  if (action === "logoutAll" && !admin) {
    q("DELETE FROM sessions WHERE uid=?", actor.uid);
    return Response.json({ clear: true });
  }
  if (action === "renewRecovery" && !admin) {
    if (limited("renew:" + me.nick, 6)) return fail("Повтори через 10 минут.", 429);
    const row = q("SELECT id,salt,pw FROM riders WHERE nick=?", me.nick)[0];
    if (!row || typeof data.password !== "string" || data.password.length > 128 || !timingSafeEqual(await derivePassword(data.password, row.salt, secret), row.pw)) {
      return fail("Проверь текущий пароль.", 401);
    }
    const recovery = randomHex();
    const hash = await sha256Hex(recovery);
    if (!q(
      "UPDATE riders SET recovery=? WHERE id=? AND pw=? AND EXISTS (SELECT 1 FROM sessions WHERE token=? AND uid=? AND expires>?) RETURNING id",
      hash,
      row.id,
      row.pw,
      session,
      row.id,
      Date.now(),
    ).length) {
      return fail("Войди повторно.", 401);
    }
    return Response.json({ recovery });
  }
  return null;
}
