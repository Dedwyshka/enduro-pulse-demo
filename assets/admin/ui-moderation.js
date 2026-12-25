"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiModeration = function createUiModeration({ shared, actions, hooks }) {
    const {
      REPORT_PRESETS, rt, uiState, getStore, getActiveData, getActiveState,
      getActiveNick, notify, showUndoBar, navigateHash, pruneHiddenEntry
    } = shared;
    const {
      getFormattedReports, rebuildReportIndex, updateOwnerBarCounts,
      refreshReports, banUser
    } = actions;

    async function executeHideAndMaybeBan(ctx, { reportId, entryId, author, reason, ban, title, target }) {
      const store = getStore();
      const data = getActiveData(ctx?.data);
      const cleanReason = String(reason || "").trim() || REPORT_PRESETS[0];
      let serverOk = false;
      if (ctx?.request && reportId && !String(reportId).startsWith("local-")) {
        try {
          const payload = { target: reportId, decision: "hide", reason: cleanReason };
          const resolved = await ctx.request("resolve", payload, true);
          serverOk = Boolean(resolved?.ok);
        } catch {
          serverOk = false;
        }
      } else if (ctx?.request && !reportId && entryId) {
        try {
          const resolved = await ctx.request("resolve", { entryId, decision: "hideDirect", reason: cleanReason }, true);
          serverOk = Boolean(resolved?.ok);
        } catch {
          serverOk = false;
        }
      }

      if (reportId) {
        store.updateReportState(
          reportId,
          { status: "resolved", hiddenBy: reportId },
          { decision: "hide", reason: cleanReason, moderator: getActiveNick(ctx), entryId, title, target }
        );
      } else if (entryId) {
        store.updateReportState(
          `direct-${entryId}`,
          { status: "resolved", hiddenBy: `direct:${entryId}` },
          { decision: "hideDirect", reason: cleanReason, moderator: getActiveNick(ctx), entryId, title, target }
        );
      }
      if (entryId) pruneHiddenEntry(data, entryId);
      store.applyToData(data, getActiveState(ctx?.state));
      if (ban && author) await banUser(ctx, author);
      notify(ban && author ? `Контент скрыт, ${author} заблокирован` : "Контент скрыт", ctx);
      rebuildReportIndex(data);
      updateOwnerBarCounts();
      ctx?.refresh?.();
      if (serverOk) await refreshReports(ctx);
      else {
        rt.drawerApi?.renderReports?.();
        if (rt.studioCtx) hooks.rerenderStudio?.();
        if (rt.ownerCtx) hooks.decorateCards?.();
      }
      return true;
    }

    async function performModerationAction(ctx, report, action, reasonText = "") {
      const store = getStore();
      const data = getActiveData(ctx?.data);
      const nick = getActiveNick(ctx);
      const reportId = report.id;
      const isServerReport = report.source === "server" && !String(reportId).startsWith("local-");

      if (action === "progress") {
        store.updateReportState(reportId, { status: "progress" }, {
          decision: "progress", reason: reasonText || "Взято в работу модератором", moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        notify("Жалоба взята в работу", ctx);
      } else if (action === "hide") {
        return executeHideAndMaybeBan(ctx, {
          reportId, entryId: report.entryId, reason: reasonText || REPORT_PRESETS[0],
          ban: false, title: report.title, target: report.raw?.target
        });
      } else if (action === "hide-ban") {
        return executeHideAndMaybeBan(ctx, {
          reportId, entryId: report.entryId, author: report.author,
          reason: reasonText || REPORT_PRESETS[0], ban: true, title: report.title, target: report.raw?.target
        });
      } else if (action === "restore") {
        const cleanReason = reasonText || "Материал восстановлен модератором";
        if (isServerReport && ctx?.request) {
          try { await ctx.request("resolve", { target: reportId, decision: "restore", reason: cleanReason }, true); } catch {}
        }
        store.updateReportState(reportId, { status: "progress", hiddenBy: null, deleted: false }, {
          decision: "restore", reason: cleanReason, moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        store.applyToData(data, getActiveState(ctx?.state));
        notify("Материал восстановлен", ctx);
      } else if (action === "delete") {
        const cleanReason = reasonText || "Контент удалён модератором";
        if (isServerReport && ctx?.request) {
          try { await ctx.request("resolve", { target: reportId, decision: "hide", reason: cleanReason }, true); } catch {}
        }
        store.updateReportState(reportId, { status: "resolved", hiddenBy: reportId, deleted: true }, {
          decision: "delete", reason: cleanReason, moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        if (report.entryId) pruneHiddenEntry(data, report.entryId);
        store.applyToData(data, getActiveState(ctx?.state));
        showUndoBar("Контент удалён", () => {
          store.undoDeleteEntry(report.entryId, reportId);
          store.applyToData(data, getActiveState(ctx?.state));
          rebuildReportIndex(data);
          updateOwnerBarCounts();
          ctx?.refresh?.();
          rt.drawerApi?.renderReports?.();
          if (rt.studioCtx) hooks.rerenderStudio?.();
          notify("Удаление отменено", ctx);
        }, ctx);
      } else if (action === "resolve") {
        const cleanReason = reasonText || "Жалоба рассмотрена и решена";
        if (isServerReport && ctx?.request) {
          try { await ctx.request("resolve", { target: reportId, decision: "dismiss", reason: cleanReason }, true); } catch {}
        }
        store.updateReportState(reportId, { status: "resolved" }, {
          decision: "resolve", reason: cleanReason, moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        notify("Жалоба отмечена решённой", ctx);
      } else if (action === "dismiss") {
        const cleanReason = reasonText || "Нарушений правил не обнаружено";
        if (isServerReport && ctx?.request) {
          try { await ctx.request("resolve", { target: reportId, decision: "dismiss", reason: cleanReason }, true); } catch {}
        }
        store.updateReportState(reportId, { status: "dismissed" }, {
          decision: "dismiss", reason: cleanReason, moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        notify("Жалоба отклонена", ctx);
      }

      rebuildReportIndex(data);
      updateOwnerBarCounts();
      ctx?.refresh?.();
      rt.drawerApi?.renderReports?.();
      if (rt.studioCtx) hooks.rerenderStudio?.();
      if (rt.ownerCtx) hooks.decorateCards?.();
      return true;
    }

    function bindModerationQueue(rootEl, ctx, rerender) {
      const queue = rootEl.querySelector("[data-mod-queue]");
      if (!queue) return;
      const f = uiState.filters.reports;
      const store = getStore();
      const data = getActiveData(ctx?.data);

      let searchTimer = null;
      const searchInput = queue.querySelector("[data-mod-search]");
      if (searchInput) {
        searchInput.oninput = () => {
          clearTimeout(searchTimer);
          searchTimer = setTimeout(() => {
            f.query = searchInput.value;
            rerender();
          }, 120);
        };
      }

      const typeSel = queue.querySelector("[data-mod-filter-type]");
      if (typeSel) typeSel.onchange = () => { f.type = typeSel.value; rerender(); };
      const reasonSel = queue.querySelector("[data-mod-filter-reason]");
      if (reasonSel) reasonSel.onchange = () => { f.reason = reasonSel.value; rerender(); };

      queue.onclick = async (e) => {
        const kpiBtn = e.target.closest("[data-mod-kpi]");
        if (kpiBtn) {
          f.status = kpiBtn.dataset.modKpi;
          rerender();
          return;
        }
        if (e.target.closest("[data-mod-reset]")) {
          f.status = "all"; f.type = "all"; f.reason = "all"; f.query = "";
          rerender();
          return;
        }
        if (e.target.closest("[data-reports-reload]")) {
          await refreshReports(ctx);
          rerender();
          return;
        }
        const toggleDec = e.target.closest("[data-toggle-decisions]");
        if (toggleDec) {
          f.showDecisions = !f.showDecisions;
          rerender();
          return;
        }
        const preset = e.target.closest("[data-preset]");
        if (preset) {
          const card = preset.closest("[data-report-card]");
          const inp = card?.querySelector(".ep-report-reason-input");
          if (inp) inp.value = preset.dataset.preset;
          return;
        }
        const openHashBtn = e.target.closest("[data-mod-open-hash]");
        if (openHashBtn) {
          rt.drawerApi?.close?.();
          navigateHash(openHashBtn.dataset.modOpenHash, ctx);
          return;
        }
        const editObjBtn = e.target.closest("[data-mod-edit-section]");
        if (editObjBtn) {
          const sec = editObjBtn.dataset.modEditSection;
          const id = editObjBtn.dataset.modEditId;
          rt.drawerApi?.close?.();
          navigateHash(`#/admin/${encodeURIComponent(sec)}/${encodeURIComponent(id)}`, ctx);
          return;
        }
        const noteToggle = e.target.closest("[data-mod-note-toggle]");
        if (noteToggle) {
          const id = noteToggle.dataset.modNoteToggle;
          f.editingNoteId = f.editingNoteId === id ? null : id;
          rerender();
          return;
        }
        if (e.target.closest("[data-mod-note-cancel]")) {
          f.editingNoteId = null;
          rerender();
          return;
        }
        const noteSave = e.target.closest("[data-mod-note-save]");
        if (noteSave) {
          const id = noteSave.dataset.modNoteSave;
          const card = noteSave.closest("[data-report-card]");
          const text = card?.querySelector("[data-mod-note-input]")?.value?.trim() || "";
          store.updateReportState(id, { note: text });
          f.editingNoteId = null;
          notify("Заметка модератора сохранена", ctx);
          rerender();
          return;
        }
        const bulkBtn = e.target.closest("[data-mod-bulk]");
        if (bulkBtn) {
          const action = bulkBtn.dataset.modBulk;
          const allReps = getFormattedReports(data);
          const targets = allReps.filter((r) => f.selected.has(r.id));
          if (!targets.length) return;
          for (const rep of targets) {
            await performModerationAction(ctx, rep, action, "");
          }
          f.selected.clear();
          rerender();
          return;
        }
        const actionBtn = e.target.closest("[data-report-action]");
        if (actionBtn) {
          const action = actionBtn.dataset.reportAction;
          const id = actionBtn.dataset.reportId;
          const card = actionBtn.closest("[data-report-card]");
          const reason = card?.querySelector(".ep-report-reason-input")?.value?.trim() || "";
          const rep = getFormattedReports(data).find((r) => r.id === id);
          if (!rep) return;
          actionBtn.disabled = true;
          try {
            await performModerationAction(ctx, rep, action, reason);
          } finally {
            if (actionBtn.isConnected) actionBtn.disabled = false;
          }
          rerender();
        }
      };

      queue.onchange = (e) => {
        if (e.target.matches("[data-mod-select-all]")) {
          const checked = e.target.checked;
          queue.querySelectorAll("[data-mod-select]").forEach((cb) => {
            const id = cb.dataset.modSelect;
            if (checked) f.selected.add(id);
            else f.selected.delete(id);
          });
          rerender();
          return;
        }
        if (e.target.matches("[data-mod-select]")) {
          const id = e.target.dataset.modSelect;
          if (e.target.checked) f.selected.add(id);
          else f.selected.delete(id);
          rerender();
        }
      };
    }

    return {
      executeHideAndMaybeBan,
      performModerationAction,
      bindModerationQueue
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
