import { encoder, hex, fail, timingSafeEqual } from "./http.mjs";

async function digest(secret, value) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

export async function emailKey(value, secret) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(email)) return "";
  return digest(secret, "email:" + email);
}

const subjects = new Map([
  ["register", "Регистрация"],
  ["resetPassword", "Смена пароля"],
  ["bindEmail", "Привязка почты"],
]);

export async function sendCode({ data, env, q, secret, limited, ip, now }) {
  const purpose = data.purpose;
  if (!subjects.has(purpose)) return fail("Проверь действие.");
  const address = await emailKey(data.email, secret);
  if (!address) return fail("Проверь адрес почты.");
  const unavailable = () => fail("Не удалось отправить письмо. Попробуй позже.", 503);
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return unavailable();
  if (limited("mail-ip:" + ip, 12) || limited("mail-to:" + address, 4) || limited("mail-total", 250)) {
    return fail("Слишком много писем. Повтори через 10 минут.", 429);
  }
  const email = data.email.trim().toLowerCase();
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  const hash = await digest(secret, [purpose, address, code].join(":"));
  q("DELETE FROM mail_codes WHERE expires<=?", now);
  q("INSERT OR REPLACE INTO mail_codes VALUES(?,?,?,?,0)", address, purpose, hash, now + 600000);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(9000),
      headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.MAIL_FROM, to: [email], subject: subjects.get(purpose) + " в Enduro Pulse",
        text: "Код подтверждения: " + code + "\nОн действует 10 минут. Никому его не сообщай. Если ты не запрашивал письмо, проигнорируй его.",
      }),
    });
    if (!res.ok || !(await res.json()).id) throw Error();
    return Response.json({ sent: true });
  } catch {
    q("DELETE FROM mail_codes WHERE hash=?", hash);
    return unavailable();
  }
}

export async function verifyCode(q, address, purpose, code, secret) {
  if (!address || typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  const hash = await digest(secret, [purpose, address, code].join(":"));
  const row = q("UPDATE mail_codes SET attempts=attempts+1 WHERE address=? AND purpose=? AND expires>? AND attempts<5 RETURNING hash",
    address, purpose, Date.now())[0];
  return row && timingSafeEqual(row.hash, hash) ? hash : null;
}

