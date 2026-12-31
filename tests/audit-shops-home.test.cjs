"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

test("1. market.js: пользовательский статус не утекает внутреннюю очередь парсера ('Пропущено ... в очереди'), но сохраняет EP-11 shopHealth.skipped", () => {
  const ctx = vm.createContext({ globalThis: {}, Date, Intl, URL });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/market.js"), ctx, { filename: "assets/market.js" });

  const now = Date.parse("2026-12-31T08:00:00Z");
  const fresh = new Date(now - 600000).toISOString();
  const catalog = {
    products: [
      {
        id: "p1",
        variants: [{ label: "M", offers: [{ store: "A", url: "https://shop.test/1", price: 5000, inStock: true, priceCheckedAt: fresh, stockCheckedAt: fresh }] }],
      },
    ],
    monitor: { checkedAt: fresh, total: 2, prices: 2, stocks: 2, skipped: 30 },
  };

  const caption = ctx.EnduroMarket.catalogCaption(catalog, now);
  const monitored = ctx.EnduroMarket.withMonitor("Сводка", catalog.monitor);
  assert.doesNotMatch(caption, /в очереди|пропущено\s+\d+\s+из/i);
  assert.doesNotMatch(monitored, /в очереди|пропущено/i);
  assert.match(caption, /Последняя проверка.*МСК.*Проверено 2 предложений: цены подтверждены у 2, наличие у 2/);
  assert.equal(ctx.EnduroMarket.shopHealth(catalog, now).skipped, 30);
});

test("2. shop.js: по умолчанию товары с актуальной ценой и реальным фото выше товаров без фото и 'Данные устарели'; при сортировке по цене живые всегда впереди", () => {
  const now = Date.now();
  const fresh = new Date(now - 30 * 60 * 1000).toISOString();
  const stale = new Date(now - 48 * 60 * 60 * 1000).toISOString();

  const makeProduct = (id, name, { images, offer }) => ({
    id,
    name,
    brand: "Brand",
    category: "equip",
    subcategory: "helmets",
    categoryLabel: "Экипировка",
    images,
    variants: [{ label: "L", offers: offer ? [offer] : [] }],
    reviews: [],
  });

  const products = [
    makeProduct("p-stale-nophoto", "Устаревший без фото", {
      images: ["https://sevenmx.com/blocked.jpg"],
      offer: { store: "A", url: "https://a.test/1", price: 1000, inStock: true, priceCheckedAt: stale, stockCheckedAt: stale },
    }),
    makeProduct("p-stale-photo", "Устаревший с фото", {
      images: ["./assets/products/helmet1.jpg"],
      offer: { store: "A", url: "https://a.test/2", price: 2000, inStock: true, priceCheckedAt: stale, stockCheckedAt: stale },
    }),
    makeProduct("p-instock-noprice", "В наличии без цены", {
      images: ["./assets/products/helmet2.jpg"],
      offer: { store: "A", url: "https://a.test/3", price: null, inStock: true, priceCheckedAt: stale, stockCheckedAt: fresh },
    }),
    makeProduct("p-fresh-placeholder", "Живой с ценой без фото", {
      images: [],
      offer: { store: "B", url: "https://b.test/4", price: 9500, inStock: true, priceCheckedAt: fresh, stockCheckedAt: fresh },
    }),
    makeProduct("p-fresh-photo-expensive", "Живой с фото дорогой", {
      images: ["./assets/products/helmet3.jpg"],
      offer: { store: "B", url: "https://b.test/5", price: 18900, inStock: true, priceCheckedAt: fresh, stockCheckedAt: fresh },
    }),
    makeProduct("p-fresh-photo-cheap", "Живой с фото недорогой", {
      images: ["./assets/products/helmet4.jpg"],
      offer: { store: "C", url: "https://c.test/6", price: 12400, inStock: true, priceCheckedAt: fresh, stockCheckedAt: fresh },
    }),
  ];

  const ctx = vm.createContext({
    globalThis: {},
    EnduroModules: {},
    URL,
    Intl,
    Date,
    window: { addEventListener() {} },
    document: {},
  });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/market.js"), ctx);
  vm.runInContext(read("assets/app/media.js"), ctx);
  vm.runInContext(read("assets/app/shop.js"), ctx);

  ctx.EnduroModules.media({ DATA: { products }, state: { newsPhotoIndex: {}, eventPhotoIndex: {} }, viewRoot: {}, esc });

  const state = {
    shopsMode: "catalog",
    shopsSelectedId: null,
    shopsCatalogView: "grid",
    shopsFiltersOpen: false,
    shopsFilter: {
      category: "all",
      subcategory: "all",
      brand: "",
      size: "",
      maxPrice: "",
      query: "",
      sort: "default",
      compareOnly: false,
      variantIdx: 0,
      galleryIdx: 0,
    },
    favorites: { shops: [] },
    wishlist: [],
    shopVisibleCounts: new Map(),
  };

  const shop = ctx.EnduroModules.shop({
    DATA: {
      products,
      shopCategories: [{ id: "equip", label: "Экипировка" }],
      shopSubcategories: { equip: [{ id: "helmets", label: "Шлемы" }] },
    },
    catalogStore: {
      verifiedCatalog: { products, monitor: { checkedAt: fresh, total: 6, prices: 3, stocks: 4, skipped: 10 } },
      catalogFailed: false,
      shopCatalogProducts: products,
    },
    SHOP_PAGE_SIZE: 24,
    state,
    viewRoot: null,
    esc,
    formatPrice: (n) => `${n} ₽`,
    matchesQuery: () => true,
    renderEmptyState: () => "",
    renderStars: () => "",
    iconHeart: () => "",
    iconBell: () => "",
    renderProductPhotoHtml: () => "",
    renderActiveView() {},
    club: { fitLabel: () => "", bikeMatch: () => true, garage: () => "" },
    getProductMinInStock: (p, size) => ctx.EnduroMarket.summarizeShopProduct(p, size).price,
    renderShopsWishlistSubView: () => "",
    renderShopDetailView: () => "",
  });

  const extractIds = (html) => [...html.matchAll(/data-shop-card="([^"]+)"/g)].map((m) => m[1]);

  const defaultHtml = shop.renderShopsView(null);
  assert.doesNotMatch(defaultHtml, /в очереди|пропущено\s+\d+/i);
  assert.deepEqual(extractIds(defaultHtml), [
    "p-fresh-photo-expensive",
    "p-fresh-photo-cheap",
    "p-fresh-placeholder",
    "p-instock-noprice",
    "p-stale-photo",
    "p-stale-nophoto",
  ]);

  state.shopsFilter.sort = "price-asc";
  assert.deepEqual(extractIds(shop.renderShopsView(null)).slice(0, 3), [
    "p-fresh-placeholder",
    "p-fresh-photo-cheap",
    "p-fresh-photo-expensive",
  ]);

  state.shopsFilter.sort = "price-desc";
  assert.deepEqual(extractIds(shop.renderShopsView(null)).slice(0, 3), [
    "p-fresh-photo-expensive",
    "p-fresh-photo-cheap",
    "p-fresh-placeholder",
  ]);
});

test("3. ride-planner-home.js + CSS: стартовое фото не дублирует r2.jpg из 'Баз Подмосковья', а мобильный Шаг 3 компактен в 2 колонки", () => {
  const js = read("assets/ride-planner-home.js");
  const css = read("assets/ride-planner-home.css");
  const homeJs = read("assets/app/home.js");

  // Первая база в home.js — r2 (Истра)
  assert.match(homeJs, /coverLabels\s*=\s*\{\s*r2:\s*"Истра"/);

  // В ride-planner-home.js массив photos начинается НЕ с r2.jpg и не с r4/r12
  const photosMatch = js.match(/const photos\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(photosMatch, "Массив photos должен существовать в ride-planner-home.js");
  const entries = [...photosMatch[1].matchAll(/\['([^']+)'/g)].map((m) => m[1]);
  assert.ok(entries.length >= 7);
  assert.notEqual(entries[0], "r2.jpg", "Стартовое фото Шага 1 не должно дублировать r2.jpg");
  assert.notEqual(entries[3], "r2.jpg", "Фото Шага 2 не должно дублировать r2.jpg");
  assert.notEqual(entries[6], "r2.jpg", "Фото Шага 3 не должно дублировать r2.jpg");
  assert.match(js, /home-location-book \.location-image\.is-current/, "Должна быть защита от совпадения с текущим фото блока Базы Подмосковья");
  assert.match(js, /section\.dataset\.step\s*=\s*String\(step\s*\+\s*1\)/);

  // Мобильный Шаг 1 — 1 колонка, Шаги 2-3 — 2 колонки через data-step (без сломанного :first-of-type) и компактный figure
  assert.doesNotMatch(css, /\.ride-home-fields:(?:first-of-type|not\(:first-of-type\))/);
  assert.match(css, /@media\(max-width:480px\)\{[\s\S]*?\.ride-home\[data-step="1"\]\s+\.ride-home-fields\{grid-template-columns:100%\}/);
  assert.match(css, /@media\(max-width:480px\)\{[\s\S]*?\.ride-home\[data-step="2"\]\s+\.ride-home-fields,\.ride-home\[data-step="3"\]\s+\.ride-home-fields\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.ride-home\[data-step="3"\]\s+figure\s*\{min-height:\s*108px/);
  assert.match(css, /\.ride-home\[data-step="3"\]\s+\.rh-intro\s+p\s*\{display:\s*none/);
});

test("4. home.js: защита от 404-картинок в блоке новостей (без inline onerror, fallback на живое фото и is-no-media)", () => {
  const homeSrc = read("assets/app/home.js");
  assert.doesNotMatch(homeSrc, /\bonerror\s*=/i, "home.js не должен использовать inline onerror= (CSP)");

  const listeners = new Map();
  const env = vm.createContext({
    URL,
    Date,
    EnduroModules: {},
    window: { location: { hash: "#/home" } },
    document: { getElementById: () => null },
    localStorage: { getItem: () => null, setItem() {} },
  });
  vm.runInContext(homeSrc, env);

  const newsItems = [
    {
      id: "n-broken-first",
      title: "Свежая новость",
      categoryLabel: "Гонки",
      published: "Сегодня",
      images: ["https://www.advpulse.com/blocked.jpg", "./assets/news/n1.jpg", "./assets/news/n1_2.jpg"],
    },
  ];
  const DATA = {
    events: [],
    rentals: [{ id: "r2", name: "Истра", district: "МО", freshUpdate: { text: "Ок" } }],
    forumPosts: [],
    news: newsItems,
    shopCategories: [],
    shopSubcategories: {},
    products: [],
  };
  const home = env.EnduroModules.home({
    moscowDay: () => "2026-12-31",
    DATA,
    catalogStore: { verifiedCatalog: null, shopCatalogProducts: [] },
    state: { featuredRentalId: "r2", forumStatus: "ready", shopsFilter: {} },
    viewRoot: {
      addEventListener(type, fn, capture) {
        listeners.set(`${type}:${Boolean(capture)}`, fn);
      },
      querySelector: () => null,
    },
    esc,
    showToast() {},
    uiIcon: () => "",
    getEntityImages: (n) => (Array.isArray(n?.images) ? n.images : n?.image ? [n.image] : []),
    renderImageSource: (src) => `src="${esc(src)}"`,
    getSortedNews: () => newsItems,
    newsSource: { initialPublishedNewsPending: false },
    formatRentalMinPrice: () => "от 4 500 ₽",
    eventRegion: () => "Москва и МО",
    forumNotice: () => '<div class="forum-empty-notice"><strong>Тем пока нет</strong><p>Создай первую тему.</p></div>',
    renderActiveView() {},
    club: { locateEvent: () => null },
  });

  // 1) advpulse.com отфильтрован ДО рендера, выбрано ./assets/thumbs/n1.webp с data-home-fallback-src
  const html1 = home.renderHomeView();
  assert.doesNotMatch(html1, /advpulse\.com/);
  assert.match(html1, /src="\.\/assets\/thumbs\/n1\.webp"/);
  assert.match(html1, /data-home-fallback-src="\.\/assets\/news\/n1\.jpg"/);
  assert.match(html1, /class="home-secondary-scroll is-forum-empty"/);
  assert.match(html1, /class="btn btn-sm home-forum-cta"/);

  // 2) При 404 превью переключается на n1.jpg, затем на n1_2.jpg, а если и оно 404 — удаляет img и ставит is-no-media
  const onError = listeners.get("error:true");
  assert.equal(typeof onError, "function");
  const featureClasses = new Set();
  let removed = false;
  const img = {
    tagName: "IMG",
    src: "./assets/thumbs/n1.webp",
    dataset: { homeNewsImg: "n-broken-first", homeFallbackSrc: "./assets/news/n1.jpg" },
    getAttribute(k) { return k === "src" ? this.src : null; },
    closest(sel) { return sel === ".home-news-feature" ? { classList: { add: (c) => featureClasses.add(c) } } : null; },
    remove() { removed = true; },
  };
  onError({ target: img });
  assert.equal(img.src, "./assets/news/n1.jpg");
  assert.equal(removed, false);

  onError({ target: img });
  assert.equal(img.src, "./assets/news/n1_2.jpg");
  assert.equal(removed, false);

  onError({ target: img });
  assert.equal(removed, true);
  assert.ok(featureClasses.has("is-no-media"));

  // 3) При повторном рендере битые URL уже не грузятся вообще
  const html2 = home.renderHomeView();
  assert.match(html2, /class="home-news-feature is-no-media"/);
  assert.doesNotMatch(html2, /data-home-news-img/);
});

test("5. forum.js + 07a-forum-profile-home.css: пустой форум без пустой дыры справа на десктопе и в обеих темах", () => {
  const forumCss = read("assets/styles/07a-forum-profile-home.css");
  assert.match(forumCss, /\.forum-layout\.is-empty\s*\{[^}]*max-width:\s*100%/);
  assert.match(forumCss, /@media\s*\(min-width:\s*960px\)\s*\{[\s\S]*?\.forum-layout\.is-empty\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:/);
  assert.match(forumCss, /\.forum-empty-notice\s*\{[^}]*background:\s*var\(--bg-surface\)[^}]*border:\s*1px solid var\(--border-subtle\)/);
  assert.match(forumCss, /\.home-secondary-scroll\.is-forum-empty\s*\{/);

  const ctx = vm.createContext({
    EnduroModules: {},
    EnduroForum: { actions: () => "", controls: () => "", sticker: () => "" },
  });
  ctx.globalThis = ctx;
  vm.runInContext(read("assets/app/forum.js"), ctx);
  const forum = ctx.EnduroModules.forum({
    DATA: { forumPosts: [] },
    FORUM_TAGS: ["#ремонт", "#покатушка"],
    state: {
      forumFilter: "all",
      searchQuery: "",
      forumStatus: "ready",
      likedForumPostIds: [],
      openForumThreadIds: [],
      replyingForumTo: { postId: null },
      repostedForumIds: [],
    },
    getCurrentUser: () => null,
    getUserProfile: () => null,
    esc,
    matchesQuery: () => true,
    renderEmptyState: () => "",
    iconHeart: () => "",
    iconComment: () => "",
    iconRepost: () => "",
    iconEye: () => "",
    renderAvatarInner: () => "",
    renderAuthorInline: () => "",
    renderReportBtn: () => "",
    renderMotifSvg: () => "",
    club: { moreButton: () => "" },
  });

  const html = forum.renderForumView();
  assert.match(html, /class="forum-layout is-empty"/);
  assert.match(html, /class="forum-empty-notice"/);
  assert.match(html, /Тем пока нет/);
});
