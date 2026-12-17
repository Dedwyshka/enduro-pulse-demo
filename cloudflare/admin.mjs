export { Riders } from "./community.mjs";
const site = "https://dedwyshka.github.io/enduro-pulse-demo";
const siteOrigin = new URL(site).origin;
const cookieName = "__Host-enduro-admin";
const browserCookieName = "__Host-enduro-site-admin";
const adminSeconds = 12 * 60 * 60;
const siteSessionSeconds = 60 * 60;
const encoder = new TextEncoder();
const cookieAttributes = "Path=/; HttpOnly; Secure; SameSite=Lax";
const browserCookieAttributes = "Path=/; HttpOnly; Secure; SameSite=None; Partitioned";
const browserProofPattern = /^[a-f0-9]{64}$/;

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

function loginPage(error = false, status = 200, otp = false) {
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
${error ? '<p role="alert">Проверь данные для входа.</p>' : ''}
<form action="/login" method="post">
<label>Почта или логин<input name="username" autocomplete="username" required maxlength="128"></label>
<label>Пароль<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label>
${otp?'<label>Код из приложения<input name="otp" autocomplete="one-time-code" inputmode="numeric" required maxlength="6"></label>':""}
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

// Related signed tokens share a random identifier. Only validated tokens
// may supply it for renewal or revocation.
const sessionId = token => token.split(".").at(-2);
async function createSession(secret, lifetime = adminSeconds, prefix = "", nonce = hex(crypto.getRandomValues(new Uint8Array(16)))) {
  const expires = Math.floor(Date.now() / 1000) + lifetime;
  const payload = `${prefix}${expires}.${nonce}`;
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), encoder.encode(payload));
  return { token: `${payload}.${hex(signature)}`, expiresAt: expires * 1000 };
}

async function createAdminCookie(secret) {
  const { token } = await createSession(secret, adminSeconds);
  return `${cookieName}=${token}; Max-Age=${adminSeconds}; ${cookieAttributes}`;
}

async function getSessionExpiry(token, secret, prefix = "", now = Date.now()) {
  if (!token.startsWith(prefix)) return 0;
  const match = /^(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token.slice(prefix.length));
  if (!match || Number(match[1]) <= Math.floor(now / 1000)) return 0;
  const signature = Uint8Array.from(match[3].match(/../g), (byte) => Number.parseInt(byte, 16));
  const valid = await crypto.subtle.verify("HMAC", await signingKey(secret), signature, encoder.encode(`${prefix}${match[1]}.${match[2]}`));
  return valid ? Number(match[1]) * 1000 : 0;
}

const saltedPassword = /^pbkdf2-sha256:([a-f0-9]{32}):([a-f0-9]{64})$/;

async function passwordMatches(password, expected) {
  const match=saltedPassword.exec(expected);
  let actual;
  if(match){
    const key=await crypto.subtle.importKey("raw",encoder.encode(password),"PBKDF2",false,["deriveBits"]);
    actual=hex(await crypto.subtle.deriveBits({name:"PBKDF2",salt:encoder.encode(match[1]),iterations:100000,hash:"SHA-256"},key,256));
    expected=match[2];
  }else{
    actual=hex(await crypto.subtle.digest("SHA-256",encoder.encode(password)));
  }
  let different = 0;
  for (let index = 0; index < actual.length; index += 1) {
    different |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return different === 0;
}

function redirect(location, cookie) {
  return new Response(null, { status: 303, headers: headers({ Location: location, "Set-Cookie": cookie }) });
}

async function readRequestText(request, maxBytes) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
  return body + decoder.decode();
}

async function adminControl(env,adminControl,options={}){
  const res=await env.RIDERS.getByName("community").fetch("https://riders/",{
    method:"POST",body:JSON.stringify({adminControl,...options})
  });
  if(!res.ok)throw new Error("Проверка сессии недоступна");
  return res.json();
}

// TOTP, RFC 6238. Use a 160-bit Base32 secret. Claim the step atomically across both forms.
async function verifyOwnerCode(env,code){
  const secret=env.ADMIN_TOTP_BASE32;
  if(!env.RIDERS||!/^[A-Z2-7]{32}$/.test(secret)||!/^\d{6}$/.test(code))return false;
  const bits=[...secret].map(ch=>"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5,"0")).join("");
  const raw=Uint8Array.from(bits.match(/.{8}/g),b=>parseInt(b,2));
  const key=await crypto.subtle.importKey("raw",raw,{name:"HMAC",hash:"SHA-1"},false,["sign"]);
  const now=Math.floor(Date.now()/30000);
  for(const step of [now,now-1,now+1]){
    const counter=new DataView(new ArrayBuffer(8));
    counter.setBigUint64(0,BigInt(step));
    const hash=new DataView(await crypto.subtle.sign("HMAC",key,counter));
    const value=(hash.getUint32(hash.getUint8(19)&15)&0x7fffffff)%1000000;
    if(value===Number(code))return (await adminControl(env,"otp",{data:{step}})).allowed;
  }
  return false;
}

async function checkCredentials(request, account, passwordDigest, env) {
  const ip=request.headers.get("cf-connecting-ip")||"local";
  if(env.RIDERS&&!(await adminControl(env,"attempt",{ip})).allowed)return 429;
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return 415;
  const body = await readRequestText(request, 4096);
  if (body === null) return 413;
  const form = new URLSearchParams(body);
  const identifier = (form.get("username") || "").trim().toLowerCase();
  const validPassword = await passwordMatches(form.get("password") || "", passwordDigest);
  if(!validPassword||(identifier!==account.email&&identifier!==account.nick.toLowerCase()))return 401;
  if(env.ADMIN_TOTP_BASE32!=null&&!await verifyOwnerCode(env,form.get("otp")||""))return 401;
  return 200;
}

function siteApiHeaders() {
  return headers({ "Access-Control-Allow-Origin": siteOrigin, Vary: "Origin" });
}

function siteApiPreflight(corsHeaders) {
  return new Response(null, { status: 204, headers: {
    ...corsHeaders, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type",
  } });
}

function bearerToken(request) {
  const authorization = request.headers.get("authorization") || "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
}

function cookieToken(request, name = cookieName) {
  const prefix = name + "=";
  const cookie = (request.headers.get("cookie") || "").split(/;\s*/).find((entry) => entry.startsWith(prefix));
  return cookie?.slice(prefix.length) || "";
}

async function connectSite(request, url, secret) {
  const challenge = url.searchParams.get("challenge") || "";
  if (!browserProofPattern.test(challenge)) return new Response(null, { status: 400, headers: headers() });
  const expiresAt = await getSessionExpiry(cookieToken(request), secret);
  const code = expiresAt ? (await createSession(secret, 90, `connect.${challenge}.`, sessionId(cookieToken(request)))).token : "unavailable";
  return new Response(null, { status: 303, headers: headers({
    Location: `${site}/#admin-connect=${code}`, "Referrer-Policy": "no-referrer",
  }) });
}

async function linkedExpiry(token, secret, prefix, env, revoke=false) {
  const expiry=await getSessionExpiry(token,secret,prefix);
  if(!expiry || expiry>Date.now()+adminSeconds*1000)return 0;
  if(!env.RIDERS)return expiry;
  const {revoked}=await adminControl(env,revoke?"revoke":"check",{
    token:sessionId(token),data:{expires:Date.now()+(adminSeconds+90)*1000}
  });
  return revoked?0:expiry;
}

// This signature authorizes revocation only, never login or session renewal.
async function logoutProof(secret, token) {
  return (await createSession(secret, adminSeconds, "logout.", sessionId(token))).token;
}

async function handleBrowserSession(request, url, env, account, secret) {
  if (request.headers.get("origin") !== siteOrigin) return new Response(null, { status: 403, headers: headers() });
  const responseHeaders = { ...siteApiHeaders(), "Access-Control-Allow-Credentials": "true" };
  if (request.method === "OPTIONS") return siteApiPreflight(responseHeaders);
  if (url.pathname.endsWith("/logout")) {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: responseHeaders });
    const body = await readRequestText(request, 1024);
    if (body === null) return new Response(null, {status:413,headers:responseHeaders});
    const proof = new URLSearchParams(body).get("logoutProof");
    if (proof !== null) {
      // A retry can arrive after expiry. Verify its signature even in that case.
      const expires = await getSessionExpiry(proof, secret, "logout.", 0);
      if (!expires) return new Response(null,{status:400,headers:responseHeaders});
      if (!env.RIDERS) return new Response(null,{status:503,headers:responseHeaders});
      const result = await adminControl(env,"revoke",{
        token:sessionId(proof),data:{expires:Math.max(expires,Date.now())+90000}
      });
      if (!result.revoked) return new Response(null,{status:503,headers:responseHeaders});
    } else {
      await linkedExpiry(cookieToken(request,browserCookieName),secret,"browser.",env,true);
      await linkedExpiry(bearerToken(request),secret,"news.",env,true);
    }
    responseHeaders["Set-Cookie"] = `${browserCookieName}=; Max-Age=0; ${browserCookieAttributes}`;
    if (proof !== null) return Response.json({revoked:true},{headers:responseHeaders});
    return new Response(null, { status: 204, headers: responseHeaders });
  }
  let expiresAt = 0;
  let source=cookieToken(request,browserCookieName);
  if (request.method === "GET") {
    expiresAt = await linkedExpiry(source,secret,"browser.",env);
  } else if (request.method === "POST") {
    const body = await readRequestText(request, 2048);
    if (body === null) return new Response(null, { status: 413, headers: responseHeaders });
    const form = new URLSearchParams(body);
    const verifier = form.get("verifier") || "";
    if (browserProofPattern.test(verifier)) {
      const challenge = hex(await crypto.subtle.digest("SHA-256", encoder.encode(verifier)));
      const code = form.get("code") || "";
      source=code;
      expiresAt = await linkedExpiry(code, secret, `connect.${challenge}.`,env);
      if (expiresAt) {
        if (!env.COVER_HISTORY) return new Response(null, { status: 503, headers: responseHeaders });
        if (!await redeemConnection(env, code, expiresAt)) expiresAt = 0;
      }
    }
  } else {
    return new Response(null, { status: 405, headers: responseHeaders });
  }
  if (!expiresAt) return new Response(null, { status: 401, headers: responseHeaders });
  const id=sessionId(source);
  if (request.method === "POST") {
    const browser = await createSession(secret, adminSeconds, "browser.", id);
    expiresAt=browser.expiresAt;
    responseHeaders["Set-Cookie"] = `${browserCookieName}=${browser.token}; Max-Age=${adminSeconds}; ${browserCookieAttributes}`;
  }
  const remaining=Math.floor(expiresAt/1000)-Math.floor(Date.now()/1000);
  return Response.json({ ...await createSession(secret, Math.min(siteSessionSeconds,remaining), "news.", id), account, logoutProof:await logoutProof(secret,source) }, { headers: responseHeaders });
}

// A top-level POST sets the first-party cookie even with partitioned browser storage.
async function adminTicket(secret, token, expiresAt, target) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const prefix = `handoff.${target}.${expiresAt}.${salt}.`;
  return (await createSession(secret, 60, prefix, sessionId(token))).token;
}

async function acceptAdminTicket(request, env, secret) {
  if (request.method !== "POST" || request.headers.get("origin") !== siteOrigin)
    return new Response(null, {status:403, headers:headers()});
  const body = await readRequestText(request, 1024);
  const code = new URLSearchParams(body || "").get("code") || "";
  const match = /^handoff\.(site|reports)\.(\d{13})\.[a-f0-9]{32}\./.exec(code);
  const expiry = match && await linkedExpiry(code, secret, match[0], env);
  const remaining = match && Math.floor(Number(match[2])/1000) - Math.floor(Date.now()/1000);
  if (!expiry || remaining <= 0 || remaining > siteSessionSeconds ||
      !await redeemConnection(env, code, expiry)) {
    return new Response("Переход устарел. Открой раздел заново из профиля.", {
      status:401, headers:headers({"Content-Type":"text/plain; charset=utf-8"})
    });
  }
  const {token} = await createSession(secret, remaining, "", sessionId(code));
  return redirect(match[1] === "reports" ? "/reports" : site + "/#/news",
    `${cookieName}=${token}; Max-Age=${remaining}; ${cookieAttributes}`);
}

async function redeemConnection(env, code, expiresAt) {
  if (!env.COVER_HISTORY) return false;
  const digest = hex(await crypto.subtle.digest("SHA-256", encoder.encode(code)));
  const redemption = await env.COVER_HISTORY.getByName("site-admin-connections").fetch(
    new Request("https://internal/redeem-site-connection", {
      method: "POST", body: JSON.stringify({ digest, expiresAt }),
    }),
  );
  return redemption.ok;
}

async function handleSiteSession(request, url, account, passwordDigest, secret, env) {
  const origin = request.headers.get("origin");
  const fromSite = origin === siteOrigin;
  const fromAdmin = origin === url.origin || (!origin && request.method === "GET");
  if (!fromSite && !fromAdmin) return new Response(null, { status: 403, headers: headers() });
  const responseHeaders = fromSite ? siteApiHeaders() : headers();
  const remember = url.searchParams.get("remember") === "1";
  if (fromSite && remember) responseHeaders["Access-Control-Allow-Credentials"] = "true";
  if (request.method === "OPTIONS") {
    return fromSite ? siteApiPreflight(responseHeaders) : new Response(null, { status: 405, headers: responseHeaders });
  }
  if (request.method === "POST") {
    const status = await checkCredentials(request, account, passwordDigest, env);
    if (status !== 200) return new Response(null, { status, headers: responseHeaders });
    if (fromAdmin) {
      const adminSession = await createSession(secret, adminSeconds);
      const newsSession = await createSession(secret, siteSessionSeconds, "news.", sessionId(adminSession.token));
      responseHeaders["Set-Cookie"] = `${cookieName}=${adminSession.token}; Max-Age=${adminSeconds}; ${cookieAttributes}`;
      return Response.json({
        token: newsSession.token,
        expiresAt: adminSession.expiresAt,
        account,
        dedicated: true,
        logoutProof: await logoutProof(secret, adminSession.token),
      }, { headers: responseHeaders });
    }
    const session = await createSession(secret, siteSessionSeconds, "news.");
    if (remember) {
      const { token } = await createSession(secret, adminSeconds, "browser.", sessionId(session.token));
      responseHeaders["Set-Cookie"] = `${browserCookieName}=${token}; Max-Age=${adminSeconds}; ${browserCookieAttributes}`;
    }
    const ticket = env.COVER_HISTORY && await adminTicket(secret, session.token, session.expiresAt, "site");
    return Response.json({ ...session, account, ticket, logoutProof: await logoutProof(secret, session.token) }, { headers: responseHeaders });
  }
  if (request.method === "GET") {
    if (fromAdmin) {
      const expiresAt = await getSessionExpiry(cookieToken(request), secret);
      return expiresAt
        ? Response.json({ expiresAt, account, dedicated: true }, { headers: responseHeaders })
        : new Response(null, { status: 401, headers: responseHeaders });
    }
    const expiresAt = await linkedExpiry(bearerToken(request), secret, "news.", env);
    if (expiresAt && url.searchParams.get("handoff") === "reports") {
      const ticket = await adminTicket(secret, bearerToken(request), expiresAt, "reports");
      return Response.json({ ticket }, { headers: responseHeaders });
    }
    return expiresAt
      ? Response.json({ expiresAt, account, logoutProof: env.RIDERS ? await logoutProof(secret, bearerToken(request)) : undefined }, { headers: responseHeaders })
      : new Response(null, { status: 401, headers: responseHeaders });
  }
  return new Response(null, { status: 405, headers: responseHeaders });
}

async function serveCoverHistory(request, url, env, secret) {
  const origin = request.headers.get("origin");
  const fromSite = origin === siteOrigin;
  if (origin && !fromSite && origin !== url.origin) return new Response(null, { status: 403, headers: headers() });
  const responseHeaders = fromSite ? siteApiHeaders() : headers();
  if (request.method === "OPTIONS" && fromSite) return siteApiPreflight(responseHeaders);
  if (!["GET", "POST"].includes(request.method)) return new Response(null, { status: 405, headers: responseHeaders });
  if (request.method === "POST" && !origin) return new Response(null, { status: 403, headers: responseHeaders });
  const expiresAt = fromSite
    ? await linkedExpiry(bearerToken(request), secret, "news.",env)
    : await getSessionExpiry(cookieToken(request), secret);
  if (!expiresAt) return new Response(null, { status: 401, headers: responseHeaders });
  if (!env.COVER_HISTORY) return new Response(null, { status: 503, headers: responseHeaders });
  const response = await env.COVER_HISTORY.getByName("news-cover-history").fetch(request);
  const contentType = response.headers.get("Content-Type");
  if (contentType) responseHeaders["Content-Type"] = contentType;
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

export class CoverHistory {
  constructor(state) {
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cover_history (
      sequence INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      recorded_at INTEGER NOT NULL,
      entries TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS cover_history_order ON cover_history (recorded_at DESC, sequence DESC)");
  }

  async fetch(request) {
    if (new URL(request.url).pathname === "/redeem-site-connection" && request.method === "POST") {
      const { digest, expiresAt } = await request.json();
      const now = Date.now();
      if (!browserProofPattern.test(digest) || !Number.isSafeInteger(expiresAt) || expiresAt <= now) {
        return new Response(null, { status: 400 });
      }
      this.sql.exec("CREATE TABLE IF NOT EXISTS redeemed_connections (digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)");
      this.sql.exec("DELETE FROM redeemed_connections WHERE expires_at <= ?", now);
      const consumed = this.sql.exec(
        "INSERT OR IGNORE INTO redeemed_connections (digest, expires_at) VALUES (?, ?) RETURNING digest",
        digest, expiresAt,
      ).toArray();
      return new Response(null, { status: consumed.length ? 204 : 409 });
    }
    const parseRow = (row) => ({ ...row, entries: JSON.parse(row.entries) });
    if (request.method === "GET") {
      const before = new URL(request.url).searchParams.get("before");
      const cursor = before === null ? [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]
        : /^\d{1,16}\.\d{1,16}$/.test(before) ? before.split(".").map(Number) : [];
      if (cursor.length !== 2 || !cursor.every((value) => Number.isSafeInteger(value) && value > 0)) {
        return new Response(null, { status: 400 });
      }
      const rows = this.sql.exec(
        "SELECT sequence, id, recorded_at AS recordedAt, entries FROM cover_history WHERE (recorded_at, sequence) < (?, ?) ORDER BY recorded_at DESC, sequence DESC LIMIT 21",
        ...cursor,
      ).toArray();
      const batches = rows.slice(0, 20).map(parseRow);
      const last = batches.at(-1);
      return Response.json({ batches, nextBefore: rows.length > 20 ? `${last.recordedAt}.${last.sequence}` : null });
    }

    if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response(null, { status: 415 });
    const body = await readRequestText(request, 512 * 1024);
    if (body === null) return new Response(null, { status: 413 });
    let batch;
    try { batch = JSON.parse(body); } catch (_) { return new Response(null, { status: 400 }); }
    const { id, entries, recordedAt } = batch || {};
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
      || !Array.isArray(entries) || !entries.length || entries.length > 512) {
      return new Response(null, { status: 400 });
    }
    const clean = entries.map((entry) => {
      const { title, source, reason } = entry || {};
      if (![title, source, reason].every((value) => typeof value === "string" && value.trim() && value.length <= 2048)) return null;
      const cleanEntry={title,source,reason};
      if (["failed","retry-ok","fallback-ok"].includes(entry.outcome)) {
        cleanEntry.outcome=entry.outcome;
        for(const field of ["stage","articleId","finalReason","firstReason"]){
          if(typeof entry[field]==="string" && entry[field])cleanEntry[field]=entry[field].slice(0,200);
        }
        for(const field of ["ms","waitMs","firstMs","attempts","http","width","height"]){
          if(Number.isSafeInteger(entry[field])&&entry[field]>=0)cleanEntry[field]=entry[field];
        }
        if(typeof entry.url==="string"){
          try {
            const url=new URL(entry.url,"https://dedwyshka.github.io/enduro-pulse-demo/");
            if(["https:","http:"].includes(url.protocol))cleanEntry.url=(url.origin+url.pathname).slice(0,1024);
          } catch {}
        }
      }
      return cleanEntry;
    });
    if (clean.includes(null)) return new Response(null, { status: 400 });
    const now = Date.now();
    const time = Number.isSafeInteger(recordedAt) && recordedAt > 0 && recordedAt <= now + 300000 ? recordedAt : now;
    this.sql.exec(
      "INSERT INTO cover_history (id, recorded_at, entries) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
      id, time, JSON.stringify(clean),
    );
    const [row] = this.sql.exec(
      "SELECT sequence, id, recorded_at AS recordedAt, entries FROM cover_history WHERE id = ?", id,
    ).toArray();
    return Response.json(parseRow(row));
  }
}

async function reportsPage(request, url, env, secret) {
  const h=headers({"Content-Type":"text/html; charset=utf-8","Referrer-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
  if (!await getSessionExpiry(cookieToken(request),secret)) return loginPage(false,200,env.ADMIN_TOTP_BASE32!=null);
  const post=request.method==="POST";
  if(post && request.headers.get("origin")!==url.origin)return new Response(null,{status:403,headers:h});
  if(!post && request.method!=="GET")return new Response(null,{status:405,headers:h});
  const form=new URLSearchParams(post?await readRequestText(request,8192)||"":"");
  const target=form.get("id");
  if(post&&!target)return new Response(null,{status:400,headers:h});
  const response=await env.RIDERS.getByName("community").fetch("https://riders/",{
    method:"POST",body:JSON.stringify({moderator:true,action:post?"resolve":"reports",data:{target,decision:form.get("decision"),reason:form.get("reason"),cursor:url.searchParams.get("cursor")}})
  });
  if(!response.ok){
    const message=response.status===409?"Решение уже изменилось. Обновите список жалоб.":"Проверьте материал и укажите причину решения.";
    return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8"><p>${message}</p><a href="/reports">К жалобам</a></html>`,{status:response.status,headers:h});
  }
  if(post)return new Response(null,{status:303,headers:{...h,Location:"/reports"}});
  const {reports,nextCursor,decisions=[]}=await response.json();
  const escape=value=>String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
  const cards=reports.map(row=>{
    const time=new Date(row.created).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"});
    return `<article><small>${escape(time)} МСК · Отправитель ${escape(row.author)}</small>
      <h2>${escape(row.target)}</h2><p>${escape(JSON.parse(row.body).text)}</p>
      ${row.context?`<blockquote>${escape(row.context.author)} · ${escape(row.context.id)}<br>${escape(row.context.text||"Без текста")}</blockquote>`:"<p>Материал не найден. Нужна ручная сверка.</p>"}
      <form method="post" action="/reports"><input type="hidden" name="id" value="${escape(row.id)}">
        <label>Причина решения <input name="reason" maxlength="500" required></label>
        ${row.context?.hiddenBy===row.id?'<button name="decision" value="restore">Вернуть материал</button>':
          (row.context&&!row.context.hiddenBy?'<button name="decision" value="hide">Скрыть материал</button> ':"")+
          '<button name="decision" value="dismiss">Отклонить жалобу</button>'}
      </form></article>`;
  }).join("");
  const names={hide:"Скрыто",restore:"Возвращено",dismiss:"Отклонено"};
  const log=decisions.map(d=>`<li>${escape(new Date(d.created).toISOString())} · ${escape(d.moderator)} · ${escape(names[d.decision])} · ${escape(d.entry||d.report)} · ${escape(d.reason)}</li>`).join("");
  return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Жалобы · ENDURO.PULSE</title>
    <style>body{margin:40px auto;padding:0 20px;max-width:760px;background:#0d0e10;color:#fafafa;font:16px/1.5 system-ui;overflow-wrap:anywhere}
    a,small{color:#bdc1c6}nav{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:8px}article{padding:22px;border:1px solid #34383c;background:#17191c;border-radius:12px;margin:12px 0}
    form{display:flex;flex-wrap:wrap;gap:12px}label{width:100%}input{display:block;width:100%;box-sizing:border-box;padding:10px;font:inherit}p{white-space:pre-wrap}h2{font-size:18px}button{background:#ff493e;color:#160908;border:0;border-radius:8px;font-weight:bold;padding:12px;cursor:pointer}</style>
    <nav><a href="${site}/#/news">← На сайт</a><a href="/#/news">В админку</a></nav><h1>Жалобы · ${reports.length}</h1>${cards||"<p>Открытых жалоб нет.</p>"}${nextCursor?`<a href="/reports?cursor=${encodeURIComponent(nextCursor)}">Ещё жалобы</a>`:""}<details><summary>Последние решения</summary><ol>${log}</ol></details></html>`,{headers:h});
}

export async function handleAdminRequest(request, env, upstreamFetch = fetch) {
  const { ADMIN_USERNAME: username, ADMIN_EMAIL: email, ADMIN_SESSION_SECRET: secret } = env;
  const passwordDigest=env.ADMIN_PASSWORD_PBKDF2 ?? env.ADMIN_PASSWORD_SHA256;
  const url = new URL(request.url);
  const adminReady=Boolean(username&&email&&secret&&(env.ADMIN_PASSWORD_PBKDF2!=null?saltedPassword:/^[a-f0-9]{64}$/).test(passwordDigest||""));
  if(!adminReady&&!url.pathname.startsWith("/api/riders/")){
    return new Response("Вход администратора пока не настроен.",{status:503,headers:headers()});
  }
  const account=adminReady?{nick:username,email:email.trim().toLowerCase()}:null;
  const token=cookieToken(request);
  if(adminReady&&token&&env.RIDERS){
    const expires=await getSessionExpiry(token,secret);
    if(expires){
      const logout=request.method==="POST"&&url.pathname==="/logout"&&request.headers.get("origin")===url.origin;
      // Respect revocations recorded before linked session IDs were introduced.
      const legacy=!logout && (await adminControl(env,"check",{token})).revoked;
      const revoked=legacy || !await linkedExpiry(token,secret,"",env,logout);
      if(!logout&&(revoked||expires>Date.now()+adminSeconds*1000)){
        request=new Request(request,{headers:new Headers(request.headers)});
        request.headers.delete("cookie");
      }
    }
  }
  if (url.pathname==="/admin-handoff") return acceptAdminTicket(request,env,secret);
  if (url.pathname==="/reports") return reportsPage(request,url,env,secret);
  if (url.pathname.startsWith("/api/riders/")) {
    const origin = request.headers.get("origin");
    if (origin !== siteOrigin && origin !== url.origin) return new Response(null,{status:403});
    const h = headers({"Access-Control-Allow-Origin":origin, "Access-Control-Allow-Credentials":"true", Vary:"Origin"});
    if (request.method === "OPTIONS") return siteApiPreflight(h);
    if (request.method !== "POST" || request.headers.get("content-type") !== "application/json") return new Response(null,{status:415,headers:h});
    let data;
    try { data=JSON.parse(await readRequestText(request,20000)); } catch {}
    if (!data || typeof data !== "object") return new Response(null,{status:400,headers:h});
    const admin=adminReady&&Boolean(origin === siteOrigin ? await linkedExpiry(bearerToken(request),secret,"news.",env) : await getSessionExpiry(cookieToken(request),secret));
    const action=url.pathname.split("/").pop();
    if(!env.RIDERS||(["register","recover","login","renewRecovery"].includes(action)&&(!username||!(env.RIDER_PEPPER||secret)))){
      return Response.json({error:"Клуб временно недоступен. Попробуй позже."},{status:503,headers:h});
    }
    const token=cookieToken(request,"__Host-rider");
    const result=await env.RIDERS.getByName("community").fetch("https://riders/",{method:"POST",body:JSON.stringify({
      action,data,token,admin,ip:request.headers.get("cf-connecting-ip") || "local"
    })});
    const {next,clear,...body}=await result.json();
    if(next||clear) h["Set-Cookie"]="__Host-rider="+(next||"")+"; "+browserCookieAttributes+(clear?"; Max-Age=0":data.remember?"; Max-Age=2592000":"");
    return Response.json(body,{status:result.status,headers:h});
  }
  if (request.method === "GET" && url.pathname === "/connect-site") return connectSite(request, url, secret);
  if (["/api/admin/browser-session", "/api/admin/browser-session/logout"].includes(url.pathname)) {
    return handleBrowserSession(request, url, env, account, secret);
  }
  if (url.pathname === "/api/admin/session") return handleSiteSession(request, url, account, passwordDigest, secret, env);
  if (url.pathname === "/api/admin/cover-history") return serveCoverHistory(request, url, env, secret);
  const isPage = url.pathname === "/" || url.pathname === "/index.html";
  if (request.method === "POST") {
    if (request.headers.get("origin") !== url.origin) return new Response(null, { status: 403, headers: headers() });
    if (url.pathname === "/logout") {
      return redirect("/", `${cookieName}=; Max-Age=0; ${cookieAttributes}`);
    }
    if (url.pathname === "/login") {
      const status = await checkCredentials(request, account, passwordDigest, env);
      if(status===429)return new Response("Слишком много попыток. Повтори через 10 минут.",{status,headers:headers()});
      if (status === 401) return loginPage(true, status,env.ADMIN_TOTP_BASE32!=null);
      if (status !== 200) return new Response(null, { status, headers: headers() });
      return redirect("/#/news", await createAdminCookie(secret));
    }
  }
  if (request.method !== "GET") return new Response(null, { status: 405, headers: headers() });
  const expiresAt = await getSessionExpiry(cookieToken(request), secret);
  if (!expiresAt) {
    return isPage ? loginPage(false,200,env.ADMIN_TOTP_BASE32!=null) : new Response(null, { status: 401, headers: headers() });
  }
  if (isPage) {
    const upstream = await upstreamFetch(site + "/");
    if (!upstream.ok) return new Response("Сайт временно недоступен.", { status: 502, headers: headers() });
    const html = await upstream.text();
    const responseHeaders = headers({ "Content-Type": "text/html; charset=utf-8" });
    if(upstream.headers.has("X-Enduro-Version"))responseHeaders["X-Enduro-Version"]=upstream.headers.get("X-Enduro-Version");

    return new Response(html.replace("</head>", '<meta name="enduro-admin" content="1"></head>'), {
      headers: responseHeaders,
    });
  }
  if (/^\/(?:app\.js|data\.js|styles\.css)$/.test(url.pathname) || url.pathname.startsWith("/assets/")) {
    return upstreamFetch(site + url.pathname + url.search);
  }
  return new Response(null, { status: 404, headers: headers() });
}

export default { fetch: (request, env) => handleAdminRequest(request, env) };
