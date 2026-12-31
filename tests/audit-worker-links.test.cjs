"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const cp = require("node:child_process");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("Клиент riders.js корректно обрабатывает offline, timeout, network error, 503 и восстановление", async () => {
  const toasts = [];
  const diagEvents = [];
  let online = false;
  let fetchMode = "network";
  let fetchCalls = 0;

  const loc = new URL("https://dedwyshka.github.io/enduro-pulse-demo/#/forum");
  const scope = vm.createContext({
    URL,
    AbortSignal,
    Date,
    navigator: {
      get onLine() {
        return online;
      },
    },
    location: loc,
    window: {
      location: loc,
      EnduroDiagnostics: {
        count(name, meta) {
          diagEvents.push({ name, meta });
        },
      },
    },
    document: { querySelector: () => null, addEventListener() {} },
    fetch: async () => {
      fetchCalls += 1;
      if (fetchMode === "timeout") {
        const err = new Error("The operation timed out");
        err.name = "TimeoutError";
        throw err;
      }
      if (fetchMode === "network") {
        throw new TypeError("Failed to fetch");
      }
      if (fetchMode === "503") {
        return new Response(JSON.stringify({ error: "Сервис перегружен" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ entries: [], revision: 1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  vm.runInContext(read("assets/riders.js"), scope, { filename: "assets/riders.js" });

  const club = scope.window.createRiderClub({
    state: { session: null, favorites: { events: [] }, wishlist: [], seen: {}, notifications: [], channelsConfig: { site: true } },
    DATA: { forumPosts: [], news: [], events: [], products: [], rentals: [] },
    esc: String,
    showToast: (m) => toasts.push(m),
    saveUserData() {},
    renderNotifications() {},
    access: () => "",
    endpoint: "https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev/api/riders/",
  });

  // 1. Offline short-circuit without network call
  assert.equal(await club.request("load", {}, false), null);
  assert.equal(fetchCalls, 0);
  assert.equal(club.getLastError()?.reason, "offline");
  assert.equal(diagEvents.at(-1)?.meta?.reason, "offline");
  assert.match(toasts.at(-1), /Нет подключения к сети/i);

  // 2. Timeout error
  online = true;
  fetchMode = "timeout";
  assert.equal(await club.request("load", {}, false), null);
  assert.equal(fetchCalls, 1);
  assert.equal(club.getLastError()?.reason, "timeout");
  assert.equal(diagEvents.at(-1)?.meta?.reason, "timeout");
  assert.match(toasts.at(-1), /долго не отвечает/i);

  // 3. Generic network error (silent=true must not spam toast, still logs diagnostic)
  const toastCountBefore = toasts.length;
  fetchMode = "network";
  assert.equal(await club.request("load", {}, true), null);
  assert.equal(club.getLastError()?.reason, "network");
  assert.equal(diagEvents.at(-1)?.meta?.reason, "network");
  assert.equal(toasts.length, toastCountBefore);

  // 4. HTTP 503 records status diagnostic and error state
  fetchMode = "503";
  assert.equal(await club.request("load", {}, false), null);
  assert.equal(club.getLastError()?.reason, "http_503");
  assert.equal(diagEvents.at(-1)?.meta?.status, 503);
  assert.equal(toasts.at(-1), "Сервис перегружен");

  // 5. Recovery clears lastNetworkError
  fetchMode = "ok";
  const ok = await club.request("load", {}, true);
  assert.deepEqual(ok, { entries: [], revision: 1 });
  assert.equal(club.getLastError(), null);

  // 6. Missing endpoint fails safely without throwing or firing fetch
  const noEpClub = scope.window.createRiderClub({
    state: { session: null, favorites: { events: [] }, wishlist: [], seen: {} },
    DATA: { forumPosts: [], news: [], events: [], products: [], rentals: [] },
    esc: String,
    showToast() {},
    endpoint: "",
  });
  const callsBefore = fetchCalls;
  assert.equal(await noEpClub.request("load", {}, true), null);
  assert.equal(fetchCalls, callsBefore);
});

test("Футер и сгенерированные SEO/info страницы не содержат сломанных root-relative путей для GitHub Pages /enduro-pulse-demo/", () => {
  // Проверяем исходный index.html
  const srcIndex = read("index.html");
  const srcFooter = srcIndex.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)?.[0] || "";
  assert.ok(srcFooter, "В исходном index.html должен быть <footer class=\"site-footer\">");
  for (const [, href] of srcFooter.matchAll(/href="([^"]+)"/g)) {
    assert.ok(!href.startsWith("/"), `В футере исходного index.html не должно быть root-relative ссылки: ${href}`);
  }

  // Собираем public в временную папку под подпапку GitHub Pages
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ep-footer-subpath-"));
  const base = "https://dedwyshka.github.io/enduro-pulse-demo/";
  try {
    for (const item of ["index.html", "styles.css", "app.js", "data.js", "manifest.webmanifest", "sw.js", "assets"]) {
      fs.cpSync(path.join(root, item), path.join(tmp, item), { recursive: true });
    }
    const env = { ...process.env, SITE_URL: "https://dedwyshka.github.io/enduro-pulse-demo" };
    delete env.EP_DOCS_PREVIEW;
    cp.execFileSync(process.execPath, [path.join(root, "scripts/public-pages.cjs"), tmp], {
      cwd: root,
      stdio: "pipe",
      env,
    });

    const pagesToCheck = [
      "index.html",
      "404.html",
      "rentals/index.html",
      "rentals/r1/index.html",
      "events/index.html",
      "news/index.html",
      "shops/index.html",
      "info/contacts/index.html",
      "info/forum-rules/index.html",
      "info/terms/index.html",
      "info/privacy/index.html",
      "info/reports/index.html",
      "info/sources/index.html",
      "info/choices/index.html",
    ];

    for (const rel of pagesToCheck) {
      const fullPath = path.join(tmp, rel);
      assert.equal(fs.existsSync(fullPath), true, `Страница не собрана: ${rel}`);
      const html = fs.readFileSync(fullPath, "utf8");

      // Ни одной сломанной root-relative ссылки /rentals/, /news/, /events/, /shops/, /info/
      for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
        assert.ok(
          !(href.startsWith("/") && !href.startsWith("/enduro-pulse-demo/")),
          `Сломанная root-relative ссылка в ${rel}: ${href}`,
        );
      }

      // Проверяем все 11 ссылок футера: единый абсолютный subpath-формат и реальный файл на диске
      const footer = html.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)?.[0] || "";
      assert.ok(footer, `Нет футера в ${rel}`);
      const footerHrefs = [...footer.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      assert.equal(footerHrefs.length, 11, `В футере ${rel} должно быть 11 ссылок (4 раздела + 7 info)`);
      for (const href of footerHrefs) {
        assert.ok(href.startsWith(base), `Ссылка футера в ${rel} должна начинаться с ${base}, получено: ${href}`);
        const targetRel = href.slice(base.length);
        assert.equal(
          fs.existsSync(path.join(tmp, targetRel, "index.html")),
          true,
          `Целевая страница футера отсутствует на диске: ${targetRel}index.html (из ${rel})`,
        );
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
