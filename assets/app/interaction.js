"use strict";
globalThis.EnduroModules.interaction = function installInteraction({
    state, viewRoot, mapView, scrollMotion, navigateTo, requireAuth,
    resetActiveFilters, getProfileLikedVisibleKeys, deleteBulkKeys, renderCoverCaption,
    stepEntitySlide, markNewsAsRead, loadNewsCoverHistory, saveNewsCoverHistory, refreshNewsFeed,
    getFilteredRentals, showBikeTooltip, openModal, openLightbox, renderActiveView, toggleNewsLike,
    shareNews, shareEntity, toggleCommentLike, toggleFavorite, jumpToLikedTarget, jumpToSearchSection,
    handleShopClick, handleClubClick, logoutProfile
  }) {
  let rentalRotation, locationTimer;
  function scheduleRentalRotation() {
    clearTimeout(rentalRotation);
    if (document.hidden) return;
    rentalRotation = setTimeout(() => {
      if (!document.hidden && state.activeTab === "home" && !state.modal?.type &&
          !document.body.classList.contains("overlay-open")) {
        viewRoot.querySelector('[data-location-step="1"]')?.click();
      }
      scheduleRentalRotation();
    }, 15 * 60 * 1000);
  }
  document.addEventListener("visibilitychange", scheduleRentalRotation);
  window.addEventListener("hashchange", scheduleRentalRotation);
  scheduleRentalRotation();
  // Свайп на телефоне меняет базу вместе с заголовком и фотографией.
  viewRoot.addEventListener("scroll", event => {
    const track = event.target;
    if (!track.matches?.(".location-track") || !track.clientWidth) return;
    clearTimeout(locationTimer);
    locationTimer = setTimeout(() => {
      if (!track.isConnected) return;
      const active = track.querySelector('[aria-pressed="true"]');
      if (!active) return;
      const x = active.offsetLeft + active.offsetWidth / 2 - track.scrollLeft;
      if (x > 0 && x < track.clientWidth) return;
      const center = track.scrollLeft + track.clientWidth / 2;
      const next = [...track.children].find(el => el.offsetLeft <= center && el.offsetLeft + el.offsetWidth > center);
      next?.click();
    }, 120);
  }, true);
  // Delegated interactions inside viewRoot
  viewRoot.addEventListener("input",e=>{
    if (e.target.form?.id === "shopReviewForm") {
      const id = e.target.form.dataset.productId;
      const text = document.getElementById("shopReviewText")?.value ?? "";
      const rating = Number(document.getElementById("shopReviewRating")?.value || 5);
      if (text || rating !== 5) state.shopReviewDrafts.set(id, {text, rating});
      else state.shopReviewDrafts.delete(id);
      return;
    }
    if(!e.target.matches(".comment-text-input"))return;
    const id=e.target.form.dataset.newsId;
    if(e.target.value)state.commentDrafts.set(id,e.target.value);
    else state.commentDrafts.delete(id);
  });
  viewRoot.addEventListener("click", async (e) => {
    const step = e.target.closest("[data-location-step]");
    let coverLocBtn = e.target.closest("[data-cover-location]");
    if (step) {
      const tabs = [...viewRoot.querySelectorAll("[data-cover-location]")];
      const index = tabs.findIndex(tab => tab.getAttribute("aria-pressed") === "true");
      coverLocBtn = tabs[(index + Number(step.dataset.locationStep) + tabs.length) % tabs.length];
    }
    if (coverLocBtn) {
      scheduleRentalRotation();
      if (state.featuredRentalId === coverLocBtn.dataset.coverLocation) return;
      state.featuredRentalId = coverLocBtn.dataset.coverLocation;
      viewRoot.querySelectorAll("[data-location-image]").forEach((photo) => {
        const isCurrent = photo.dataset.locationImage === state.featuredRentalId;
        if (isCurrent && photo.dataset.src) {
          photo.src = photo.dataset.src;
          delete photo.dataset.src;
        }
        if (isCurrent) photo.hidden = false;
        else photo.hidden = true;
        photo.classList.toggle("is-current", isCurrent);
      });
      const track = coverLocBtn.parentElement;
      track.scrollLeft = coverLocBtn.offsetLeft - (track.clientWidth - coverLocBtn.offsetWidth) / 2;
      const detailsBox = viewRoot.querySelector(".location-details");
      if (detailsBox) detailsBox.innerHTML = renderCoverCaption();
      viewRoot.querySelectorAll("[data-cover-location]").forEach((button) => {
        button.setAttribute("aria-pressed", String(button === coverLocBtn));
      });
      return;
    }

    const rentalFilterToggle = e.target.closest("[data-toggle-rental-filters]");
    if (rentalFilterToggle) {
      state.rentalsFiltersOpen = !state.rentalsFiltersOpen;
      rentalFilterToggle.setAttribute("aria-expanded", String(state.rentalsFiltersOpen));
      const rf = document.getElementById("rentalFilters");
      if (rf) rf.classList.toggle("is-open", state.rentalsFiltersOpen);
      return;
    }

    const lbTarget = e.target.closest("[data-lightbox-src]");
    if (lbTarget) {
      e.stopPropagation();
      openLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxCaption || lbTarget.getAttribute("alt") || "");
      return;
    }

    const openProfile = e.target.closest("[data-open-profile]");
    if (openProfile) {
      e.stopPropagation();
      navigateTo(`#/profile/${encodeURIComponent(openProfile.dataset.openProfile)}`);
      return;
    }

    const reportBtn = e.target.closest("button[data-report-key]");
    if (reportBtn) {
      e.stopPropagation();
      if (requireAuth("Войди, чтобы отправить жалобу.")) openModal("report", reportBtn.dataset.reportKey, reportBtn.dataset.reportLabel);
      return;
    }
    if (e.target.closest("[data-history-back]")) {
      if (window.history.length > 1) window.history.back();
      else navigateTo("#/home");
      return;
    }

    const photoPencil = e.target.closest("[data-open-photo-settings]");
    if (photoPencil) {
      const photoKind = photoPencil.dataset.openPhotoSettings;
      if (state.session && (state.viewingProfileNick || state.session.nick) === state.session.nick && ["avatar", "banner"].includes(photoKind)) {
        openModal("settings", null, { photoKind }, photoPencil);
      }
      return;
    }
    if (e.target.closest("[data-open-settings]")) {
      openModal("settings");
      return;
    }
    if (e.target.closest("[data-logout]")) {
      await logoutProfile?.();
      return;
    }
    if (e.target.closest("[data-admin-reports]")) {
      navigateTo("#/admin/reports");
      return;
    }

    const profileTabBtn = e.target.closest("[data-profile-tab]");
    if (profileTabBtn) {
      state.profileTab = profileTabBtn.dataset.profileTab;
      state.profileSelectedKeys.clear();
      renderActiveView();
      return;
    }

    const profileBulkDel = e.target.closest("[data-bulk-delete='profile']");
    if (profileBulkDel) {
      const visibleSet = new Set(getProfileLikedVisibleKeys());
      const toDelete = Array.from(state.profileSelectedKeys).filter((k) => visibleSet.has(k));
      if (toDelete.length > 0) deleteBulkKeys(toDelete, "profile", e.detail === 0);
      return;
    }
    if (e.target.closest("[data-action='reset-filters']")) {
      resetActiveFilters();
      return;
    }

    const navJump = e.target.closest("[data-nav-jump]");
    if (navJump) {
      if (navJump.dataset.navJump === "news") { state.newsFilter = "all"; state.newsPage = 1; state.searchQuery = ""; }
      navigateTo(`#/${navJump.dataset.navJump}`);
      return;
    }

    const searchNavBtn = e.target.closest("[data-search-nav]");
    if (searchNavBtn) {
      jumpToSearchSection(searchNavBtn.dataset.searchNav, searchNavBtn.dataset.searchNavLabel);
      return;
    }

    const refreshNewsBtn = e.target.closest("[data-refresh-news]");
    const coverHistoryAction = e.target.closest("[data-cover-history-action]")?.dataset.coverHistoryAction;
    if (coverHistoryAction) {
      if (coverHistoryAction === "save") void saveNewsCoverHistory();
      else void loadNewsCoverHistory(coverHistoryAction === "older");
      return;
    }
    if (refreshNewsBtn) {
      refreshNewsFeed(true);
      return;
    }

    const newsPageBtn = e.target.closest("[data-news-page]");
    if (newsPageBtn && !newsPageBtn.disabled) {
      const targetPage = Number(newsPageBtn.dataset.newsPage);
      if (Number.isFinite(targetPage) && targetPage >= 1 && targetPage !== state.newsPage) {
        state.newsPage = targetPage;
        renderActiveView();
        const feedTop = viewRoot.querySelector(".news-feed") || viewRoot;
        if (feedTop && typeof feedTop.scrollIntoView === "function") {
          feedTop.scrollIntoView({ behavior: scrollMotion(), block: "start" });
        }
      }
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

    const lkOpenEvent = e.target.closest("[data-lk-open-event]");
    if (lkOpenEvent) {
      navigateTo(`#/events/${encodeURIComponent(lkOpenEvent.dataset.lkOpenEvent)}`);
      return;
    }

    const slideBtn = e.target.closest("[data-slide-kind]");
    if (slideBtn) {
      e.stopPropagation();
      const kind = slideBtn.dataset.slideKind;
      const id = slideBtn.dataset.slideId;
      const exact = slideBtn.dataset.slideTo !== undefined ? Number(slideBtn.dataset.slideTo) : undefined;
      const dir = slideBtn.dataset.slideDir !== undefined ? Number(slideBtn.dataset.slideDir) : 1;
      stepEntitySlide(kind, id, dir, exact);
      return;
    }

    const toggleExpand = e.target.closest("[data-toggle-news-expand]");
    if (toggleExpand) {
      if (Date.now() - state.justSwipedAt < 250) return;
      const newsId = toggleExpand.dataset.toggleNewsExpand;
      if (state.expandedNewsId === newsId) {
        navigateTo("#/news");
      } else {
        markNewsAsRead(newsId);
        navigateTo(`#/news/${encodeURIComponent(newsId)}`);
      }
      return;
    }

    const newsSourceLink = e.target.closest("[data-news-source-link]");
    if (newsSourceLink) {
      markNewsAsRead(newsSourceLink.dataset.newsSourceLink);
      return;
    }

    const likeNewsBtn = e.target.closest("[data-like-news]");
    if (likeNewsBtn) return toggleNewsLike(likeNewsBtn.dataset.likeNews);

    const toggleCommentsBtn = e.target.closest("[data-toggle-comments]");
    if (toggleCommentsBtn) {
      const newsId = toggleCommentsBtn.dataset.toggleComments;
      const idx = state.openCommentsNewsIds.indexOf(newsId);
      if (idx === -1) state.openCommentsNewsIds.push(newsId);
      else state.openCommentsNewsIds.splice(idx, 1);
      renderActiveView();
      return;
    }

    const repostBtn = e.target.closest("[data-repost-news]");
    if (repostBtn) return shareNews(repostBtn.dataset.repostNews);

    const shareBtn = e.target.closest("[data-share-kind]");
    if (shareBtn) {
      e.stopPropagation();
      return shareEntity?.(shareBtn.dataset.shareKind, shareBtn.dataset.shareId);
    }

    const likeCommentBtn = e.target.closest("[data-like-comment]");
    if (likeCommentBtn) return toggleCommentLike(likeCommentBtn.dataset.likeComment);

    const replyBtn = e.target.closest("[data-reply-comment]");
    if (replyBtn) {
      if (!requireAuth("Войдите, чтобы отвечать на комментарии.")) return;
      state.replyingTo = {
        newsId: replyBtn.dataset.replyNews,
        commentId: replyBtn.dataset.replyComment,
        author: replyBtn.dataset.replyAuthor
      };
      renderActiveView();
      const card = viewRoot.querySelector(`[data-news-id="${CSS.escape(state.replyingTo.newsId)}"]`);
      const input = card && card.querySelector(".comment-text-input");
      if (input) {
        input.value = `@${state.replyingTo.author} `;
        input.focus();
      }
      return;
    }
    if (e.target.closest("[data-cancel-reply]")) {
      state.replyingTo = { newsId: null, commentId: null, author: null };
      renderActiveView();
      return;
    }

    const newsChip = e.target.closest("[data-news-chip]");
    if (newsChip) {
      state.newsFilter = newsChip.dataset.newsChip;
      state.newsPage = 1;
      renderActiveView();
      return;
    }

    const bikeChip = e.target.closest("[data-bike-hover]");
    if (bikeChip) {
      e.stopPropagation();
      showBikeTooltip(bikeChip);
      return;
    }

    const favRental = e.target.closest("[data-fav-rental]");
    if (favRental) { e.stopPropagation(); return toggleFavorite("rentals", favRental.dataset.favRental); }
    const favShop = e.target.closest("[data-fav-shop]");
    if (favShop) { e.stopPropagation(); return toggleFavorite("shops", favShop.dataset.favShop); }
    const favEvent = e.target.closest("[data-fav-event]");
    if (favEvent) { e.stopPropagation(); return toggleFavorite("events", favEvent.dataset.favEvent); }

    const focusMapBtn = e.target.closest("[data-focus-rental-map]");
    if (focusMapBtn) {
      e.stopPropagation();
      const targetId = focusMapBtn.dataset.focusRentalMap;
      if (targetId !== "all" && !getFilteredRentals().some(r => r.id === targetId)) {
        state.rentalsFilter = { query: "", district: "all", bikeClass: "all", maxBudget: "all", onlyGear: false, onlyGuide: false, onlyFresh: false };
        state.searchQuery = "";
      }
      if (targetId === "all") {
        state.focusedRentalId = null;
        state.selectedRentalId = null;
        state.selectedFromMap = false;
        renderActiveView({ fitAll: true });
      } else {
        state.focusedRentalId = targetId;
        state.selectedRentalId = targetId;
        state.selectedFromMap = false;
        state.rentalsMobileView = "map";
        renderActiveView({ flyToId: targetId, openPopupId: targetId });
        const mapEl = viewRoot.querySelector(".map-panel");
        if (mapEl && typeof mapEl.scrollIntoView === "function") {
          mapEl.scrollIntoView({ behavior: scrollMotion(), block: "nearest" });
        }
      }
      return;
    }

    const rentalsMobileBtn = e.target.closest("[data-rentals-mobile]");
    if (rentalsMobileBtn) {
      state.rentalsMobileView = rentalsMobileBtn.dataset.rentalsMobile;
      const mapOpts = state.rentalsMobileView === "map"
        ? (state.selectedRentalId ? { flyToId: state.selectedRentalId, openPopupId: state.selectedRentalId } : { fitAll: true })
        : undefined;
      renderActiveView(mapOpts);
      if (state.rentalsMobileView === "map" && mapView.yandexLeafletMap) {
        setTimeout(() => mapView.yandexLeafletMap?.invalidateSize(false), 80);
      }
      return;
    }

    const mapPin = e.target.closest("[data-pin-id]");
    if (mapPin) {
      state.selectedRentalId = mapPin.dataset.pinId;
      state.selectedFromMap = true;
      renderActiveView();
      const card = viewRoot.querySelector(`[data-rental-card="${CSS.escape(state.selectedRentalId)}"]`);
      if (card && typeof card.scrollIntoView === "function") {
        card.scrollIntoView({ behavior: scrollMotion(), block: "center" });
      }
      return;
    }

    const openRentalEl = e.target.closest("[data-open-rental]");
    if (openRentalEl) {
      e.stopPropagation();
      state.returnToSearch = state.activeTab === "search";
      navigateTo(`#/rentals/${encodeURIComponent(openRentalEl.dataset.openRental)}`);
      return;
    }

    const selectRentalCard = e.target.closest("[data-select-rental]");
    if (selectRentalCard) {
      if (e.target.closest("a, button")) return;
      const rId = selectRentalCard.dataset.selectRental;
      state.selectedRentalId = rId;
      state.focusedRentalId = rId;
      state.selectedFromMap = false;
      renderActiveView({ flyToId: rId, openPopupId: rId });
      return;
    }
    if (handleShopClick(e)) return;
    await handleClubClick(e);
  });
};
