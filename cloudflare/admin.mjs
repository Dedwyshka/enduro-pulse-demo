export { Riders } from "./community.mjs";
export { CoverHistory } from "./lib/cover-history.mjs";

import "../assets/deployment.js";
import { cookieToken, redirect, securityHeaders } from "./lib/http.mjs";
import {
  adminControl,
  adminSeconds,
  checkCredentials,
  cookieAttributes,
  cookieName,
  createAdminCookie,
  getSessionExpiry,
  linkedExpiry,
  saltedPassword,
} from "./lib/admin-auth.mjs";
import {
  acceptAdminTicket,
  connectSite,
  handleBrowserSession,
  handleSiteSession,
} from "./lib/admin-sessions.mjs";
import { serveCoverHistory } from "./lib/cover-history.mjs";
import { handleRidersProxy, loginPage, reportsPage } from "./lib/admin-pages.mjs";

const { site, siteOrigin } = globalThis.EnduroDeployment;

export async function handleAdminRequest(request, env, upstreamFetch = fetch) {
  const { ADMIN_USERNAME: username, ADMIN_EMAIL: email, ADMIN_SESSION_SECRET: secret } = env;
  const passwordDigest = env.ADMIN_PASSWORD_PBKDF2 ?? env.ADMIN_PASSWORD_SHA256;
  const url = new URL(request.url);
  const adminReady = Boolean(
    username
    && email
    && secret
    && (env.ADMIN_PASSWORD_PBKDF2 != null ? saltedPassword : /^[a-f0-9]{64}$/).test(passwordDigest || ""),
  );
  if (!adminReady && !url.pathname.startsWith("/api/riders/")) {
    return new Response("Вход администратора пока не настроен.", { status: 503, headers: securityHeaders() });
  }
  const account = adminReady ? { nick: username, email: email.trim().toLowerCase() } : null;
  const token = cookieToken(request, cookieName);
  if (adminReady && token && env.RIDERS) {
    const expires = await getSessionExpiry(token, secret);
    if (expires) {
      const logout = request.method === "POST" && url.pathname === "/logout" && request.headers.get("origin") === url.origin;
      // Respect revocations recorded before linked session IDs were introduced.
      const legacy = !logout && (await adminControl(env, "check", { token })).revoked;
      const revoked = legacy || !(await linkedExpiry(token, secret, "", env, logout));
      if (!logout && (revoked || expires > Date.now() + adminSeconds * 1000)) {
        request = new Request(request, { headers: new Headers(request.headers) });
        request.headers.delete("cookie");
      }
    }
  }

  if (url.pathname === "/admin-handoff") return acceptAdminTicket(request, env, secret, site, siteOrigin);
  if (url.pathname === "/reports") return reportsPage(request, url, env, secret, site);
  if (url.pathname.startsWith("/api/riders/")) {
    return handleRidersProxy(request, url, env, { adminReady, username, secret, siteOrigin });
  }
  if (request.method === "GET" && url.pathname === "/connect-site") return connectSite(request, url, secret, site);
  if (["/api/admin/browser-session", "/api/admin/browser-session/logout"].includes(url.pathname)) {
    return handleBrowserSession(request, url, env, account, secret, siteOrigin);
  }
  if (url.pathname === "/api/admin/session") {
    return handleSiteSession(request, url, account, passwordDigest, secret, env, siteOrigin);
  }
  if (url.pathname === "/api/admin/cover-history") {
    return serveCoverHistory(request, url, env, secret, siteOrigin);
  }

  const isPage = url.pathname === "/" || url.pathname === "/index.html";
  if (request.method === "POST") {
    if (request.headers.get("origin") !== url.origin) return new Response(null, { status: 403, headers: securityHeaders() });
    if (url.pathname === "/logout") {
      return redirect("/", `${cookieName}=; Max-Age=0; ${cookieAttributes}`);
    }
    if (url.pathname === "/login") {
      const status = await checkCredentials(request, account, passwordDigest, env);
      if (status === 429) return new Response("Слишком много попыток. Повтори через 10 минут.", { status, headers: securityHeaders() });
      if (status === 401) return loginPage(true, status, env.ADMIN_TOTP_BASE32 != null);
      if (status !== 200) return new Response(null, { status, headers: securityHeaders() });
      return redirect("/#/news", await createAdminCookie(secret));
    }
  }
  if (request.method !== "GET") return new Response(null, { status: 405, headers: securityHeaders() });
  const expiresAt = await getSessionExpiry(cookieToken(request, cookieName), secret);
  if (!expiresAt) {
    return isPage ? loginPage(false, 200, env.ADMIN_TOTP_BASE32 != null) : new Response(null, { status: 401, headers: securityHeaders() });
  }
  if (isPage) {
    const upstream = await upstreamFetch(site + "/");
    if (!upstream.ok) return new Response("Сайт временно недоступен.", { status: 502, headers: securityHeaders() });
    const html = await upstream.text();
    const responseHeaders = securityHeaders({ "Content-Type": "text/html; charset=utf-8" });
    if (upstream.headers.has("X-Enduro-Version")) {
      responseHeaders["X-Enduro-Version"] = upstream.headers.get("X-Enduro-Version");
    }
    return new Response(html.replace("</head>", '<meta name="enduro-admin" content="1"></head>'), {
      headers: responseHeaders,
    });
  }
  if (/^\/(?:app\.js|data\.js|styles\.css)$/.test(url.pathname) || url.pathname.startsWith("/assets/")) {
    return upstreamFetch(site + url.pathname + url.search);
  }
  return new Response(null, { status: 404, headers: securityHeaders() });
}

export default { fetch: (request, env) => handleAdminRequest(request, env) };
