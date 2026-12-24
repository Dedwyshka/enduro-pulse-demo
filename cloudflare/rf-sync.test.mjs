import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync, backup } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { handleAdminRequest } from "./admin.mjs";
import { MAX_PREFS_BYTES, validatePrefsPayload } from "./lib/riders-profile-sync.mjs";
import { createRfServer } from "../deploy/rf-server.mjs";
import { fixture, localApi } from "../tests/fixture.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

test("prefsSave/prefsGet: авторизация, изоляция пользователей, валидация JSON, лимит 64 КБ и rate limit", async () => {
  const { env, db } = fixture();
  try {
    const api = localApi(env);

    // 1. Гость не имеет доступа ни на чтение, ни на запись
    assert.equal((await api("prefsGet", {})).status, 401);
    assert.equal((await api("prefsSave", { payload: { garage: [] } })).status, 401);

    const userA = await api("register", { nick: "SyncRiderA", password: crypto.randomUUID() });
    const userB = await api("register", { nick: "SyncRiderB", password: crypto.randomUUID() });
    assert.equal(userA.status, 200);
    assert.equal(userB.status, 200);

    // 2. Чужой параметр `as` отклоняется (защита от рассинхрона вкладки)
    assert.equal((await api("prefsGet", { as: userB.nick }, userA.next)).status, 401);
    assert.equal((await api("prefsSave", { as: userB.nick, payload: { garage: [] } }, userA.next)).status, 401);

    // 3. Пустой профиль возвращает { payload: null, updated: null }
    const emptyA = await api("prefsGet", { as: userA.nick }, userA.next);
    assert.equal(emptyA.status, 200);
    assert.equal(emptyA.payload, null);
    assert.equal(emptyA.updated, null);

    // 4. Сохранение и чтение личных данных (гараж, вишлист, избранное, планы выезда) + изоляция между A и B
    const payloadA = {
      garage: [{ id: "g1", brand: "KTM", model: "300 EXC", year: 2025 }],
      wishlist: [{ id: "w1", productId: "helmet-1", variantLabel: "M", mode: "below", targetPrice: 25000 }],
      favorites: { shops: ["p1"], events: ["ev1"], rentals: ["r1"] },
      ridePlans: [{ id: "plan-1", title: "Воскресный прохват", date: "2026-12-27" }],
    };
    const savedA = await api("prefsSave", { as: userA.nick, payload: payloadA }, userA.next);
    assert.equal(savedA.status, 200);
    assert.equal(savedA.ok, true);
    assert.ok(Number.isSafeInteger(savedA.updated) && savedA.updated > 0);
    assert.ok(savedA.bytes > 0 && savedA.bytes <= MAX_PREFS_BYTES);

    const loadedA = await api("prefsGet", { as: userA.nick }, userA.next);
    assert.equal(loadedA.status, 200);
    assert.deepEqual(loadedA.payload, payloadA);
    assert.equal(loadedA.updated, savedA.updated);

    // User B не видит данные User A
    const emptyB = await api("prefsGet", {}, userB.next);
    assert.equal(emptyB.status, 200);
    assert.equal(emptyB.payload, null);

    const payloadB = { garage: [{ id: "gB", brand: "Husqvarna", model: "TE 300" }] };
    assert.equal((await api("prefsSave", { payload: payloadB }, userB.next)).status, 200);
    assert.deepEqual((await api("prefsGet", {}, userB.next)).payload, payloadB);
    assert.deepEqual((await api("prefsGet", {}, userA.next)).payload, payloadA);

    // 5. Валидация структуры и запрещённых ключей
    for (const badPayload of [
      null,
      undefined,
      "not-an-object",
      123,
      ["array"],
      { password: "secret" },
      { nested: { recovery: "code" } },
      { token: "abc" },
      JSON.parse('{"__proto__":{"polluted":true}}'),
      { constructor: {} },
    ]) {
      const res = await api("prefsSave", { as: userA.nick, payload: badPayload }, userA.next);
      assert.equal(res.status, 400, `Ожидали 400 для ${JSON.stringify(badPayload)}`);
    }

    // Глубокая вложенность > 10 отклоняется
    let deep = { ok: true };
    for (let i = 0; i < 12; i += 1) deep = { level: deep };
    assert.equal((await api("prefsSave", { as: userA.nick, payload: deep }, userA.next)).status, 400);

    // 6. Граничная проверка размера payload <= 64 КБ
    const prefix = '{"note":"';
    const suffix = '"}';
    const exactPadLen = MAX_PREFS_BYTES - Buffer.byteLength(prefix + suffix, "utf8");
    const exactOk = await api("prefsSave", { as: userA.nick, payload: { note: "a".repeat(exactPadLen) } }, userA.next);
    assert.equal(exactOk.status, 200);
    assert.equal(exactOk.bytes, MAX_PREFS_BYTES);

    const tooBig = await api("prefsSave", { as: userA.nick, payload: { note: "a".repeat(exactPadLen + 1) } }, userA.next);
    assert.equal(tooBig.status, 413);
    assert.equal(validatePrefsPayload({ note: "б".repeat(33000) }).status, 413);

    // 7. Rate limit на prefsSave (60 за 10 мин -> 61-й получает 429)
    const userRL = await api("register", { nick: "RateLimitRider", password: crypto.randomUUID() });
    for (let i = 0; i < 60; i += 1) {
      const step = await api("prefsSave", { payload: { step: i } }, userRL.next);
      assert.equal(step.status, 200);
    }
    const blocked = await api("prefsSave", { payload: { step: 61 } }, userRL.next);
    assert.equal(blocked.status, 429);

    // 8. Через handleAdminRequest (HTTP proxy) проверяем битый JSON и payload > 20 КБ (35 КБ проходит!)
    const siteOrigin = "https://dedwyshka.github.io";
    const regProxy = await handleAdminRequest(
      new Request("https://unit.test/api/riders/register", {
        method: "POST",
        headers: { origin: siteOrigin, "content-type": "application/json" },
        body: JSON.stringify({ nick: "ProxySyncUser", password: crypto.randomUUID() }),
      }),
      env,
    );
    assert.equal(regProxy.status, 200);
    const cookie = regProxy.headers.get("set-cookie").split(";")[0];

    const brokenJson = await handleAdminRequest(
      new Request("https://unit.test/api/riders/prefsSave", {
        method: "POST",
        headers: { origin: siteOrigin, "content-type": "application/json", cookie },
        body: "{broken-json",
      }),
      env,
    );
    assert.equal(brokenJson.status, 400);

    const mediumPayload = { garage: [{ name: "KTM" }], blob: "x".repeat(35 * 1024) };
    const mediumSave = await handleAdminRequest(
      new Request("https://unit.test/api/riders/prefsSave", {
        method: "POST",
        headers: { origin: siteOrigin, "content-type": "application/json", cookie },
        body: JSON.stringify({ as: "ProxySyncUser", payload: mediumPayload }),
      }),
      env,
    );
    assert.equal(mediumSave.status, 200);
    const mediumGet = await handleAdminRequest(
      new Request("https://unit.test/api/riders/prefsGet", {
        method: "POST",
        headers: { origin: siteOrigin, "content-type": "application/json", cookie },
        body: JSON.stringify({ as: "ProxySyncUser" }),
      }),
      env,
    );
    assert.equal(mediumGet.status, 200);
    assert.deepEqual((await mediumGet.json()).payload, mediumPayload);
  } finally {
    db.close();
  }
});

test("Миграция: старая SQLite БД без таблицы rider_prefs обновляется без потери данных", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ep-migrate-"));
  const dbPath = path.join(tmpDir, "riders.sqlite");
  try {
    // Создаём старую БД без rider_prefs и пишем туда пользователя + пост
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE riders(id INTEGER PRIMARY KEY,nick TEXT,key TEXT UNIQUE,salt TEXT,pw TEXT,recovery TEXT,created INTEGER);
      CREATE TABLE entries(id TEXT PRIMARY KEY,kind TEXT,target TEXT,author TEXT,body TEXT,created INTEGER);
      INSERT INTO riders(id,nick,key,salt,pw,recovery,created) VALUES(1,'OldPilot','oldpilot','s','p','r',1000);
      INSERT INTO entries(id,kind,target,author,body,created) VALUES('post-1','post','','OldPilot','{"text":"Старый пост"}',1000);
    `);
    legacy.close();

    // Поднимаем rf-server поверх старой БД
    const srv = createRfServer({
      host: "127.0.0.1",
      port: 0,
      publicDir: tmpDir,
      ridersDbPath: dbPath,
      coverHistoryDbPath: path.join(tmpDir, "cover.sqlite"),
      env: {
        ADMIN_USERNAME: "Owner",
        ADMIN_EMAIL: "owner@example.test",
        ADMIN_PASSWORD_SHA256: createHash("sha256").update("pass-1234567890").digest("hex"),
        ADMIN_SESSION_SECRET: "secret-migrate-test",
        RIDER_PEPPER: "pepper-migrate-test",
      },
    });
    try {
      const hasTable = srv.ridersDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='rider_prefs'").get();
      assert.equal(hasTable?.name, "rider_prefs");
      const oldRider = srv.ridersDb.prepare("SELECT nick FROM riders WHERE id=1").get();
      assert.equal(oldRider?.nick, "OldPilot");
      const oldEntry = srv.ridersDb.prepare("SELECT id FROM entries WHERE id='post-1'").get();
      assert.equal(oldEntry?.id, "post-1");
    } finally {
      await srv.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("deploy/rf-server.mjs: запуск на 127.0.0.1, /healthz, статика, /robots.txt, полный цикл API и персистентность", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ep-rf-srv-"));
  const publicDir = path.join(tmpDir, "public");
  const dataDir = path.join(tmpDir, "data");
  fs.mkdirSync(path.join(publicDir, "assets"), { recursive: true });
  fs.mkdirSync(path.join(publicDir, "info", "privacy"), { recursive: true });
  fs.writeFileSync(path.join(publicDir, "index.html"), "<!doctype html><html><head><title>EP RF</title></head><body><h1>ENDURO.PULSE</h1></body></html>");
  fs.writeFileSync(path.join(publicDir, "404.html"), "<!doctype html><html><body>Custom 404</body></html>");
  fs.writeFileSync(path.join(publicDir, "robots.txt"), "User-agent: *\nAllow: /\nSitemap: https://enduropulse.ru/sitemap.xml\n");
  fs.writeFileSync(path.join(publicDir, "assets", "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'></svg>");
  fs.writeFileSync(path.join(publicDir, "info", "privacy", "index.html"), "<!doctype html><html><body>152-FZ</body></html>");
  fs.writeFileSync(path.join(publicDir, ".env"), "SECRET=DO_NOT_SERVE");

  const serverEnv = {
    ADMIN_USERNAME: "Owner",
    ADMIN_EMAIL: "owner@enduropulse.ru",
    ADMIN_PASSWORD_SHA256: createHash("sha256").update("owner-pass-123456").digest("hex"),
    ADMIN_SESSION_SECRET: "rf-server-session-secret-0123456789abcdef",
    RIDER_PEPPER: "rf-server-rider-pepper-0123456789abcdef",
  };

  const srv = createRfServer({
    host: "127.0.0.1",
    port: 0,
    publicDir,
    dataDir,
    env: serverEnv,
  });

  try {
    const { port } = await srv.listen();
    const base = `http://127.0.0.1:${port}`;

    // 1. /healthz
    const healthRes = await fetch(`${base}/healthz`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(healthRes.headers.get("cache-control"), "no-store");
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.deepEqual(health.db, { riders: "ok", coverHistory: "ok" });

    // 2. Статика, security headers, CSP, directory index, SVG sandbox, 404 и защита от скрытых файлов / traversal
    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 200);
    assert.match(await homeRes.text(), /ENDURO\.PULSE/);
    assert.equal(homeRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(homeRes.headers.get("x-frame-options"), "DENY");
    assert.equal(homeRes.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.match(homeRes.headers.get("content-security-policy") || "", /default-src 'self'/);

    const privacyRes = await fetch(`${base}/info/privacy/`);
    assert.equal(privacyRes.status, 200);
    assert.match(await privacyRes.text(), /152-FZ/);

    const svgRes = await fetch(`${base}/assets/icon.svg`);
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");

    const robotsRes = await fetch(`${base}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    assert.match(robotsRes.headers.get("content-type") || "", /text\/plain/);
    const robotsText = await robotsRes.text();
    assert.match(robotsText, /User-agent: \*/);
    assert.match(robotsText, /Sitemap: https:\/\/enduropulse\.ru\/sitemap\.xml/);

    assert.equal((await fetch(`${base}/.env`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
    const notFoundRes = await fetch(`${base}/no-such-page`);
    assert.equal(notFoundRes.status, 404);
    assert.match(await notFoundRes.text(), /Custom 404/);

    // 3. Полный цикл /api/riders/*: register -> login -> prefsSave -> prefsGet -> load
    const callApi = async (action, data = {}, cookie = "") => {
      const headers = { origin: base, "content-type": "application/json" };
      if (cookie) headers.cookie = cookie;
      const res = await fetch(`${base}/api/riders/${action}`, {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      });
      const setCookie = res.headers.get("set-cookie");
      return {
        status: res.status,
        body: await res.json(),
        cookie: setCookie ? setCookie.split(";")[0] : "",
      };
    };

    const password = "StrongRiderPassword#2026";
    const reg = await callApi("register", { nick: "RfPilot", password });
    assert.equal(reg.status, 200);
    assert.ok(reg.cookie.startsWith("__Host-rider="));
    assert.equal(reg.body.nick, "RfPilot");

    const login = await callApi("login", { nick: "RfPilot", password, remember: true });
    assert.equal(login.status, 200);
    assert.ok(login.cookie.startsWith("__Host-rider="));

    const prefsPayload = {
      garage: [{ id: "bike-1", model: "GR8 300 2T" }],
      wishlist: [{ id: "w-1", productId: "boots-1", variantLabel: "43", mode: "instock" }],
      favorites: { shops: ["boots-1"], events: ["race-msk"], rentals: ["r1"] },
      ridePlans: [{ id: "rp-1", title: "Карьер в субботу", checklist: ["вода", "инструмент"] }],
    };
    const save = await callApi("prefsSave", { as: "RfPilot", payload: prefsPayload }, login.cookie);
    assert.equal(save.status, 200);
    assert.equal(save.body.ok, true);

    const get = await callApi("prefsGet", { as: "RfPilot" }, login.cookie);
    assert.equal(get.status, 200);
    assert.deepEqual(get.body.payload, prefsPayload);

    const load = await callApi("load", {}, login.cookie);
    assert.equal(load.status, 200);
    assert.equal(load.body.me?.nick, "RfPilot");
    assert.ok(Array.isArray(load.body.entries));

    await srv.close();

    // 4. Рестарт сервера на том же dataDir: данные сохраняются на диске
    const srv2 = createRfServer({
      host: "127.0.0.1",
      port: 0,
      publicDir,
      dataDir,
      env: serverEnv,
    });
    try {
      const { port: port2 } = await srv2.listen();
      const base2 = `http://127.0.0.1:${port2}`;
      const resAfterRestart = await fetch(`${base2}/api/riders/prefsGet`, {
        method: "POST",
        headers: { origin: base2, "content-type": "application/json", cookie: login.cookie },
        body: JSON.stringify({ as: "RfPilot" }),
      });
      assert.equal(resAfterRestart.status, 200);
      assert.deepEqual((await resAfterRestart.json()).payload, prefsPayload);
    } finally {
      await srv2.close();
    }
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Реальный online backup и restore SQLite БД (riders.sqlite + cover-history.sqlite)", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ep-sqlite-bak-"));
  const dataDir = path.join(tmpDir, "data");
  const backupDir = path.join(tmpDir, "backups");
  fs.mkdirSync(dataDir, { recursive: true });

  const srv = createRfServer({
    host: "127.0.0.1",
    port: 0,
    publicDir: tmpDir,
    dataDir,
    env: {
      ADMIN_USERNAME: "Owner",
      ADMIN_EMAIL: "owner@enduropulse.ru",
      ADMIN_PASSWORD_SHA256: createHash("sha256").update("bak-pass-123456").digest("hex"),
      ADMIN_SESSION_SECRET: "bak-session-secret-0123456789abcdef",
      RIDER_PEPPER: "bak-rider-pepper-0123456789abcdef",
    },
  });

  try {
    const api = localApi(srv.workerEnv);
    const user = await api("register", { nick: "BackupPilot", password: "BackupPassword#2026" });
    assert.equal(user.status, 200);
    const savedPrefs = { garage: [{ model: "KTM 300 EXC" }], ridePlans: [{ title: "Бэкап-тест" }] };
    assert.equal((await api("prefsSave", { as: "BackupPilot", payload: savedPrefs }, user.next)).status, 200);

    // 1. Делаем online backup прямо при открытой БД (в WAL режиме!)
    if (process.platform === "win32") {
      const psScript = path.join(REPO_ROOT, "deploy", "backup-sqlite.ps1");
      const run = spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          psScript,
          "-DataDir",
          dataDir,
          "-BackupDir",
          backupDir,
          "-NodeBin",
          process.execPath,
        ],
        { encoding: "utf8" },
      );
      assert.equal(run.status, 0, `backup-sqlite.ps1 failed:\n${run.stdout}\n${run.stderr}`);
    } else {
      const snapDir = path.join(backupDir, "20261224T000000Z");
      fs.mkdirSync(snapDir, { recursive: true });
      await backup(srv.ridersDb, path.join(snapDir, "riders.sqlite"));
      await backup(srv.coverDb, path.join(snapDir, "cover-history.sqlite"));
    }

    const snapshots = fs.readdirSync(backupDir).filter((d) => /^20\d{6}T\d{6}Z$/.test(d));
    assert.equal(snapshots.length, 1);
    const snapDir = path.join(backupDir, snapshots[0]);
    assert.ok(fs.existsSync(path.join(snapDir, "riders.sqlite")));
    assert.ok(fs.existsSync(path.join(snapDir, "cover-history.sqlite")));

    // 2. Имитируем потерю/изменение данных в живой БД после снимка и закрываем сервер
    srv.ridersDb.prepare("DELETE FROM rider_prefs").run();
    assert.equal(srv.ridersDb.prepare("SELECT count(*) AS n FROM rider_prefs").get().n, 0);
    await srv.close();

    // 3. Восстанавливаемся из бэкапа
    if (process.platform === "win32") {
      const psScript = path.join(REPO_ROOT, "deploy", "backup-sqlite.ps1");
      const restoreRun = spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          psScript,
          "-Restore",
          snapDir,
          "-DataDir",
          dataDir,
          "-BackupDir",
          backupDir,
          "-NodeBin",
          process.execPath,
        ],
        { encoding: "utf8" },
      );
      assert.equal(restoreRun.status, 0, `backup-sqlite.ps1 -Restore failed:\n${restoreRun.stdout}\n${restoreRun.stderr}`);
    } else {
      fs.copyFileSync(path.join(snapDir, "riders.sqlite"), path.join(dataDir, "riders.sqlite"));
      fs.copyFileSync(path.join(snapDir, "cover-history.sqlite"), path.join(dataDir, "cover-history.sqlite"));
    }

    // 4. Проверяем целостность и восстановленные данные
    const restored = new DatabaseSync(path.join(dataDir, "riders.sqlite"), { readOnly: true });
    try {
      assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
      const row = restored.prepare("SELECT payload FROM rider_prefs WHERE uid = (SELECT id FROM riders WHERE nick = 'BackupPilot')").get();
      assert.ok(row, "Запись rider_prefs должна восстановиться из бэкапа");
      assert.deepEqual(JSON.parse(row.payload), savedPrefs);
    } finally {
      restored.close();
    }
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
