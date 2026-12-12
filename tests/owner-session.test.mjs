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
  let cookie = "";
  async function fetch(url, options) {
    const headers = { Origin: "https://dedwyshka.github.io", ...options.headers };
    if (options.credentials === "include") headers.Cookie = cookie;
    const result = await handleAdminRequest(new Request(url, { ...options, headers }), env);
    if (options.credentials === "include") {
      assert.equal(result.headers.get("access-control-allow-credentials"), "true");
      const next = result.headers.get("set-cookie");
      if (next) cookie = next.includes("Max-Age=0;") ? "" : next.split(";")[0];
    }
    return result;
  }
  function newTab() {
    const sessionStorage = storage();
    const noop = () => {};
    const ctx = vm.createContext({
      localStorage, sessionStorage, window: { localStorage, sessionStorage }, fetch, URL, URLSearchParams, AbortSignal,
      dedicatedNewsAdmin: false, state: {}, DATA: { users: {} }, setTimeout: noop, clearTimeout: noop,
      getCurrentUser: () => ({ email: env.ADMIN_EMAIL }), getUserProfile: () => ({}), loadAccounts: () => [],
      saveAccounts: noop, saveUserData: noop, updateAuthTopbar: noop, closeModal: noop, renderActiveView: noop,
      showToast: noop, navigateTo: noop, openNewsCoverHistory: noop, refreshNewsFeed: noop, renderModalContent: noop,
    });
    const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
    vm.runInContext([
      source.match(/const SESSION_STORAGE_KEY = .*;/)[0],
      section("function loadSession()", "\n  function loadUserData"),
      section("const NEWS_ADMIN_SESSION_URL", "let initialPublishedNewsPending"),
      "let newsCoverHistory = createNewsCoverHistory();",
      section("function canViewNewsCoverLog()", "function createNewsCoverHistory()"),
      section("function createNewsCoverHistory()", "\n  }") + "\n  }",
      section("function completeLogin(", "function readImageFile("),
      "state.session = loadSession();",
    ].join("\n"), ctx);
    return ctx;
  }
  const first = newTab();
  await first.signInAsLinkedOwner({ isConnected: true, querySelector: () => ({ checked: remember }) }, [], env.ADMIN_EMAIL, "test-password");
  assert.ok(first.canViewNewsCoverLog());
  const second = newTab();
  await second.restoreSiteAdminSession();
  assert.equal(Boolean(second.canViewNewsCoverLog()), remember);
  if (remember) {
    second.disconnectSiteAdminBrowser();
    second.clearSiteAdminSession();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cookie, "");
    const third = newTab();
    await third.restoreSiteAdminSession();
    assert.equal(third.state.session, null);
  }
});
