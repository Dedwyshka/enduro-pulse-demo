(function startAfterPreview(start) {
  // Даём браузеру показать готовую разметку проката или магазина.
  // В скрытой вкладке и без ранней разметки запускаемся сразу.
  if (document.hidden || !(document.querySelector("[data-rental-intro]") || document.querySelector("[data-shop-intro]"))) return start();
  const run = () => {
    if (!start) return;
    clearTimeout(limit);
    const init = start;
    start = null;
    init();
  };
  const limit = setTimeout(run, 150);
  requestAnimationFrame(() => setTimeout(run, 0));
})(function () {
  "use strict";

  const DATA = window.ENDURO_DATA;
  if (!DATA) throw new Error("ENDURO_DATA is not loaded");

  const modules = globalThis.EnduroModules;
  const { moscowDay, formatMoscowTime, formatPrice, matchesQuery } = modules.format();
  const yandexTiles = "https://core-renderer-tiles.maps.yandex.net/tiles?l=map&x={x}&y={y}&z={z}&scale=1&lang=ru_RU";

  const { loadAsset, loadMap, getNewsJson, getPublisherJson } = modules.api();

  const {
    isNewsDigest, CYRILLIC_RE, isPromoNews, isPromoNormalizedNews, pickHdPublisherCover,
    pagesNewsSources, feedText, feedUrl, isDuplicateOrOverlapNewsText, dedupeNewsTextList,
    truncateNewsPreview, extractNewsHtmlParagraphs, buildNewsExpandedViewModel,
    upgradeExistingNewsContent
  } = modules.newsText();
  const { loadMotoGlossary, applyNewsTextOverrides, translateMotoNews } = modules.newsTranslate({
    CYRILLIC_RE, feedText, getNewsJson
  });
  DATA.news = DATA.news.filter(item => !isNewsDigest(item));

  const {
    THEME_STORAGE_KEY, SESSION_STORAGE_KEY, USERDATA_STORAGE_KEY, ACCOUNTS_STORAGE_KEY,
    READ_NEWS_STORAGE_KEY, NEWS_NEW_TTL_MS, READ_NEWS_RETENTION_MS, READ_NEWS_MAX_ENTRIES,
    FORUM_TAGS, NEWS_PER_PAGE, state
  } = modules.state({ DATA });

  const {
    viewRoot, globalSearchInput, globalSearchDropdown, notifToggle, notifBadge, notifDropdown,
    notifList, markAllReadBtn, clearAllNotifsBtn, themeToggleBtn, themeIconSun, themeIconMoon,
    authOpenBtn, profileBtn, topbarAvatar, topbarNick, profileDropdown, modalOverlay, modalShell,
    modalBody, modalCloseBtn, wishlistPopoverRoot, lightboxOverlay, lightboxImg, lightboxCaption,
    lightboxCloseBtn, bikeTooltip, toastEl, bulkUndo, bulkUndoStatus, bulkUndoButton
  } = modules.dom();

  const {
    normalizePhone, formatRuPhone, isValidEmail, calcPasswordStrength, cleanStoredProfiles,
    loadAccounts, saveAccounts, legacyProfile, importDemo, prefKey, loadSession, saveSession,
    loadUserData, getValidFavorites, sanitizeUserData, settingsVersion, saveUserData, saveChange,
    getCurrentUser, getInitials, getUserProfile
  } = modules.storage({
    DATA, SESSION_STORAGE_KEY, USERDATA_STORAGE_KEY, ACCOUNTS_STORAGE_KEY, state,
    showToast: (...args) => showToast(...args)
  });

  const {
    applyTheme, esc, showToast, renderEmptyState, ratingLabel, partialReviews, renderStars,
    renderAuthorInline, reviewKey, renderReportBtn, getStickyHeaderOffset, scrollMotion,
    scrollElementIntoTopView, flashElement, renderStarRatingField, updateStarPickerVisual,
    acceptReview, uiIcon
  } = modules.ui({
    THEME_STORAGE_KEY, state, themeIconSun, themeIconMoon, modalOverlay, toastEl, getUserProfile,
    renderAvatarInner: (...args) => renderAvatarInner(...args)
  });

  const adminSession = modules.admin({
    DATA, state, clearPrivateView: (...args) => clearPrivateView(...args),
    ownerLogoutPending: (...args) => ownerLogoutPending(...args),
    switchPrefs: (...args) => switchPrefs(...args), isValidEmail, loadAccounts,
    saveAccounts, loadSession, saveSession, getCurrentUser, getUserProfile, showToast,
    navigateTo: (...args) => navigateTo(...args), syncFromHash: (...args) => syncFromHash(...args),
    updateAuthTopbar: (...args) => updateAuthTopbar(...args),
    refreshNewsFeed: (...args) => refreshNewsFeed(...args),
    renderModalContent: (...args) => renderModalContent(...args),
    renderActiveView: (...args) => renderActiveView(...args),
    completeLogin: (...args) => completeLogin(...args),
    openNewsCoverHistory: (...args) => openNewsCoverHistory(...args),
    updateAdminBadge: (...args) => updateAdminBadge(...args)
  });
  const {
    publishedNewsFeed, dedicatedNewsAdmin, NEWS_ADMIN_SESSION_URL, publishedNewsCacheKey,
    canViewNewsCoverLog, clearSiteAdminSession, disconnectSiteAdminBrowser, connectAdminBrowser,
    restoreSiteAdminSession, isLinkedOwnerEmail, openAdminReports, signInAsLinkedOwner
  } = adminSession;
  const {
    rememberPendingNewsCoverHistory, openNewsCoverHistory, loadNewsCoverHistory, saveNewsCoverHistory
  } = modules.adminHistory({
    viewRoot, adminSession, renderNewsCoverLog: (...args) => renderNewsCoverLog(...args)
  });

  const club = window.createRiderClub({
    state, DATA, esc, showToast, saveUserData, getUserProfile, yandexTiles, loadMap,
    renderNotifications: (...args) => renderNotifications(...args),
    renderActiveView: (...args) => renderActiveView(...args),
    requireAuth: (...args) => requireAuth(...args),
    navigateTo: (...args) => navigateTo(...args),
    access: () => adminSession.newsAdminToken,
    endpoint: new URL("/api/riders/", NEWS_ADMIN_SESSION_URL).href
  });
  const { request: riderRequest, apply: applyCommunity, publish: publishEntry, recovery: showRecovery } = club;

  const catalogStore = modules.catalog({
    DATA, loadAsset, state, globalSearchInput, globalSearchDropdown, showToast,
    syncFromHash: (...args) => syncFromHash(...args),
    renderLkPanel: (...args) => renderLkPanel(...args),
    renderGlobalSearchDropdown: (...args) => renderGlobalSearchDropdown(...args),
    renderActiveView: (...args) => renderActiveView(...args), club
  });
  const { SHOP_PAGE_SIZE, ensureCatalog } = catalogStore;

  const {
    AVATAR_RINGS, AVATAR_EMBLEM_PRESETS, BANNER_GFX_PRESETS, normalizeAvatarPreset,
    normalizeBannerPreset, renderAvatarPresetVisual, renderAvatarInner, renderBannerArtwork,
    renderStudioBannerTiles, renderStudioAvatarTiles
  } = modules.artProfile({ getInitials, esc });

  const {
    iconHeart, iconComment, iconRepost, iconEye, iconBell, iconGear, iconSettingsProfile,
    iconSettingsAppearance, iconSettingsPrivacy, renderProfilePhotoPencil, renderMotifSvg,
    renderBikePreviewSvg, renderProductPhotoFallback, variantPhotos, renderProductPhotoHtml
  } = modules.art({ catalogStore, esc });

  const { closeAllCustomSelects, restoreFilterFocus, populateSelectMenu, enhanceCustomSelects } = modules.controls({ esc });

  const {
    getEntityImages, getImageRequest, renderImageSource, hasNewsCoverDimensions,
    createNewsCoverValidator, filterNewsCovers, renderEntityCarousel, stepEntitySlide
  } = modules.media({ DATA, state, viewRoot, esc });

  const {
    loadReadNews, isNewsItemNew, markNewsAsRead, syncExpiredNewsBadges, getNewsDateGroupLabel,
    getSortedNews, normalizeLiveNewsItem
  } = modules.newsRead({
    DATA, isNewsDigest, READ_NEWS_STORAGE_KEY, NEWS_NEW_TTL_MS, READ_NEWS_RETENTION_MS,
    READ_NEWS_MAX_ENTRIES, state, viewRoot, CYRILLIC_RE, feedUrl
  });

  const {
    clearPrivateView, expireRider, ownerLogoutPending, logoutPending, finishLogout, logoutProfile,
    switchPrefs
  } = modules.session({
    DATA, state, notifList, topbarAvatar, topbarNick, profileDropdown, saveSession, loadUserData,
    showToast, updateAuthTopbar: (...args) => updateAuthTopbar(...args),
    toggleNotifDropdown: (...args) => toggleNotifDropdown(...args),
    clearBulkUndo: (...args) => clearBulkUndo(...args),
    toggleLkPanel: (...args) => toggleLkPanel(...args), loadReadNews, dedicatedNewsAdmin,
    adminSession, clearSiteAdminSession, disconnectSiteAdminBrowser,
    closeWishlistPopover: (...args) => closeWishlistPopover(...args),
    closeModal: (...args) => closeModal(...args),
    renderActiveView: (...args) => renderActiveView(...args), club, riderRequest
  });

  cleanStoredProfiles();
  adminSession.ensureOwnerSession();
  loadUserData();
  state.readNewsMap = loadReadNews();

  const {
    getProductMinInStock, closeWishlistPopover, openWishlistPopover, renderShopsWishlistSubView
  } = modules.shopWishlist({
    DATA, state, wishlistPopoverRoot, esc, formatPrice, matchesQuery, renderEmptyState,
    renderProductPhotoHtml
  });

  const { renderShopDetailView } = modules.shopDetail({
    DATA, state, formatMoscowTime, esc, formatPrice, partialReviews, renderStars, iconHeart,
    iconBell, renderAuthorInline, reviewKey, renderReportBtn, variantPhotos, renderProductPhotoHtml,
    renderStarRatingField, club
  });

  const {
    summarizeShopProduct, setShopSubcategory, shopSummaryLabel, defaultVariantIndex,
    shopProductHash, renderShopsView
  } = modules.shop({
    DATA, catalogStore, SHOP_PAGE_SIZE, state, esc, formatPrice, matchesQuery, renderEmptyState,
    renderStars, iconHeart, iconBell, renderProductPhotoHtml,
    renderActiveView: (...args) => renderActiveView(...args), club,
    getProductMinInStock, renderShopsWishlistSubView, renderShopDetailView
  });

  const {
    getRentalLinks, hydrateRentalFeed, rentalFeedCaption, rentalInclusions, refreshOpenRide,
    refreshRentalFeed, rentalClassLabels, rentalPrice, renderRentalTariffs, freshRental,
    formatRentalMinPrice, getRentalReviewsCount, getFilteredRentals, getRentalNum
  } = modules.rentalsFeed({
    DATA, state, viewRoot, modalBody, esc, formatMoscowTime, formatPrice, matchesQuery,
    renderLkPanel: (...args) => renderLkPanel(...args), getNewsJson,
    renderModalContent: (...args) => renderModalContent(...args),
    renderActiveView: (...args) => renderActiveView(...args),
    updateRentalListRates: (...args) => updateRentalListRates(...args)
  });

  const {
    renderRentalAvatarHtml, appendInBatches, updateRentalListRates, mountRentalView,
    showBikeTooltip, hideBikeTooltip
  } = modules.rentals({
    DATA, state, viewRoot, bikeTooltip, getInitials, esc, renderEmptyState, ratingLabel,
    renderStars, renderBikePreviewSvg, uiIcon,
    syncYandexLeafletMap: (...args) => syncYandexLeafletMap(...args), getRentalLinks,
    rentalFeedCaption, rentalInclusions, renderRentalTariffs, formatRentalMinPrice,
    getRentalReviewsCount, getFilteredRentals, getRentalNum
  });

  const mapView = modules.maps({
    loadMap, state, viewRoot, esc, formatPrice, ratingLabel, scrollMotion,
    navigateTo: (...args) => navigateTo(...args), getRentalLinks, rentalPrice, formatRentalMinPrice,
    getRentalNum, yandexTiles, renderActiveView: (...args) => renderActiveView(...args)
  });
  const { destroyYandexMap, syncYandexLeafletMap } = mapView;

  const { renderRentalModalHtml, renderReportModalHtml } = modules.dialogsRental({
    DATA, state, esc, partialReviews, renderStars, renderAuthorInline, reviewKey, renderReportBtn,
    renderStarRatingField, getRentalLinks, rentalClassLabels, renderRentalTariffs, freshRental,
    formatRentalMinPrice, getRentalReviewsCount, getRentalNum, renderRentalAvatarHtml
  });

  const { renderSettingsModalHtml } = modules.dialogsSettings({
    AVATAR_RINGS, state, legacyProfile, getCurrentUser, getInitials, esc, iconBell,
    iconSettingsProfile, iconSettingsAppearance, iconSettingsPrivacy, renderProfilePhotoPencil,
    normalizeAvatarPreset, normalizeBannerPreset, renderAvatarInner, renderBannerArtwork,
    renderStudioBannerTiles, renderStudioAvatarTiles, uiIcon, club
  });

  const authDialog = modules.dialogs({
    state, viewRoot, authOpenBtn, profileBtn, modalOverlay, modalShell, modalBody, modalCloseBtn,
    lightboxOverlay, lightboxImg, lightboxCaption, legacyProfile, settingsVersion, getCurrentUser,
    esc, iconEye, enhanceCustomSelects, hideBikeTooltip, renderRentalModalHtml,
    renderReportModalHtml, renderSettingsModalHtml
  });
  const { cancelAuth, openModal, closeModal, renderModalContent, openLightbox, closeLightbox } = authDialog;

  const {
    updateAuthTopbar, requireAuth, resetActiveFilters, renderNotifications, toggleNotifDropdown,
    toggleLkPanel, profileMembershipLabel
  } = modules.account({
    DATA, state, globalSearchInput, notifToggle, notifBadge, notifDropdown, notifList,
    authOpenBtn, profileBtn, topbarAvatar, topbarNick, profileDropdown, saveUserData,
    getCurrentUser, esc, renderAvatarInner, navigateTo: (...args) => navigateTo(...args),
    closeGlobalSearchDropdown: (...args) => closeGlobalSearchDropdown(...args), openModal,
    renderActiveView: (...args) => renderActiveView(...args),
    queueNewsMetrics: (...args) => { if (!adminSession.isLocalOrigin()) return queueNewsMetrics(...args); },
    renderLkPanel: (...args) => renderLkPanel(...args)
  });

  const {
    getLkVisibleKeys, getProfileLikedVisibleKeys, renderBulkBar, syncBulkIndeterminate,
    clearBulkUndo, deleteBulkKeys
  } = modules.accountBulk({
    DATA, state, viewRoot, profileBtn, profileDropdown, bulkUndo, bulkUndoStatus, bulkUndoButton,
    getValidFavorites, saveChange, esc, showToast, requireAuth, renderModalContent,
    renderActiveView: (...args) => renderActiveView(...args),
    renderLkPanel: (...args) => renderLkPanel(...args)
  });

  const { renderLkPanel } = modules.accountLk({
    DATA, ensureCatalog, state, profileDropdown, getValidFavorites, getCurrentUser, esc,
    iconHeart, iconGear, iconSettingsProfile, renderAvatarInner, renderBannerArtwork, uiIcon,
    canViewNewsCoverLog, formatRentalMinPrice, getLkVisibleKeys, renderBulkBar,
    syncBulkIndeterminate, profileMembershipLabel
  });

  const {
    queueNewsMetrics, toggleNewsLike, shareNews, toggleCommentLike, toggleForumLike,
    toggleForumReplyLike, toggleReviewLike, toggleFavorite, jumpToLikedTarget, completeLogin,
    readImageFile
  } = modules.actions({
    DATA, state, clearPrivateView, switchPrefs, viewRoot, globalSearchInput, saveSession,
    saveUserData, saveChange, showToast, navigateTo: (...args) => navigateTo(...args),
    updateAuthTopbar, requireAuth, toggleLkPanel, renderLkPanel, markNewsAsRead, dedicatedNewsAdmin,
    adminSession, clearSiteAdminSession, disconnectSiteAdminBrowser, closeModal, renderModalContent,
    renderActiveView: (...args) => renderActiveView(...args), club, riderRequest
  });

  const { eventRegion, renderEventsView } = modules.events({
    moscowDay, DATA, state, viewRoot, esc, matchesQuery, partialReviews, renderStars, iconHeart,
    renderAuthorInline, reviewKey, renderReportBtn, renderStarRatingField, uiIcon, getEntityImages,
    renderEntityCarousel, club
  });

  const { forumNotice, renderForumView } = modules.forum({
    DATA, FORUM_TAGS, state, getCurrentUser, getUserProfile, esc, matchesQuery, renderEmptyState,
    iconHeart, iconComment, iconRepost, iconEye, renderAvatarInner, renderAuthorInline,
    renderReportBtn, renderMotifSvg, club
  });

  const {
    matchSearchSections, collectGlobalSearchMatches, highlightSearchMatch, renderSearchSectionIcon
  } = modules.searchIndex({
    DATA, catalogStore, esc, matchesQuery, ratingLabel, getEntityImages, getSortedNews,
    formatRentalMinPrice, summarizeShopProduct, shopSummaryLabel
  });

  const {
    closeGlobalSearchDropdown, renderGlobalSearchDropdown, setActiveSearchPreview,
    renderGlobalSearchView
  } = modules.search({
    catalogStore, state, viewRoot, globalSearchInput, globalSearchDropdown, esc, renderEmptyState,
    renderProductPhotoFallback, renderImageSource, matchSearchSections, collectGlobalSearchMatches,
    highlightSearchMatch, renderSearchSectionIcon
  });

  const { fetchPagesNews } = modules.newsFetch({
    getEntityImages, CYRILLIC_RE, isPromoNews, pickHdPublisherCover, feedText, feedUrl,
    getNewsJson, getPublisherJson, isDuplicateOrOverlapNewsText, dedupeNewsTextList,
    truncateNewsPreview, extractNewsHtmlParagraphs, loadMotoGlossary, translateMotoNews
  });

  const newsSource = modules.newsFeed({
    DATA, isNewsDigest, NEWS_PER_PAGE, state, viewRoot, showToast, scrollElementIntoTopView,
    syncFromHash: (...args) => syncFromHash(...args), getEntityImages, createNewsCoverValidator,
    filterNewsCovers, syncExpiredNewsBadges, getSortedNews, normalizeLiveNewsItem,
    publishedNewsFeed, adminSession, publishedNewsCacheKey, canViewNewsCoverLog,
    rememberPendingNewsCoverHistory, saveNewsCoverHistory, isPromoNormalizedNews, pagesNewsSources,
    feedUrl, getNewsJson, upgradeExistingNewsContent, loadMotoGlossary, applyNewsTextOverrides,
    fetchPagesNews, renderActiveView: (...args) => renderActiveView(...args), club
  });
  const { refreshNewsFeed } = newsSource;

  const { renderNewsCoverLog, renderNewsView } = modules.newsView({
    NEWS_PER_PAGE, state, viewRoot, esc, renderEmptyState, iconHeart, iconComment, iconRepost,
    renderAuthorInline, renderReportBtn, getEntityImages, renderEntityCarousel, isNewsItemNew,
    getNewsDateGroupLabel, getSortedNews, dedicatedNewsAdmin, newsSource, adminSession,
    canViewNewsCoverLog, buildNewsExpandedViewModel, club
  });

  const { renderCoverCaption, renderHomeView } = modules.home({
    moscowDay, DATA, catalogStore, state, viewRoot, esc, showToast, uiIcon, getEntityImages,
    renderImageSource, getSortedNews, newsSource, formatRentalMinPrice, eventRegion, forumNotice,
    renderActiveView: (...args) => renderActiveView(...args), club
  });

  const { renderProfileView } = modules.profile({
    DATA, state, getValidFavorites, getUserProfile, esc, renderEmptyState, renderStars, iconComment,
    renderProfilePhotoPencil, renderAvatarInner, renderBannerArtwork, getProfileLikedVisibleKeys,
    renderBulkBar, profileMembershipLabel, uiIcon, club
  });

  const { navigateTo, syncFromHash, syncNavActiveState, renderActiveView } = modules.routing({
    DATA, catalogStore, ensureCatalog, NEWS_PER_PAGE, state, viewRoot, globalSearchInput,
    getStickyHeaderOffset, scrollElementIntoTopView, flashElement, toggleNotifDropdown,
    syncBulkIndeterminate, enhanceCustomSelects, toggleLkPanel, closeGlobalSearchDropdown,
    renderGlobalSearchView, renderHomeView, markNewsAsRead, getSortedNews, renderNewsView,
    getFilteredRentals, appendInBatches, mountRentalView, hideBikeTooltip, closeWishlistPopover,
    defaultVariantIndex, renderShopsView, renderEventsView, renderForumView, renderProfileView,
    openModal, closeModal, destroyYandexMap, syncYandexLeafletMap,
    queueNewsMetrics: (...args) => { if (!adminSession.isLocalOrigin()) return queueNewsMetrics(...args); }, club,
    openNewsCoverHistory: (...args) => { if (!adminSession.isLocalOrigin()) return openNewsCoverHistory(...args); },
    renderNewsCoverLog, adminSession, showToast,
    openUndo: (...args) => openUndo(...args),
    updateAdminBadge: (...args) => updateAdminBadge(...args)
  });

  const { hydrateCachedRacesAndLocals, refreshRacesAndLocals } = modules.calendar({
    DATA, state, viewRoot, globalSearchInput, globalSearchDropdown, renderLkPanel,
    renderGlobalSearchDropdown, feedUrl, getNewsJson, refreshOpenRide, renderActiveView, club
  });

  modules.topbarPanels({
    state, logoutProfile, globalSearchInput, notifToggle, notifList, markAllReadBtn,
    clearAllNotifsBtn, profileBtn, profileDropdown, showToast, navigateTo, requireAuth,
    renderNotifications, toggleNotifDropdown, getLkVisibleKeys, deleteBulkKeys, toggleLkPanel,
    renderLkPanel, openAdminReports, defaultVariantIndex, shopProductHash, openModal, closeModal,
    toggleNewsLike, toggleCommentLike, toggleForumLike, toggleFavorite, jumpToLikedTarget
  });

  const { jumpToSearchSection } = modules.topbar({
    ensureCatalog, state, viewRoot, globalSearchInput, globalSearchDropdown, notifToggle,
    notifDropdown, themeToggleBtn, authOpenBtn, profileBtn, modalOverlay, modalCloseBtn,
    lightboxOverlay, lightboxCloseBtn, mapView, applyTheme, showToast, navigateTo, syncFromHash,
    toggleNotifDropdown, closeAllCustomSelects, toggleLkPanel, closeGlobalSearchDropdown,
    renderGlobalSearchDropdown, getFilteredRentals, hideBikeTooltip, closeWishlistPopover,
    defaultVariantIndex, openModal, closeModal, closeLightbox, syncYandexLeafletMap,
    jumpToLikedTarget
  });

  const { handleShopClick } = modules.interactionShop({
    DATA, catalogStore, SHOP_PAGE_SIZE, state, viewRoot, wishlistPopoverRoot, saveChange,
    showToast, navigateTo, requireAuth, getProductMinInStock, closeWishlistPopover,
    openWishlistPopover, setShopSubcategory, defaultVariantIndex, shopProductHash,
    renderActiveView, toggleReviewLike, club
  });

  const { handleClubClick } = modules.interactionClub({
    DATA, state, viewRoot, saveUserData, showToast, requireAuth, renderActiveView,
    toggleForumLike, toggleForumReplyLike
  });

  modules.interaction({
    state, logoutProfile, viewRoot, mapView, scrollMotion, navigateTo, requireAuth,
    resetActiveFilters, getProfileLikedVisibleKeys, deleteBulkKeys, renderCoverCaption,
    stepEntitySlide, markNewsAsRead,
    loadNewsCoverHistory: (...args) => { if (!adminSession.isLocalOrigin()) return loadNewsCoverHistory(...args); },
    saveNewsCoverHistory: (...args) => { if (!adminSession.isLocalOrigin()) return saveNewsCoverHistory(...args); },
    refreshNewsFeed,
    getFilteredRentals, showBikeTooltip, openModal, openLightbox, renderActiveView, toggleNewsLike,
    shareNews, toggleCommentLike, toggleFavorite, jumpToLikedTarget, jumpToSearchSection,
    handleShopClick, handleClubClick
  });

  modules.forms({
    DATA, state, viewRoot, modalBody, saveChange, getCurrentUser, showToast, requireAuth,
    getProfileLikedVisibleKeys, acceptReview, restoreFilterFocus, showBikeTooltip, hideBikeTooltip,
    getProductMinInStock, openWishlistPopover, renderActiveView, publishEntry
  });

  modules.wishlist({
    DATA, state, wishlistPopoverRoot, saveChange, showToast, requireAuth, closeWishlistPopover,
    renderActiveView, club
  });

  const { handleModalSubmit } = modules.modalSubmit({
    DATA, catalogStore, ensureCatalog, state, logoutPending, finishLogout, modalBody, isValidEmail,
    loadAccounts, saveAccounts, legacyProfile, importDemo, settingsVersion, saveChange,
    getCurrentUser, getInitials, getUserProfile, showToast, navigateTo, syncFromHash,
    updateAuthTopbar, requireAuth, acceptReview, isLinkedOwnerEmail, signInAsLinkedOwner,
    authDialog, closeModal, renderModalContent, renderActiveView, completeLogin, club,
    riderRequest, applyCommunity, publishEntry, showRecovery,
    refreshCommunity: (...args) => refreshCommunity(...args)
  });

  modules.modalEvents({
    catalogStore, ensureCatalog, AVATAR_EMBLEM_PRESETS, BANNER_GFX_PRESETS, state, viewRoot,
    modalBody, normalizePhone, formatRuPhone, isValidEmail, calcPasswordStrength, loadAccounts,
    importDemo, getCurrentUser, getInitials, showToast, iconEye, normalizeAvatarPreset,
    normalizeBannerPreset, renderAvatarPresetVisual, renderAvatarInner, renderBannerArtwork,
    scrollMotion, navigateTo, syncNavActiveState, requireAuth, getFilteredRentals, showBikeTooltip,
    cancelAuth, openModal, closeModal, renderModalContent, openLightbox, renderActiveView,
    toggleFavorite, readImageFile, riderRequest, showRecovery, handleModalSubmit
  });

  modules.galleryEvents({
    DATA, catalogStore, state, viewRoot, getInitials, esc, renderBikePreviewSvg,
    renderProductPhotoFallback, getEntityImages, getImageRequest, hasNewsCoverDimensions,
    createNewsCoverValidator, stepEntitySlide, markNewsAsRead, publishedNewsCacheKey
  });

  const { refreshCommunity, finishTelegram } = modules.community({
    DATA, state, expireRider, logoutPending, finishLogout, logoutProfile, switchPrefs, viewRoot,
    getUserProfile, esc, showToast, syncFromHash, updateAuthTopbar, updateStarPickerVisual,
    closeAllCustomSelects, populateSelectMenu, setActiveSearchPreview, dedicatedNewsAdmin,
    refreshOpenRide, forumNotice, authDialog, renderModalContent, renderActiveView, queueNewsMetrics,
    riderRequest, applyCommunity, showRecovery
  });

  let adminUndoTimer = null;
  let adminUndoHandler = null;
  function openUndo(msg, fn) {
    if (!bulkUndo || !bulkUndoStatus || !bulkUndoButton || typeof fn !== "function") return;
    clearBulkUndo();
    clearTimeout(adminUndoTimer);
    if (adminUndoHandler) bulkUndoButton.removeEventListener("click", adminUndoHandler);
    bulkUndoStatus.textContent = String(msg || "Изменение применено");
    bulkUndo.classList.remove("hidden");
    adminUndoHandler = (ev) => {
      ev.stopPropagation();
      clearTimeout(adminUndoTimer);
      bulkUndoButton.removeEventListener("click", adminUndoHandler);
      adminUndoHandler = null;
      bulkUndo.classList.add("hidden");
      fn();
    };
    bulkUndoButton.addEventListener("click", adminUndoHandler);
    adminUndoTimer = setTimeout(() => {
      if (adminUndoHandler) {
        bulkUndoButton.removeEventListener("click", adminUndoHandler);
        adminUndoHandler = null;
      }
      bulkUndo.classList.add("hidden");
    }, 8000);
  }

  function updateAdminBadge(count) {
    const n = Number.isFinite(Number(count))
      ? Math.max(0, Math.floor(Number(count)))
      : Number(window.EnduroAdminStore?.getOpenReportsCount?.() ?? state.adminOpenReportsCount ?? 0);
    state.adminOpenReportsCount = n;
    const badge = document.getElementById("adminNavBadge");
    if (badge) {
      badge.textContent = String(n);
      badge.classList.toggle("hidden", n <= 0);
    }
    const lkBadge = document.getElementById("lkAdminReportsBadge");
    if (lkBadge) lkBadge.textContent = String(n);
  }

  window.EnduroAppBridge = {
    getData: () => DATA,
    getState: () => state,
    refresh: () => {
      window.EnduroAdminStore?.applyToData?.(DATA, state);
      updateAuthTopbar();
      if (state.lkOpen) renderLkPanel();
      renderActiveView();
      updateAdminBadge();
    },
    navigate: (hash) => navigateTo(hash),
    toast: (msg, type) => showToast(msg, type),
    openUndo,
    updateAdminBadge,
    openProfileSettings: () => openModal("settings"),
    openCoverLog: () => { if (!adminSession.isLocalOrigin()) openNewsCoverHistory(); },
    renderCoverLogHtml: () => renderNewsCoverLog(),
    request: adminSession.ownerApi
  };

  const siteEditorBtn = document.getElementById("siteEditor");
  if (siteEditorBtn) {
    siteEditorBtn.hidden = false;
    siteEditorBtn.onclick = async () => {
      if (siteEditorBtn.disabled) return;
      siteEditorBtn.disabled = true;
      siteEditorBtn.setAttribute("aria-busy", "true");
      try {
        ensureCatalog();
        await catalogStore.catalogLoading;
        window.EnduroEditor?.open?.({
          data: DATA,
          state,
          request: adminSession.ownerApi,
          refresh: renderActiveView,
          showToast,
          navigateTo
        });
      } finally {
        siteEditorBtn.disabled = false;
        siteEditorBtn.removeAttribute("aria-busy");
      }
    };
  }
  EnduroForum.install({ root: viewRoot, request: riderRequest, update: refreshCommunity, state, data: DATA });
  const backTop = document.getElementById("backTop");
  const updateTop = () => { backTop.hidden = window.scrollY < Math.min(500, window.innerHeight * 0.7); };
  window.addEventListener("scroll", updateTop, { passive: true });
  window.addEventListener("resize", updateTop);
  backTop.addEventListener("click", () => {
    document.querySelector(".brand").focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: scrollMotion() });
  });
  updateTop();

  // Boot
  if (state.profileCleanupFailed) showToast("Не удалось очистить старые данные профиля в браузере.");
  hydrateRentalFeed();
  hydrateCachedRacesAndLocals();
  window.EnduroAdminStore?.applyToData?.(DATA, state);
  sanitizeUserData();
  applyTheme(state.theme);
  updateAuthTopbar();
  adminSession.syncOwnerUi();
  updateAdminBadge();
  if (!window.location.hash) window.history.replaceState(null, "", "#/home");
  syncFromHash();

  (dedicatedNewsAdmin ? Promise.resolve(false) : connectAdminBrowser().catch(() => false)).then(async (redirecting) => {
    if (redirecting) return;
    await restoreSiteAdminSession();
    if (!adminSession.isLocalOrigin()) openNewsCoverHistory();
    void refreshCommunity(true);
    return refreshNewsFeed(false);
  });
  refreshRentalFeed();
  refreshRacesAndLocals();
  setInterval(() => { if (!document.hidden && (state.session || state.activeTab === "forum" || state.activeTab === "profile" || logoutPending())) void refreshCommunity(); }, 60000);
  setInterval(() => {
    if(document.hidden)return;
    syncExpiredNewsBadges();
    refreshNewsFeed(false);
  }, 45000);
  setInterval(() => { if (!adminSession.isLocalOrigin()) queueNewsMetrics(true); }, 45000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && newsSource.initialPublishedNewsPending) void refreshNewsFeed(false);
    if (!document.hidden && (state.session || state.activeTab === "forum" || state.activeTab === "profile" || logoutPending())) void refreshCommunity();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncExpiredNewsBadges();
    }
  });
  window.addEventListener("storage", (e) => {
    if (e.key === prefKey() && e.newValue && e.newValue !== JSON.stringify(state.prefBase)) {
      loadUserData();
      if (state.lkOpen) renderLkPanel();
      if (!viewRoot.contains(document.activeElement) && !viewRoot.querySelector("textarea,.ep-ride[data-edited]")) renderActiveView();
    }
    if (e.key === READ_NEWS_STORAGE_KEY + (state.session?.nick ? ":" + state.session.nick : "")) {
      state.readNewsMap = loadReadNews();
      syncExpiredNewsBadges();
    }
  });
  setInterval(() => {
    if (document.visibilityState === "visible") {
      refreshRentalFeed();
      refreshRacesAndLocals();
    }
  }, 10 * 60 * 1000);
});
