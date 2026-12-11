import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { handleAdminRequest } from "./admin.mjs";

const origin = "https://admin.example";
const env = {
  ADMIN_USERNAME: "test-owner",
  ADMIN_PASSWORD_SHA256: createHash("sha256").update("test-password").digest("hex"),
  ADMIN_SESSION_SECRET: "server-only-test-secret",
};
const request = (path, options) => new Request(origin + path, options);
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
  assert.match(await guest.text(), /Вход администратора/);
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
