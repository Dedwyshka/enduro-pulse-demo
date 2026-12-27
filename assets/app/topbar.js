"use strict";
globalThis.EnduroModules.topbar = function createTopbar({
    ensureCatalog, state, viewRoot, globalSearchInput, globalSearchDropdown, notifToggle,
    notifDropdown, themeToggleBtn, profileBtn, modalOverlay, modalCloseBtn,
    lightboxOverlay, lightboxCloseBtn, mapView, applyTheme, showToast, navigateTo, syncFromHash,
    toggleNotifDropdown, closeAllCustomSelects, toggleLkPanel, closeGlobalSearchDropdown,
    renderGlobalSearchDropdown, getFilteredRentals, hideBikeTooltip, closeWishlistPopover,
    defaultVariantIndex, openModal, closeModal, closeLightbox, syncYandexLeafletMap,
    jumpToLikedTarget
  }) {
  const menuButton = document.getElementById("menuButton");
  const topbarEl = document.querySelector(".topbar");
  function setMobileMenu(open) {
    if (!topbarEl || !menuButton) return;
    topbarEl.classList.toggle("menu-open", open);
    menuButton.setAttribute("aria-expanded", String(open));
    if (open) document.querySelector("#sectionNav button")?.focus({ preventScroll: true });
  }
  if (menuButton && topbarEl) {
    menuButton.addEventListener("click", () => setMobileMenu(!topbarEl.classList.contains("menu-open")));
    topbarEl.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && topbarEl.classList.contains("menu-open")) {
        setMobileMenu(false);
        menuButton.focus();
      }
    });
  }

  const skipLinkEl = document.querySelector(".skip-link");
  if (skipLinkEl) {
    skipLinkEl.addEventListener("click", (event) => {
      event.preventDefault();
      viewRoot.focus();
    });
  }

  function jumpToSearchSection(secId, secLabel) {
    closeGlobalSearchDropdown();
    state.searchQuery = "";
    state.globalSearchDraft = "";
    if (globalSearchInput) globalSearchInput.value = "";
    setMobileMenu(false);
    if (secId === "rentals") {
      state.rentalsFilter = { district: "all", bikeClass: "all", maxBudget: "all", onlyGear: false, onlyGuide: false, onlyFresh: false };
    } else if (secId === "shops") {
      state.shopsMode = "catalog";
      state.shopsSelectedId = null;
      state.shopsFilter.category = "all";
      state.shopsFilter.subcategory = "all";
    } else if (secId === "news") {
      state.newsFilter = "all";
      state.newsPage = 1;
    } else if (secId === "events") {
      state.eventsFilter = { level: "all", type: "all" };
    } else if (secId === "forum") {
      state.forumFilter = "all";
    }
    navigateTo(`#/${secId}`);
    if (secLabel) showToast(`Переход в раздел «${secLabel}»`);
  }

  const globalSearchForm = document.getElementById("globalSearchForm");
  if (globalSearchForm) {
    globalSearchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const q = (globalSearchInput ? globalSearchInput.value : "").trim();
      closeGlobalSearchDropdown();
      if (!q) return;
      state.searchQuery = q;
      state.globalSearchDraft = q;
      setMobileMenu(false);
      navigateTo(`#/search?q=${encodeURIComponent(q)}`);
      viewRoot.focus();
    });
  }

  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.addEventListener("click", () => {
      state.searchQuery = "";
      state.globalSearchDraft = "";
      if (globalSearchInput) globalSearchInput.value = "";
      closeGlobalSearchDropdown();
      setMobileMenu(false);
      navigateTo(`#/${el.dataset.nav}`);
    });
  });

  if (globalSearchInput) {
    globalSearchInput.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "Tab") { closeGlobalSearchDropdown(); return; }
      if (event.key === "Escape" && !globalSearchDropdown.classList.contains("hidden")) {
        event.preventDefault(); event.stopPropagation(); closeGlobalSearchDropdown(); return;
      }
      if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
      if (event.key !== "Enter" && globalSearchDropdown.classList.contains("hidden")) renderGlobalSearchDropdown(globalSearchInput.value);
      const buttons = [...globalSearchDropdown.querySelectorAll("button")];
      if (!buttons.length) return;
      const previous = buttons.findIndex(el => el.getAttribute("aria-selected") === "true");
      if (event.key === "Enter" && previous < 0) return;
      event.preventDefault();
      if (event.key === "Enter") { buttons[previous].click(); return; }
      const selected = event.key === "ArrowDown" ? (previous + 1) % buttons.length : (previous < 1 ? buttons.length - 1 : previous - 1);
      buttons.forEach((b, i) => b.setAttribute("aria-selected", String(i === selected)));
      globalSearchInput.setAttribute("aria-activedescendant", buttons[selected].id);
      buttons[selected].scrollIntoView({ block: "nearest" });
    });
    globalSearchInput.addEventListener("input", (e) => {
      globalSearchDropdown.querySelector('[aria-selected="true"]')?.setAttribute("aria-selected", "false");
      if (e.target.value.trim().length >= 2) ensureCatalog();
      state.globalSearchDraft = e.target.value;
      renderGlobalSearchDropdown(state.globalSearchDraft);
    });
    globalSearchInput.addEventListener("focus", () => {
      if ((globalSearchInput.value || "").trim().length >= 2) {
        renderGlobalSearchDropdown(globalSearchInput.value);
      }
    });
  }

  if (globalSearchDropdown) {
    globalSearchDropdown.addEventListener("click", (e) => {
      e.stopPropagation();
      const quickSec = e.target.closest("[data-search-nav]");
      if (quickSec) {
        jumpToSearchSection(quickSec.dataset.searchNav, quickSec.dataset.searchNavLabel);
        return;
      }
      const showAll = e.target.closest("[data-search-all]");
      if (showAll) {
        const q = showAll.dataset.searchAll;
        closeGlobalSearchDropdown();
        state.searchQuery = q;
        state.globalSearchDraft = q;
        navigateTo(`#/search?q=${encodeURIComponent(q)}`);
        return;
      }
      if (e.target.closest("[data-open-rental],[data-open-shop-product],[data-lk-open-event],[data-jump-news],[data-jump-forum]")) {
        const query = (globalSearchInput?.value || "").trim();
        const results = "#/search?q=" + encodeURIComponent(query);
        if (query && location.hash !== results) history.pushState(null, "", results);
      }
      const openRental = e.target.closest("[data-open-rental]");
      if (openRental) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        state.returnToSearch = true;
        navigateTo(`#/rentals/${encodeURIComponent(openRental.dataset.openRental)}`);
        return;
      }
      const openShop = e.target.closest("[data-open-shop-product]");
      if (openShop) {
        const targetId = openShop.dataset.openShopProduct;
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        state.shopsFilter.category = "all";
        state.shopsFilter.subcategory = "all";
        state.shopsSelectedId = targetId;
        state.shopsFilter.productId = targetId;
        state.shopsFilter.variantIdx = defaultVariantIndex(targetId);
        state.shopsFilter.galleryIdx = 0;
        navigateTo(`#/shops/item/${encodeURIComponent(targetId)}`);
        return;
      }
      const openEvent = e.target.closest("[data-lk-open-event]");
      if (openEvent) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        navigateTo(`#/events/${encodeURIComponent(openEvent.dataset.lkOpenEvent)}`);
        return;
      }
      const jumpNews = e.target.closest("[data-jump-news]");
      if (jumpNews) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        jumpToLikedTarget({ kind: "news", id: jumpNews.dataset.jumpNews, openComments: false });
        return;
      }
      const jumpForum = e.target.closest("[data-jump-forum]");
      if (jumpForum) {
        closeGlobalSearchDropdown();
        state.globalSearchDraft = "";
        if (globalSearchInput) globalSearchInput.value = "";
        jumpToLikedTarget({ kind: "forum", id: jumpForum.dataset.jumpForum });
      }
    });
  }

  themeToggleBtn.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
    showToast(state.theme === "dark" ? "Включена тёмная тема" : "Включена светлая тема");
  });

  let modalBackdropMouseDown = false;
  modalCloseBtn.addEventListener("click", () => closeModal());
  modalOverlay.addEventListener("mousedown", (e) => {
    modalBackdropMouseDown = e.target === modalOverlay;
  });
  modalOverlay.addEventListener("click", (e) => {
    if (modalBackdropMouseDown && e.target === modalOverlay) closeModal();
    modalBackdropMouseDown = false;
  });

  if (lightboxCloseBtn) lightboxCloseBtn.addEventListener("click", () => closeLightbox());
  if (lightboxOverlay) {
    lightboxOverlay.addEventListener("click", (e) => {
      if (e.target === lightboxOverlay) closeLightbox();
    });
  }

  document.addEventListener("click", (e) => {
    const suggestBtn = e.target.closest("[data-open-suggest]");
    if (suggestBtn && typeof openModal === "function") {
      const raw = String(suggestBtn.dataset.openSuggest || "").trim();
      const kind = ["inaccuracy", "rental", "event"].includes(raw) ? raw : "inaccuracy";
      openModal("suggest", null, { kind }, suggestBtn);
      return;
    }
    if (!notifDropdown.classList.contains("hidden") && !e.target.closest(".notif-wrap")) {
      toggleNotifDropdown(false);
    }
    if (state.lkOpen && !e.target.closest(".profile-wrap")) {
      toggleLkPanel(false);
    }
    if (state.openShopAlertKey && !e.target.closest("#wishlistPopoverRoot") && !e.target.closest("[data-open-alert-menu], [data-wl-mode-btn]")) {
      closeWishlistPopover();
    }
    if (globalSearchDropdown && !globalSearchDropdown.classList.contains("hidden") && !e.target.closest(".search-box")) {
      closeGlobalSearchDropdown();
    }
    if (!e.target.closest("[data-bike-hover]") && !e.target.closest("#bikeTooltip")) {
      hideBikeTooltip();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Tab" && lightboxOverlay && !lightboxOverlay.classList.contains("hidden") && !document.querySelector("dialog[open]")) {
      const controls = Array.from(lightboxOverlay.querySelectorAll("button, [href], [tabindex]"))
        .filter((control) => control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (first && (!controls.includes(document.activeElement) || document.activeElement === (e.shiftKey ? first : last))) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
      return;
    }
    if (e.key === "Tab" && state.modal.type && !document.querySelector("dialog[open]") && (!lightboxOverlay || lightboxOverlay.classList.contains("hidden"))) {
      const controls = Array.from(modalOverlay.querySelectorAll("button, input, select, textarea, summary, a[href], [tabindex]"))
        .filter((control) => control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (first && (!controls.includes(document.activeElement) || document.activeElement === (e.shiftKey ? first : last))) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
      return;
    }
    if (e.key === "Escape") {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      const openSelect = document.querySelector(".cselect-wrap.is-open");
      if (openSelect) {
        closeAllCustomSelects();
        openSelect.querySelector(".cselect-trigger")?.focus({ preventScroll: true });
        return;
      }
      if (lightboxOverlay && !lightboxOverlay.classList.contains("hidden")) {
        closeLightbox();
        return;
      }
      if (!modalOverlay.classList.contains("hidden")) { closeModal(); return; }
      if (!notifDropdown.classList.contains("hidden")) { toggleNotifDropdown(false); notifToggle.focus(); return; }
      if (state.lkOpen) { toggleLkPanel(false); profileBtn.focus(); return; }
      if (state.openShopAlertKey) closeWishlistPopover();
      closeGlobalSearchDropdown();
      hideBikeTooltip();
    }
  });

  window.addEventListener("resize", () => {
    if (state.openShopAlertKey) closeWishlistPopover();
    if (state.activeTab === "rentals" && viewRoot.querySelector("#yandexLeafletSlot")) syncYandexLeafletMap(getFilteredRentals(), { fitAll: true });
    else if (mapView.yandexLeafletMap) mapView.yandexLeafletMap.invalidateSize();
  });

  window.addEventListener("hashchange", syncFromHash);

  return { jumpToSearchSection };
};
