export { Riders } from "./community.mjs";
export { CoverHistory } from "./lib/cover-history.mjs";

import "../assets/deployment.js";
import { cookieToken, redirect, resolveDeployment, securityHeaders, stripCookie } from "./lib/http.mjs";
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
import { handleRidersProxy, ownerPanel, reportsPage } from "./lib/admin-pages.mjs";
import { handleAdminTelegramTest, handleTelegramWebhook } from "./lib/telegram-bot.mjs";
import {
  handleAdminNewsQueueAction,
  handleAdminNewsQueueInitTopic,
  handleAdminNewsQueueList,
  handleNewsQueueIngest,
  handlePublicApprovedNews,
} from "./lib/news-queue-api.mjs";

export async function handleAdminRequest(request, env, upstreamFetch = fetch) {
  const { site, siteOrigin } = resolveDeployment(env);
  const { ADMIN_USERNAME: username, ADMIN_EMAIL: email, ADMIN_SESSION_SECRET: secret } = env;
  const passwordDigest = env.ADMIN_PASSWORD_PBKDF2 ?? env.ADMIN_PASSWORD_SHA256;
  const url = new URL(request.url);
  const adminReady = Boolean(
    username
    && email
    && secret
    && (env.ADMIN_PASSWORD_PBKDF2 != null ? saltedPassword : /^[a-f0-9]{64}$/).test(passwordDigest || ""),
  );
  if (url.pathname === "/api/telegram/webhook") {
    return handleTelegramWebhook(request, env);
  }
  if (url.pathname === "/api/news/approved") {
    return handlePublicApprovedNews(request, url, env, siteOrigin);
  }
  if (url.pathname === "/api/admin/news-queue/ingest") {
    return handleNewsQueueIngest(request, env);
  }
  if (!adminReady && !url.pathname.startsWith("/api/riders/")) {
    return new Response("Вход администратора пока не настроен.", { status: 503, headers: securityHeaders() });
  }
  const account = adminReady ? { nick: username, email: email.trim().toLowerCase() } : null;
  const token = cookieToken(request, cookieName);
  if (adminReady && token && env.RIDERS && request.method !== "OPTIONS") {
    const expires = await getSessionExpiry(token, secret);
    if (expires) {
      const logout = request.method === "POST" && url.pathname === "/logout" && request.headers.get("origin") === url.origin;
      let revoked = false;
      try {
        // Respect revocations recorded before linked session IDs were introduced.
        const legacy = !logout && (await adminControl(env, "check", { token })).revoked;
        revoked = legacy || !(await linkedExpiry(token, secret, "", env, logout));
      } catch {
        return new Response("Сервис проверки сессии временно недоступен.", {
          status: 503,
          headers: securityHeaders({ "Content-Type": "text/plain; charset=utf-8" }),
        });
      }
      if (!logout && (revoked || expires > Date.now() + adminSeconds * 1000)) {
        request = stripCookie(request, cookieName);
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
  if (url.pathname === "/api/admin/telegram-test") {
    return handleAdminTelegramTest(request, url, env, secret, siteOrigin);
  }
  if (url.pathname === "/api/admin/news-queue") {
    return handleAdminNewsQueueList(request, url, env, secret, siteOrigin);
  }
  if (url.pathname === "/api/admin/news-queue/action") {
    return handleAdminNewsQueueAction(request, url, env, secret, siteOrigin);
  }
  if (url.pathname === "/api/admin/news-queue/init-topic") {
    return handleAdminNewsQueueInitTopic(request, url, env, secret, siteOrigin);
  }

  if (request.method === "GET" && url.pathname === "/login") return ownerPanel(site);
  const isPage = url.pathname === "/" || url.pathname === "/index.html";
  if (request.method === "POST") {
    if (request.headers.get("origin") !== url.origin) return new Response(null, { status: 403, headers: securityHeaders() });
    if (url.pathname === "/logout") {
      return redirect("/", `${cookieName}=; Max-Age=0; ${cookieAttributes}`);
    }
    if (url.pathname === "/login") {
      let status;
      try {
        status = await checkCredentials(request, account, passwordDigest, env);
      } catch {
        return new Response("Сервис входа временно недоступен.", {
          status: 503,
          headers: securityHeaders({ "Content-Type": "text/plain; charset=utf-8" }),
        });
      }
      if (status === 429) return new Response("Слишком много попыток. Повтори через 10 минут.", { status, headers: securityHeaders() });
      if (status !== 200) return new Response(null, { status, headers: securityHeaders() });
      return redirect("/#/admin", await createAdminCookie(secret));
    }
  }
  if (request.method !== "GET") return new Response(null, { status: 405, headers: securityHeaders() });
  const expiresAt = await getSessionExpiry(cookieToken(request, cookieName), secret);
  if (!expiresAt) {
    return isPage ? ownerPanel(site) : new Response(null, { status: 401, headers: securityHeaders() });
  }
  if (isPage) {
    const upstream = await upstreamFetch(site + "/");
    if (!upstream.ok) return new Response("Сайт временно недоступен.", { status: 502, headers: securityHeaders() });
    const html = await upstream.text();
    const responseHeaders = securityHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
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
  if (/^\/info\/[a-z0-9-]+\/?$/.test(url.pathname)) {
    const cleanPath = url.pathname.endsWith("/") ? url.pathname : url.pathname + "/";
    return new Response(null, { status: 303, headers: securityHeaders({ Location: site + cleanPath }) });
  }
  return new Response(null, { status: 404, headers: securityHeaders() });
}

export default { fetch: (request, env) => handleAdminRequest(request, env) };
