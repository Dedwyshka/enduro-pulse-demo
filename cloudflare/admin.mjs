const site = "https://dedwyshka.github.io/enduro-pulse-demo";
const cookieName = "__Host-enduro-admin";
const sessionSeconds = 12 * 60 * 60;
const encoder = new TextEncoder();
const cookieAttributes = "Path=/; HttpOnly; Secure; SameSite=Lax";

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function headers(extra = {}) {
  return {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    ...extra,
  };
}

function loginPage(error = false, status = 200) {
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
${error ? '<p role="alert">Неверный логин или пароль.</p>' : ''}
<form action="/login" method="post">
<label>Логин<input name="username" autocomplete="username" required maxlength="64"></label>
<label>Пароль<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label>
<button type="submit">Войти</button>
</form></main></body></html>`, {
    status,
    headers: headers({
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    }),
  });
}

function signingKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function createSession(secret) {
  const expires = Math.floor(Date.now() / 1000) + sessionSeconds;
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  const payload = `${expires}.${nonce}`;
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(payload));
  return `${payload}.${hex(signature)}`;
}

async function hasSession(request, secret) {
  const prefix = cookieName + "=";
  const cookie = (request.headers.get("cookie") || "").split(/;\s*/).find((entry) => entry.startsWith(prefix));
  const token = cookie?.slice(prefix.length) || "";
  const match = /^(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token);
  if (!match || Number(match[1]) <= Math.floor(Date.now() / 1000)) return false;
  const signature = Uint8Array.from(match[3].match(/../g), (byte) => Number.parseInt(byte, 16));
  return crypto.subtle.verify("HMAC", await signingKey(secret), signature, encoder.encode(`${match[1]}.${match[2]}`));
}

async function passwordMatches(password, expected) {
  const actual = hex(await crypto.subtle.digest("SHA-256", encoder.encode(password)));
  let different = 0;
  for (let index = 0; index < actual.length; index += 1) {
    different |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return different === 0;
}

function redirect(location, cookie) {
  return new Response(null, { status: 303, headers: headers({ Location: location, "Set-Cookie": cookie }) });
}

export async function handleAdminRequest(request, env, upstreamFetch = fetch) {
  const { ADMIN_USERNAME: username, ADMIN_PASSWORD_SHA256: passwordDigest, ADMIN_SESSION_SECRET: secret } = env;
  if (!username || !/^[a-f0-9]{64}$/.test(passwordDigest || "") || !secret) {
    return new Response("Вход администратора пока не настроен.", { status: 503, headers: headers() });
  }
  const url = new URL(request.url);
  const isPage = url.pathname === "/" || url.pathname === "/index.html";
  if (request.method === "POST") {
    if (request.headers.get("origin") !== url.origin) return new Response(null, { status: 403, headers: headers() });
    if (url.pathname === "/logout") {
      return redirect("/", `${cookieName}=; Max-Age=0; ${cookieAttributes}`);
    }
    if (url.pathname === "/login") {
      if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
        return new Response(null, { status: 415, headers: headers() });
      }
      const reader = request.body.getReader();
      const decoder = new TextDecoder();
      let body = "";
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 4096) {
          await reader.cancel();
          return new Response(null, { status: 413, headers: headers() });
        }
        body += decoder.decode(value, { stream: true });
      }
      const form = new URLSearchParams(body + decoder.decode());
      const validPassword = await passwordMatches(form.get("password") || "", passwordDigest);
      if (!validPassword || form.get("username") !== username) return loginPage(true, 401);
      const token = await createSession(secret);
      return redirect("/#/news", `${cookieName}=${token}; Max-Age=${sessionSeconds}; ${cookieAttributes}`);
    }
  }
  if (request.method !== "GET") return new Response(null, { status: 405, headers: headers() });
  if (!(await hasSession(request, secret))) {
    return isPage ? loginPage() : new Response(null, { status: 401, headers: headers() });
  }
  if (isPage) {
    const upstream = await upstreamFetch(site + "/");
    if (!upstream.ok) return new Response("Сайт временно недоступен.", { status: 502, headers: headers() });
    const html = await upstream.text();
    return new Response(html.replace("</head>", '<meta name="enduro-admin" content="1"></head>'), {
      headers: headers({ "Content-Type": "text/html; charset=utf-8" }),
    });
  }
  if (/^\/(?:app\.js|data\.js|styles\.css)$/.test(url.pathname) || url.pathname.startsWith("/assets/")) {
    return upstreamFetch(site + url.pathname + url.search);
  }
  return new Response(null, { status: 404, headers: headers() });
}

export default { fetch: (request, env) => handleAdminRequest(request, env) };
