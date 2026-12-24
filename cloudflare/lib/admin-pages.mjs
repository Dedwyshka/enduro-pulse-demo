import {
  bearerToken,
  cookieToken,
  readRequestText,
  securityHeaders,
  siteApiPreflight,
} from "./http.mjs";
import { browserCookieAttributes, cookieName, getSessionExpiry, linkedExpiry } from "./admin-auth.mjs";

const escapeHtml = (value) => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

export function loginPage(error = false, status = 200, otp = false) {
  return new Response(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Вход администратора · Enduro Pulse</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#171614;color:#eee9e4;font:1rem system-ui,sans-serif}
main{width:min(24rem,calc(100% - 3rem))}h1{font-size:clamp(1.7rem,5vw,2.4rem);line-height:1.15;margin:.4rem 0 1.8rem}
form,label{display:grid;gap:.45rem}form{gap:1rem}input,button{box-sizing:border-box;font:inherit;border:1px solid #736d67;border-radius:.35rem;padding:.7rem;background:#252321;color:inherit}
button{background:#ff655a;color:#191311;font-weight:700;cursor:pointer;border-color:transparent;margin-top:.3rem}
:focus-visible{outline:2px solid #ff948c;outline-offset:3px}[role=alert]{color:#ff948c}
</style></head>
<body><main><span>Enduro Pulse</span><h1>Вход администратора</h1>
${error ? '<p role="alert">Проверь данные для входа.</p>' : ""}
<form action="/login" method="post">
<label>Почта или логин<input name="username" autocomplete="username" required maxlength="128"></label>
<label>Пароль<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label>
${otp ? '<label>Код из приложения<input name="otp" autocomplete="one-time-code" inputmode="numeric" required maxlength="6"></label>' : ""}
<button type="submit">Войти</button>
</form></main></body></html>`, {
    status,
    headers: securityHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    }),
  });
}

export async function reportsPage(request, url, env, secret, site) {
  const h = securityHeaders({
    "Content-Type": "text/html; charset=utf-8",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
  if (!(await getSessionExpiry(cookieToken(request, cookieName), secret))) {
    return loginPage(false, 200, env.ADMIN_TOTP_BASE32 != null);
  }
  const post = request.method === "POST";
  if (post && request.headers.get("origin") !== url.origin) return new Response(null, { status: 403, headers: h });
  if (!post && request.method !== "GET") return new Response(null, { status: 405, headers: h });
  if (!env.RIDERS) return new Response("Сервис жалоб временно недоступен.", { status: 503, headers: h });
  let rawBody = "";
  if (post) {
    rawBody = await readRequestText(request, 8192);
    if (rawBody === null) return new Response(null, { status: 413, headers: h });
  }
  const form = new URLSearchParams(rawBody);
  const target = form.get("id");
  if (post && !target) return new Response(null, { status: 400, headers: h });
  const response = await env.RIDERS.getByName("community").fetch("https://riders/", {
    method: "POST",
    body: JSON.stringify({
      moderator: true,
      action: post ? "resolve" : "reports",
      data: {
        target,
        decision: form.get("decision"),
        reason: form.get("reason"),
        cursor: url.searchParams.get("cursor"),
      },
    }),
  });
  if (!response.ok) {
    const message = response.status === 409
      ? "Решение уже изменилось. Обновите список жалоб."
      : "Проверьте материал и укажите причину решения.";
    return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8"><p>${message}</p><a href="/reports">К жалобам</a></html>`, {
      status: response.status,
      headers: h,
    });
  }
  if (post) return new Response(null, { status: 303, headers: { ...h, Location: "/reports" } });
  const { reports, nextCursor, decisions = [] } = await response.json();
  const cards = reports.map((row) => {
    const time = new Date(row.created).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });
    let reportText = "";
    try { reportText = JSON.parse(row.body)?.text ?? ""; } catch {}
    return `<article><small>${escapeHtml(time)} МСК · Отправитель ${escapeHtml(row.author)}</small>
      <h2>${escapeHtml(row.target)}</h2><p>${escapeHtml(reportText)}</p>
      ${row.context
        ? `<blockquote>${escapeHtml(row.context.author)} · ${escapeHtml(row.context.id)}<br>${escapeHtml(row.context.text || "Без текста")}</blockquote>`
        : "<p>Материал не найден. Нужна ручная сверка.</p>"}
      <form method="post" action="/reports"><input type="hidden" name="id" value="${escapeHtml(row.id)}">
        <label>Причина решения <input name="reason" maxlength="500" required></label>
        ${row.context?.hiddenBy === row.id
          ? '<button name="decision" value="restore">Вернуть материал</button>'
          : (row.context && !row.context.hiddenBy ? '<button name="decision" value="hide">Скрыть материал</button> ' : "")
            + '<button name="decision" value="dismiss">Отклонить жалобу</button>'}
      </form></article>`;
  }).join("");
  const names = { hide: "Скрыто", restore: "Возвращено", dismiss: "Отклонено" };
  const log = decisions.map(
    (d) => `<li>${escapeHtml(new Date(d.created).toISOString())} · ${escapeHtml(d.moderator)} · ${escapeHtml(names[d.decision])} · ${escapeHtml(d.entry || d.report)} · ${escapeHtml(d.reason)}</li>`,
  ).join("");
  return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Жалобы · ENDURO.PULSE</title>
    <style>body{margin:40px auto;padding:0 20px;max-width:760px;background:#0d0e10;color:#fafafa;font:16px/1.5 system-ui;overflow-wrap:anywhere}
    a,small{color:#bdc1c6}nav{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:8px}article{padding:22px;border:1px solid #34383c;background:#17191c;border-radius:12px;margin:12px 0}
    form{display:flex;flex-wrap:wrap;gap:12px}label{width:100%}input{display:block;width:100%;box-sizing:border-box;padding:10px;font:inherit}p{white-space:pre-wrap}h2{font-size:18px}button{background:#ff493e;color:#160908;border:0;border-radius:8px;font-weight:bold;padding:12px;cursor:pointer}</style>
    <nav><a href="${site}/#/news">← На сайт</a><a href="/#/news">В админку</a></nav><h1>Жалобы · ${reports.length}</h1>${cards || "<p>Открытых жалоб нет.</p>"}${nextCursor ? `<a href="/reports?cursor=${encodeURIComponent(nextCursor)}">Ещё жалобы</a>` : ""}<details><summary>Последние решения</summary><ol>${log}</ol></details></html>`, { headers: h });
}

export async function handleRidersProxy(request, url, env, { adminReady, username, secret, siteOrigin }) {
  const origin = request.headers.get("origin");
  if (origin !== siteOrigin && origin !== url.origin) return new Response(null, { status: 403, headers: securityHeaders() });
  const h = securityHeaders({
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  });
  if (request.method === "OPTIONS") return siteApiPreflight(h);
  const routeMatch = /^\/api\/riders\/([A-Za-z]+)$/.exec(url.pathname);
  if (!routeMatch) return new Response(null, { status: 404, headers: h });
  const action = routeMatch[1];
  const contentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (request.method !== "POST" || contentType !== "application/json") {
    return new Response(null, { status: 415, headers: h });
  }
  const maxBodyBytes = action === "prefsSave" ? 72 * 1024 : 20000;
  const rawBody = await readRequestText(request, maxBodyBytes);
  if (rawBody === null) return new Response(null, { status: 413, headers: h });
  let data;
  try { data = JSON.parse(rawBody); } catch {}
  if (!data || typeof data !== "object" || Array.isArray(data)) return new Response(null, { status: 400, headers: h });
  const admin = adminReady && Boolean(
    origin === siteOrigin
      ? await linkedExpiry(bearerToken(request), secret, "news.", env)
      : await getSessionExpiry(cookieToken(request, cookieName), secret),
  );
  if (!env.RIDERS || (["register", "recover", "login", "renewRecovery"].includes(action) && (!username || !(env.RIDER_PEPPER || secret)))) {
    return Response.json({ error: "Клуб временно недоступен. Попробуй позже." }, { status: 503, headers: h });
  }
  const token = cookieToken(request, "__Host-rider");
  const result = await env.RIDERS.getByName("community").fetch("https://riders/", {
    method: "POST",
    body: JSON.stringify({
      action,
      data,
      token,
      admin,
      moderator: admin,
      ip: request.headers.get("cf-connecting-ip") || "local",
    }),
  });
  const { next, clear, ...body } = await result.json();
  if (next || clear) {
    h["Set-Cookie"] = "__Host-rider=" + (next || "") + "; " + browserCookieAttributes + (clear ? "; Max-Age=0" : data.remember ? "; Max-Age=2592000" : "");
  }
  return Response.json(body, { status: result.status, headers: h });
}
