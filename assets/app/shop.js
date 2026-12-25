"use strict";
globalThis.EnduroModules.shop = function createShop({
    DATA, catalogStore, SHOP_PAGE_SIZE, state, esc, formatPrice, matchesQuery, renderEmptyState,
    renderStars, iconHeart, iconBell, renderProductPhotoHtml, renderActiveView, club,
    getProductMinInStock, renderShopsWishlistSubView, renderShopDetailView
  }) {
  const { isGroupedShopVariant, shopStockLabel, summarizeShopProduct } = globalThis.EnduroMarket;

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
          ${filter.brand || filter.size || filter.maxPrice || filter.query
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
          ${[["default", "По умолчанию"], ["price-asc", "Сначала дешевле"], ["price-desc", "Сначала дороже"]]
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

  function renderShopCatalogCard(product, size) {
    const summary = summarizeShopProduct(product, size);
    const { offers, price, variant, stock } = summary;
    const sellers = [...new Set(offers.map(({ offer }) => offer.store).filter(Boolean))];
    const isFav = state.favorites.shops.includes(product.id);
    const inWishlist = state.wishlist.some((entry) => entry.productId === product.id && entry.variantLabel === variant?.label);
    const id = esc(product.id);
    const variantIndex = Math.max(0, (product.variants || []).indexOf(variant));
    const favLabel = isFav ? "Убрать из избранного" : "В избранное";
    const wishLabel = inWishlist ? "Настроить уведомление" : "В желаемое";
    return `
      <article class="shop-item-card" data-shop-card="${id}" data-variant-idx="${variantIndex}" data-price="${price ?? ""}">
        <div class="shop-photo-frame">${globalThis.EnduroShopMedia ? globalThis.EnduroShopMedia.renderPhoto(product, 0, "side", variant) : renderProductPhotoHtml(product, 0, "side", variant)}</div>
        <div class="shop-card-name">
          <span>${esc(getSubcategoryLabel(product.category, product.subcategory) || product.brand)}</span>
          <h3>${esc(product.name)}</h3>
          ${product.colorUnconfirmed ? '<small>Цвет на фото не подтверждён</small>' : ""}
          ${club.fitLabel(product)}
          ${renderStars(product.rating, product.reviewsCount)}
        </div>
        <div class="shop-card-price">
          <strong class="price-num">${shopSummaryLabel(summary)}</strong>
          ${price === null && stock === true ? '<small>В наличии</small>' : ""}
        </div>
        <span class="shop-card-store">${sellers.length === 1 ? esc(sellers[0]) : sellers.length ? `Магазинов: ${sellers.length}` : ""}</span>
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
    const filteredProducts = subcategoryProducts.filter((product) => {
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
        if (filter.sort !== "default") {
          items = items.map((product) => ({ product, price: getProductMinInStock(product, filter.size) }))
            .sort((a, b) => {
              if (a.price === null) return b.price === null ? 0 : 1;
              if (b.price === null) return -1;
              return filter.sort === "price-asc" ? a.price - b.price : b.price - a.price;
            }).map(({ product }) => product);
        }
        const limit = state.shopVisibleCounts.get(`${category.id}:${activeSubcat}`) || SHOP_PAGE_SIZE;
        const visible = items.slice(0, limit);
        const batch = deferred ? 8 : limit;
        const row = i => visible.slice(i, i + batch).map(product => renderShopCatalogCard(product, filter.size)).join("");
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
