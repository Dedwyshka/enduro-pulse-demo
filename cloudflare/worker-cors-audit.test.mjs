import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { handleAdminRequest } from "./admin.mjs";
import { fixture } from "../tests/fixture.mjs";

const SITE_ORIGIN = "https://dedwyshka.github.io";
const ADMIN_ORIGIN = "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev";

test("Worker CORS: OPTIONS и POST /api/riders/load с Origin GitHub Pages возвращают валидный CORS и Max-Age", async () => {
  const { env, db } = fixture();
  try {
    const preflight = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/load`, {
        method: "OPTIONS",
        headers: {
          Origin: SITE_ORIGIN,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization, content-type",
        },
      }),
      env,
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), SITE_ORIGIN);
    assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
    assert.match(preflight.headers.get("access-control-allow-methods") || "", /POST/);
    assert.match(preflight.headers.get("access-control-allow-methods") || "", /OPTIONS/);
    assert.match(preflight.headers.get("access-control-allow-headers") || "", /Authorization/i);
    assert.match(preflight.headers.get("access-control-allow-headers") || "", /Content-Type/i);
    assert.equal(preflight.headers.get("access-control-max-age"), "600");
    assert.equal(preflight.headers.get("vary"), "Origin");

    const post = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/load`, {
        method: "POST",
        headers: {
          Origin: SITE_ORIGIN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      }),
      env,
    );
    assert.equal(post.status, 200);
    assert.equal(post.headers.get("access-control-allow-origin"), SITE_ORIGIN);
    assert.equal(post.headers.get("access-control-allow-credentials"), "true");
    assert.equal(post.headers.get("vary"), "Origin");
    const payload = await post.json();
    assert.ok(Array.isArray(payload.entries));
    assert.ok(Array.isArray(payload.hiddenIds));
    assert.equal(typeof payload.revision, "number");

    // Чужой Origin жёстко блокируется (403 без ACAO) на OPTIONS и POST
    for (const method of ["OPTIONS", "POST"]) {
      const blocked = await handleAdminRequest(
        new Request(`${ADMIN_ORIGIN}/api/riders/load`, {
          method,
          headers: {
            Origin: "https://evil.example",
            ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
        env,
      );
      assert.equal(blocked.status, 403, method);
      assert.equal(blocked.headers.get("access-control-allow-origin"), null, method);
    }
  } finally {
    db.close();
  }
});

test("Worker CORS: при сбое Durable Object OPTIONS не ломается, а POST возвращает 503 с CORS-заголовками", async () => {
  const password = crypto.randomUUID();
  const { env, db } = fixture({
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(password).digest("hex"),
  });
  try {
    const login = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/login`, {
        method: "POST",
        headers: { Origin: ADMIN_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password }),
      }),
      env,
    );
    const adminCookie = login.headers.get("set-cookie").split(";")[0];

    const brokenEnv = {
      ...env,
      RIDERS: {
        getByName: () => ({
          fetch: async () => {
            throw new Error("DO unavailable");
          },
        }),
      },
    };

    // Даже при наличии admin cookie preflight OPTIONS не должен ходить в DO и падать в 503 без CORS
    const preflight = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/load`, {
        method: "OPTIONS",
        headers: { Origin: SITE_ORIGIN, Cookie: adminCookie },
      }),
      brokenEnv,
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), SITE_ORIGIN);

    // POST при падении DO отдаёт 503 с CORS-заголовками (браузер видит 503, а не CORS status: 0)
    const post = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/load`, {
        method: "POST",
        headers: { Origin: SITE_ORIGIN, "Content-Type": "application/json" },
        body: "{}",
      }),
      brokenEnv,
    );
    assert.equal(post.status, 503);
    assert.equal(post.headers.get("access-control-allow-origin"), SITE_ORIGIN);
    assert.equal(post.headers.get("access-control-allow-credentials"), "true");
  } finally {
    db.close();
  }
});

test("Dedicated admin worker: ссылки футера /info/<slug>/ редиректят на публичные инфо-страницы после входа", async () => {
  const password = crypto.randomUUID();
  const { env, db } = fixture({
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(password).digest("hex"),
  });
  try {
    assert.equal((await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/info/privacy/`), env)).status, 401);

    const login = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/login`, {
        method: "POST",
        headers: { Origin: ADMIN_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password }),
      }),
      env,
    );
    const cookie = login.headers.get("set-cookie").split(";")[0];

    const infoRes = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/info/privacy/`, { headers: { Cookie: cookie } }),
      env,
    );
    assert.equal(infoRes.status, 303);
    assert.equal(infoRes.headers.get("location"), "https://dedwyshka.github.io/enduro-pulse-demo/info/privacy/");

    const noSlash = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/info/contacts`, { headers: { Cookie: cookie } }),
      env,
    );
    assert.equal(noSlash.status, 303);
    assert.equal(noSlash.headers.get("location"), "https://dedwyshka.github.io/enduro-pulse-demo/info/contacts/");

    const badPath = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/info/../../secret`, { headers: { Cookie: cookie } }),
      env,
    );
    assert.equal(badPath.status, 404);
  } finally {
    db.close();
  }
});
