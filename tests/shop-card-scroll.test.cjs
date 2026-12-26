"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function createShopHarness({ initialHash = "#/shops", initialTab = "shops", initialScrollY = 2400 } = {}) {
  const scrollCalls = [];
  const focusCalls = [];
  const rafQueue = [];
  let wishlistPopoverClosedCount = 0;

  const docEl = { scrollTop: initialScrollY };
  const bodyEl = { scrollTop: initialScrollY };
  const historyCalls = [];

  const win = {
    location: { hash: initialHash },
    scrollX: 0,
    scrollY: initialScrollY,
    scrollTo(arg1, arg2) {
      const top = typeof arg1 === "object" && arg1 !== null ? Number(arg1.top ?? 0) : Number(arg2 ?? 0);
      const behavior = typeof arg1 === "object" && arg1 !== null ? arg1.behavior : "auto";
      scrollCalls.push({ top, behavior });
      win.scrollY = top;
      docEl.scrollTop = top;
      bodyEl.scrollTop = top;
    },
    EnduroAdminStore: null,
    EnduroEditor: null,
  };

  const viewRoot = {
    innerHTML: "",
    scrollTop: initialScrollY,
    focus(opts) {
      focusCalls.push({ target: "viewRoot", opts });
    },
    querySelector(sel) {
      if (sel === '[data-select-variant][aria-pressed="true"]') {
        return {
          focus(opts) {
            focusCalls.push({ target: "variantChip", opts });
          },
        };
      }
      return null;
    },
    querySelectorAll: () => [],
  };

  const ctx = vm.createContext({
    EnduroModules: {},
    URLSearchParams,
    CSS: { escape: (v) => String(v) },
    window: win,
    history: {
      replaceState(_s, _t, url) {
        historyCalls.push(url);
        win.location.hash = url;
      },
    },
    document: {
      activeElement: null,
      documentElement: docEl,
      body: bodyEl,
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: () => ({ innerHTML: "", content: { querySelector: () => null } }),
    },
    requestAnimationFrame(cb) {
      rafQueue.push(cb);
      return rafQueue.length;
    },
  });
  ctx.globalThis = ctx;

  vm.runInContext(read("assets/app/routing.js"), ctx, { filename: "assets/app/routing.js" });
  vm.runInContext(read("assets/app/interaction-shop.js"), ctx, { filename: "assets/app/interaction-shop.js" });

  const products = [
    { id: "p1", name: "Боты Gaerne SG-12", variants: [{ sku: "sg12-43", label: "43" }, { sku: "sg12-44", label: "44" }] },
    { id: "p2", name: "Боты Alpinestars Tech 10", variants: [{ sku: "t10-43", label: "43" }] },
  ];
  const state = {
    activeTab: initialTab,
    route: initialTab,
    shopsMode: initialHash.startsWith("#/shops/wishlist") ? "wishlist" : "catalog",
    shopsSelectedId: null,
    shopsFilter: { category: "all", subcategory: "all", productId: "p1", variantIdx: 0, galleryIdx: 0, missingVariant: false },
    shopVisibleCounts: new Map(),
    wishlist: [],
    openShopAlertKey: null,
    modal: {},
    openForumThreadIds: [],
    eventsFilter: { level: "all", type: "all" },
    pendingScrollSelector: null,
  };

  const catalogStore = { verifiedCatalog: { products }, catalogFailed: false, shopCatalogProducts: products };
  const shopProductHash = (id, variantIdx = 0) => {
    const prod = products.find((p) => p.id === id);
    const v = prod?.variants?.[variantIdx];
    return `#/shops/item/${encodeURIComponent(id)}${v?.sku ? `?sku=${encodeURIComponent(v.sku)}` : ""}`;
  };

  let closePopoverRestoresY = null;
  const closeWishlistPopover = () => {
    wishlistPopoverClosedCount += 1;
    state.openShopAlertKey = null;
    if (closePopoverRestoresY !== null) {
      const y = closePopoverRestoresY;
      closePopoverRestoresY = null;
      win.scrollTo({ left: 0, top: y, behavior: "instant" });
    }
  };

  const routing = ctx.EnduroModules.routing({
    DATA: { news: [], rentals: [], products, events: [] },
    catalogStore,
    ensureCatalog() {},
    NEWS_PER_PAGE: 10,
    state,
    viewRoot,
    globalSearchInput: null,
    getStickyHeaderOffset: () => 80,
    scrollElementIntoTopView() {},
    flashElement() {},
    toggleNotifDropdown() {},
    syncBulkIndeterminate() {},
    enhanceCustomSelects() {},
    toggleLkPanel() {},
    closeGlobalSearchDropdown() {},
    renderGlobalSearchView: () => "<div id='searchView'></div>",
    renderHomeView: () => "<div id='homeView'></div>",
    markNewsAsRead() {},
    getSortedNews: () => [],
    renderNewsView: () => "",
    getFilteredRentals: () => [],
    appendInBatches() {},
    mountRentalView() {},
    hideBikeTooltip() {},
    closeWishlistPopover,
    defaultVariantIndex: () => 0,
    renderShopsView: () => (state.shopsSelectedId ? `<div id="shopDetailPanel" data-id="${state.shopsSelectedId}"></div>` : '<div class="shop-category-blocks"></div>'),
    renderEventsView: () => "",
    renderForumView: () => "",
    renderProfileView: () => "",
    openModal() {},
    closeModal() {},
    destroyYandexMap() {},
    syncYandexLeafletMap() {},
    queueNewsMetrics() {},
    club: { merge() {}, mount() {}, matches: () => false, resetBikeFilter() {} },
    openNewsCoverHistory() {},
    renderNewsCoverLog: () => "",
    adminSession: {},
    showToast() {},
    openUndo() {},
    updateAdminBadge() {},
  });

  // Имитируем реальный hashchange при смене window.location.hash через navigateTo
  const navigateTo = (hash) => {
    const normalized = hash.startsWith("#") ? hash : "#" + hash;
    win.location.hash = normalized;
    routing.syncFromHash();
  };

  const interactionShop = ctx.EnduroModules.interactionShop({
    DATA: { products },
    catalogStore,
    SHOP_PAGE_SIZE: 24,
    state,
    viewRoot,
    wishlistPopoverRoot: { querySelector: () => null },
    saveChange: () => true,
    showToast() {},
    navigateTo,
    requireAuth: () => true,
    getProductMinInStock: () => null,
    closeWishlistPopover,
    openWishlistPopover() {},
    setShopSubcategory() {},
    defaultVariantIndex: () => 0,
    shopProductHash,
    renderActiveView: routing.renderActiveView,
    toggleReviewLike() {},
    club: { resetBikeFilter() {} },
  });

  const makeClickEvent = (selectorMap) => ({
    target: {
      closest(selector) {
        for (const [key, val] of Object.entries(selectorMap)) {
          if (selector.includes(key)) return val;
        }
        return null;
      },
    },
    stopPropagation() {},
  });

  const flushRaf = () => {
    while (rafQueue.length) {
      const cb = rafQueue.shift();
      cb();
    }
  };

  const setScroll = (y) => {
    win.scrollY = y;
    docEl.scrollTop = y;
    bodyEl.scrollTop = y;
    viewRoot.scrollTop = y;
  };

  return {
    win, docEl, bodyEl, viewRoot, state, routing, interactionShop,
    scrollCalls, focusCalls, historyCalls, makeClickEvent, flushRaf, setScroll,
    setClosePopoverRestoresY(y) { closePopoverRestoresY = y; },
    getWishlistPopoverClosedCount: () => wishlistPopoverClosedCount,
  };
}

test("Открытие карточки товара из прокрученного каталога магазина сбрасывает скролл в верх страницы", () => {
  const h = createShopHarness({ initialHash: "#/shops", initialTab: "shops", initialScrollY: 2400 });
  const cardEl = { dataset: { shopCard: "p1", variantIdx: "0" } };

  const handled = h.interactionShop.handleShopClick(h.makeClickEvent({ "[data-shop-card]": cardEl }));
  assert.equal(handled, true);
  assert.equal(h.state.activeTab, "shops");
  assert.equal(h.state.shopsSelectedId, "p1");
  assert.equal(h.win.scrollY, 0, "После клика по карточке window.scrollY должен быть 0");
  assert.equal(h.docEl.scrollTop, 0);
  assert.equal(h.bodyEl.scrollTop, 0);
  assert.equal(h.viewRoot.scrollTop, 0);
  assert.ok(h.scrollCalls.some((c) => c.top === 0 && c.behavior === "instant"));
  assert.ok(h.focusCalls.some((c) => c.target === "viewRoot" && c.opts?.preventScroll === true));

  // Проверяем, что следующий rAF также удерживает верх карточки (защита от позднего скачка)
  h.setScroll(900);
  h.flushRaf();
  assert.equal(h.win.scrollY, 0);
});

test("Переход к аналогичному товару внутри прокрученной карточки открывает новый товар сверху", () => {
  const h = createShopHarness({ initialHash: "#/shops/item/p1?sku=sg12-43", initialTab: "shops", initialScrollY: 0 });
  h.routing.syncFromHash();
  h.flushRaf();
  h.setScroll(950);
  h.scrollCalls.length = 0;

  const analogBtn = { dataset: { selectProduct: "p2" } };
  h.interactionShop.handleShopClick(h.makeClickEvent({ "[data-select-product]": analogBtn }));

  assert.equal(h.state.shopsSelectedId, "p2");
  assert.equal(h.win.scrollY, 0);
  assert.ok(h.scrollCalls.some((c) => c.top === 0));
});

test("Открытие карточки товара из прокрученного списка желаемого (#/shops/wishlist) сбрасывает скролл наверх", () => {
  const h = createShopHarness({ initialHash: "#/shops/wishlist", initialTab: "shops", initialScrollY: 820 });
  const openBtn = { dataset: { openShopProduct: "p1", variantLabel: "43" } };

  h.interactionShop.handleShopClick(h.makeClickEvent({ "[data-open-shop-product]": openBtn }));

  assert.equal(h.state.shopsMode, "catalog");
  assert.equal(h.state.shopsSelectedId, "p1");
  assert.equal(h.win.scrollY, 0);
});

test("Открытие карточки товара при открытом поповере желаемого не оставляет старый scrollY поповера", () => {
  const h = createShopHarness({ initialHash: "#/shops", initialTab: "shops", initialScrollY: 1200 });
  h.state.openShopAlertKey = "card:p2";
  h.setClosePopoverRestoresY(1200);

  const cardEl = { dataset: { shopCard: "p1", variantIdx: "0" } };
  h.interactionShop.handleShopClick(h.makeClickEvent({ "[data-shop-card]": cardEl }));
  h.flushRaf();

  assert.ok(h.getWishlistPopoverClosedCount() >= 1);
  assert.equal(h.win.scrollY, 0, "После закрытия поповера и открытия карточки scrollY должен быть 0, а не 1200");
});

test("Открытие товара с главной страницы и прямой переход по hash-ссылке открывают верх карточки", () => {
  const h = createShopHarness({ initialHash: "#/home", initialTab: "home", initialScrollY: 1400 });
  const homeRow = { dataset: { openShopProduct: "p1" } };

  h.interactionShop.handleShopClick(h.makeClickEvent({ "[data-open-shop-product]": homeRow }));
  h.flushRaf();
  assert.equal(h.state.activeTab, "shops");
  assert.equal(h.state.shopsSelectedId, "p1");
  assert.equal(h.win.scrollY, 0);

  // Повторный syncFromHash после отложенной загрузки каталога также сохраняет scrollY = 0
  h.setScroll(640);
  h.routing.syncFromHash();
  h.flushRaf();
  assert.equal(h.win.scrollY, 0);
});

test("Возврат из карточки товара в каталог сбрасывает скролл и сохраняет клавиатурный фокус без прыжка", () => {
  const h = createShopHarness({ initialHash: "#/shops/item/p1?sku=sg12-43", initialTab: "shops", initialScrollY: 0 });
  h.routing.syncFromHash();
  h.flushRaf();
  h.setScroll(880);
  h.focusCalls.length = 0;

  h.interactionShop.handleShopClick(h.makeClickEvent({ "[data-shop-back-catalog]": { dataset: { shopBackCatalog: "1" } } }));

  assert.equal(h.state.shopsSelectedId, null);
  assert.equal(h.win.scrollY, 0);
  assert.ok(h.focusCalls.some((c) => c.target === "viewRoot" && c.opts?.preventScroll === true));
});

test("Переключение варианта внутри карточки товара не дёргает скролл наверх", () => {
  const h = createShopHarness({ initialHash: "#/shops/item/p1?sku=sg12-43", initialTab: "shops", initialScrollY: 0 });
  h.routing.syncFromHash();
  h.flushRaf();
  h.setScroll(420);
  h.scrollCalls.length = 0;
  h.focusCalls.length = 0;

  const variantBtn = { dataset: { selectVariant: "1" } };
  h.interactionShop.handleShopClick(h.makeClickEvent({ "[data-select-variant]": variantBtn }));

  assert.equal(h.state.shopsFilter.variantIdx, 1);
  assert.equal(h.win.scrollY, 420, "При выборе другого размера скролл должен оставаться на месте");
  assert.equal(h.scrollCalls.length, 0);
  assert.ok(h.focusCalls.some((c) => c.target === "variantChip" && c.opts?.preventScroll === true));
});
