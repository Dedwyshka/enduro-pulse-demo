"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiDrawer = function createUiDrawer({ shared, actions, moderationView, moderation, drawerEditor }) {
    const { schema, rt, getStore, esc, getActiveNick, navigateHash } = shared;
    const { countOpenReports, updateOwnerBarCounts, refreshReports, renderChangeLogHtml } = actions;
    const { renderModerationQueueHtml } = moderationView;
    const { bindModerationQueue } = moderation;
    const { createDrawerEditorRenderer } = drawerEditor;

    function open(opts = {}) {
      const { data, state, request, refresh, showToast, navigateTo, tab = "editor", kind, target, field } = opts;
      const resolvedKind = kind || "rentals";
      const resolvedTarget = target || "";
      const ctx = {
        data: data || rt.ownerCtx?.data || rt.studioCtx?.DATA || {},
        state: state || rt.ownerCtx?.state || rt.studioCtx?.state || {},
        request: request || rt.ownerCtx?.request || rt.studioCtx?.request,
        refresh: refresh || rt.ownerCtx?.refresh || rt.studioCtx?.onDataChange || (() => {}),
        showToast: showToast || rt.ownerCtx?.showToast || rt.studioCtx?.showToast || (() => {}),
        navigateTo: navigateTo || rt.ownerCtx?.navigateTo || rt.studioCtx?.navigateTo
      };

      if (rt.drawerApi) {
        if (kind !== undefined || target !== undefined) {
          rt.drawerApi.selectEntity(resolvedKind, resolvedTarget, { silent: true });
        }
        rt.drawerApi.switchTab(tab, field);
        return;
      }

      const store = getStore();
      const prevFocused = typeof document !== "undefined" ? document.activeElement : null;
      const drawerState = {
        activeTab: tab === "reports" ? "reports" : "editor",
        selectedKind: Object.hasOwn(schema, resolvedKind) && resolvedKind !== "users" ? resolvedKind : "rentals",
        selectedTarget: resolvedTarget,
        isCreatingNew: false,
        pickerQuery: "",
        serverHistory: []
      };

      const backdrop = document.createElement("div");
      backdrop.className = "ep-admin-backdrop";

      const drawer = document.createElement("aside");
      drawer.className = "ep-admin-drawer ep-adm-drawer-wide edit-catalog";
      drawer.setAttribute("open", "");
      drawer.setAttribute("role", "dialog");
      drawer.setAttribute("aria-label", "Быстрый редактор и модерация");
      drawer.innerHTML = `
        <div class="ep-admin-drawer-head">
          <div>
            <h2>Быстрый редактор</h2>
            <div class="ep-adm-drawer-head-meta">Администратор · ${esc(getActiveNick(ctx))}</div>
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            <button class="btn btn-sm" type="button" data-open-full-studio>Полная админка →</button>
            <button class="btn btn-sm" type="button" data-close aria-label="Закрыть панель">✕</button>
          </div>
        </div>
        <div class="ep-admin-drawer-tabs" role="tablist">
          <button class="ep-admin-tab" type="button" role="tab" data-drawer-tab="reports">Жалобы <span data-drawer-reports-count>(${countOpenReports(ctx.data)})</span></button>
          <button class="ep-admin-tab" type="button" role="tab" data-drawer-tab="editor">Редактор и журнал</button>
        </div>
        <div class="ep-admin-drawer-body">
          <section class="ep-admin-panel" data-drawer-panel="reports" hidden></section>
          <section class="ep-admin-panel" data-drawer-panel="editor" hidden></section>
        </div>
        <div class="ep-admin-drawer-footer" data-drawer-footer hidden></div>`;

      const reportsPanel = drawer.querySelector('[data-drawer-panel="reports"]');
      const editorPanel = drawer.querySelector('[data-drawer-panel="editor"]');
      const drawerFooter = drawer.querySelector("[data-drawer-footer]");

      function close() {
        document.removeEventListener("keydown", onKeyDown);
        if (typeof window !== "undefined") window.removeEventListener?.("hashchange", onHashChange);
        backdrop.remove();
        drawer.remove();
        rt.drawerApi = null;
        if (prevFocused && prevFocused.isConnected) prevFocused.focus?.({ preventScroll: true });
      }
      function onKeyDown(e) { if (e.key === "Escape") close(); }
      function onHashChange() { close(); }

      function renderReportsPanel() {
        updateOwnerBarCounts();
        reportsPanel.innerHTML = renderModerationQueueHtml(ctx.data, { compact: true });
        bindModerationQueue(reportsPanel, ctx, renderReportsPanel);
      }

      async function refreshHistory() {
        if (!ctx.request) return;
        try {
          const res = await ctx.request("editor", { mode: "history" }, true);
          if (Array.isArray(res?.history)) {
            drawerState.serverHistory = res.history;
            const box = editorPanel.querySelector("[data-history]");
            if (box) box.innerHTML = renderChangeLogHtml(ctx.data, drawerState.serverHistory);
          }
        } catch {
          // Offline fallback uses local changeLog
        }
      }

      const renderEditorPanel = createDrawerEditorRenderer({
        ctx,
        editorPanel,
        drawerFooter,
        drawerState,
        close,
        refreshHistory
      });

      function switchTab(nextTab, focusField) {
        drawerState.activeTab = nextTab === "reports" ? "reports" : "editor";
        drawer.querySelectorAll("[data-drawer-tab]").forEach((btn) => {
          const on = btn.dataset.drawerTab === drawerState.activeTab;
          btn.classList.toggle("is-active", on);
          btn.setAttribute("aria-selected", String(on));
        });
        reportsPanel.hidden = drawerState.activeTab !== "reports";
        editorPanel.hidden = drawerState.activeTab !== "editor";
        if (drawerFooter) drawerFooter.hidden = drawerState.activeTab !== "editor";
        if (drawerState.activeTab === "reports") {
          renderReportsPanel();
          void refreshReports(ctx);
        } else {
          renderEditorPanel();
          if (focusField) {
            const inp = editorPanel.querySelector(`[name="${focusField}"]`);
            inp?.focus?.();
          }
          void refreshHistory();
        }
      }

      function selectEntity(nextKind, nextTarget, { silent = false } = {}) {
        if (nextKind && Object.hasOwn(schema, nextKind) && nextKind !== "users") {
          drawerState.selectedKind = nextKind;
        }
        drawerState.selectedTarget = nextTarget || "";
        drawerState.isCreatingNew = false;
        drawerState.pickerQuery = "";
        if (!silent && drawerState.activeTab === "editor") renderEditorPanel();
      }

      drawer.querySelectorAll("[data-drawer-tab]").forEach((btn) => {
        btn.onclick = () => switchTab(btn.dataset.drawerTab);
      });
      drawer.querySelector("[data-close]").onclick = close;
      drawer.querySelector("[data-open-full-studio]").onclick = () => {
        const targetSec = drawerState.activeTab === "reports" ? "reports" : (store.KIND_META[drawerState.selectedKind]?.adminSection || "overview");
        close();
        navigateHash(`#/admin/${targetSec}`, ctx);
      };
      backdrop.onclick = close;
      document.addEventListener("keydown", onKeyDown);
      if (typeof window !== "undefined") window.addEventListener?.("hashchange", onHashChange);
      document.body.append(backdrop, drawer);

      rt.drawerApi = { close, switchTab, selectEntity, renderReports: renderReportsPanel, refreshHistory };
      switchTab(drawerState.activeTab, field);
    }

    return { open };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
