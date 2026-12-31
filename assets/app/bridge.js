"use strict";
globalThis.EnduroModules.bridge = function installBridge({
  DATA, state, viewRoot, catalogStore, ensureCatalog, adminSession, newsSource,
  bulkUndo, bulkUndoStatus, bulkUndoButton, clearBulkUndo, prefKey, READ_NEWS_STORAGE_KEY,
  loadUserData, sanitizeUserData, applyTheme, updateAuthTopbar, renderLkPanel, renderActiveView,
  navigateTo, syncFromHash, showToast, openModal, openNewsCoverHistory, renderNewsCoverLog,
  scrollMotion, riderRequest, refreshCommunity, refreshNewsFeed, hydrateRentalFeed,
  hydrateCachedRacesAndLocals, refreshRentalFeed, refreshRacesAndLocals, syncExpiredNewsBadges,
  queueNewsMetrics, loadReadNews, logoutPending, dedicatedNewsAdmin, connectAdminBrowser,
  restoreSiteAdminSession, club
}) {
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
    openCoverLog: () => { openNewsCoverHistory(); },
    renderCoverLogHtml: () => renderNewsCoverLog(),
    pruneClubEntry: (id) => { if (id) club?.removeHidden?.([id]); },
    request: adminSession.ownerApi
  };

  const siteEditorBtn = document.getElementById("siteEditor");
  if (siteEditorBtn) {
    siteEditorBtn.hidden = !state.session?.serverOwner;
    siteEditorBtn.onclick = async () => {
      if (!state.session?.serverOwner || siteEditorBtn.disabled) return;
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

  if (typeof EnduroForum !== "undefined" && EnduroForum?.install) {
    EnduroForum.install({
      root: viewRoot,
      request: riderRequest,
      update: refreshCommunity,
      refresh: renderActiveView,
      showToast,
      openUndo,
      state,
      data: DATA,
      club
    });
  }

  const backTop = document.getElementById("backTop");
  if (backTop) {
    const updateTop = () => { backTop.hidden = window.scrollY < Math.min(500, window.innerHeight * 0.7); };
    window.addEventListener("scroll", updateTop, { passive: true });
    window.addEventListener("resize", updateTop);
    backTop.addEventListener("click", () => {
      document.querySelector(".brand")?.focus?.({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: scrollMotion() });
    });
    updateTop();
  }

  function registerServiceWorker() {
    try {
      if (typeof navigator === "undefined" || !navigator?.serviceWorker?.register) return;
      if (typeof location === "undefined") return;
      const host = String(location.hostname || "").toLowerCase();
      const allowed = location.protocol === "https:" || host === "localhost" || host === "127.0.0.1";
      if (!allowed) return;
      const run = () => {
        navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
      };
      if (typeof document !== "undefined" && document.readyState === "complete") run();
      else window.addEventListener?.("load", run, { once: true });
    } catch {}
  }

  function installNetworkStatus() {
    try {
      window.addEventListener?.("offline", () => {
        showToast("Нет связи — показаны сохранённые данные");
      });
      window.addEventListener?.("online", () => {
        showToast("Связь восстановлена");
      });
    } catch {}
  }

  function boot() {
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
    registerServiceWorker();
    installNetworkStatus();

    (dedicatedNewsAdmin ? Promise.resolve(false) : connectAdminBrowser().catch(() => false))
      .then(async (redirecting) => {
        if (redirecting) return;
        try {
          await restoreSiteAdminSession();
          if (adminSession.deviceVerified?.()) {
            if (state.activeTab === "profile") renderActiveView();
            if (state.activeTab === "admin") void window.EnduroEditor?.refreshReports?.();
          }
        } catch {}
        if (state.session?.serverOwner) openNewsCoverHistory();
        void refreshCommunity(true);
        return refreshNewsFeed(false);
      })
      .catch(() => {});

    refreshRentalFeed();
    refreshRacesAndLocals();

    setInterval(() => {
      if (!document.hidden && (state.session || state.activeTab === "forum" || state.activeTab === "profile" || logoutPending())) {
        void refreshCommunity();
      }
    }, 60000);
    setInterval(() => {
      if (!adminSession.isLocalOrigin()) queueNewsMetrics(true);
    }, 45000);
    setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshRentalFeed();
        refreshRacesAndLocals();
      }
    }, 10 * 60 * 1000);

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void refreshRentalFeed(true);
      if (!document.hidden && newsSource.initialPublishedNewsPending) void refreshNewsFeed(false);
      if (!document.hidden && (state.session || state.activeTab === "forum" || state.activeTab === "profile" || logoutPending())) {
        void refreshCommunity();
      }
    });

    window.addEventListener("storage", (e) => {
      if (e.key === prefKey() && e.newValue && e.newValue !== JSON.stringify(state.prefBase)) {
        loadUserData();
        if (state.lkOpen) renderLkPanel();
        if (!viewRoot.contains(document.activeElement) && !viewRoot.querySelector("textarea,.ep-ride[data-edited]")) {
          renderActiveView();
        }
      }
      if (e.key === READ_NEWS_STORAGE_KEY + (state.session?.nick ? ":" + state.session.nick : "")) {
        state.readNewsMap = loadReadNews();
        syncExpiredNewsBadges();
      }
    });
  }

  return { openUndo, updateAdminBadge, boot };
};
