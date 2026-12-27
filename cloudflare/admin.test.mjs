import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { CoverHistory, handleAdminRequest } from "./admin.mjs";

const origin = "https://admin.example";
const env = {
  ADMIN_USERNAME: "test-owner",
  ADMIN_EMAIL: "owner@example.test",
  ADMIN_PASSWORD_SHA256: createHash("sha256").update("test-password").digest("hex"),
  ADMIN_SESSION_SECRET: "server-only-test-secret",
};
const request = (path, options) => new Request(origin + path, options);
const sqliteAdapter = db => ({
  exec: (statement, ...params) => {
    const rows = db.prepare(statement).all(...params);
    return { toArray: () => rows };
  },
});
const login = (password = "test-password", from = origin) => request("/login", {
  method: "POST",
  headers: { Origin: from },
  body: new URLSearchParams({ username: "test-owner", password }),
});

test("owner gets a protected session and only authenticated HTML enables the journal", async () => {
  const upstream = async (url) => {
    assert.equal(String(url), "https://dedwyshka.github.io/enduro-pulse-demo/");
    return new Response("<html><head></head><body>News</body></html>");
  };
  const guest = await handleAdminRequest(request("/"), env, upstream);
  assert.equal(guest.status, 303);
  assert.equal(guest.headers.get("location"), "https://dedwyshka.github.io/enduro-pulse-demo/#/admin");
  assert.doesNotMatch(await guest.text(), /<form|Вход администратора/);
  const oldLogin = await handleAdminRequest(request("/login"), env, upstream);
  assert.equal(oldLogin.headers.get("location"), guest.headers.get("location"));
  assert.equal((await handleAdminRequest(request("/app.js"), env, upstream)).status, 401);
  assert.equal((await handleAdminRequest(login("wrong"), env, upstream)).status, 401);
  assert.equal((await handleAdminRequest(login("test-password", "https://elsewhere.example"), env, upstream)).status, 403);

  const result = await handleAdminRequest(login(), env, upstream);
  assert.equal(result.status, 303);
  const cookie = result.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
  const token = cookie.split(";")[0];
  const authenticated = await handleAdminRequest(request("/", { headers: { cookie: token } }), env, upstream);
  assert.match(await authenticated.text(), /<meta name="enduro-admin" content="1">/);
  assert.equal(authenticated.headers.get("cache-control"), "no-store");

  const tampered = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
  const denied = await handleAdminRequest(request("/", { headers: { cookie: tampered } }), env, upstream);
  assert.doesNotMatch(await denied.text(), /name="enduro-admin"/);
  const signedOut = await handleAdminRequest(request("/logout", {
    method: "POST", headers: { cookie: token, origin },
  }), env, upstream);
  assert.match(signedOut.headers.get("set-cookie"), /Max-Age=0/);
});

test("У отдельной админки срок 12 часов без продления", async (t) => {
  const start=Date.UTC(2026,11,11);
  const clock=t.mock.method(Date,"now",()=>start);
  const upstream=async()=>new Response("<html><head></head></html>");
  const signedIn=await handleAdminRequest(login(),env,upstream);
  const raw=signedIn.headers.get("set-cookie");
  assert.match(raw,/Max-Age=43200;/);
  const open=()=>handleAdminRequest(request("/",{headers:{cookie:raw.split(";")[0]}}),env,upstream);
  clock.mock.mockImplementation(()=>start+11*3600000);
  const page=await open();
  assert.match(await page.text(),/name="enduro-admin"/);
  assert.equal(page.headers.get("set-cookie"),null);
  clock.mock.mockImplementation(()=>start+12*3600000);
  assert.doesNotMatch(await (await open()).text(),/name="enduro-admin"/);
});

test("the public website can create and verify a separately scoped owner session", async () => {
  const siteOrigin = "https://dedwyshka.github.io";
  const path = "/api/admin/session";
  const create = (from, password) => request(path, {
    method: "POST",
    headers: { Origin: from },
    body: new URLSearchParams({ username: "test-owner", password }),
  });
  const blocked = await handleAdminRequest(create("https://elsewhere.example", "test-password"), env);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get("access-control-allow-origin"), null);
  const rejected = await handleAdminRequest(create(siteOrigin, "wrong"), env);
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers.get("access-control-allow-origin"), siteOrigin);

  const response = await handleAdminRequest(create(siteOrigin, "test-password"), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  const { token, expiresAt, account } = await response.json();
  assert(expiresAt > Date.now());
  const verify = (value) => handleAdminRequest(request(path, {
    headers: { Origin: siteOrigin, Authorization: "Bearer " + value },
  }), env);
  assert.equal((await verify("invalid")).status, 401);
  assert.deepEqual(await (await verify(token)).json(), { expiresAt, account });
  assert.equal((await handleAdminRequest(request("/app.js", {
    headers: { Cookie: "__Host-enduro-admin=" + token },
  }), env)).status, 401);
  const preflight = await handleAdminRequest(request(path, { method: "OPTIONS", headers: { Origin: siteOrigin } }), env);
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /Authorization/i);
});

test("the verified owner email signs in to the linked account", async () => {
  const path = "/api/admin/session";
  const from = "https://dedwyshka.github.io";
  const signIn = (email, password) => handleAdminRequest(request(path, {
    method: "POST",
    headers: { Origin: from },
    body: new URLSearchParams({ username: email, password }),
  }), env);
  assert.equal((await signIn("visitor@example.test", "test-password")).status, 401);
  assert.equal((await signIn("owner@example.test", "wrong")).status, 401);
  const verified = await signIn(" Owner@Example.Test ", "test-password");
  assert.equal(verified.status, 200);
  const { token, account, expiresAt } = await verified.json();
  assert.deepEqual(account, { email: "owner@example.test", nick: "test-owner" });
  const restored = await handleAdminRequest(request(path, {
    headers: { Origin: from, Authorization: "Bearer " + token },
  }), env);
  assert.deepEqual(await restored.json(), { account, expiresAt });
});

test("only the signed-in owner can bind the main site browser, without extending the 12-hour session", async (t) => {
  const db = new DatabaseSync(":memory:");
  try {
    const day = 24 * 60 * 60 * 1000;
    const start = Date.UTC(2026, 11, 11);
    const clock = t.mock.method(Date, "now", () => start);
    const object = new CoverHistory({ storage: { sql: sqliteAdapter(db) } });
    const connectedEnv = { ...env, COVER_HISTORY: { getByName: () => object } };
    const main = "https://dedwyshka.github.io";
    const verifier = "a".repeat(64);
    const challenge = createHash("sha256").update(verifier).digest("hex");
    const connect = (cookie = "") => handleAdminRequest(request("/connect-site?challenge=" + challenge, { headers: { cookie } }), connectedEnv);
    const browser = (path = "", options = {}) => handleAdminRequest(request("/api/admin/browser-session" + path, {
      ...options, headers: { Origin: main, ...options.headers },
    }), connectedEnv);
    const signedIn = await handleAdminRequest(login(), connectedEnv);
    const adminCookie = signedIn.headers.get("set-cookie").split(";")[0];
    const guest = await connect();
    assert.equal(guest.status, 303);
    assert.equal(new URL(guest.headers.get("location")).hash, "#admin-connect=unavailable");
    assert.equal((await browser()).status, 401);

    const redirect = await connect(adminCookie);
    const callback = new URL(redirect.headers.get("location"));
    assert.equal(callback.origin, main);
    assert.equal(callback.pathname, "/enduro-pulse-demo/");
    assert.equal(callback.search, "?v=owner-link-1", "Возврат должен обходить кэш старого index.html");
    const code = new URLSearchParams(callback.hash.slice(1)).get("admin-connect");
    const exchange = (attempt, allowedOrigin = main) => browser("", {
      method: "POST", headers: { Origin: allowedOrigin }, body: new URLSearchParams({ code, verifier: attempt }),
    });
    assert.equal((await exchange(verifier, "https://elsewhere.example")).status, 403);
    assert.equal((await exchange("b".repeat(64))).status, 401);
    const granted = await exchange(verifier);
    assert.equal(granted.status, 200);
    assert.equal(granted.headers.get("access-control-allow-credentials"), "true");
    const cookie = granted.headers.get("set-cookie");
    assert.match(cookie, /^__Host-enduro-site-admin=browser\./);
    assert.match(cookie, /Max-Age=43200; Path=\/; HttpOnly; Secure; SameSite=None; Partitioned/);
    assert.equal((await exchange(verifier)).status, 401);

    const savedCookie = cookie.split(";")[0];
    clock.mock.mockImplementation(() => start + day / 4);
    const background = await browser("?background=1", { headers: { Cookie: savedCookie } });
    assert.equal(background.status, 200);
    assert.equal(background.headers.get("set-cookie"), null);
    const restored = await browser("", { headers: { Cookie: savedCookie } });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).account.nick, env.ADMIN_USERNAME);
    assert.equal(restored.headers.get("set-cookie"),null);
    clock.mock.mockImplementation(() => start + day / 2);
    assert.equal((await browser("", { headers: { Cookie: savedCookie } })).status, 401);
    assert.equal((await browser("", { headers: { Cookie: adminCookie } })).status, 401);
    assert.equal((await handleAdminRequest(request("/app.js", { headers: { Cookie: savedCookie } }), connectedEnv)).status, 401);
    const signOut = await browser("/logout", { method: "POST" });
    assert.match(signOut.headers.get("set-cookie"), /Max-Age=0;.*Partitioned/);
  } finally {
    db.close();
  }
});

test("cover history survives a new session, rejects guests and deduplicates retried writes", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const state = { storage: { sql: sqliteAdapter(db) } };
    const historyEnv = { ...env, COVER_HISTORY: { getByName: () => new CoverHistory(state) } };
    const siteOrigin = "https://dedwyshka.github.io";
    const path = "/api/admin/cover-history";
    const ask = (suffix = "", { token, method = "GET", data, origin = siteOrigin } = {}) => handleAdminRequest(request(path + suffix, {
      method,
      headers: { Origin: origin, ...(token ? { Authorization: "Bearer " + token } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    }), historyEnv);
    const signIn = async () => (await (await handleAdminRequest(request("/api/admin/session", {
      method: "POST",
      headers: { Origin: siteOrigin },
      body: new URLSearchParams({ username: "test-owner", password: "test-password" }),
    }), historyEnv)).json()).token;
    const entries = [{ url:"https://example.org/photo.jpg",stage:"Кэш",outcome:"retry-ok",attempts:2,ms:10500,waitMs:55,http:200,width:840,height:500,title: "Тестовая новость", source: "Тестовый источник", reason: "300×200 пикселей при минимуме 640×360" }];
    const data = { id: crypto.randomUUID(), entries, recordedAt: Date.now() - 60000 };
    assert.equal((await ask()).status, 401);
    assert.equal((await ask("", { method: "POST", data })).status, 401);
    const token = await signIn();
    assert.equal((await ask("", { token, origin: "https://elsewhere.example" })).status, 403);
    const preflight = await ask("", { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    const submitted={...data,entries:entries.map(e=>({...e,url:e.url+"?private=remove#drop"}))};
    const first = await (await ask("", { token, method: "POST", data:submitted })).json();
    assert.deepEqual(first.entries, entries);
    assert.equal(first.recordedAt, data.recordedAt);
    assert.deepEqual(await (await ask("", { token, method: "POST", data })).json(), first);
    for (let index = 0; index < 21; index++) {
      assert.equal((await ask("", { token, method: "POST", data: { id: crypto.randomUUID(), entries } })).status, 200);
    }
    const renewedToken = await signIn();
    const response = await ask("", { token: renewedToken });
    assert.equal(response.headers.get("cache-control"), "no-store");
    const page = await response.json();
    assert.equal(page.batches.length, 20);
    const older = await (await ask("?before=" + page.nextBefore, { token: renewedToken })).json();
    assert.equal(older.batches.length, 2);
    assert.deepEqual(older.batches.at(-1), first);
    assert.equal(older.nextBefore, null);
    const cookieLogin = await handleAdminRequest(login(), historyEnv);
    const cookie = cookieLogin.headers.get("set-cookie").split(";")[0];
    const dedicated = await handleAdminRequest(request(path, { headers: { Cookie: cookie } }), historyEnv);
    assert.equal(dedicated.status, 200);
  } finally { db.close(); }
});

test("Вход владельца с галочкой восстанавливается после закрытия вкладки до истечения cookie", async (t) => {
  const start = Date.UTC(2026, 11, 12);
  const clock = t.mock.method(Date, "now", () => start);
  const headers = { Origin: "https://dedwyshka.github.io" };
  const signIn = password => handleAdminRequest(request("/api/admin/session?remember=1", {
    method: "POST", headers, body: new URLSearchParams({ username: "owner@example.test", password }),
  }), env);
  assert.equal((await signIn("wrong")).headers.get("set-cookie"), null);
  const response = await signIn("test-password");
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  const cookie = response.headers.get("set-cookie");
  assert.match(cookie, /^__Host-enduro-site-admin=.*Max-Age=43200; Path=\/; HttpOnly; Secure; SameSite=None; Partitioned/);
  const restore = () => handleAdminRequest(request("/api/admin/browser-session", {
    headers: { ...headers, Cookie: cookie.split(";")[0] },
  }), env);
  clock.mock.mockImplementation(() => start + 3600000);
  assert.equal((await restore()).status, 200);
  clock.mock.mockImplementation(() => start + 12 * 3600000);
  assert.equal((await restore()).status, 401);
});

test("Настроенный PBKDF2 имеет приоритет и не допускает откат при ошибке",async()=>{
  const {pbkdf2Sync}=await import("node:crypto");
  const salt="12".repeat(16);
  const hash=pbkdf2Sync("new-password",salt,100000,32,"sha256").toString("hex");
  const config={...env,ADMIN_PASSWORD_PBKDF2:"pbkdf2-sha256:"+salt+":"+hash};
  assert.equal((await handleAdminRequest(login("new-password"),config)).status,303);
  assert.equal((await handleAdminRequest(login(),config)).status,401);
  assert.equal((await handleAdminRequest(login(),{...config,ADMIN_PASSWORD_PBKDF2:"invalid"})).status,503);
});

test("dedicated admin origin can hydrate via GET and sign in via POST /api/admin/session", async () => {
  assert.equal((await handleAdminRequest(request("/api/admin/session"), env)).status, 401);
  assert.equal((await handleAdminRequest(request("/api/admin/session", { headers: { Origin: origin } }), env)).status, 401);
  assert.equal((await handleAdminRequest(request("/api/admin/session", {
    method: "POST",
    body: new URLSearchParams({ username: "test-owner", password: "test-password" }),
  }), env)).status, 403);
  assert.equal((await handleAdminRequest(request("/api/admin/session", {
    method: "POST",
    headers: { Origin: origin },
    body: new URLSearchParams({ username: "test-owner", password: "wrong" }),
  }), env)).status, 401);

  const signedIn = await handleAdminRequest(request("/api/admin/session", {
    method: "POST",
    headers: { Origin: origin },
    body: new URLSearchParams({ username: "owner@example.test", password: "test-password" }),
  }), env);
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.headers.get("access-control-allow-origin"), null);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.match(setCookie, /^__Host-enduro-admin=.*Max-Age=43200; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  const payload = await signedIn.json();
  assert.equal(payload.dedicated, true);
  assert.equal(payload.ticket, undefined);
  assert.deepEqual(payload.account, { nick: "test-owner", email: "owner@example.test" });
  assert.ok(typeof payload.token === "string" && payload.token.startsWith("news."));
  assert.ok(payload.expiresAt > Date.now());

  const cookie = setCookie.split(";")[0];
  for (const extra of [{}, { Origin: origin }]) {
    const hydrated = await handleAdminRequest(request("/api/admin/session", {
      headers: { Cookie: cookie, ...extra },
    }), env);
    assert.equal(hydrated.status, 200);
    assert.equal(hydrated.headers.get("access-control-allow-origin"), null);
    assert.equal(hydrated.headers.get("cache-control"), "no-store");
    assert.deepEqual(await hydrated.json(), {
      expiresAt: payload.expiresAt,
      account: { nick: "test-owner", email: "owner@example.test" },
      dedicated: true,
    });
  }
});
