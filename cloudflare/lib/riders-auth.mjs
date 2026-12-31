import { emailKey, verifyCode } from "./riders-mail.mjs";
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
      q("INSERT INTO riders(nick,key,salt,pw,recovery,created) VALUES(?,?,?,?,?,?)", nick, nick.toLowerCase(), randomHex(), randomHex(), null, now);
      q("INSERT INTO telegram_links SELECT ?,id FROM riders WHERE nick=?", subject, nick);
    }
    q("DELETE FROM sessions WHERE expires<=?", now);
    q("INSERT INTO sessions SELECT ?,id,? FROM riders WHERE nick=?", hash, now + 86400000, nick);
  });
  return Response.json({ nick, next, maxAge: 86400, created: linked?.created || now });
}

export async function handleAccountAuth({ action, data, ip, now, session, q, storage, secret, owner, limited }) {
  if (action === "logout") {
    q("DELETE FROM sessions WHERE token=? OR expires<=?", session, now);
    return Response.json({ clear: true });
  }
  const login = action === "login", register = action === "register", bind = action === "bindEmail";
  const identifier = clean(data.nick, 255);
  const byEmail = login && identifier.includes("@");
  const address = await emailKey(byEmail ? identifier : data.email, secret);
  const invalid = () => fail("Проверь ник или почту и пароль.", 401);
  const badCode = () => fail("Проверь почту и код из письма или запроси новый.", 401);
  if (limited("ip:" + ip, 30)) return fail("Слишком много попыток. Попробуй через 10 минут.", 429);
  const needsEmail = !login && (!register || ![undefined, ""].includes(data.email) || Boolean(data.code));
  if (needsEmail && !address) return fail("Укажи адрес электронной почты.");
  const findByMail = () => q("SELECT riders.* FROM rider_emails JOIN riders ON riders.id=uid WHERE address=?", address)[0];
  const row = byEmail || action === "resetPassword" ? findByMail() :
    q("SELECT * FROM riders WHERE key=?", identifier.toLowerCase())[0];
  const nick = row?.nick || identifier;
  const key = nick.toLowerCase();
  if (limited("nick:" + (row?.key || (byEmail ? address : key)), 12)) return fail("Слишком много попыток. Попробуй через 10 минут.", 429);
  if (register) {
    const reserved = [...Object.getOwnPropertyNames(Object.prototype), "prototype", owner || ""];
    if (!/^[\p{L}][\p{L}0-9_-]{2,31}$/u.test(identifier) || reserved.some(n => n.toLowerCase() === key)) {
      return fail("Ник должен начинаться с буквы. Используй от 3 до 32 букв, цифр, дефисов или подчёркиваний.");
    }
    if (row) return fail("Этот ник уже занят.");
  }
  const pass = data.password;
  if (typeof pass !== "string" || pass.length < 12 || pass.length > 128) return fail("Пароль должен содержать от 12 до 128 символов.");
  const hash = needsEmail ? await verifyCode(q, address, action, data.code, secret) : null;
  if (needsEmail && !hash) return badCode();
  const salt = (login || bind) && row ? row.salt : randomHex();
  const pw = await derivePassword(pass, salt, secret);
  const next = randomHex();
  const th = await sha256Hex(next);
  const finish = () => {
    const current = q("SELECT * FROM riders WHERE key=?", key)[0];
    if (needsEmail && !q("DELETE FROM mail_codes WHERE address=? AND purpose=? AND hash=? AND expires>? RETURNING hash", address, action, hash, Date.now()).length) return badCode();
    if (login || bind) {
      if (!row || current?.id !== row.id || !timingSafeEqual(current.pw, pw)) return invalid();
    }
    if (register || bind) {
      if (address && findByMail()) return fail("Почта уже привязана. Войди или сбрось пароль.");
      if (register) {
        if (current) return fail("Этот ник уже занят.");
        q("INSERT INTO riders(nick,key,salt,pw,created) VALUES(?,?,?,?,?)", nick, key, salt, pw, now);
      } else if (q("SELECT 1 FROM rider_emails WHERE uid=?", row.id).length) {
        return fail("К аккаунту уже привязана почта.");
      }
      if (address) q("INSERT INTO rider_emails SELECT id,? FROM riders WHERE key=?", address, key);
      if (bind) return Response.json({ linked: true });
    }
    if (action === "resetPassword") {
      if (!row || findByMail()?.id !== row.id) return badCode();
      q("UPDATE riders SET salt=?,pw=? WHERE id=?", salt, pw, row.id);
      q("DELETE FROM sessions WHERE uid=?", row.id);
      return Response.json({ changed: true });
    }
    q("DELETE FROM sessions WHERE token=? OR expires<=?", session, now);
    q("INSERT INTO sessions SELECT ?,id,? FROM riders WHERE key=?", th, now + (data.remember ? 30 : 1) * 86400000, key);
    return Response.json({ nick, created: current?.created || now, next });
  };
  let response;
  storage.transactionSync(() => { response = finish(); });
  return response;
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
  return null;
}
