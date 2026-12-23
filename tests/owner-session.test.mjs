import readModules from "./helpers/modules.cjs";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { handleAdminRequest } from "../cloudflare/admin.mjs";

const source = readModules("state", "storage", "session", "admin", "actions", "news-view", "account");
const env = {
  ADMIN_EMAIL: "owner@example.test", ADMIN_USERNAME: "Owner",
  ADMIN_PASSWORD_SHA256: createHash("sha256").update("test-password").digest("hex"),
  ADMIN_SESSION_SECRET: "test-only",
};
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key), setItem: (k,v) => values.set(k,v), removeItem: key => values.delete(key) };
}

for (const remember of [true, false]) test("Перезапуск Opera, запомнить владельца " + remember, async () => {
  const localStorage = storage();
  const submissions = [];
  const document = {
    body: { append() {} },
    createElement: tag => tag === "input" ? {} : {
      append(field) { this.field = field; }, remove() {},
      submit() { submissions.push(this); }
    }
  };
  let cookie = "";
  async function fetch(url, options) {
    const headers = { Origin: "https://dedwyshka.github.io", ...options.headers };
    if (options.credentials === "include") headers.Cookie = cookie;
    const result = await handleAdminRequest(new Request(url, { ...options, headers }), {...env,COVER_HISTORY:{}});
    if (options.credentials === "include") {
      assert.equal(result.headers.get("access-control-allow-credentials"), "true");
      const next = result.headers.get("set-cookie");
      if (next) cookie = next.includes("Max-Age=0;") ? "" : next.split(";")[0];
    }
    return result;
  }
  function newTab(sessionStorage = storage()) {
    const noop = () => {};
    const ctx = vm.createContext({EnduroDeployment:globalThis.EnduroDeployment,
      document, localStorage, sessionStorage, window: { localStorage, sessionStorage }, fetch, URL, URLSearchParams, AbortSignal,
      dedicatedNewsAdmin: false, state: {}, DATA: { users: {} }, setTimeout: noop, clearTimeout: noop,
      getCurrentUser: () => ({ email: env.ADMIN_EMAIL }), getUserProfile: () => ({}), loadAccounts: () => [],
      saveAccounts: noop, saveUserData: noop, updateAuthTopbar: noop, closeModal: noop, renderActiveView: noop,
      showToast: noop, navigateTo: noop, openNewsCoverHistory: noop, refreshNewsFeed: noop, renderModalContent: noop,
    });
    const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
    vm.runInContext([
      source.match(/const SESSION_STORAGE_KEY = .*;/)[0],
      section("const logoutKey=", "function switchPrefs"),
      section("function loadSession()", "\n  function loadUserData"),
      section("const NEWS_ADMIN_SESSION_URL", "  function createNewsCoverHistory()"),
      "const adminSession = {get newsAdminToken(){return newsAdminToken}, get newsAdminExpiry(){return newsAdminExpiry}, get newsAdminLogoutProof(){return newsAdminLogoutProof}};",
      "let newsCoverHistory = createNewsCoverHistory();",
      section("function canViewNewsCoverLog()", "  return {\n    publishedNewsFeed"),
      section("function createNewsCoverHistory()", "\n  }") + "\n  }",
      section("function completeLogin(", "function readImageFile("),
      "state.session = null;",
    ].join("\n"), ctx);
    return ctx;
  }
  const first = newTab();
  await first.signInAsLinkedOwner({ isConnected: true, querySelector: () => ({ checked: remember }) }, [], env.ADMIN_EMAIL, "test-password");
  assert.ok(first.canViewNewsCoverLog());
  assert.equal(submissions.length,1);
  assert.equal(submissions[0].method,"post");
  assert.equal(submissions[0].action,"https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev/admin-handoff");
  assert.equal(submissions[0].field.name,"code");
  assert.match(submissions[0].field.value,/^handoff\.site\./);
  const returned = newTab(first.sessionStorage);
  await returned.restoreSiteAdminSession();
  assert.ok(returned.canViewNewsCoverLog());
  assert.equal(submissions.length,1);
  await returned.openAdminReports();
  assert.match(submissions[1].field.value,/^handoff\.reports\./);
  const second = newTab();
  await second.restoreSiteAdminSession();
  assert.equal(Boolean(second.canViewNewsCoverLog()), remember);
  if (remember) {
    await second.disconnectSiteAdminBrowser();
    second.clearSiteAdminSession();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cookie, "");
    const third = newTab();
    await third.restoreSiteAdminSession();
    assert.equal(third.state.session, null);
  }
});

test("Отдельная админка: гидратация по cookie, вход без 403, выход через /logout и ноль утечек гостю", async () => {
  const adminOrigin = "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev";
  const localStorage = storage();
  const submissions = [];
  const reloads = [];
  const assigned = [];
  const document = {
    body: { append() {} },
    createElement: tag => tag === "input" ? {} : {
      append(field) { this.field = field; }, remove() {},
      submit() { submissions.push({ method: this.method, action: this.action, field: this.field }); }
    }
  };
  let adminCookie = "";
  async function fetch(url, options = {}) {
    const reqUrl = new URL(url, adminOrigin);
    const headers = { ...(options.method === "POST" ? { Origin: adminOrigin } : {}), ...options.headers };
    if (options.credentials === "same-origin" || options.credentials === "include") {
      if (adminCookie) headers.Cookie = adminCookie;
    }
    const result = await handleAdminRequest(new Request(reqUrl.href, { ...options, headers }), { ...env, COVER_HISTORY: {} });
    const next = result.headers.get("set-cookie");
    if (next && next.startsWith("__Host-enduro-admin=")) {
      adminCookie = next.includes("Max-Age=0;") ? "" : next.split(";")[0];
    }
    return result;
  }

  function adminTab(sessionStorage = storage()) {
    const noop = () => {};
    const state = { session: null, authError: "" };
    const DATA = { users: {} };
    const ctx = vm.createContext({EnduroDeployment:globalThis.EnduroDeployment,
      document, localStorage, sessionStorage,
      location: { origin: adminOrigin, href: adminOrigin + "/#/news" },
      window: {
        localStorage, sessionStorage,
        location: { origin: adminOrigin, reload: () => reloads.push(true), assign: (u) => assigned.push(u) },
      },
      fetch, URL, URLSearchParams, AbortSignal,
      dedicatedNewsAdmin: true, state, DATA, setTimeout: noop, clearTimeout: noop,
      getCurrentUser: () => state.session ? DATA.users[state.session.nick] || null : null,
      getUserProfile: (nick) => DATA.users[nick] || { nick, email: "" },
      loadAccounts: () => [], saveAccounts: noop, saveUserData: noop,
      updateAuthTopbar: noop, closeModal: noop, renderActiveView: noop,
      showToast: noop, navigateTo: noop, openNewsCoverHistory: noop, refreshNewsFeed: noop, renderModalContent: noop,
    });
    const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
    vm.runInContext([
      source.match(/const SESSION_STORAGE_KEY = .*;/)[0],
      section("const logoutKey=", "function switchPrefs"),
      section("function loadSession()", "\n  function loadUserData"),
      section("const NEWS_ADMIN_SESSION_URL", "  function createNewsCoverHistory()"),
      "const adminSession = {get newsAdminToken(){return newsAdminToken}, get newsAdminExpiry(){return newsAdminExpiry}, get newsAdminLogoutProof(){return newsAdminLogoutProof}};",
      "let newsCoverHistory = createNewsCoverHistory();",
      section("function canViewNewsCoverLog()", "  return {\n    publishedNewsFeed"),
      section("function createNewsCoverHistory()", "\n  }") + "\n  }",
      section("function completeLogin(", "function readImageFile("),
      "state.session = null;",
    ].join("\n"), ctx);
    return ctx;
  }

  // 1. Before server confirmation, dedicated admin must NOT expose admin UI in guest state.
  const cold = adminTab();
  assert.equal(cold.state.session, null);
  assert.equal(cold.canViewNewsCoverLog(), false);

  // 2. Expired/missing cookie -> 401 -> stays guest and triggers reload to login page.
  await cold.restoreSiteAdminSession();
  assert.equal(cold.state.session, null);
  assert.equal(cold.canViewNewsCoverLog(), false);
  assert.equal(reloads.length, 1);

  // 3. Same-origin owner sign-in on dedicated admin succeeds (no 403 / no error banner) and sets admin cookie.
  const loginTab = adminTab();
  await loginTab.signInAsLinkedOwner(
    { isConnected: true, querySelector: (sel) => sel === "#loginRemember" ? { checked: true } : { value: "" } },
    [], env.ADMIN_EMAIL, "test-password",
  );
  assert.equal(loginTab.state.authError, "");
  assert.equal(loginTab.state.session?.serverOwner, true);
  assert.equal(loginTab.canViewNewsCoverLog(), true);
  assert.ok(adminCookie.startsWith("__Host-enduro-admin="));
  assert.equal(submissions.length, 0);

  // 4. Opening reports in dedicated admin navigates directly to /reports.
  await loginTab.openAdminReports();
  assert.deepEqual(assigned, ["/reports"]);

  // 5. Navigating from /reports -> /#/news hydrates owner session from cookie (header is NOT guest "Вход").
  const fromReports = adminTab();
  assert.equal(fromReports.canViewNewsCoverLog(), false);
  await fromReports.restoreSiteAdminSession();
  assert.equal(fromReports.state.session?.serverOwner, true);
  assert.equal(fromReports.state.session?.nick, env.ADMIN_USERNAME);
  assert.equal(fromReports.canViewNewsCoverLog(), true);

  // 6. Logging out on dedicated admin clears session & admin gate and submits POST /logout.
  await fromReports.logoutProfile();
  assert.equal(fromReports.state.session, null);
  assert.equal(fromReports.canViewNewsCoverLog(), false);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].method, "post");
  assert.equal(submissions[0].action, "/logout");

  // 7. News view template gates BOTH "Жалобы" and "Журнал обложек" on canViewNewsCoverLog().
  assert.match(source, /\$\{dedicatedNewsAdmin && canViewNewsCoverLog\(\) \? '<a href="\/reports"[^>]*>Жалобы<\/a>' : ""\}/);
  assert.match(source, /\$\{canViewNewsCoverLog\(\) \? renderNewsCoverLog\(\) : ""\}/);
});
