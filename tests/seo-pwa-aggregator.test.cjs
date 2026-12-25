"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const cp = require("node:child_process");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const escHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

test("PWA: manifest.webmanifest валиден и все PNG-иконки существуют и корректны", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "Enduro Pulse");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.lang, "ru");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const icon of manifest.icons) {
    const rel = String(icon.src || "").replace(/^\.\//, "");
    const abs = path.join(root, rel);
    assert.equal(fs.existsSync(abs), true, `Отсутствует иконка: ${rel}`);
    const buf = fs.readFileSync(abs);
    assert.equal(buf.subarray(0, 8).equals(PNG_SIG), true, `Невалидный PNG заголовок: ${rel}`);
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    assert.equal(`${w}x${h}`, icon.sizes, `Размер ${rel} (${w}x${h}) не совпадает с manifest (${icon.sizes})`);
  }
});

test("PWA: sw.js синтаксически валиден, <= 250 строк и пропускает /api/* и POST-запросы", () => {
  const code = read("sw.js");
  const lines = code.replace(/\r\n/g, "\n").split("\n").length - (code.endsWith("\n") ? 1 : 0);
  assert.ok(lines <= 250, `sw.js имеет ${lines} строк (лимит 250)`);
  assert.doesNotThrow(() => new vm.Script(code, { filename: "sw.js" }));

  const handlers = {};
  const ctx = vm.createContext({
    URL,
    self: {
      location: { origin: "https://enduropulse.ru", href: "https://enduropulse.ru/sw.js" },
      addEventListener(type, fn) { handlers[type] = fn; },
      skipWaiting() {},
      clients: { claim() {} },
    },
    caches: {
      open: async () => ({ addAll: async () => {}, match: async () => null, put: async () => {} }),
      keys: async () => [],
      delete: async () => true,
      match: async () => null,
    },
    fetch: async () => ({ ok: true, clone() { return this; } }),
  });
  ctx.globalThis = ctx;
  vm.runInContext(code, ctx, { filename: "sw.js" });
  assert.equal(typeof handlers.fetch, "function");

  for (const req of [
    { method: "POST", url: "https://enduropulse.ru/api/riders/load", headers: { get: () => null, has: () => false } },
    { method: "GET", url: "https://enduropulse.ru/api/riders/load", headers: { get: () => null, has: () => false } },
    { method: "GET", url: "https://external.example.com/img.jpg", headers: { get: () => null, has: () => false } },
  ]) {
    let responded = false;
    handlers.fetch({ request: req, respondWith() { responded = true; } });
    assert.equal(responded, false, `SW не должен перехватывать ${req.method} ${req.url}`);
  }
});

test("Deployment: assets/deployment.js автодетектит РФ-домен и сохраняет GitHub Pages по умолчанию", () => {
  const dep = require(path.join(root, "assets/deployment.js"));
  const rf = dep.resolve({ protocol: "https:", hostname: "enduropulse.ru", origin: "https://enduropulse.ru" });
  assert.equal(rf.site, "https://enduropulse.ru");
  assert.equal(rf.apiOrigin, "https://enduropulse.ru");
  assert.equal(rf.adminOrigin, "https://enduropulse.ru");
  assert.equal(rf.selfHosted, true);

  const gh = dep.resolve({ protocol: "https:", hostname: "dedwyshka.github.io", origin: "https://dedwyshka.github.io" });
  assert.equal(gh.site, "https://dedwyshka.github.io/enduro-pulse-demo");
  assert.match(gh.apiOrigin, /workers\.dev$/);
  assert.equal(gh.selfHosted, false);

  const local = dep.resolve({ protocol: "http:", hostname: "127.0.0.1", origin: "http://127.0.0.1:8080" });
  assert.equal(local.selfHosted, false);
});

test("Price aggregator UI: мульти-магазинные бейджи «Экономия до», «Лучшая цена», «+... ₽», фильтр 2+ магазина и WebP-превью", () => {
  const nowIso = new Date().toISOString();
  const product = {
    id: "prod-multi-1",
    name: "Масло LAVR 4T 10W-40 4L",
    brand: "LAVR",
    category: "oil",
    categoryLabel: "Расходники",
    subcategory: "oil",
    images: ["./assets/products/motul-c3.jpg"],
    variants: [
      {
        label: "4 л",
        sku: "LAVR-4L",
        offers: [
          { store: "Rolling Moto", price: 3200, inStock: true, url: "https://rollingmoto.ru/lavr", priceCheckedAt: nowIso, stockCheckedAt: nowIso, lastAttemptedAt: nowIso },
          { store: "Moto85", price: 4100, inStock: true, url: "https://moto85.ru/lavr", priceCheckedAt: nowIso, stockCheckedAt: nowIso, lastAttemptedAt: nowIso },
        ],
      },
    ],
  };
  const ctx = vm.createContext({
    EnduroModules: {},
    URL,
    Intl,
    Date,
    window: { ENDURO_SHOP_VERIFIED_DETAILS: null },
  });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/market.js"), ctx);
  vm.runInContext(read("assets/app/shop-detail.js"), ctx);
  vm.runInContext(read("assets/app/shop.js"), ctx);

  const state = {
    shopsMode: "catalog",
    shopsSelectedId: null,
    shopsCatalogView: "grid",
    shopsFiltersOpen: false,
    shopsFilter: { category: "all", subcategory: "all", brand: "", size: "", maxPrice: "", query: "", sort: "default", compareOnly: false, variantIdx: 0, galleryIdx: 0 },
    favorites: { shops: [] },
    wishlist: [],
    shopVisibleCounts: new Map(),
    shopReviewDrafts: new Map(),
  };
  const DATA = {
    products: [product],
    shopCategories: [{ id: "oil", label: "Расходники" }],
    shopSubcategories: { oil: [{ id: "oil", label: "Масла" }] },
  };
  const formatPrice = (n) => `${n} ₽`;
  const detail = ctx.EnduroModules.shopDetail({
    DATA,
    state,
    formatMoscowTime: () => "25.12.2026 12:00",
    esc: escHtml,
    formatPrice,
    partialReviews: () => "",
    renderStars: () => "",
    iconHeart: () => "",
    iconBell: () => "",
    renderAuthorInline: (a) => a,
    reviewKey: () => "k",
    renderReportBtn: () => "",
    variantPhotos: (p) => p.images,
    renderProductPhotoHtml: (p) => `<img src="${p.images[0]}" alt="">`,
    renderStarRatingField: () => "",
    club: { fitLabel: () => "", history: () => "" },
  });
  const shop = ctx.EnduroModules.shop({
    DATA,
    catalogStore: { verifiedCatalog: true, catalogFailed: false, shopCatalogProducts: [product] },
    SHOP_PAGE_SIZE: 24,
    state,
    viewRoot: null,
    esc: escHtml,
    formatPrice,
    matchesQuery: () => true,
    renderEmptyState: () => "",
    renderStars: () => "",
    iconHeart: () => "",
    iconBell: () => "",
    renderProductPhotoHtml: (p) => `<img src="${p.images[0]}" alt="">`,
    renderActiveView() {},
    club: { fitLabel: () => "", bikeMatch: () => true, garage: () => "" },
    getProductMinInStock: () => 3200,
    renderShopsWishlistSubView: () => "",
    renderShopDetailView: detail.renderShopDetailView,
  });

  const gridHtml = shop.renderShopsView(null);
  assert.match(gridHtml, /data-shop-compare-only/);
  assert.match(gridHtml, /Экономия до 900 ₽/);
  assert.match(gridHtml, /2 магазина/);
  assert.match(gridHtml, /src="\.\/assets\/thumbs\/prod-motul-c3\.webp"/);
  assert.match(gridHtml, /data-fallback-src="\.\/assets\/products\/motul-c3\.jpg"/);

  const detailHtml = detail.renderShopDetailView(product, () => "Масла");
  assert.match(detailHtml, /Лучшая цена/);
  assert.match(detailHtml, /\+900 ₽/);
  assert.match(detailHtml, /Экономия до 900 ₽/);
});

test("Deploy preflight: deploy/preflight.mjs --example --public public завершается с 0 FAIL", () => {
  const pubDir = path.join(root, "public");
  if (!fs.existsSync(path.join(pubDir, "index.html"))) {
    cp.execFileSync(process.execPath, [path.join(root, "scripts/public-pages.cjs")], { cwd: root, stdio: "pipe" });
  }
  const res = cp.spawnSync(process.execPath, [path.join(root, "deploy/preflight.mjs"), "--example", "--public", "public", "--json"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, `preflight exit=${res.status}: ${res.stdout}\n${res.stderr}`);
  const summary = JSON.parse(res.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.counts.FAIL, 0);
  assert.ok(summary.counts.PASS >= 15);
});
