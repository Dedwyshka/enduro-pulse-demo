"use strict";
globalThis.EnduroModules.shop = function createShop({
    DATA, catalogStore, SHOP_PAGE_SIZE, state, viewRoot, esc, formatPrice, matchesQuery, renderEmptyState,
    renderStars, iconHeart, iconBell, renderProductPhotoHtml, renderActiveView, club,
    getProductMinInStock, renderShopsWishlistSubView, renderShopDetailView, renderCardMenuBtn
  }) {
  const { isGroupedShopVariant, shopStockLabel, summarizeShopProduct } = globalThis.EnduroMarket;
  const pluralStores = (n) => `${n} ${({ one: "магазин", few: "магазина", many: "магазинов" })[new Intl.PluralRules("ru").select(n)] || "магазинов"}`;

  function toLocalProductThumb(url) {
    const match = /^(?:\.\/)?assets\/products\/([^/?#]+)\.(?:jpe?g|png)$/i.exec(String(url || "").trim());
    return match ? `./assets/thumbs/prod-${match[1]}.webp` : "";
  }

  function renderShopCardPhoto(product, variant) {
    const html = globalThis.EnduroShopMedia
      ? globalThis.EnduroShopMedia.renderPhoto(product, 0, "side", variant)
      : renderProductPhotoHtml(product, 0, "side", variant);
    return html.replace(/<img\b([^>]*?)\bsrc="([^"]+)"/, (full, before, src) => {
      const thumb = toLocalProductThumb(src);
      return thumb ? `<img${before}src="${esc(thumb)}" data-fallback-src="${esc(src)}"` : full;
    });
  }

  function analyzeProductComparison(summary) {
    const confirmedByStore = new Map();
    const pricedByStore = new Map();
    for (const entry of summary.offers || []) {
      const store = String(entry?.offer?.store || "").trim().toLowerCase();
      if (!store || entry.pageMissing || entry.price === null || entry.stock === false) continue;
      const prev = pricedByStore.get(store);
      if (prev === undefined || entry.price < prev) pricedByStore.set(store, entry.price);
      if (entry.priceConfirmed && entry.stock === true) {
        const prevConf = confirmedByStore.get(store);
        if (prevConf === undefined || entry.price < prevConf) confirmedByStore.set(store, entry.price);
      }
    }
    const activeMap = confirmedByStore.size > 1 ? confirmedByStore : pricedByStore;
    const storeCount = activeMap.size;
    const prices = storeCount > 1 ? [...activeMap.values()] : [];
    const minPrice = prices.length ? Math.min(...prices) : null;
    const maxPrice = prices.length ? Math.max(...prices) : null;
    const saving = minPrice !== null && maxPrice !== null ? maxPrice - minPrice : 0;
    const hasSaving = storeCount > 1 && saving >= 200 && maxPrice > 0 && (saving / maxPrice) >= 0.05;
    return { storeCount, minPrice, maxPrice, saving, hasSaving, isComparable: storeCount > 1 };
  }

  if (viewRoot?.addEventListener) {
    viewRoot.addEventListener("click", (e) => {
      if (e.target.closest("[data-shop-reset]")) {
        state.shopsFilter.compareOnly = false;
      }
    }, true);
    viewRoot.addEventListener("click", (e) => {
      const compareBtn = e.target.closest("[data-shop-compare-only]");
      if (!compareBtn) return;
      state.shopsFilter.compareOnly = !state.shopsFilter.compareOnly;
      state.shopVisibleCounts.clear();
      renderActiveView();
      viewRoot.querySelector("[data-shop-compare-only]")?.focus({ preventScroll: true });
    });
    viewRoot.addEventListener("error", (e) => {
      const img = e.target;
      if (!img || img.tagName !== "IMG" || !img.dataset?.fallbackSrc) return;
      if (img.getAttribute("src") !== img.dataset.fallbackSrc) {
        img.src = img.dataset.fallbackSrc;
        delete img.dataset.fallbackSrc;
      }
    }, true);
  }

  function getSubcategoryLabel(catId, subId) {
    const list = (DATA.shopSubcategories && DATA.shopSubcategories[catId]) || [];
    const found = list.find((s) => s.id === subId);
    return found ? found.label : "";
  }

  function renderShopCatalogSidebar(categories, products) {
    const filter = state.shopsFilter;
    const collator = new Intl.Collator("ru", { numeric: true });
    const options = {
      brand: products.map((product) => product.brand),
      size: products.flatMap((product) => (product.variants || []).map((variant) => variant.label))
    };
    return `
      <aside id="shop-catalog-sidebar" class="shop-catalog-sidebar${state.shopsFiltersOpen ? " is-open" : ""}">
        <nav aria-label="Категории каталога">
          <h2>Категории</h2>
          ${categories.map((category) => `
            <button type="button" data-shop-cat="${esc(category.id)}" aria-pressed="${filter.category === category.id}">
              ${esc(category.label)}
            </button>`).join("")}
        </nav>
        <form class="shop-catalog-filters" data-shop-filter-form>
          ${[["brand", "Бренд", "Все бренды"], ["size", "Размер / версия", "Все варианты"]].map(([name, label, placeholder]) => `
            <label>${label}
              <select name="${name}">
                <option value="">${placeholder}</option>
                ${[...new Set(options[name].filter(Boolean))].sort(collator.compare)
                  .map((value) => `<option value="${esc(value)}" ${filter[name] === value ? "selected" : ""}>${esc(value)}</option>`).join("")}
              </select>
            </label>`).join("")}
          <label>Цена до, ₽<input type="number" min="1" step="1" inputmode="numeric" name="maxPrice" value="${esc(filter.maxPrice)}"></label>
          <button type="submit" class="btn btn-sm">Применить</button>
          ${filter.brand || filter.size || filter.maxPrice || filter.query || filter.compareOnly
            ? '<button type="button" class="link-btn" data-shop-reset>Сбросить фильтры</button>' : ""}
        </form>
      </aside>`;
  }

  function renderShopCatalogToolbar() {
    const filter = state.shopsFilter;
    return `
      <div class="shop-catalog-toolbar">
        <form class="shop-catalog-search" role="search" aria-label="Поиск товаров" data-shop-search-form>
          <input name="query" type="search" aria-label="Поиск по каталогу" placeholder="Поиск по каталогу" value="${esc(filter.query)}">
          <button type="submit" class="btn btn-sm">Найти</button>
        </form>
        <select aria-label="Сортировка в категории" data-shop-sort>
          ${[["default", "По умолчанию"], ["price-asc", "Сначала дешевле"], ["price-desc", "Сначала дороже"], ["savings-desc", "Сначала с большей экономией"]]
            .map(([value, label]) => `<option value="${value}" ${filter.sort === value ? "selected" : ""}>${label}</option>`).join("")}
        </select>
        <div class="shop-view-switch" role="group" aria-label="Вид каталога">
          ${[["grid", "Плитка"], ["list", "Список"]].map(([value, label]) => `
            <button class="chip${state.shopsCatalogView === value ? " is-active" : ""}" type="button" data-shop-view="${value}"
              aria-pressed="${state.shopsCatalogView === value}">${label}</button>`).join("")}
        </div>
      </div>`;
  }

  function renderShopSubcategories(subcategories, products, active) {
    const items = [{ id: "all", label: "Все подразделы", count: products.length }, ...subcategories.map((item) => ({
      ...item, count: products.filter((product) => product.subcategory === item.id).length
    }))];
    return `
      <div class="subcat-chips-row shop-subcat-chips" role="group" aria-label="Подразделы категории">
        ${items.map(({ id, label, count }) => `
          <button class="subcat-chip${id === active ? " is-active" : ""}" type="button" data-shop-subcat="${esc(id)}" aria-pressed="${id === active}">
            ${esc(label)} <span class="subcat-chip-count">(${count})</span>
          </button>`).join("")}
      </div>`;
  }

  function setShopSubcategory(value) {
    Object.assign(state.shopsFilter, { subcategory: value || "all", brand: "", size: "", variantIdx: 0, galleryIdx: 0 });
    state.shopVisibleCounts.clear();
    state.openShopAlertKey = null;
    renderActiveView();
  }

  function hasRealProductPhoto(product, variant) {
    if (globalThis.EnduroShopMedia?.getCandidateImages) {
      return globalThis.EnduroShopMedia.getCandidateImages(product, variant).length > 0;
    }
    const raw = Array.isArray(variant?.images) ? variant.images : product?.images;
    return Array.isArray(raw) && raw.some((u) => typeof u === "string" && /^(?:\.?\/|assets\/|https?:\/\/)/i.test(u.trim()));
  }

  function defaultProductRank(product, summary) {
    const photoPenalty = hasRealProductPhoto(product, summary.variant) ? 0 : 1;
    if (summary.price !== null) return photoPenalty;
    if (summary.stock === true) return 2 + photoPenalty;
    if (summary.stock === false) return 4 + photoPenalty;
    return 6 + photoPenalty;
  }

  function renderShopCatalogCard(product, size, precomputedSummary) {
    const summary = precomputedSummary || summarizeShopProduct(product, size);
    const { offers, price, variant, stock } = summary;
    const cmp = analyzeProductComparison(summary);
    const sellers = [...new Set(offers.map(({ offer }) => offer.store).filter(Boolean))];
    const isFav = state.favorites.shops.includes(product.id);
    const inWishlist = state.wishlist.some((entry) => entry.productId === product.id && entry.variantLabel === variant?.label);
    const id = esc(product.id);
    const variantIndex = Math.max(0, (product.variants || []).indexOf(variant));
    const favLabel = isFav ? "Убрать из избранного" : "В избранное";
    const wishLabel = inWishlist ? "Настроить уведомление" : "В желаемое";
    const priceHeadline = price !== null && cmp.isComparable
      ? `${shopSummaryLabel(summary)} · ${pluralStores(cmp.storeCount)}`
      : shopSummaryLabel(summary);
    return `
      <article class="shop-item-card" data-shop-card="${id}" data-variant-idx="${variantIndex}" data-price="${price ?? ""}">
        <div class="shop-photo-frame">${renderShopCardPhoto(product, variant)}</div>
        <div class="shop-card-name">
          <div class="shop-card-kicker">
            <span>${esc(getSubcategoryLabel(product.category, product.subcategory) || product.brand)}</span>
            ${typeof renderCardMenuBtn === "function" ? renderCardMenuBtn({ kind: "shop", id: product.id, title: product.name }) : ""}
          </div>
          <h3>${esc(product.name)}</h3>
          ${product.colorUnconfirmed ? '<small>Цвет на фото не подтверждён</small>' : ""}
          ${club.fitLabel(product)}
          ${renderStars(product.rating, product.reviewsCount)}
        </div>
        <div class="shop-card-price">
          <strong class="price-num">${priceHeadline}</strong>
          ${price === null && cmp.isComparable && cmp.minPrice !== null ? `<small>от ${formatPrice(cmp.minPrice)} · ${pluralStores(cmp.storeCount)}</small>` : ""}
          ${price === null && stock === true ? '<small>В наличии</small>' : ""}
          ${cmp.hasSaving ? `<span class="pill pill-ok">Экономия до ${formatPrice(cmp.saving)}</span>` : ""}
        </div>
        <span class="shop-card-store">${sellers.length === 1 ? esc(sellers[0]) : sellers.length ? pluralStores(sellers.length) : ""}</span>
        <div class="shop-card-actions">
          <button class="btn btn-primary btn-sm" type="button" data-select-product="${id}" data-variant-idx="${variantIndex}">Смотреть цены</button>
          <div class="shop-card-shortcuts">
            <button class="fav-btn ${isFav ? "is-fav" : ""}" type="button" data-fav-shop="${id}" aria-pressed="${isFav}" aria-label="${favLabel}" title="${favLabel}">${iconHeart(isFav)}</button>
            ${variant?.offers?.length && !isGroupedShopVariant(variant) ? `<button class="fav-btn bell-btn ${inWishlist ? "has-alert" : ""}" type="button" data-open-alert-menu="card:${id}" data-alert-product="${id}" data-alert-variant="${esc(variant.label)}" data-alert-best="${price ?? ""}" aria-label="${wishLabel}" title="${wishLabel}">${iconBell()}</button>` : ""}
          </div>
        </div>
      </article>`;
  }

  function shopSummaryLabel({ price, stock, offers }) {
    if (price !== null) return "от " + formatPrice(price);
    if (!offers.length) return "Нет предложений";
    return stock === true ? "Цена не подтверждена" : shopStockLabel(stock, offers);
  }

  function defaultVariantIndex(id) {
    const product = DATA.products.find((p) => p.id === id);
    return Math.max(0, product?.variants.indexOf(summarizeShopProduct(product).variant) ?? 0);
  }

  function shopProductHash(id, variantIdx, label) {
    const variants = DATA.products.find((p) => p.id === id)?.variants || [];
    const variant = label ? variants.find((v) => v.label === label) : variants[variantIdx];
    const query = variant?.sku ? "sku=" + encodeURIComponent(variant.sku)
      : variant?.label || label ? "variant=" + encodeURIComponent(variant?.label || label) : "";
    return `#/shops/item/${encodeURIComponent(id)}${query ? "?" + query : ""}`;
  }

  function renderShopsView(deferred) {
    if (!catalogStore.verifiedCatalog && !catalogStore.catalogFailed) return renderEmptyState("Загружаем каталог", "");
    if (!catalogStore.verifiedCatalog) return renderEmptyState("Каталог не загрузился", "Избранное и желаемое сохранены.") +
      '<button class="btn" type="button" data-retry-catalog>Загрузить заново</button>';
    const categories = [{ id: "all", label: "Все категории" }, ...(DATA.shopCategories || [])];
    const activeCat = state.shopsFilter.category;
    const subcats = (DATA.shopSubcategories && DATA.shopSubcategories[activeCat]) || [];
    if (state.shopsFilter.subcategory !== "all" && !subcats.some((s) => s.id === state.shopsFilter.subcategory)) {
      state.shopsFilter.subcategory = "all";
    }
    const activeSubcat = state.shopsFilter.subcategory || "all";

    const categoryProducts = catalogStore.shopCatalogProducts.filter((p) => {
      if (activeCat !== "all" && p.category !== activeCat) return false;
      return true;
    });

    const filter = state.shopsFilter;
    const subcategoryProducts = categoryProducts.filter((product) => activeSubcat === "all" || product.subcategory === activeSubcat);
    const maxPriceNum = filter.maxPrice ? Number(filter.maxPrice) : NaN;
    const hasMaxPrice = Number.isFinite(maxPriceNum) && maxPriceNum > 0;
    const baseFilteredProducts = subcategoryProducts.filter((product) => {
      if (!club.bikeMatch(product)) return false;
      if (filter.brand && product.brand !== filter.brand) return false;
      if (filter.size && !(product.variants || []).some((variant) => variant.label === filter.size)) return false;
      if (hasMaxPrice) {
        const price = getProductMinInStock(product, filter.size);
        if (price === null || price > maxPriceNum) return false;
      }
      if (!filter.query) return true;
      const fields = [
        product.name, product.brand, product.categoryLabel, getSubcategoryLabel(product.category, product.subcategory),
        product.sku, product.mpn, product.article,
        ...(product.variants || []).flatMap((v) => [v.label, v.sku, v.mpn, ...(v.offers || []).map((o) => o.store)])
      ];
      return matchesQuery(fields, filter.query);
    });
    const summaryMap = new Map();
    const getSummary = (product) => {
      if (!summaryMap.has(product.id)) summaryMap.set(product.id, summarizeShopProduct(product, filter.size));
      return summaryMap.get(product.id);
    };
    const compareMap = new Map();
    const getCompare = (product) => {
      if (!compareMap.has(product.id)) compareMap.set(product.id, analyzeProductComparison(getSummary(product)));
      return compareMap.get(product.id);
    };
    const comparableCount = baseFilteredProducts.filter((product) => getCompare(product).isComparable).length;
    const filteredProducts = filter.compareOnly
      ? baseFilteredProducts.filter((product) => getCompare(product).isComparable)
      : baseFilteredProducts;

    const activeProduct = state.shopsSelectedId
      ? DATA.products.find((p) => p.id === state.shopsSelectedId) || null
      : null;

    const detailHtml = activeProduct ? renderShopDetailView(activeProduct, getSubcategoryLabel) : "";

    const listMode = state.shopsCatalogView === "list";
    let firstSection = true;
    const catSectionsHtml = activeProduct || state.shopsMode === "wishlist" ? "" : (DATA.shopCategories || [])
      .map((category) => {
        let items = filteredProducts.filter((product) => product.category === category.id);
        if (!items.length) return "";
        if (filter.sort === "savings-desc") {
          items = items.map((product, idx) => ({ product, cmp: getCompare(product), price: getProductMinInStock(product, filter.size), rank: defaultProductRank(product, getSummary(product)), idx }))
            .sort((a, b) => {
              if (b.cmp.saving !== a.cmp.saving) return b.cmp.saving - a.cmp.saving;
              if (b.cmp.storeCount !== a.cmp.storeCount) return b.cmp.storeCount - a.cmp.storeCount;
              if (a.price === null) return b.price === null ? a.rank - b.rank || a.idx - b.idx : 1;
              if (b.price === null) return -1;
              return a.price - b.price || a.idx - b.idx;
            }).map(({ product }) => product);
        } else if (filter.sort !== "default") {
          items = items.map((product, idx) => ({ product, price: getProductMinInStock(product, filter.size), rank: defaultProductRank(product, getSummary(product)), idx }))
            .sort((a, b) => {
              if (a.price === null) return b.price === null ? a.rank - b.rank || a.idx - b.idx : 1;
              if (b.price === null) return -1;
              return (filter.sort === "price-asc" ? a.price - b.price : b.price - a.price) || a.idx - b.idx;
            }).map(({ product }) => product);
        } else {
          items = items.map((product, idx) => ({ product, rank: defaultProductRank(product, getSummary(product)), idx }))
            .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
            .map(({ product }) => product);
        }
        const limit = state.shopVisibleCounts.get(`${category.id}:${activeSubcat}`) || SHOP_PAGE_SIZE;
        const visible = items.slice(0, limit);
        const batch = deferred ? 8 : limit;
        const row = i => visible.slice(i, i + batch).map(product => renderShopCatalogCard(product, filter.size, getSummary(product))).join("");
        const renderSection = () => `
          <section class="shop-cat-section" data-shop-section="${esc(category.id)}">
            <div class="shop-cat-head">
              <h2>${esc(category.label)}</h2>
              <span>Товаров: ${items.length}</span>
            </div>
            ${listMode ? '<div class="shop-list-head" aria-hidden="true"><span></span><span>Товар</span><span>Цена</span><span>Магазин</span><span>Действия</span></div>' : ""}
            <div class="${listMode ? "shop-cat-list" : "shop-cat-grid"}">
              ${row(0)}
            </div>
            ${items.length > limit ? `<button class="btn btn-sm shop-more-btn" type="button" data-shop-show-more="${esc(category.id)}">Показать ещё ${Math.min(SHOP_PAGE_SIZE, items.length - limit)}</button>` : ""}
          </section>`;
        const initial = !deferred || firstSection;
        if (!initial) deferred.push(list => list.insertAdjacentHTML("beforeend", renderSection()));
        for (let i = batch; i < visible.length; i += batch) {
          deferred.push(list => {
            const cards = list.lastElementChild.querySelector(".shop-cat-list,.shop-cat-grid");
            cards.insertAdjacentHTML("beforeend", row(i));
          });
        }
        firstSection = false;
        return initial ? renderSection() : "";
      })
      .join("");

    return `
      <div class="section-head">
        <div>
          <h1>Мотомагазины</h1>
          <p class="section-sub">${esc(globalThis.EnduroMarket.catalogCaption(catalogStore.verifiedCatalog))}</p>
        </div>
        <div class="chips-row" style="margin-bottom:0;">
          <button class="chip ${state.shopsMode === "catalog" ? "is-active" : ""}" type="button" data-shop-mode="catalog">Каталог (${catalogStore.shopCatalogProducts.length})</button>
          <button class="chip ${state.shopsMode === "wishlist" ? "is-active" : ""}" type="button" data-shop-mode="wishlist">Список желаемого (${state.wishlist.length})</button>
        </div>
      </div>

      ${state.shopsMode === "wishlist" ? renderShopsWishlistSubView() : activeProduct ? detailHtml : `
        ${club.garage()}
        <div class="shop-catalog-layout">
          <button class="btn shop-mobile-filters" type="button" data-shop-toggle-filters
            aria-expanded="${state.shopsFiltersOpen}" aria-controls="shop-catalog-sidebar">Категории и фильтры</button>
          ${renderShopCatalogSidebar(categories, subcategoryProducts)}
          <div class="shop-catalog-main">
            ${renderShopCatalogToolbar()}
            ${comparableCount > 0 || filter.compareOnly ? `
              <div class="chips-row" style="margin-bottom:10px;" role="group" aria-label="Сравнение цен">
                <button class="chip${filter.compareOnly ? " is-active" : ""}" type="button" data-shop-compare-only="1" aria-pressed="${Boolean(filter.compareOnly)}">
                  Сравнить цены (2+ магазина · ${comparableCount})
                </button>
              </div>` : ""}
            ${subcats.length ? renderShopSubcategories(subcats, categoryProducts, activeSubcat) : ""}
            ${catSectionsHtml ? `<div class="shop-category-blocks">${catSectionsHtml}</div>` : `
              <div class="empty-state">
                <h3>Товары не найдены</h3>
                <p>Попробуй изменить поиск или выбрать другую категорию.</p>
                <button class="btn btn-primary" type="button" data-shop-reset>Сбросить фильтры</button>
              </div>`}
          </div>
        </div>`}
    `;
  }

  return {
    summarizeShopProduct, setShopSubcategory, shopSummaryLabel, defaultVariantIndex,
    shopProductHash, renderShopsView
  };
};
