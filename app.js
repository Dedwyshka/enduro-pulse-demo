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
  const yandexTiles = "https://core-renderer-tiles.maps.yandex.net/tiles?l=map&x={x}&y={y}&z={z}&scale=1&lang=ru_RU";
  const deps = { DATA, yandexTiles };
  const lazy = (name) => (...args) => deps[name](...args);
  const localOnly = (name) => (...args) => {
    if (!deps.adminSession.isLocalOrigin()) return deps[name](...args);
  };
  const mount = (api) => Object.assign(deps, api);

  mount(modules.icons());
  mount(modules.format());
  mount(modules.api());
  mount(modules.newsText());
  mount(modules.newsTranslate(deps));
  DATA.news = DATA.news.filter((item) => !deps.isNewsDigest(item));

  mount(modules.state(deps));
  mount(modules.dom());
  mount(modules.storage({ ...deps, showToast: lazy("showToast") }));
  mount(modules.ui({ ...deps, renderAvatarInner: lazy("renderAvatarInner") }));

  deps.adminSession = modules.admin({
    ...deps,
    clearPrivateView: lazy("clearPrivateView"),
    ownerLogoutPending: lazy("ownerLogoutPending"),
    switchPrefs: lazy("switchPrefs"),
    navigateTo: lazy("navigateTo"),
    syncFromHash: lazy("syncFromHash"),
    updateAuthTopbar: lazy("updateAuthTopbar"),
    refreshNewsFeed: lazy("refreshNewsFeed"),
    renderModalContent: lazy("renderModalContent"),
    renderActiveView: lazy("renderActiveView"),
    completeLogin: lazy("completeLogin"),
    openNewsCoverHistory: lazy("openNewsCoverHistory"),
    updateAdminBadge: lazy("updateAdminBadge")
  });
  mount(deps.adminSession);

  mount(modules.adminHistory({ ...deps, renderNewsCoverLog: lazy("renderNewsCoverLog") }));

  const club = window.createRiderClub({
    ...deps,
    renderNotifications: lazy("renderNotifications"),
    renderActiveView: lazy("renderActiveView"),
    requireAuth: lazy("requireAuth"),
    navigateTo: lazy("navigateTo"),
    access: () => deps.adminSession.newsAdminToken,
    endpoint: new URL("/api/riders/", deps.NEWS_ADMIN_SESSION_URL).href
  });
  Object.assign(deps, {
    club,
    riderRequest: club.request,
    applyCommunity: club.apply,
    publishEntry: club.publish,
    showRecovery: club.recovery
  });

  deps.catalogStore = modules.catalog({
    ...deps,
    syncFromHash: lazy("syncFromHash"),
    renderLkPanel: lazy("renderLkPanel"),
    renderGlobalSearchDropdown: lazy("renderGlobalSearchDropdown"),
    renderActiveView: lazy("renderActiveView")
  });
  mount(deps.catalogStore);

  mount(modules.artProfile(deps));
  mount(modules.art(deps));
  mount(modules.controlsCombobox(deps));
  mount(modules.controls(deps));
  mount(modules.media(deps));
  mount(modules.newsRead(deps));

  mount(modules.session({
    ...deps,
    navigateTo: lazy("navigateTo"),
    updateAuthTopbar: lazy("updateAuthTopbar"),
    toggleNotifDropdown: lazy("toggleNotifDropdown"),
    clearBulkUndo: lazy("clearBulkUndo"),
    toggleLkPanel: lazy("toggleLkPanel"),
    closeWishlistPopover: lazy("closeWishlistPopover"),
    closeModal: lazy("closeModal"),
    renderActiveView: lazy("renderActiveView")
  }));

  deps.cleanStoredProfiles();
  deps.state.session = deps.loadSession();
  if (deps.state.session?.serverOwner) deps.adminSession.ensureOwnerSession();
  deps.loadUserData();
  deps.state.readNewsMap = deps.loadReadNews();

  mount(modules.shopWishlist(deps));
  mount(modules.shopDetail(deps));
  mount(modules.shop({ ...deps, renderActiveView: lazy("renderActiveView") }));

  mount(modules.rentalsFeed({
    ...deps,
    renderLkPanel: lazy("renderLkPanel"),
    renderModalContent: lazy("renderModalContent"),
    renderActiveView: lazy("renderActiveView"),
    updateRentalListRates: lazy("updateRentalListRates")
  }));
  mount(modules.rentals({ ...deps, syncYandexLeafletMap: lazy("syncYandexLeafletMap") }));

  deps.mapView = modules.maps({
    ...deps,
    navigateTo: lazy("navigateTo"),
    renderActiveView: lazy("renderActiveView")
  });
  mount(deps.mapView);

  mount(modules.dialogsRental(deps));
  mount(modules.dialogsSettings(deps));
  deps.authDialog = modules.dialogs(deps);
  mount(deps.authDialog);

  mount(modules.account({
    ...deps,
    navigateTo: lazy("navigateTo"),
    closeGlobalSearchDropdown: lazy("closeGlobalSearchDropdown"),
    renderActiveView: lazy("renderActiveView"),
    queueNewsMetrics: localOnly("queueNewsMetrics"),
    renderLkPanel: lazy("renderLkPanel")
  }));
  mount(modules.accountBulk({
    ...deps,
    renderActiveView: lazy("renderActiveView"),
    renderLkPanel: lazy("renderLkPanel")
  }));
  mount(modules.accountLk(deps));

  mount(modules.actions({
    ...deps,
    navigateTo: lazy("navigateTo"),
    renderActiveView: lazy("renderActiveView")
  }));
  mount(modules.events(deps));
  mount(modules.forumMedia(deps));
  mount(modules.forum(deps));
  mount(modules.searchIndex(deps));
  mount(modules.search(deps));
  mount(modules.newsFetch(deps));

  deps.newsSource = modules.newsFeed({
    ...deps,
    syncFromHash: lazy("syncFromHash"),
    renderActiveView: lazy("renderActiveView")
  });
  mount(deps.newsSource);

  mount(modules.newsView(deps));
  mount(modules.home({ ...deps, renderActiveView: lazy("renderActiveView") }));
  mount(modules.profile(deps));

  mount(modules.routing({
    ...deps,
    queueNewsMetrics: localOnly("queueNewsMetrics"),
    openNewsCoverHistory: localOnly("openNewsCoverHistory"),
    openUndo: lazy("openUndo"),
    updateAdminBadge: lazy("updateAdminBadge")
  }));

  mount(modules.calendar(deps));
  modules.topbarPanels(deps);
  mount(modules.topbar(deps));
  mount(modules.interactionShop(deps));
  mount(modules.interactionClub(deps));
  modules.interaction({
    ...deps,
    loadNewsCoverHistory: localOnly("loadNewsCoverHistory"),
    saveNewsCoverHistory: localOnly("saveNewsCoverHistory")
  });
  modules.forms(deps);
  modules.wishlist(deps);
  mount(modules.modalSubmit({ ...deps, refreshCommunity: lazy("refreshCommunity") }));
  modules.modalEvents(deps);
  modules.galleryEvents(deps);
  mount(modules.community(deps));
  mount(modules.bridge(deps));

  const { syncExpiredNewsBadges, refreshNewsFeed } = deps;
  deps.boot();
  setInterval(() => {
    if(document.hidden)return;
    syncExpiredNewsBadges();
    refreshNewsFeed(false);
  }, 45000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncExpiredNewsBadges();
    }
  });
});
