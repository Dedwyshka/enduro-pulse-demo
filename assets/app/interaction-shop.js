"use strict";
globalThis.EnduroModules.interactionShop = function createInteractionShop({
    DATA, catalogStore, SHOP_PAGE_SIZE, state, viewRoot, wishlistPopoverRoot,
    saveChange, showToast, navigateTo, requireAuth, getProductMinInStock,
    closeWishlistPopover, openWishlistPopover, setShopSubcategory, defaultVariantIndex,
    shopProductHash, renderActiveView, toggleReviewLike, club
  }) {
  function handleShopClick(e) {
    const shopModeBtn = e.target.closest("[data-shop-mode]");
    if (shopModeBtn) {
      navigateTo(shopModeBtn.dataset.shopMode === "wishlist" ? "#/shops/wishlist" : "#/shops");
      return true;
    }

    const wlModeBtn = e.target.closest("[data-wl-mode-btn]");
    if (wlModeBtn) {
      if (!requireAuth()) return true;
      const wl = state.wishlist.find((w) => w.id === wlModeBtn.dataset.wlModeId);
      const nextMode = wlModeBtn.dataset.wlMode;
      if (wl && nextMode === "below") {
        const product = DATA.products.find(p => p.id === wl.productId);
        if (!product) { showToast("Товар временно недоступен"); return true; }
        state.alertDraftMode = "below";
        openWishlistPopover(wlModeBtn, product, wl.variantLabel, "wish:" + wl.id, getProductMinInStock(product, wl.variantLabel));
        const priceEl = wishlistPopoverRoot.querySelector("#inlineAlertPrice");
        if (wl.targetPrice && priceEl) priceEl.value = wl.targetPrice;
        return true;
      }
      if (wl && nextMode && wl.mode !== nextMode) {
        const previous = wl.mode;
        wl.mode = nextMode;
        if (!saveChange(() => wl.mode = previous)) return true;
        renderActiveView();
        showToast("Условие оповещения обновлено");
      }
      return true;
    }

    const removeWlBtn = e.target.closest("[data-remove-wishlist]");
    if (removeWlBtn) {
      if (!requireAuth()) return true;
      const previous = state.wishlist;
      state.wishlist = state.wishlist.filter((w) => w.id !== removeWlBtn.dataset.removeWishlist);
      if (!saveChange(() => state.wishlist = previous)) return true;
      renderActiveView();
      showToast("Удалено из списка желаемого");
      return true;
    }

    const openAlertBtn = e.target.closest("[data-open-alert-menu]");
    if (openAlertBtn) {
      e.stopPropagation();
      if (!requireAuth("Войдите, чтобы добавлять товары в список желаемого.")) return true;
      const key = openAlertBtn.dataset.openAlertMenu;
      if (state.openShopAlertKey === key) {
        closeWishlistPopover();
        return true;
      }
      const prod = DATA.products.find((p) => p.id === openAlertBtn.dataset.alertProduct);
      if (!prod) { showToast("Товар временно недоступен"); return true; }
      const variantLabel = openAlertBtn.dataset.alertVariant || (prod.variants?.[0] ? prod.variants[0].label : "");
      const bestRaw = openAlertBtn.dataset.alertBest;
      const bestPrice = bestRaw ? Number(bestRaw) : Infinity;
      const subscription = state.wishlist.find((entry) => entry.productId === prod?.id && entry.variantLabel === variantLabel);
      state.alertDraftMode = subscription?.mode || openAlertBtn.dataset.alertMode || "discount";
      openWishlistPopover(openAlertBtn, prod, variantLabel, key, bestPrice);
      return true;
    }

    const parseVariantIdx = (raw, targetId) => {
      const parsed = raw !== undefined && raw !== "" ? Number(raw) : NaN;
      return Number.isInteger(parsed) && parsed >= 0 ? parsed : defaultVariantIndex(targetId);
    };

    const openShopProductEl = e.target.closest("[data-open-shop-product]");
    if (openShopProductEl) {
      const targetId = openShopProductEl.dataset.openShopProduct;
      state.shopsFilter.category = "all";
      state.shopsSelectedId = targetId;
      state.shopsFilter.productId = targetId;
      state.shopsFilter.variantIdx = parseVariantIdx(openShopProductEl.dataset.variantIdx, targetId);
      state.shopsFilter.galleryIdx = 0;
      closeWishlistPopover();
      navigateTo(shopProductHash(targetId, state.shopsFilter.variantIdx, openShopProductEl.dataset.variantLabel));
      return true;
    }

    if (e.target.closest("[data-shop-back-catalog]")) {
      closeWishlistPopover();
      navigateTo("#/shops");
      return true;
    }

    const shopViewBtn = e.target.closest("[data-shop-view]");
    if (shopViewBtn) {
      state.shopsCatalogView = shopViewBtn.dataset.shopView === "list" ? "list" : "grid";
      try {
        localStorage.setItem("enduro.shops.catalogView", state.shopsCatalogView);
      } catch {
        // The current view still works if storage is unavailable.
      }
      renderActiveView();
      viewRoot.querySelector('[data-shop-view][aria-pressed="true"]')?.focus({ preventScroll: true });
      return true;
    }

    const filterToggle = e.target.closest("[data-shop-toggle-filters]");
    if (filterToggle) {
      state.shopsFiltersOpen = !state.shopsFiltersOpen;
      filterToggle.setAttribute("aria-expanded", String(state.shopsFiltersOpen));
      viewRoot.querySelector(".shop-catalog-sidebar")?.classList.toggle("is-open", state.shopsFiltersOpen);
      return true;
    }

    if (e.target.closest("[data-retry-catalog]")) {
      catalogStore.catalogFailed = false;
      renderActiveView();
      return true;
    }
    if (e.target.closest("[data-shop-reset]")) {
      club.resetBikeFilter();
      Object.assign(state.shopsFilter, { brand: "", size: "", maxPrice: "", query: "", subcategory: "all" });
      state.shopVisibleCounts.clear();
      renderActiveView();
      viewRoot.querySelector("[data-shop-search-form] input")?.focus({ preventScroll: true });
      return true;
    }

    const shopCatBtn = e.target.closest("[data-shop-cat]");
    if (shopCatBtn) {
      state.shopsFilter.category = shopCatBtn.dataset.shopCat;
      state.shopsFilter.subcategory = shopCatBtn.dataset.shopSubcatJump || "all";
      state.shopsFilter.brand = "";
      state.shopsFilter.size = "";
      state.shopsFiltersOpen = false;
      state.shopVisibleCounts.clear();
      state.shopsFilter.variantIdx = 0;
      state.shopsFilter.galleryIdx = 0;
      closeWishlistPopover();
      if (state.shopsSelectedId) navigateTo("#/shops");
      else renderActiveView();
      return true;
    }

    const shopMoreBtn = e.target.closest("[data-shop-show-more]");
    if (shopMoreBtn) {
      const category = shopMoreBtn.dataset.shopShowMore;
      const group = `${category}:${state.shopsFilter.subcategory || "all"}`;
      const previous = state.shopVisibleCounts.get(group) || SHOP_PAGE_SIZE;
      state.shopVisibleCounts.set(group, previous + SHOP_PAGE_SIZE);
      renderActiveView();
      const section = viewRoot.querySelector(`[data-shop-section="${CSS.escape(category)}"]`);
      section?.querySelectorAll("[data-select-product]")[previous]?.focus({ preventScroll: true });
      return true;
    }

    const shopSubcatBtn = e.target.closest("[data-shop-subcat]");
    if (shopSubcatBtn) {
      setShopSubcategory(shopSubcatBtn.dataset.shopSubcat);
      viewRoot.querySelector('[data-shop-subcat][aria-pressed="true"]')?.focus({ preventScroll: true });
      return true;
    }

    const selectProductBtn = e.target.closest("[data-select-product], [data-shop-card]");
    if (selectProductBtn) {
      const targetId = selectProductBtn.dataset.selectProduct || selectProductBtn.dataset.shopCard;
      state.shopsSelectedId = targetId;
      state.shopsFilter.productId = targetId;
      state.shopsFilter.variantIdx = parseVariantIdx(selectProductBtn.dataset.variantIdx, targetId);
      state.shopsFilter.galleryIdx = 0;
      closeWishlistPopover();
      navigateTo(shopProductHash(targetId, state.shopsFilter.variantIdx));
      return true;
    }

    const galleryThumb = e.target.closest("[data-shop-gallery]");
    if (galleryThumb) {
      state.shopsFilter.galleryIdx = Number(galleryThumb.dataset.shopGallery);
      renderActiveView();
      return true;
    }

    const selectVariantBtn = e.target.closest("[data-select-variant]");
    if (selectVariantBtn) {
      const index = Number(selectVariantBtn.dataset.selectVariant);
      if (index === state.shopsFilter.variantIdx && !state.shopsFilter.missingVariant) return true;
      const sizeGuideOpen = viewRoot.querySelector(".shop-size-guide")?.open;
      state.shopsFilter.variantIdx = index;
      state.shopsFilter.galleryIdx = 0;
      state.shopsFilter.missingVariant = false;
      history.replaceState(null, "", shopProductHash(state.shopsSelectedId, index));
      closeWishlistPopover();
      renderActiveView();
      const sizeGuide = viewRoot.querySelector(".shop-size-guide");
      if (sizeGuideOpen && sizeGuide) sizeGuide.open = true;
      viewRoot.querySelector('[data-select-variant][aria-pressed="true"]')?.focus({ preventScroll: true });
      return true;
    }

    const likeReviewBtn = e.target.closest("[data-like-review]");
    if (likeReviewBtn) {
      toggleReviewLike(likeReviewBtn.dataset.likeReview);
      return true;
    }

    return false;
  }

  return { handleShopClick };
};
