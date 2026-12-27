"use strict";
globalThis.EnduroModules.shopDetail = function createShopDetail({
    DATA, state, formatMoscowTime, esc, formatPrice, partialReviews, renderStars, iconHeart,
    iconBell, renderAuthorInline, reviewKey, renderReportBtn, variantPhotos, renderProductPhotoHtml,
    renderStarRatingField, club, epIcon
  }) {
  const icon = epIcon || ((name, opts) => globalThis.EP_ICONS?.render(name, opts) || "");
  const { shopFieldAttempt, shopFieldIsConfirmed, shopVariantAvailability, shopHttpsUrl, shopSellerLinkLabel, shopStockLabel } = globalThis.EnduroMarket;

  function renderShopSource(url, label) {
    if (!url) return "";
    try {
      const target = new URL(url);
      if (target.protocol === "https:" || target.protocol === "http:") {
        return `<a href="${esc(target.href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
      }
    } catch {
      // Invalid source links are omitted.
    }
    return "";
  }

  function shopProductDetails(product) {
    const original = product.details || {};
    const verified = window.ENDURO_SHOP_VERIFIED_DETAILS?.getProduct(product);
    return verified ? {
      ...original,
      description: verified.description || original.description,
      specifications: verified.specs?.length ? verified.specs : original.specifications,
      descriptionUrl: (verified.description && verified.source?.url) || original.descriptionUrl || original.sourceUrl,
      specificationsUrl: (verified.specs?.length && verified.source?.url) || original.specificationsUrl || original.sourceUrl,
      sizeChart: verified.sizeChart || original.sizeChart
    } : original;
  }

  function renderShopProductDetails(details) {
    const { description, specifications = [], sourceUrl, descriptionUrl = sourceUrl,
      specificationsUrl = sourceUrl } = details;
    const sharedSource = description && specifications.length && descriptionUrl === specificationsUrl;
    return `
      <section class="shop-product-facts" aria-label="Информация о товаре">
        ${description ? `<h3>Описание</h3><p>${esc(description)}</p>` : ""}
        ${specifications.length ? `
          <h3>Характеристики</h3>
          <dl>${specifications.map(({ label, value }) =>
            `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>` : ""}
        ${sharedSource ? renderShopSource(descriptionUrl, "Источник описания и характеристик") : `
          ${description ? renderShopSource(descriptionUrl, "Источник описания") : ""}
          ${specifications.length ? renderShopSource(specificationsUrl, "Источник характеристик") : ""}`}
        ${!description && !specifications.length ? "<p>Описание и характеристики пока не подтверждены.</p>" : ""}
      </section>`;
  }

  function renderShopSizeChart(chart) {
    const source = shopHttpsUrl(chart?.sourceUrl);
    const columns = Array.isArray(chart?.columns) ? chart.columns : [];
    const rows = Array.isArray(chart?.rows) ? chart.rows.filter((row) =>
      Array.isArray(row) && row.length === columns.length) : [];
    if (!source || columns.length < 2 || !rows.length) {
      return '<p class="shop-variant-hint">Нет подтверждённой таблицы размеров для этой модели. Уточните мерки у продавца.</p>';
    }
    return `
      <details class="shop-size-guide">
        <summary>Таблица размеров</summary>
        <div class="shop-size-guide-body">
          ${chart.note ? `<p>${esc(chart.note)}</p>` : ""}
          <div class="table-wrap shop-size-scroll" role="region" tabindex="0" aria-label="Таблица размеров">
            <table class="shop-size-table" aria-label="Размерная сетка">
              <thead><tr>${columns.map((heading) => `<th scope="col">${esc(heading)}</th>`).join("")}</tr></thead>
              <tbody>${rows.map((row) => `<tr>${row.map((cell, index) => index
                ? `<td>${esc(cell)}</td>` : `<th scope="row">${esc(cell)}</th>`).join("")}</tr>`).join("")}</tbody>
            </table>
          </div>
          ${renderShopSource(source, chart.sourceLabel || "Источник таблицы размеров")}
        </div>
      </details>`;
  }

  function confirmationText(offer, field) {
    const checked = Date.parse(offer[field + "CheckedAt"]);
    const failed = offer.pageError === 404 || offer.pageError === 410 || shopFieldAttempt(offer, field) > checked;
    if (!Number.isFinite(checked)) return "нет подтверждения";
    return formatMoscowTime(new Date(checked)) + " МСК" + (failed ? " · не удалось перепроверить" : shopFieldIsConfirmed(offer, field, Date.now()) ? "" : " · устарело");
  }

  function sortShopOffers(offers) {
    const rankOf = (o) => {
      if (o.pageMissing) return 4;
      const inStock = o.stock === true || (o.stock === null && o.offer?.inStock === true);
      if (o.stock === true && o.priceConfirmed && o.price !== null) return 0;
      if (inStock && o.price !== null) return 1;
      if (o.price !== null) return 2;
      if (inStock) return 3;
      return 4;
    };
    return [...(offers || [])].sort((a, b) => {
      const ra = rankOf(a), rb = rankOf(b);
      if (ra !== rb) return ra - rb;
      if (a.price !== null && b.price !== null && a.price !== b.price) return a.price - b.price;
      if (a.priceConfirmed !== b.priceConfirmed) return a.priceConfirmed ? -1 : 1;
      return String(a.offer?.store || "").localeCompare(String(b.offer?.store || ""), "ru");
    });
  }

  function renderShopDetailView(activeProduct, getSubcategoryLabel) {
    const variants = Array.isArray(activeProduct.variants) ? activeProduct.variants : [];
    const safeVariantIdx = Math.min(state.shopsFilter.variantIdx, Math.max(0, variants.length - 1));
    const activeVariant = variants[safeVariantIdx] || variants[0];
    const rawImgs = variantPhotos(activeProduct, activeVariant);
    const shopMedia = globalThis.EnduroShopMedia;
    const imgs = shopMedia ? shopMedia.filterImages(rawImgs) : rawImgs;
    const hasPhotos = imgs.length > 0;
    const galleryItems = hasPhotos
      ? imgs.map((src, idx) => ({ photoIdx: idx, view: "side" }))
      : [{ photoIdx: 0, view: (activeProduct.gallery?.[0]?.view) || "side" }];

    const safeGalleryIdx = Math.min(state.shopsFilter.galleryIdx, Math.max(0, galleryItems.length - 1));
    const curGalleryItem = galleryItems[safeGalleryIdx];

    const details = shopProductDetails(activeProduct);
    const now = Date.now();
    const quote = shopVariantAvailability(activeVariant, now);
    const sortedOffers = sortShopOffers(quote.offers);
    const bestOffer = !quote.grouped
      ? sortedOffers.find((o) => !o.pageMissing && o.price !== null && (o.stock === true || (o.stock === null && o.offer?.inStock === true))) || null
      : null;
    const bestOfferPrice = bestOffer ? bestOffer.price : null;
    const validPrices = !quote.grouped
      ? sortedOffers.filter((o) => !o.pageMissing && o.price !== null && o.stock !== false).map((o) => o.price)
      : [];
    const maxOfferPrice = validPrices.length > 1 ? Math.max(...validPrices) : null;
    const minOfferPrice = validPrices.length > 1 ? Math.min(...validPrices) : null;
    const offerSaving = maxOfferPrice !== null && minOfferPrice !== null ? maxOfferPrice - minOfferPrice : 0;
    const showOfferSaving = offerSaving >= 200 && maxOfferPrice > 0 && (offerSaving / maxOfferPrice) >= 0.05;
    const selectedOffer = quote.selected;
    function variantCaption(variant, availability) {
      const offer = availability.offers[0]?.offer;
      if (!availability.grouped || availability.offers.length !== 1 ||
          !["Motorrika", "Байк Ленд", "MotoStyle", "Ride100MX", "Мотолюберцы"].includes(offer?.store)) return variant.label;
      if (offer.store === "Мотолюберцы") return "По описанию — " + variant.label;
      const sizes = offer.availableSizes;
      return offer.inStock === true && shopFieldIsConfirmed(offer, "stock", now) &&
        Array.isArray(sizes) && sizes.length && sizes.every(size => typeof size === "string" && /^[0-9XSLMY./]{1,12}$/.test(size))
        ? "На выбор у продавца — " + sizes.join(", ") : "Размеры уточнить у продавца";
    }
    const activeCaption = activeVariant ? variantCaption(activeVariant, quote) : "";
    const selectedPrice = selectedOffer?.priceConfirmed ? selectedOffer.price : null;
    const range = selectedOffer?.offer.variantPriceRange;
    const showRange = selectedPrice === null && selectedOffer?.stock === true &&
      selectedOffer.offer.stockCheckedAt === selectedOffer.offer.lastAttemptedAt &&
      Array.isArray(range) && range.length === 2 && range.every(Number.isFinite) &&
      range[0] > 0 && range[0] < range[1] && range[1] < 100000000;
    const canBuy = !state.shopsFilter.missingVariant && selectedOffer?.stock === true && selectedPrice !== null;
    const showBest = canBuy && quote.comparableStores >= 2 && selectedPrice === quote.lowest;
    const groupStatus = offer => {
      if (!quote.grouped || !shopFieldIsConfirmed(offer, "stock", now)) return "";
      return offer.inStock === false ? "Модели нет в наличии" : "Наличие по размерам уточнить";
    };
    const stockLabel = !quote.offers.length ? "Нет предложений" :
      (selectedOffer && groupStatus(selectedOffer.offer)) || shopStockLabel(quote.stock, quote.offers);
    const stockClass = quote.stock === true ? "pill-ok" : quote.stock === false ? "pill-bad" : "pill-neutral";
    const inWishlist = state.wishlist.some((w) => w.productId === activeProduct.id && w.variantLabel === activeVariant?.label);

    const similarProducts = (activeProduct.similarIds || [])
      .map((sid) => DATA.products.find((p) => p.id === sid))
      .filter(Boolean);
    const curPhotoSrc = hasPhotos ? imgs[Math.min(curGalleryItem.photoIdx, imgs.length - 1)] : null;
    const activeSubcatLabel = activeProduct.subcategory
      ? getSubcategoryLabel(activeProduct.category, activeProduct.subcategory)
      : "";

    return `
      <div class="shop-breadcrumb-bar">
        <button class="btn btn-sm" type="button" data-shop-back-catalog="1">← Ко всем категориям</button>
        <nav class="shop-breadcrumb" aria-label="Навигация по каталогу">
          <button class="link-btn" type="button" data-shop-back-catalog="1">Магазины</button>
          <span>/</span>
          <button class="link-btn" type="button" data-shop-cat="${esc(activeProduct.category)}">${esc(activeProduct.categoryLabel)}</button>
          ${activeSubcatLabel ? `<span>/</span>
          <button class="link-btn" type="button" data-shop-cat="${esc(activeProduct.category)}" data-shop-subcat-jump="${esc(activeProduct.subcategory)}">${esc(activeSubcatLabel)}</button>` : ""}
          <span>/</span>
          <span class="shop-breadcrumb-current">${esc(activeProduct.name)}</span>
        </nav>
      </div>

      <div id="shopDetailPanel" class="panel">
        <div class="shop-product-hero">
          <div class="shop-gallery-col">
            ${activeProduct.colorUnconfirmed ? '<p class="form-hint">Цвет на фото может отличаться. Уточните расцветку у продавца.</p>' : ""}
            <div class="shop-gallery-stage ${hasPhotos ? "is-photo" : ""}">
              ${curPhotoSrc
                ? `<img class="shop-gallery-photo" src="${esc(curPhotoSrc)}" alt="${esc(activeProduct.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-fallback-product="${esc(activeProduct.id)}" data-fallback-view="${esc(curGalleryItem.view)}" data-shop-variant-idx="${safeVariantIdx}" data-lightbox-src="${esc(curPhotoSrc)}" data-lightbox-caption="${esc(activeProduct.name)}">`
                : (shopMedia ? shopMedia.renderPlaceholder(activeProduct) : renderProductPhotoHtml(activeProduct, curGalleryItem.photoIdx, curGalleryItem.view, activeVariant))}
            </div>
            ${galleryItems.length > 1 ? `<div class="shop-gallery-thumbs-row">
              ${galleryItems.map((g, gIdx) => `
                <button class="shop-thumb-square ${gIdx === safeGalleryIdx ? "is-active" : ""}" type="button" data-shop-gallery="${gIdx}" aria-label="${esc(activeProduct.name)} — фото ${gIdx + 1}">
                  ${shopMedia ? shopMedia.renderPhoto(activeProduct, g.photoIdx, g.view, activeVariant) : renderProductPhotoHtml(activeProduct, g.photoIdx, g.view, activeVariant)}
                </button>`).join("")}
            </div>` : ""}
          </div>

          <div class="shop-info-col">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="pill pill-neutral">${esc(activeProduct.categoryLabel)}${activeProduct.brand ? " · " + esc(activeProduct.brand) : ""}</span>
              ${renderStars(activeProduct.rating, activeProduct.reviewsCount)}
            </div>

            <h2 class="shop-info-title">${esc(activeProduct.name)}</h2>

            ${state.shopsFilter.missingVariant ? '<p class="shop-variant-hint">Вариант из ссылки больше не найден. Выберите доступный вариант ниже.</p>' : ""}
            ${activeVariant ? `
              <div class="shop-variant-picker">
                <div class="shop-variant-heading" id="shopVariantTitle">Размер и цвет / версия</div>
                <div class="shop-variant-list" role="group" aria-labelledby="shopVariantTitle">
                  ${variants.map((v, idx) => {
                    const availability = idx === safeVariantIdx ? quote : shopVariantAvailability(v, now);
                    return `
                    <button class="chip shop-variant-chip ${idx === safeVariantIdx ? "is-active" : ""}" type="button"
                      data-select-variant="${idx}" aria-pressed="${idx === safeVariantIdx}" ${idx === safeVariantIdx ? 'aria-describedby="shopQuoteStatus"' : ""}>
                      <span>${esc(variantCaption(v, availability))}</span>
                      <small>${availability.grouped ? "Размеры уточнить" : !availability.offers.length ? "Нет предложений" : shopStockLabel(availability.stock, availability.offers)}</small>
                    </button>`;
                  }).join("")}
                </div>
                ${activeProduct.category === "equip" || details.sizeChart ? renderShopSizeChart(details.sizeChart) : ""}
              </div>` : ""}

            <div class="shop-price-box">
              <div id="shopQuoteStatus" class="shop-quote-status">
                ${activeVariant ? `<div class="shop-quote-variant">${esc(activeCaption)}</div>` : ""}
                <div class="shop-best-price-row">
                  <span class="shop-best-price-val price-num">${selectedPrice !== null ? formatPrice(selectedPrice) :
                    quote.offers.length ? "Цена не подтверждена" : "Нет подтверждённых предложений"}</span>
                  ${selectedOffer ? `<span class="pill ${stockClass}">${stockLabel}</span>` : ""}
                </div>
                ${selectedOffer ? `<div class="shop-quote-seller">
                  ${showBest ? "Лучшая подтверждённая цена · " : ""}${esc(selectedOffer.offer.store)}
                </div>` : ""}
                ${activeVariant?.label === "Как на странице магазина" && quote.stock === true ?
                  `<p class="shop-variant-hint">${Array.isArray(selectedOffer?.offer.availableSizes) && selectedOffer.stock === true && selectedOffer.offer.availableSizes.length
                    ? "Размеры в наличии у продавца — " + esc(selectedOffer.offer.availableSizes.join(", "))
                    : "Есть в наличии у продавца. Конкретный размер и цвет уточни в магазине."}</p>` : ""}
                ${selectedOffer && (quote.grouped || quote.stock === null || selectedPrice === null) ? `
                  <p class="shop-variant-hint">${quote.grouped ? "Продавец указал несколько размеров одним предложением. Цена и наличие отдельного размера не подтверждены." :
                    showRange ? `Цены вариантов — от ${formatPrice(range[0])} до ${formatPrice(range[1])}. Выбери версию у продавца.` :
                    selectedPrice === null && selectedOffer.price !== null ? `Последняя замеченная цена: ${formatPrice(selectedOffer.price)}. Уточните текущие условия в магазине.` :
                    "Уточните текущие условия в магазине."}</p>` : ""}
              </div>
              ${selectedOffer?.url && !selectedOffer.pageMissing && quote.stock !== false ? `
                <a class="btn ${canBuy ? "btn-primary" : ""} shop-main-cta" href="${esc(selectedOffer.url)}" target="_blank" rel="noopener noreferrer">
                  ${shopSellerLinkLabel(activeProduct, activeVariant, selectedOffer.url, canBuy)} · ${esc(selectedOffer.offer.store)} ↗
                </a>` : ""}
            </div>

            <div class="shop-actions-row">
              <button class="fav-btn ${state.favorites.shops.includes(activeProduct.id) ? "is-fav" : ""}" type="button" data-fav-shop="${esc(activeProduct.id)}" aria-pressed="${state.favorites.shops.includes(activeProduct.id)}">
                ${icon(state.favorites.shops.includes(activeProduct.id) ? "star-filled" : "star", { size: 14 })} ${state.favorites.shops.includes(activeProduct.id) ? "В избранном" : "В избранное"}
              </button>
              ${activeVariant && quote.offers.length && !quote.grouped ? `
                <div class="shop-alert-wrap">
                  <button class="fav-btn bell-btn ${inWishlist ? "has-alert" : ""}" type="button"
                    data-open-alert-menu="detail:${esc(activeProduct.id)}" data-alert-product="${esc(activeProduct.id)}"
                    data-alert-variant="${esc(activeVariant.label)}" data-alert-best="${canBuy ? selectedPrice : ""}"
                    ${quote.stock === false ? 'data-alert-mode="instock"' : ""}>
                    ${iconBell()}
                    <span>${inWishlist ? "Настроить уведомление" : quote.stock === false ? "Сообщить о наличии" : "В желаемое"}</span>
                  </button>
                </div>` : ""}
              <button class="fav-btn ep-share-btn" type="button" data-share-kind="shop" data-share-id="${esc(activeProduct.id)}">
                <svg class="ep-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>
                <span>Поделиться</span>
              </button>
            </div>

            ${similarProducts.length > 0 ? `<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding-top:4px; border-top:1px solid var(--border-subtle);">
                <span style="font-size:12px; color:var(--text-muted);">Аналоги:</span>
                ${similarProducts.map((sp) => `<button class="btn btn-sm" type="button" data-select-product="${esc(sp.id)}">${esc(sp.name)}</button>`).join("")}
              </div>` : ""}
          </div>
        </div>

        <section class="shop-offers" aria-label="Предложения для выбранного варианта">
          <h3>Предложения магазинов${activeVariant ? ` · ${esc(activeCaption)}` : ""}${showOfferSaving ? ` <span class="pill pill-ok" style="margin-left:6px;">Экономия до ${formatPrice(offerSaving)}</span>` : ""}</h3>
          ${!sortedOffers.length ? "<p>Для этого варианта пока нет предложений.</p>" : `
            <ul class="shop-offers-list">
              ${sortedOffers.map((entry) => {
                const { offer, stock, price, priceConfirmed, url, pageMissing } = entry;
                const isBest = entry === bestOffer;
                const diff = !isBest && !pageMissing && !quote.grouped && bestOfferPrice !== null && price !== null && price > bestOfferPrice
                  ? price - bestOfferPrice : 0;
                return `
                <li class="shop-offer-card">
                  <div class="shop-offer-store">
                    <strong>${esc(offer.store)}</strong>
                    ${pageMissing ? `<small>При проверке магазин не нашёл страницу товара (HTTP ${offer.pageError}).</small>` : ""}
                    <small>Цена · ${confirmationText(offer, "price")}</small>
                    <small>Наличие · ${confirmationText(offer, "stock")}</small>
                  </div>
                  <span class="pill ${stock === true ? "pill-ok" : stock === false ? "pill-bad" : "pill-neutral"}">${groupStatus(offer) || shopStockLabel(stock, [{ offer }])}</span>
                  <div class="shop-offer-price">
                    ${priceConfirmed ? `<strong>${formatPrice(price)}</strong>` : `<span>Цена не подтверждена</span>
                      ${price !== null && !quote.grouped ? `<small>Ранее: ${formatPrice(price)}</small>` : ""}`}
                    ${isBest ? '<span class="pill pill-ok">Лучшая цена</span>' : ""}
                    ${diff > 0 ? `<small class="mono">+${formatPrice(diff)}</small>` : ""}
                  </div>
                  ${url && (pageMissing || url !== selectedOffer?.url || quote.stock === false) ? `<a class="btn btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">
                    ${pageMissing ? "Проверить ссылку ещё раз" : shopSellerLinkLabel(activeProduct, activeVariant, url, stock === true && priceConfirmed)} ↗</a>` : ""}
                </li>`;
              }).join("")}
            </ul>`}
        </section>

        ${club.fitLabel(activeProduct, true)}
        ${activeVariant ? club.history(activeVariant) : ""}
        ${renderShopProductDetails(details)}

        <div class="modal-section">
          <h3>Отзывы покупателей (${(activeProduct.reviews || []).length})</h3>
          ${partialReviews(activeProduct)}
          ${(activeProduct.reviews || []).length === 0
            ? (activeProduct.reviewsCount ? "" : `<p style="color:var(--text-muted); font-size:13px; margin:0 0 10px;">Отзывов пока нет — поделитесь опытом использования.</p>`)
            : (activeProduct.reviews || []).map((rv) => {
                const rk = `shop:${activeProduct.id}:${rv.id}`;
                const rLiked = state.likedReviewKeys.includes(rk);
                return `
                <div class="comment-box">
                  <div class="comment-head">
                    ${renderAuthorInline(rv.author)}
                    <div style="display:flex; align-items:center; gap:8px;">
                      ${renderStars(rv.rating)}
                      <span class="mono">${esc(rv.time)}</span>
                    </div>
                  </div>
                  ${rv.text ? `<div style="font-size:13.5px; margin:6px 0;">${esc(rv.text)}</div>` : ""}
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; ${rv.text ? "" : "margin-top:6px;"}">
                    <button class="action-stat-btn ${rLiked ? "is-liked" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-like-review="${esc(rk)}">
                      ${iconHeart(rLiked)}
                      <span>${rv.likes || 0}</span>
                    </button>
                    ${renderReportBtn(reviewKey("products", activeProduct.id, rv), rv.author)}
                  </div>
                </div>`;
              }).join("")}

          <form id="shopReviewForm" class="form-stack" data-product-id="${esc(activeProduct.id)}" style="margin-top:12px;">
            <div class="form-grid">
              <div class="field">
                <label for="shopReviewRating">Оценка</label>
                ${renderStarRatingField({
                  id: "shopReviewRating",
                  value: state.shopReviewDrafts.get(activeProduct.id)?.rating,
                  labels: {
                    5: "5 — Отлично",
                    4: "4 — Хорошо",
                    3: "3 — Нормально",
                    2: "2 — Слабо",
                    1: "1 — Плохо"
                  }
                })}
              </div>
              <div class="field">
                <label for="shopReviewText">Описание отзыва (необязательно)</label>
                <input id="shopReviewText" type="text" value="${esc(state.shopReviewDrafts.get(activeProduct.id)?.text || "")}" placeholder="Как по размеру и защите? (необязательно)">
              </div>
            </div>
            <div>
              <button class="btn btn-primary btn-sm" type="submit">Оставить отзыв</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  return { renderShopDetailView };
};
