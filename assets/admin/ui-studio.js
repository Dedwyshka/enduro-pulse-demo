"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiStudio = function createUiStudio({ shared, actions, moderationView, studioLists, studioSections, studioEvents, newsQueue }) {
    const { ADMIN_SECTIONS, rt, uiState, getStore, esc, getActiveData, getActiveState, getActiveNick } = shared;
    const { countOpenReports, updateOwnerBarCounts } = actions;
    const { renderModerationQueueHtml } = moderationView;
    const { renderNewsSection, renderEventsSection, renderRentalsSection, renderShopsSection, renderForumSection } = studioLists;
    const { renderOverviewSection, renderCommentsSection, renderSettingsSection } = studioSections;
    const { bindStudioEvents } = studioEvents;

    function rerenderStudio() {
      if (!rt.studioCtx || !rt.studioCtx.container) return;
      renderAdminPage(rt.studioCtx);
    }

    function renderAdminPage(params = {}) {
      const store = getStore();
      const {
        container,
        section = "overview",
        itemId = "",
        DATA = getActiveData(),
        state = getActiveState(),
        onDataChange = () => {},
        navigateTo,
        showToast,
        openCoverLog,
        renderCoverLogHtml,
        openProfileSettings,
        request
      } = params;

      if (!container) return;
      const validSection = ADMIN_SECTIONS.some((s) => s.id === section) ? section : "overview";
      const sectionChanged = uiState.section !== validSection;
      uiState.section = validSection;
      if (validSection === "news" && newsQueue?.syncDeepLinkFromHash) {
        newsQueue.syncDeepLinkFromHash(typeof window !== "undefined" ? window.location?.hash : "");
      }

      const kindMap = { news: "news", events: "events", rentals: "rentals", shops: "products", forum: "forumPosts" };
      const routeItemKey = itemId ? `${validSection}:${itemId}` : "";
      if (itemId && routeItemKey !== uiState.lastRouteItemKey) {
        uiState.lastRouteItemKey = routeItemKey;
        if (validSection === "forum") {
          const isChannel = (itemId === "new" && uiState.forumSubTab === "channels")
            || store.getAllItems("channels", DATA).some((c) => c.id === itemId);
          uiState.forumSubTab = isChannel ? "channels" : "posts";
          uiState.editing = { kind: isChannel ? "channels" : "forumPosts", id: itemId === "new" ? null : itemId };
        } else if (kindMap[validSection]) {
          if (validSection === "news") uiState.newsSubTab = "all";
          uiState.editing = { kind: kindMap[validSection], id: itemId === "new" ? null : itemId };
        }
      } else if (!itemId) {
        uiState.lastRouteItemKey = "";
        if (sectionChanged && uiState.editing) {
          const allowedKinds = validSection === "forum" ? ["forumPosts", "channels"] : (kindMap[validSection] ? [kindMap[validSection]] : []);
          if (!allowedKinds.includes(uiState.editing.kind) || uiState.editing.id !== null) {
            uiState.editing = null;
          }
        }
      }

      rt.studioCtx = {
        container,
        section: validSection,
        itemId: "",
        DATA,
        state,
        onDataChange,
        navigateTo: navigateTo || rt.ownerCtx?.navigateTo,
        showToast: showToast || rt.ownerCtx?.showToast,
        openCoverLog,
        renderCoverLogHtml,
        openProfileSettings,
        request: request || rt.ownerCtx?.request
      };

      store.applyToData(DATA, state);
      if (typeof openCoverLog === "function" && validSection === "overview") {
        try { openCoverLog(); } catch {}
      }

      const openReportsCount = countOpenReports(DATA);
      const pendingNewsCount = Number(uiState.newsQueue?.counts?.pending) || 0;
      const navCounts = {
        reports: openReportsCount,
        news: pendingNewsCount > 0 ? pendingNewsCount : store.getAllItems("news", DATA).length,
        events: store.getAllItems("events", DATA).length,
        rentals: store.getAllItems("rentals", DATA).length,
        products: store.getAllItems("products", DATA).length,
        forum: store.getAllItems("forumPosts", DATA).length + store.getAllItems("channels", DATA).length,
        comments: store.getAllCommentsAndReviews(DATA).length
      };

      let mainHtml = "";
      if (validSection === "overview") mainHtml = renderOverviewSection(rt.studioCtx);
      else if (validSection === "reports") {
        mainHtml = `
          <div class="ep-adm-head">
            <div class="ep-adm-head-copy">
              <h1 class="ep-adm-title">Модерация и жалобы</h1>
              <p class="ep-adm-sub">Человекочитаемая очередь обращений, заметки модератора и действия в 1 клик.</p>
            </div>
          </div>
          ${renderModerationQueueHtml(DATA)}`;
      } else if (validSection === "news") mainHtml = renderNewsSection(rt.studioCtx);
      else if (validSection === "events") mainHtml = renderEventsSection(rt.studioCtx);
      else if (validSection === "rentals") mainHtml = renderRentalsSection(rt.studioCtx);
      else if (validSection === "shops") mainHtml = renderShopsSection(rt.studioCtx);
      else if (validSection === "forum") mainHtml = renderForumSection(rt.studioCtx);
      else if (validSection === "comments") mainHtml = renderCommentsSection(rt.studioCtx);
      else if (validSection === "settings") mainHtml = renderSettingsSection(rt.studioCtx);

      if (container.classList && !container.classList.contains("ep-adm-root")) {
        container.classList.add("ep-adm-root");
      }
      container.innerHTML = `
        <div class="ep-adm-shell">
          <aside class="ep-adm-sidebar" aria-label="Разделы панели управления">
            <div class="ep-adm-sidebar-head">
              <span class="ep-adm-kicker">Панель администратора</span>
              <strong class="ep-adm-sidebar-title">${esc(getActiveNick(rt.studioCtx))}</strong>
            </div>
            <nav class="ep-adm-nav">
              ${ADMIN_SECTIONS.map((s) => {
                const count = s.badge ? navCounts[s.badge] : null;
                const isAlert = (s.id === "reports" && count > 0) || (s.id === "news" && pendingNewsCount > 0);
                return `
                  <button type="button" class="ep-adm-nav-btn${validSection === s.id ? " is-active" : ""}" data-studio-nav="${esc(s.id)}" ${validSection === s.id ? 'aria-current="page"' : ""}>
                    <span class="ep-adm-nav-btn-label">${esc(s.label)}</span>
                    ${count !== null ? `<span class="ep-adm-nav-count${isAlert ? " is-alert" : ""}">${count}</span>` : ""}
                  </button>`;
              }).join("")}
            </nav>
          </aside>
          <section class="ep-adm-main">${mainHtml}</section>
        </div>`;

      // После замены разметки сдвигаем только горизонтальное меню, сохраняя прокрутку страницы.
      const current = container.querySelector?.('[data-studio-nav][aria-current="page"]');
      const nav = current?.parentElement;
      if (nav && nav.scrollWidth > nav.clientWidth) {
        const bounds = nav.getBoundingClientRect();
        const tab = current.getBoundingClientRect();
        if (tab.right > bounds.right || tab.left < bounds.left) {
          nav.scrollLeft += tab.left - bounds.left + (tab.width - nav.clientWidth) / 2;
        }
      }
      bindStudioEvents(container, rt.studioCtx);
      updateOwnerBarCounts();
      if (validSection === "reports" && !rt.reportsState.loaded && !rt.reportsState.pending && rt.studioCtx.request) {
        void actions.refreshReports({ ...rt.studioCtx, data: DATA, refresh: onDataChange });
      }
      if (validSection === "news" && newsQueue) {
        const q = newsQueue.getQueueState();
        if (uiState.newsSubTab === "queue" && !q.loaded && !q.loading) {
          void newsQueue.loadQueue(rt.studioCtx, { rerender: rerenderStudio, skipStartRerender: true });
        } else if (uiState.newsSubTab !== "queue") {
          newsQueue.maybePrefetchCounts(rt.studioCtx, rerenderStudio);
        }
      }
    }

    return {
      rerenderStudio,
      renderAdminPage
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
