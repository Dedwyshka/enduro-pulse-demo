"use strict";
globalThis.EnduroModules.topbarPanels = function installTopbarPanels({
    state, globalSearchInput, notifToggle, notifList, markAllReadBtn,
    clearAllNotifsBtn, authOpenBtn, profileBtn, profileDropdown, showToast, navigateTo, requireAuth,
    renderNotifications, toggleNotifDropdown, getLkVisibleKeys, deleteBulkKeys, toggleLkPanel,
    renderLkPanel, openAdminReports, defaultVariantIndex, shopProductHash, openModal, closeModal,
    toggleNewsLike, toggleCommentLike, toggleForumLike, toggleFavorite, jumpToLikedTarget,
    logoutProfile
  }) {
  notifToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleNotifDropdown();
  });

  markAllReadBtn.addEventListener("click", () => {
    if (!requireAuth()) return;
    state.notifications.forEach((n) => { n.unread = false; });
    renderNotifications();
    showToast("Все уведомления прочитаны");
  });

  clearAllNotifsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!requireAuth()) return;
    state.notifications = [];
    renderNotifications();
    showToast("Все уведомления очищены");
  });

  notifList.addEventListener("click", (e) => {
    const deleteBtn = e.target.closest("[data-delete-notif]");
    if (deleteBtn) {
      e.stopPropagation();
      const delId = deleteBtn.dataset.deleteNotif;
      state.notifications = state.notifications.filter((n) => n.id !== delId);
      renderNotifications();
      showToast("Уведомление удалено");
      return;
    }

    const itemEl = e.target.closest("[data-notif-id]");
    if (!itemEl) return;
    const notif = state.notifications.find((n) => n.id === itemEl.dataset.notifId);
    if (!notif) return;
    notif.unread = false;
    renderNotifications();
    toggleNotifDropdown(false);

    state.searchQuery = "";
    if (globalSearchInput) globalSearchInput.value = "";
    if (state.modal.type && state.modal.type !== "rental") closeModal(true);

    if (notif.nav === "news" && notif.targetId) {
      state.newsFilter = "all";
      if (notif.openComments && !state.openCommentsNewsIds.includes(notif.targetId)) {
        state.openCommentsNewsIds.push(notif.targetId);
      }
      state.pendingScrollSelector = notif.openComments
        ? `#news-comments-${CSS.escape(notif.targetId)}`
        : `article.news-card-feed[data-news-id="${CSS.escape(notif.targetId)}"]`;
      navigateTo(`#/news/${encodeURIComponent(notif.targetId)}`);
    } else if (notif.nav === "rentals" && notif.targetId) {
      state.rentalsFilter = {
        district: "all", bikeClass: "all", maxBudget: "all",
        onlyGear: false, onlyGuide: false, onlyFresh: false
      };
      state.pendingScrollSelector = notif.scrollTo === "reviews" ? "#rentalReviewsSection" : null;
      navigateTo(`#/rentals/${encodeURIComponent(notif.targetId)}`);
    } else if (notif.nav === "shops" && notif.targetId) {
      state.shopsMode = "catalog";
      state.shopsFilter.category = "all";
      state.shopsSelectedId = notif.targetId;
      state.shopsFilter.productId = notif.targetId;
      state.shopsFilter.variantIdx = typeof notif.variantIdx === "number" ? notif.variantIdx : 0;
      state.shopsFilter.galleryIdx = 0;
      state.pendingScrollSelector = "#shopDetailPanel";
      navigateTo(shopProductHash(notif.targetId, state.shopsFilter.variantIdx));
    } else if (notif.nav === "events" && notif.targetId) {
      state.eventsFilter = { level: "all", type: "all" };
      if (notif.openReviews && !state.openEventReviewsIds.includes(notif.targetId)) {
        state.openEventReviewsIds.push(notif.targetId);
      }
      state.pendingScrollSelector = `[data-event-id="${CSS.escape(notif.targetId)}"]`;
      navigateTo(`#/events/${encodeURIComponent(notif.targetId)}`);
    } else if (notif.nav === "forum" && notif.targetId) {
      state.forumFilter = "all";
      if (notif.openThread && !state.openForumThreadIds.includes(notif.targetId)) {
        state.openForumThreadIds.push(notif.targetId);
      }
      state.pendingScrollSelector = `[data-forum-id="${CSS.escape(notif.targetId)}"]`;
      navigateTo(`#/forum/${encodeURIComponent(notif.targetId)}`);
    } else if (notif.nav) {
      navigateTo(`#/${encodeURIComponent(notif.nav)}`);
    }
  });

  authOpenBtn?.addEventListener("click", () => {
    state.authModalTab = "login";
    openModal("auth", null, null, authOpenBtn);
  });

  profileBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleLkPanel();
  });

  profileDropdown.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (e.target.closest("[data-logout]")) {
      toggleLkPanel(false);
      await logoutProfile?.();
      return;
    }

    const navBtn = e.target.closest("[data-nav]");
    if (navBtn) {
      toggleLkPanel(false);
      navigateTo(`#/${navBtn.dataset.nav}`);
      return;
    }

    if (e.target.closest("[data-admin-reports]")) {
      toggleLkPanel(false);
      return openAdminReports();
    }

    const openProfile = e.target.closest("[data-open-profile]");
    if (openProfile) {
      navigateTo(`#/profile/${encodeURIComponent(openProfile.dataset.openProfile)}`);
      return;
    }

    if (e.target.closest("[data-open-settings]")) {
      toggleLkPanel(false);
      openModal("settings");
      return;
    }

    const tabBtn = e.target.closest("[data-lk-tab]");
    if (tabBtn) {
      state.lkTab = tabBtn.dataset.lkTab;
      state.lkPanelList = true;
      state.lkSelectedKeys.clear();
      renderLkPanel();
      profileDropdown.querySelector("[data-lk-back]")?.focus();
      return;
    }

    if (e.target.closest("[data-lk-back]")) {
      state.lkSelectedKeys.clear();
      state.lkPanelList = false;
      renderLkPanel();
      profileDropdown.querySelector(`[data-lk-tab="${CSS.escape(state.lkTab || "")}"]`)?.focus();
      return;
    }

    const favCatBtn = e.target.closest("[data-lk-fav-cat]");
    if (favCatBtn) {
      state.lkFavCat = favCatBtn.dataset.lkFavCat;
      state.lkSelectedKeys.clear();
      renderLkPanel();
      return;
    }

    const bulkDelBtn = e.target.closest("[data-bulk-delete='lk']");
    if (bulkDelBtn) {
      const visibleSet = new Set(getLkVisibleKeys());
      const toDelete = Array.from(state.lkSelectedKeys).filter((k) => visibleSet.has(k));
      if (toDelete.length > 0) deleteBulkKeys(toDelete, "lk", e.detail === 0);
      return;
    }

    const openShopBtn = e.target.closest("[data-lk-open-shop]");
    if (openShopBtn) {
      const targetId = openShopBtn.dataset.lkOpenShop;
      state.shopsFilter.category = "all";
      state.shopsSelectedId = targetId;
      state.shopsFilter.productId = targetId;
      state.shopsFilter.variantIdx = defaultVariantIndex(targetId);
      state.shopsFilter.galleryIdx = 0;
      navigateTo(`#/shops/item/${encodeURIComponent(targetId)}`);
      return;
    }

    const openEventBtn = e.target.closest("[data-lk-open-event]");
    if (openEventBtn) {
      navigateTo(`#/events/${encodeURIComponent(openEventBtn.dataset.lkOpenEvent)}`);
      return;
    }

    const openRentalBtn = e.target.closest("[data-lk-open-rental]");
    if (openRentalBtn) {
      navigateTo(`#/rentals/${encodeURIComponent(openRentalBtn.dataset.lkOpenRental)}`);
      return;
    }

    const jumpNewsBtn = e.target.closest("[data-jump-news]");
    if (jumpNewsBtn) {
      jumpToLikedTarget({
        kind: "news",
        id: jumpNewsBtn.dataset.jumpNews,
        openComments: jumpNewsBtn.dataset.openComments === "1"
      });
      return;
    }

    const jumpForumBtn = e.target.closest("[data-jump-forum]");
    if (jumpForumBtn) {
      jumpToLikedTarget({ kind: "forum", id: jumpForumBtn.dataset.jumpForum });
      return;
    }

    const favShop = e.target.closest("[data-fav-shop]");
    if (favShop) return toggleFavorite("shops", favShop.dataset.favShop);
    const favEvent = e.target.closest("[data-fav-event]");
    if (favEvent) return toggleFavorite("events", favEvent.dataset.favEvent);
    const favRental = e.target.closest("[data-fav-rental]");
    if (favRental) return toggleFavorite("rentals", favRental.dataset.favRental);
    const likeNews = e.target.closest("[data-like-news]");
    if (likeNews) return toggleNewsLike(likeNews.dataset.likeNews);
    const likeComment = e.target.closest("[data-like-comment]");
    if (likeComment) return toggleCommentLike(likeComment.dataset.likeComment);
    const likeForum = e.target.closest("[data-like-forum]");
    if (likeForum) return toggleForumLike(likeForum.dataset.likeForum);
  });

  profileDropdown.addEventListener("change", (e) => {
    e.stopPropagation();
    const toggleAll = e.target.closest("[data-bulk-toggle-all='lk']");
    if (toggleAll) {
      const visible = getLkVisibleKeys();
      if (toggleAll.checked) visible.forEach((k) => state.lkSelectedKeys.add(k));
      else visible.forEach((k) => state.lkSelectedKeys.delete(k));
      renderLkPanel();
      profileDropdown.querySelector("[data-bulk-toggle-all]")?.focus({ preventScroll: true });
      return;
    }
    const itemChk = e.target.closest("[data-bulk-item='lk']");
    if (itemChk) {
      const key = itemChk.dataset.bulkKey;
      if (itemChk.checked) state.lkSelectedKeys.add(key);
      else state.lkSelectedKeys.delete(key);
      renderLkPanel();
      profileDropdown.querySelector(`[data-bulk-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    }
  });
};
