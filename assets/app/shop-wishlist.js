"use strict";
globalThis.EnduroModules.shopWishlist = function createShopWishlist({
    DATA, state, wishlistPopoverRoot, esc, formatPrice, matchesQuery, renderEmptyState,
    renderProductPhotoHtml, epIcon
  }) {
  const icon = epIcon || ((name, opts) => globalThis.EP_ICONS?.render(name, opts) || "");
  const { shopVariantAvailability, shopStockLabel, summarizeShopProduct } = globalThis.EnduroMarket;
  const pluralStores = (n) => `${n} ${({ one: "магазин", few: "магазина", many: "магазинов" })[new Intl.PluralRules("ru").select(n)] || "магазинов"}`;

  function renderWishlistThumb(product, variant) {
    if (!product) return "";
    const html = globalThis.EnduroShopMedia
      ? globalThis.EnduroShopMedia.renderPhoto(product, 0, "side", variant)
      : renderProductPhotoHtml(product, 0, "side", variant);
    return html.replace(/<img\b([^>]*?)\bsrc="([^"]+)"/, (full, before, src) => {
      const m = /^(?:\.\/)?assets\/products\/([^/?#]+)\.(?:jpe?g|png)$/i.exec(String(src || "").trim());
      return m ? `<img${before}src="${esc(`./assets/thumbs/prod-${m[1]}.webp`)}" data-fallback-src="${esc(src)}"` : full;
    });
  }

  function getProductMinInStock(product, variantLabel) {
    return summarizeShopProduct(product, variantLabel).price;
  }

  let wishAnchor = null;
  function closeWishlistPopover() {
    if (wishAnchor) {
      document.documentElement.classList.remove("wish-locked");
      const { trigger, x, y } = wishAnchor;
      wishAnchor = null;
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
      window.scrollTo({ left: x, top: y, behavior: "instant" });
    }
    state.openShopAlertKey = null;
    if (wishlistPopoverRoot) {
      wishlistPopoverRoot.classList.add("hidden");
      wishlistPopoverRoot.innerHTML = "";
    }
  }

  function openWishlistPopover(triggerEl, product, variantLabel, alertKey, bestInStockPrice) {
    if (!wishlistPopoverRoot || !triggerEl || !product) return;
    if (wishAnchor) closeWishlistPopover();
    wishAnchor = { trigger: triggerEl, x: window.scrollX, y: window.scrollY };
    document.documentElement.classList.add("wish-locked");
    state.openShopAlertKey = alertKey;
    const hasBasePrice = Number.isFinite(bestInStockPrice) && bestInStockPrice > 0;
    const existing = state.wishlist.find((entry) => entry.productId === product.id && entry.variantLabel === variantLabel);
    const suggestedPrice = existing?.mode === "below" && existing.targetPrice ? existing.targetPrice : hasBasePrice
      ? Math.max(1, Math.floor(bestInStockPrice * 90 / 100)) : "";
    const presetPcts = hasBasePrice ? [5, 10, 15, 20] : [];
    const presetsHtml = presetPcts.length
      ? `<div class="price-presets">${presetPcts
          .map((pct) => {
            const val = Math.max(1, Math.floor(bestInStockPrice * (100 - pct) / 100));
            return `<button type="button" class="price-preset-btn ${val === suggestedPrice ? "is-active" : ""}" data-price-preset="${val}">−${pct}%</button>`;
          })
          .join("")}</div>`
      : "";
    wishlistPopoverRoot.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
        <strong style="font-size:12.5px;">В желаемое: ${esc(product.brand)} (${esc(variantLabel)})</strong>
        <button class="link-btn" type="button" data-close-alert-menu="1" aria-label="Закрыть">${icon("close", { size: 15 })}</button>
      </div>
      <form class="shop-alert-inline-form form-stack" data-product-id="${esc(product.id)}" data-variant-label="${esc(variantLabel)}">
        <label class="alert-option ${state.alertDraftMode === "discount" ? "is-selected" : ""}">
          <input type="radio" name="alertMode" value="discount" ${state.alertDraftMode === "discount" ? "checked" : ""}>
          <span>Оповещение о скидке</span>
        </label>
        <label class="alert-option ${state.alertDraftMode === "below" ? "is-selected" : ""}">
          <input type="radio" name="alertMode" value="below" ${state.alertDraftMode === "below" ? "checked" : ""}>
          <span>Снижение цены ниже порога</span>
        </label>
        <div class="field ${state.alertDraftMode === "below" ? "" : "hidden"}" data-threshold-field="1">
          <div class="price-field-head">
            <label for="inlineAlertPrice">Порог цены</label>
            ${hasBasePrice ? `<span class="price-field-now">Сейчас ${formatPrice(bestInStockPrice)}</span>` : ""}
          </div>
          <div class="price-stepper">
            <button type="button" class="price-stepper-btn" data-price-step="-500" aria-label="Уменьшить на 500 ₽">−</button>
            <input id="inlineAlertPrice" type="number" min="1" step="1" ${state.alertDraftMode === "below" ? "required" : "disabled"} value="${suggestedPrice}">
            <span class="price-stepper-unit">₽</span>
            <button type="button" class="price-stepper-btn" data-price-step="500" aria-label="Увеличить на 500 ₽">+</button>
          </div>
          ${presetsHtml}
        </div>
        <label class="alert-option ${state.alertDraftMode === "instock" ? "is-selected" : ""}">
          <input type="radio" name="alertMode" value="instock" ${state.alertDraftMode === "instock" ? "checked" : ""}>
          <span>Появление в наличии</span>
        </label>
        <button class="btn btn-primary btn-sm" type="submit">Сохранить в желаемое</button>
      </form>
    `;

    wishlistPopoverRoot.classList.remove("hidden");
    const rect = triggerEl.getBoundingClientRect();
    const popRect = wishlistPopoverRoot.getBoundingClientRect();
    const margin = 12;

    let left = rect.right - popRect.width;
    if (left + popRect.width > window.innerWidth - margin) left = window.innerWidth - popRect.width - margin;
    if (left < margin) left = margin;

    let top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - margin && rect.top - popRect.height - 6 >= margin) {
      top = rect.top - popRect.height - 6;
    } else if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - popRect.height - margin);
    }

    wishlistPopoverRoot.style.left = `${Math.round(left)}px`;
    wishlistPopoverRoot.style.top = `${Math.round(top)}px`;
    wishlistPopoverRoot.setAttribute("role", "dialog");
    wishlistPopoverRoot.setAttribute("aria-label", "Уведомления о товаре");
    wishlistPopoverRoot.querySelector("[data-close-alert-menu]").focus({ preventScroll: true });
  }

  function renderShopsWishlistSubView() {
    const filtered = state.wishlist.filter((w) =>
      matchesQuery([w.productName, w.variantLabel], state.searchQuery)
    );
    const modeNames = {
      discount: "Оповещение о скидке",
      below: "Снижение ниже порога",
      instock: "Появление в наличии"
    };

    if (filtered.length === 0) {
      return renderEmptyState(
        state.wishlist.length === 0 ? "Список желаемого пока пуст" : "Совпадений в списке желаемого нет",
        state.wishlist.length === 0
          ? "Нажмите кнопку «В желаемое» у любого товара в каталоге, чтобы отслеживать скидки и наличие."
          : "Попробуйте очистить поисковый запрос."
      );
    }

    return `
      <div class="wishlist-grid">
        ${filtered
          .map((w) => {
            const product = DATA.products.find((p) => p.id === w.productId);
            const variant = product?.variants.find((v) => v.label === w.variantLabel);
            const quote = shopVariantAvailability(variant);
            const storeCount = new Set((quote.offers || []).filter((o) => !o.pageMissing && o.offer?.store).map((o) => o.offer.store.trim().toLowerCase())).size;
            return `
            <article class="wishlist-card">
              <div style="display:flex; gap:12px; align-items:center;">
                <div class="wishlist-thumb-frame">${renderWishlistThumb(product, variant)}</div>
                <div style="min-width:0; flex:1;">
                  <div style="font-weight:800; font-size:15px;">${esc(w.productName)}</div>
                  <div style="font-size:12px; color:var(--text-secondary);">Размер / версия: <strong class="mono">${esc(w.variantLabel)}</strong></div>
                  <div style="margin-top:4px; display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <span class="pill ${quote.stock === true ? "pill-ok" : quote.stock === false ? "pill-bad" : "pill-neutral"}">${quote.offers.length ? shopStockLabel(quote.stock, quote.offers) : "Нет предложений"}</span>
                    ${quote.lowest !== null ? `<span class="price-num">от ${formatPrice(quote.lowest)}${storeCount > 1 ? ` · ${pluralStores(storeCount)}` : ""}</span>` : ""}
                    <span class="pill pill-accent">${esc(modeNames[w.mode] || "Оповещение")}${w.mode === "below" && w.targetPrice ? `: до ${formatPrice(w.targetPrice)}` : ""}</span>
                  </div>
                </div>
              </div>

              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; padding-top:8px; border-top:1px solid var(--border-subtle);">
                <div class="seg-control" role="radiogroup" aria-label="Условие оповещения">
                  <button type="button" class="seg-btn ${w.mode === "discount" ? "is-active" : ""}" data-wl-mode-btn="1" data-wl-mode-id="${esc(w.id)}" data-wl-mode="discount" role="radio" aria-checked="${w.mode === "discount" ? "true" : "false"}">Скидка</button>
                  <button type="button" class="seg-btn ${w.mode === "below" ? "is-active" : ""}" data-wl-mode-btn="1" data-wl-mode-id="${esc(w.id)}" data-wl-mode="below" role="radio" aria-checked="${w.mode === "below" ? "true" : "false"}">Порог цены</button>
                  <button type="button" class="seg-btn ${w.mode === "instock" ? "is-active" : ""}" data-wl-mode-btn="1" data-wl-mode-id="${esc(w.id)}" data-wl-mode="instock" role="radio" aria-checked="${w.mode === "instock" ? "true" : "false"}">В наличии</button>
                </div>
                <div style="display:flex; gap:6px;">
                  <button class="btn btn-sm" type="button" data-open-shop-product="${esc(w.productId)}" data-variant-label="${esc(w.variantLabel)}">К товару</button>
                  <button class="btn btn-sm" type="button" data-remove-wishlist="${esc(w.id)}" style="color:var(--bad);">Удалить</button>
                </div>
              </div>
            </article>
          `;
          })
          .join("")}
      </div>
    `;
  }

  return { getProductMinInStock, closeWishlistPopover, openWishlistPopover, renderShopsWishlistSubView };
};
