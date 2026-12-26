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
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#39;");

const DECISION_NAMES = {
  hide: "Скрыто",
  hideDirect: "Скрыто",
  restore: "Восстановлено",
  restoreDirect: "Восстановлено",
  dismiss: "Отклонено",
  deleteReport: "Жалоба удалена",
  resolve: "Решено",
};

function classifyReportReason(text) {
  const t = String(text || "").toLowerCase();
  if (/мошен|развод|кидал|обман|фишинг/.test(t)) return { label: "Мошенничество", cls: "pill-bad" };
  if (/спам|реклам|гараж|куплю|продам|рассыл|бот/.test(t)) return { label: "Спам", cls: "pill-warn" };
  if (/оскорб|травл|мат|хам|груб/.test(t)) return { label: "Оскорбление", cls: "pill-bad" };
  if (/фейк|накрут|выдум|лож|недостовер/.test(t)) return { label: "Фейк", cls: "pill-warn" };
  if (/неактуал|устарел|закрыт|не работа/.test(t)) return { label: "Неактуально", cls: "pill-neutral" };
  return { label: "Нарушение правил", cls: "pill-bad" };
}

function describeModerationTarget(target, context) {
  const raw = String(target || "");
  const parts = raw.split(":");
  const prefix = parts[0] || "";
  const ctxKind = context?.kind || "";
  const snippet = context?.text ? String(context.text).trim().slice(0, 72) : "";
  const shortQuote = snippet ? `«${snippet}${context.text.length > 72 ? "…" : ""}»` : "";

  if (prefix === "review" || ["rentals", "products", "events"].includes(ctxKind)) {
    const sub = prefix === "review" ? parts[1] : ctxKind;
    if (sub === "rentals") return { typeLabel: "Жалоба на отзыв о прокате", section: "Прокаты МО", title: shortQuote ? `Отзыв о прокате: ${shortQuote}` : "Отзыв о прокате" };
    if (sub === "products") return { typeLabel: "Жалоба на отзыв о товаре", section: "Магазины", title: shortQuote ? `Отзыв о товаре: ${shortQuote}` : "Отзыв о товаре" };
    if (sub === "events") return { typeLabel: "Жалоба на отзыв о событии", section: "Прохваты и турниры", title: shortQuote ? `Отзыв о событии: ${shortQuote}` : "Отзыв о событии" };
    return { typeLabel: "Жалоба на отзыв", section: "Отзывы", title: shortQuote ? `Отзыв: ${shortQuote}` : "Отзыв на сайте" };
  }
  if (prefix === "comment" || ctxKind === "comment") {
    return { typeLabel: "Жалоба на комментарий", section: "Новости", title: shortQuote ? `Комментарий к новости: ${shortQuote}` : "Комментарий к новости" };
  }
  if (prefix === "freply" || ctxKind === "reply") {
    return { typeLabel: "Жалоба на ответ в форуме", section: "Форум", title: shortQuote ? `Ответ в форуме: ${shortQuote}` : "Ответ в обсуждении форума" };
  }
  if (prefix === "forum-media" || ctxKind === "forum_media") {
    return { typeLabel: "Модерация медиа форума", section: "Форум", title: shortQuote ? `Медиа в посте форума: ${shortQuote}` : "Медиавложения поста форума" };
  }
  if (prefix === "forum" || ctxKind === "post") {
    return { typeLabel: "Жалоба на пост форума", section: "Форум", title: shortQuote ? `Пост форума: ${shortQuote}` : "Пост на форуме" };
  }
  if (prefix === "rental" || prefix === "rentals") return { typeLabel: "Жалоба на прокат", section: "Прокаты МО", title: "Карточка проката" };
  if (prefix === "event" || prefix === "events") return { typeLabel: "Жалоба на событие", section: "Прохваты и турниры", title: "Карточка события" };
  if (prefix === "news") return { typeLabel: "Жалоба на новость", section: "Новости", title: "Публикация в новостях" };
  if (prefix === "product" || prefix === "products") return { typeLabel: "Жалоба на товар", section: "Магазины", title: "Карточка товара" };
  return { typeLabel: "Жалоба на материал", section: "Сайт", title: shortQuote || "Обращение по материалу на сайте" };
}

function formatMskTime(ts) {
  try {
    return new Date(Number(ts)).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });
  } catch {
    return "";
  }
}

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
  let response;
  try {
    response = await env.RIDERS.getByName("community").fetch("https://riders/", {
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
  } catch {
    return new Response("Сервис жалоб временно недоступен.", { status: 503, headers: h });
  }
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
  let payload;
  try {
    payload = await response.json();
  } catch {
    return new Response("Сервис жалоб вернул некорректный ответ.", { status: 502, headers: h });
  }
  const { reports = [], nextCursor, decisions = [] } = payload || {};
  const reportTitleById = new Map();
  const cards = reports.map((row, idx) => {
    const time = formatMskTime(row.created);
    let reportText = "";
    try { reportText = JSON.parse(row.body)?.text ?? ""; } catch {}
    const desc = describeModerationTarget(row.target, row.context);
    const reason = classifyReportReason(reportText);
    const isHidden = Boolean(row.context?.hiddenBy);
    const statusLabel = isHidden ? "Скрыто" : "Новая";
    reportTitleById.set(row.id, desc.title);
    return `<article class="${isHidden ? "is-hidden" : ""}">
      <div class="meta-top">
        <div class="pills">
          <span class="pill pill-type">${escapeHtml(desc.typeLabel)}</span>
          <span class="pill ${reason.cls}">${escapeHtml(reason.label)}</span>
          <span class="pill ${isHidden ? "pill-ok" : "pill-accent"}">${escapeHtml(statusLabel)}</span>
        </div>
        <small class="idx">${escapeHtml(time)} МСК · #${idx + 1}</small>
      </div>
      <h2>${escapeHtml(desc.title)}</h2>
      ${row.context
        ? `<blockquote><div class="quote-meta">Автор: <strong>${escapeHtml(row.context.author || "Не указан")}</strong> · Раздел: ${escapeHtml(desc.section)}</div>${escapeHtml(row.context.text || "Без текста")}</blockquote>`
        : "<p class=\"muted\">Материал удалён или не найден. Нужна ручная сверка.</p>"}
      <p class="complaint"><strong>Пояснение заявителя</strong> (${escapeHtml(row.author || "Участник")}): ${escapeHtml(reportText || "Без комментария")}</p>
      <form method="post" action="/reports"><input type="hidden" name="id" value="${escapeHtml(row.id)}">
        <label>Причина решения <input name="reason" maxlength="500" placeholder="Укажите основание решения..." required></label>
        <div class="actions">
        ${row.context?.hiddenBy === row.id
          ? '<button class="btn-secondary" name="decision" value="restore">Восстановить материал</button>'
          : (row.context && !row.context.hiddenBy ? '<button class="btn-primary" name="decision" value="hide">Скрыть контент</button>' : "")
            + '<button class="btn-secondary" name="decision" value="dismiss">Отклонить жалобу</button>'}
        </div>
      </form></article>`;
  }).join("");

  const log = decisions.map((d, idx) => {
    const decisionName = DECISION_NAMES[d.decision] || "Обработано";
    const resolvedTitle = d.target || d.context
      ? describeModerationTarget(d.target || "", d.context).title
      : "";
    const subjectTitle = reportTitleById.get(d.report) || resolvedTitle || "Материал сообщества";
    return `<li><span class="pill pill-neutral">${escapeHtml(decisionName)}</span> <strong>${escapeHtml(subjectTitle)}</strong> · ${escapeHtml(d.reason || "Без комментария")}<br><small>${escapeHtml(formatMskTime(d.created))} МСК · Модератор: ${escapeHtml(d.moderator || "Администратор")} · #${idx + 1}</small></li>`;
  }).join("");

  return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Модерация жалоб · ENDURO.PULSE</title>
    <style>body{margin:32px auto;padding:0 20px;max-width:820px;background:#0d0e10;color:#fafafa;font:15px/1.5 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}
    a{color:#ff7b72;text-decoration:none}a:hover{text-decoration:underline}small{color:#9ca3af}
    nav{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid #26292d}
    article{padding:20px;border:1px solid #2c3035;border-left:3px solid #ff493e;background:#16181b;border-radius:10px;margin:14px 0}
    article.is-hidden{border-left-color:#22c55e}
    .meta-top{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}
    .pills{display:flex;gap:6px;flex-wrap:wrap}
    .pill{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid #34383c;background:#202327;color:#e5e7eb}
    .pill-type{background:#1f242c;color:#93c5fd;border-color:#2c3b52}
    .pill-accent{background:#3b1a17;color:#ff8a80;border-color:#6e2822}
    .pill-warn{background:#3a2a12;color:#fbbf24;border-color:#694a1c}
    .pill-bad{background:#3b181b;color:#f87171;border-color:#6e262c}
    .pill-ok{background:#143322;color:#4ade80;border-color:#1f5738}
    .pill-neutral{background:#23262a;color:#cbd5e1}
    .idx{font-variant-numeric:tabular-nums}
    h1{font-size:22px;margin:0 0 12px}h2{font-size:17px;margin:0 0 10px;line-height:1.35}
    blockquote{margin:10px 0;padding:10px 14px;border-left:2px solid #4b5563;background:#111315;border-radius:6px;white-space:pre-wrap}
    .quote-meta{font-size:12px;color:#9ca3af;margin-bottom:6px}
    .complaint{margin:10px 0 14px;font-size:14px;color:#d1d5db}
    .muted{color:#9ca3af;font-size:14px}
    form{display:grid;gap:10px}label{display:grid;gap:6px;font-size:13px;color:#cbd5e1}
    input{display:block;width:100%;box-sizing:border-box;padding:10px 12px;font:inherit;border-radius:8px;border:1px solid #34383c;background:#0d0e10;color:#fafafa}
    .actions{display:flex;gap:8px;flex-wrap:wrap}
    button{border:1px solid transparent;border-radius:8px;font-weight:600;padding:9px 14px;cursor:pointer;font:inherit;font-size:14px}
    .btn-primary{background:#ff493e;color:#160908}.btn-secondary{background:#23262a;color:#f3f4f6;border-color:#3a3f45}
    details{margin-top:20px;padding:14px;border:1px solid #2c3035;border-radius:10px;background:#141619}
    summary{cursor:pointer;font-weight:600}ol{padding-left:20px;display:grid;gap:10px}</style>
    <nav><a href="${escapeHtml(site)}/#/home">← Вернуться на сайт</a><a href="${escapeHtml(site)}/#/admin/reports">Открыть в панели управления</a></nav>
    <h1>Очередь модерации · ${reports.length}</h1>${cards || "<p class=\"muted\">Открытых жалоб нет — на сайте чисто.</p>"}${nextCursor ? `<a href="/reports?cursor=${encodeURIComponent(nextCursor)}">Ещё жалобы</a>` : ""}<details><summary>Последние решения (${decisions.length})</summary><ol>${log || "<li>Решений пока нет.</li>"}</ol></details></html>`, { headers: h });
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
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...h, Allow: "POST, OPTIONS" } });
  }
  const contentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return new Response(null, { status: 415, headers: h });
  }
  const maxBodyBytes = action === "publish" ? 96 * 1024 : action === "prefsSave" ? 72 * 1024 : 20000;
  const rawBody = await readRequestText(request, maxBodyBytes);
  if (rawBody === null) return new Response(null, { status: 413, headers: h });
  let data;
  try { data = JSON.parse(rawBody); } catch {}
  if (!data || typeof data !== "object" || Array.isArray(data)) return new Response(null, { status: 400, headers: h });
  let admin = false;
  if (adminReady) {
    try {
      if (origin === siteOrigin) {
        admin = Boolean(await linkedExpiry(bearerToken(request), secret, "news.", env));
      } else {
        const cookieOk = Boolean(await getSessionExpiry(cookieToken(request, cookieName), secret));
        admin = cookieOk || Boolean(await linkedExpiry(bearerToken(request), secret, "news.", env));
      }
    } catch {
      return Response.json({ error: "Проверка сессии временно недоступна." }, { status: 503, headers: h });
    }
  }
  if (!env.RIDERS || (["register", "recover", "login", "renewRecovery"].includes(action) && (!username || !(env.RIDER_PEPPER || secret)))) {
    return Response.json({ error: "Клуб временно недоступен. Попробуй позже." }, { status: 503, headers: h });
  }
  const token = cookieToken(request, "__Host-rider");
  let result;
  let parsed;
  try {
    result = await env.RIDERS.getByName("community").fetch("https://riders/", {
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
    parsed = await result.json();
  } catch {
    return Response.json({ error: "Клуб временно недоступен. Попробуй позже." }, { status: 503, headers: h });
  }
  const { next, clear, maxAge, ...body } = parsed && typeof parsed === "object" ? parsed : {};
  if (next || clear) {
    const cookieMaxAge = clear
      ? "; Max-Age=0"
      : Number.isSafeInteger(maxAge) && maxAge > 0
        ? `; Max-Age=${maxAge}`
        : data.remember ? "; Max-Age=2592000" : "";
    h["Set-Cookie"] = "__Host-rider=" + (next || "") + "; " + browserCookieAttributes + cookieMaxAge;
  }
  return Response.json(body, { status: result.status, headers: h });
}
