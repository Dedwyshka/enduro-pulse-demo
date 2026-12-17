import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { handleAdminRequest } from "../cloudflare/admin.mjs";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8").replaceAll("\r", "");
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
    const ctx = vm.createContext({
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
      section("const NEWS_ADMIN_SESSION_URL", "let initialPublishedNewsPending"),
      "let newsCoverHistory = createNewsCoverHistory();",
      section("function canViewNewsCoverLog()", "function createNewsCoverHistory()"),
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
