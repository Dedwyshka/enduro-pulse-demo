import {
  bearerToken,
  cookieToken,
  readRequestText,
  redirect,
  securityHeaders,
  sha256Hex,
  siteApiHeaders,
  siteApiPreflight,
} from "./http.mjs";
import {
  adminControl,
  adminSeconds,
  adminTicket,
  browserCookieAttributes,
  browserCookieName,
  browserProofPattern,
  checkCredentials,
  cookieAttributes,
  cookieName,
  createSession,
  getSessionExpiry,
  linkedExpiry,
  logoutProof,
  redeemConnection,
  sessionId,
  siteSessionSeconds,
} from "./admin-auth.mjs";

export async function connectSite(request, url, secret, site) {
  const challenge = url.searchParams.get("challenge") || "";
  if (!browserProofPattern.test(challenge)) return new Response(null, { status: 400, headers: securityHeaders() });
  const rawCookie = cookieToken(request, cookieName);
  const expiresAt = await getSessionExpiry(rawCookie, secret);
  const code = expiresAt
    ? (await createSession(secret, 90, `connect.${challenge}.`, sessionId(rawCookie))).token
    : "unavailable";
  return new Response(null, {
    status: 303,
    headers: securityHeaders({
      // В старом index.html клиент удалял код, не обменяв его на сессию.
      // Версия относится только к странице. Одноразовый код остаётся во фрагменте.
      Location: `${site}/?v=owner-link-1#admin-connect=${code}`,
      "Referrer-Policy": "no-referrer",
    }),
  });
}

export async function handleBrowserSession(request, url, env, account, secret, siteOrigin) {
  if (request.headers.get("origin") !== siteOrigin) return new Response(null, { status: 403, headers: securityHeaders() });
  const responseHeaders = { ...siteApiHeaders(siteOrigin), "Access-Control-Allow-Credentials": "true" };
  if (request.method === "OPTIONS") return siteApiPreflight(responseHeaders);
  if (url.pathname.endsWith("/logout")) {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: responseHeaders });
    const body = await readRequestText(request, 1024);
    if (body === null) return new Response(null, { status: 413, headers: responseHeaders });
    const proof = new URLSearchParams(body).get("logoutProof");
    if (proof !== null) {
      // A retry can arrive after expiry. Verify its signature even in that case.
      const expires = await getSessionExpiry(proof, secret, "logout.", 0);
      if (!expires) return new Response(null, { status: 400, headers: responseHeaders });
      if (!env.RIDERS) return new Response(null, { status: 503, headers: responseHeaders });
      let result;
      try {
        result = await adminControl(env, "revoke", {
          token: sessionId(proof),
          data: { expires: Math.max(expires, Date.now()) + 90000 },
        });
      } catch {
        return new Response(null, { status: 503, headers: responseHeaders });
      }
      if (!result.revoked) return new Response(null, { status: 503, headers: responseHeaders });
    } else {
      try {
        await linkedExpiry(cookieToken(request, browserCookieName), secret, "browser.", env, true);
        await linkedExpiry(bearerToken(request), secret, "news.", env, true);
      } catch {
        return new Response(null, { status: 503, headers: responseHeaders });
      }
    }
    responseHeaders["Set-Cookie"] = `${browserCookieName}=; Max-Age=0; ${browserCookieAttributes}`;
    if (proof !== null) return Response.json({ revoked: true }, { headers: responseHeaders });
    return new Response(null, { status: 204, headers: responseHeaders });
  }

  let expiresAt = 0;
  let source = cookieToken(request, browserCookieName);
  if (request.method === "GET") {
    try {
      expiresAt = await linkedExpiry(source, secret, "browser.", env);
    } catch {
      return new Response(null, { status: 503, headers: responseHeaders });
    }
  } else if (request.method === "POST") {
    const body = await readRequestText(request, 2048);
    if (body === null) return new Response(null, { status: 413, headers: responseHeaders });
    const form = new URLSearchParams(body);
    const verifier = form.get("verifier") || "";
    if (browserProofPattern.test(verifier)) {
      const challenge = await sha256Hex(verifier);
      const code = form.get("code") || "";
      source = code;
      try {
        expiresAt = await linkedExpiry(code, secret, `connect.${challenge}.`, env);
      } catch {
        return new Response(null, { status: 503, headers: responseHeaders });
      }
      if (expiresAt) {
        if (!env.COVER_HISTORY) return new Response(null, { status: 503, headers: responseHeaders });
        try {
          if (!(await redeemConnection(env, code, expiresAt))) expiresAt = 0;
        } catch {
          return new Response(null, { status: 503, headers: responseHeaders });
        }
      }
    }
  } else {
    return new Response(null, { status: 405, headers: responseHeaders });
  }
  if (!expiresAt) return new Response(null, { status: 401, headers: responseHeaders });

  const id = sessionId(source);
  if (request.method === "POST") {
    const browser = await createSession(secret, adminSeconds, "browser.", id);
    expiresAt = browser.expiresAt;
    responseHeaders["Set-Cookie"] = `${browserCookieName}=${browser.token}; Max-Age=${adminSeconds}; ${browserCookieAttributes}`;
  }
  const remaining = Math.floor(expiresAt / 1000) - Math.floor(Date.now() / 1000);
  if (remaining <= 0) return new Response(null, { status: 401, headers: responseHeaders });
  return Response.json(
    {
      ...(await createSession(secret, Math.min(siteSessionSeconds, remaining), "news.", id)),
      account,
      logoutProof: await logoutProof(secret, source),
    },
    { headers: responseHeaders },
  );
}

export async function acceptAdminTicket(request, env, secret, site, siteOrigin) {
  if (request.method !== "POST" || request.headers.get("origin") !== siteOrigin) {
    return new Response(null, { status: 403, headers: securityHeaders() });
  }
  const body = await readRequestText(request, 1024);
  if (body === null) return new Response(null, { status: 413, headers: securityHeaders() });
  const code = new URLSearchParams(body).get("code") || "";
  const match = /^handoff\.(site|reports)\.(\d{13})\.[a-f0-9]{32}\./.exec(code);
  let expiry = 0;
  let redeemed = false;
  const remaining = match && Math.floor(Number(match[2]) / 1000) - Math.floor(Date.now() / 1000);
  try {
    expiry = match ? await linkedExpiry(code, secret, match[0], env) : 0;
    if (expiry && remaining > 0 && remaining <= siteSessionSeconds) {
      redeemed = await redeemConnection(env, code, expiry);
    }
  } catch {
    return new Response("Сервис проверки сессии временно недоступен.", {
      status: 503,
      headers: securityHeaders({ "Content-Type": "text/plain; charset=utf-8" }),
    });
  }
  if (!expiry || remaining <= 0 || remaining > siteSessionSeconds || !redeemed) {
    return new Response("Переход устарел. Открой раздел заново из профиля.", {
      status: 401,
      headers: securityHeaders({ "Content-Type": "text/plain; charset=utf-8" }),
    });
  }
  const { token } = await createSession(secret, remaining, "", sessionId(code));
  return redirect(
    match[1] === "reports" ? "/reports" : site + "/#/news",
    `${cookieName}=${token}; Max-Age=${remaining}; ${cookieAttributes}`,
  );
}

export async function handleSiteSession(request, url, account, passwordDigest, secret, env, siteOrigin) {
  const origin = request.headers.get("origin");
  const fromSite = origin === siteOrigin;
  const fromAdmin = origin === url.origin || (!origin && request.method === "GET");
  if (!fromSite && !fromAdmin) return new Response(null, { status: 403, headers: securityHeaders() });
  const responseHeaders = fromSite ? siteApiHeaders(siteOrigin) : securityHeaders();
  const remember = url.searchParams.get("remember") === "1";
  if (fromSite && remember) responseHeaders["Access-Control-Allow-Credentials"] = "true";
  if (request.method === "OPTIONS") {
    return fromSite ? siteApiPreflight(responseHeaders) : new Response(null, { status: 405, headers: responseHeaders });
  }
  if (request.method === "POST") {
    let status;
    try {
      status = await checkCredentials(request, account, passwordDigest, env);
    } catch {
      return new Response(null, { status: 503, headers: responseHeaders });
    }
    if (status !== 200) return new Response(null, { status, headers: responseHeaders });
    if (fromAdmin) {
      const adminSession = await createSession(secret, adminSeconds);
      const newsSession = await createSession(secret, siteSessionSeconds, "news.", sessionId(adminSession.token));
      responseHeaders["Set-Cookie"] = `${cookieName}=${adminSession.token}; Max-Age=${adminSeconds}; ${cookieAttributes}`;
      return Response.json(
        {
          token: newsSession.token,
          expiresAt: adminSession.expiresAt,
          account,
          dedicated: true,
          logoutProof: await logoutProof(secret, adminSession.token),
        },
        { headers: responseHeaders },
      );
    }
    const session = await createSession(secret, siteSessionSeconds, "news.");
    if (remember) {
      const { token } = await createSession(secret, adminSeconds, "browser.", sessionId(session.token));
      responseHeaders["Set-Cookie"] = `${browserCookieName}=${token}; Max-Age=${adminSeconds}; ${browserCookieAttributes}`;
    }
    const ticket = env.COVER_HISTORY && (await adminTicket(secret, session.token, session.expiresAt, "site"));
    return Response.json(
      { ...session, account, ticket, logoutProof: await logoutProof(secret, session.token) },
      { headers: responseHeaders },
    );
  }
  if (request.method === "GET") {
    if (fromAdmin) {
      const expiresAt = await getSessionExpiry(cookieToken(request, cookieName), secret);
      return expiresAt
        ? Response.json({ expiresAt, account, dedicated: true }, { headers: responseHeaders })
        : new Response(null, { status: 401, headers: responseHeaders });
    }
    let expiresAt = 0;
    try {
      expiresAt = await linkedExpiry(bearerToken(request), secret, "news.", env);
    } catch {
      return new Response(null, { status: 503, headers: responseHeaders });
    }
    if (expiresAt && url.searchParams.get("handoff") === "reports") {
      const ticket = await adminTicket(secret, bearerToken(request), expiresAt, "reports");
      return Response.json({ ticket }, { headers: responseHeaders });
    }
    return expiresAt
      ? Response.json(
          { expiresAt, account, logoutProof: env.RIDERS ? await logoutProof(secret, bearerToken(request)) : undefined },
          { headers: responseHeaders },
        )
      : new Response(null, { status: 401, headers: responseHeaders });
  }
  return new Response(null, { status: 405, headers: responseHeaders });
}
