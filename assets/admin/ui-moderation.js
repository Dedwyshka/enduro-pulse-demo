"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiModeration = function createUiModeration({ shared, actions, hooks }) {
    const {
      REPORT_PRESETS, rt, uiState, getStore, getActiveData, getActiveState,
      getActiveNick, notify, showUndoBar, captureSearchFocus, restoreSearchFocus,
      navigateHash, pruneHiddenEntry
    } = shared;
    const {
      getFormattedReports, rebuildReportIndex, updateOwnerBarCounts,
      refreshReports, banUser
    } = actions;

    const DIRECT_ENTITY_TYPES = new Set(["rental", "news", "event", "product", "post", "forum_media"]);

    async function confirmDecision(ctx, payload, silent = false) {
      try {
        if ((await ctx?.request?.("resolve", payload, true))?.ok === true) return true;
      } catch {}
      if (!silent) notify("Сервер не подтвердил решение. Обновите очередь перед повтором.", ctx);
      return false;
    }

    async function executeHideAndMaybeBan(ctx, { reportId, entryId, author, reason, ban, title, target, entityKind, entityId, typeCode, silentRender = false }) {
      const store = getStore();
      const data = getActiveData(ctx?.data);
      const nick = getActiveNick(ctx);
      const cleanReason = String(reason || "").trim() || REPORT_PRESETS[0];
      let serverOk = false;
      if (reportId && !String(reportId).startsWith("local-")) {
        serverOk = await confirmDecision(ctx, { target: reportId, decision: "hide", reason: cleanReason }, silentRender);
        if (!serverOk) return false;
      } else if (!reportId && entryId && !String(entryId).includes("-local-")) {
        serverOk = await confirmDecision(ctx, { entryId, decision: "hideDirect", reason: cleanReason }, silentRender);
        if (!serverOk) return false;
      }

      if (reportId) {
        store.updateReportState(
          reportId,
          { status: "resolved", hiddenBy: reportId },
          { decision: "hide", reason: cleanReason, moderator: nick, entryId, title, target }
        );
      } else if (entryId) {
        store.updateReportState(
          `direct-${entryId}`,
          { status: "resolved", hiddenBy: `direct:${entryId}` },
          { decision: "hideDirect", reason: cleanReason, moderator: nick, entryId, title, target }
        );
      }
      if (DIRECT_ENTITY_TYPES.has(typeCode) && entityKind && entityId) {
        store.setEntityStatus(entityKind, entityId, "hidden", data, nick);
      }
      if (entryId) {
        pruneHiddenEntry(data, entryId);
        if (typeof window !== "undefined") window.EnduroAppBridge?.pruneClubEntry?.(entryId);
      }
      store.applyToData(data, getActiveState(ctx?.state));
      const banned = (ban && author) ? await banUser(ctx, author) : false;
      if (!silentRender) {
        notify(banned ? `Контент скрыт, ${author} заблокирован` : "Контент скрыт", ctx);
      }
      rebuildReportIndex(data);
      updateOwnerBarCounts();
      if (!silentRender) {
        ctx?.refresh?.();
        if (serverOk) await refreshReports(ctx);
        else {
          rt.drawerApi?.renderReports?.();
          if (rt.studioCtx) hooks.rerenderStudio?.();
          if (rt.ownerCtx) hooks.decorateCards?.();
        }
      }
      return true;
    }

    async function performModerationAction(ctx, report, action, reasonText = "", { silentRender = false } = {}) {
      const store = getStore();
      const data = getActiveData(ctx?.data);
      const nick = getActiveNick(ctx);
      const reportId = report.id;
      const isServerReport = report.source === "server" && !String(reportId).startsWith("local-");
      const isDirectEntity = DIRECT_ENTITY_TYPES.has(report.typeCode) && report.entityKind && report.entityId;
      let serverMutated = false;

      if (action === "progress") {
        store.updateReportState(reportId, { status: "progress" }, {
          decision: "progress", reason: reasonText || "Взято в работу модератором", moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        if (!silentRender) notify("Жалоба взята в работу", ctx);
      } else if (action === "hide") {
        return executeHideAndMaybeBan(ctx, {
          reportId, entryId: report.entryId, reason: reasonText || REPORT_PRESETS[0],
          ban: false, title: report.title, target: report.raw?.target,
          entityKind: report.entityKind, entityId: report.entityId, typeCode: report.typeCode, silentRender
        });
      } else if (action === "hide-ban") {
        return executeHideAndMaybeBan(ctx, {
          reportId, entryId: report.entryId, author: report.author,
          reason: reasonText || REPORT_PRESETS[0], ban: true, title: report.title, target: report.raw?.target,
          entityKind: report.entityKind, entityId: report.entityId, typeCode: report.typeCode, silentRender
        });
      } else if (action === "restore") {
        const cleanReason = reasonText || "Материал восстановлен модератором";
        if (isServerReport) {
          serverMutated = await confirmDecision(ctx, { target: reportId, decision: "restore", reason: cleanReason }, silentRender);
          if (!serverMutated) return false;
        }
        store.updateReportState(reportId, { status: "progress", hiddenBy: null, deleted: false }, {
          decision: "restore", reason: cleanReason, moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        if (isDirectEntity) {
          store.restoreDeletedEntity(report.entityKind, report.entityId);
          store.setEntityStatus(report.entityKind, report.entityId, "published", data, nick);
        }
        store.applyToData(data, getActiveState(ctx?.state));
        if (!silentRender) notify("Материал восстановлен", ctx);
      } else if (action === "delete") {
        const cleanReason = reasonText || "Контент удалён модератором";
        if (isServerReport) {
          serverMutated = await confirmDecision(ctx, { target: reportId, decision: "hide", reason: cleanReason }, silentRender);
          if (!serverMutated) return false;
        }
        store.updateReportState(reportId, { status: "resolved", hiddenBy: reportId, deleted: true }, {
          decision: "delete", reason: cleanReason, moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        if (isDirectEntity) store.deleteEntity(report.entityKind, report.entityId, data, nick);
        if (report.entryId) {
          pruneHiddenEntry(data, report.entryId);
          if (typeof window !== "undefined") window.EnduroAppBridge?.pruneClubEntry?.(report.entryId);
        }
        store.applyToData(data, getActiveState(ctx?.state));
        if (!silentRender) {
          showUndoBar("Контент удалён", async () => {
            if (isServerReport && !await confirmDecision(ctx, {
              target: reportId, decision: "restore", reason: "Удаление отменено модератором"
            })) return;
            store.undoDeleteEntry(report.entryId, reportId);
            if (isDirectEntity) {
              store.restoreDeletedEntity(report.entityKind, report.entityId);
              store.setEntityStatus(report.entityKind, report.entityId, "published", data, nick);
            }
            store.applyToData(data, getActiveState(ctx?.state));
            rebuildReportIndex(data);
            updateOwnerBarCounts();
            ctx?.refresh?.();
            if (isServerReport) await refreshReports(ctx);
            else {
              rt.drawerApi?.renderReports?.();
              if (rt.studioCtx) hooks.rerenderStudio?.();
            }
            notify("Удаление отменено", ctx);
          }, ctx);
        }
      } else if (action === "resolve") {
        const cleanReason = reasonText || "Жалоба рассмотрена и решена";
        if (isServerReport) {
          serverMutated = await confirmDecision(ctx, { target: reportId, decision: "dismiss", reason: cleanReason }, silentRender);
          if (!serverMutated) return false;
        }
        store.updateReportState(reportId, { status: "resolved" }, {
          decision: "resolve", reason: cleanReason, moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        if (!silentRender) notify("Жалоба отмечена решённой", ctx);
      } else if (action === "dismiss") {
        const cleanReason = reasonText || "Нарушений правил не обнаружено";
        if (isServerReport) {
          serverMutated = await confirmDecision(ctx, { target: reportId, decision: "dismiss", reason: cleanReason }, silentRender);
          if (!serverMutated) return false;
        }
        store.updateReportState(reportId, { status: "dismissed" }, {
          decision: "dismiss", reason: cleanReason, moderator: nick, entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        if (!silentRender) notify("Жалоба отклонена", ctx);
      } else if (action === "delete-report") {
        const cleanReason = reasonText || "Жалоба удалена модератором";
        if (isServerReport) {
          serverMutated = await confirmDecision(ctx, { target: reportId, decision: "deleteReport", reason: cleanReason }, silentRender);
          if (!serverMutated) return false;
        }
        rt.reportsState.reports = (rt.reportsState.reports || []).filter((r) => String(r?.id) !== String(reportId));
        store.deleteReport?.(reportId, { moderator: nick, title: report.title, target: report.raw?.target, entryId: report.entryId });
        uiState.filters.reports.selected.delete(reportId);
        if (!silentRender) notify("Жалоба удалена", ctx);
      } else if (action === "approve-media" || action === "hide-media") {
        const approve = action === "approve-media";
        const cleanReason = reasonText || (approve ? "Медиавложения одобрены" : "Медиавложения скрыты модератором");
        if (isServerReport) {
          serverMutated = await confirmDecision(ctx, { target: reportId, decision: "dismiss", reason: cleanReason }, silentRender);
          if (!serverMutated) return false;
        }
        const post = report.entityId ? store.resolveEntity("forumPosts", report.entityId, data).entity : null;
        if (post) {
          const nextAtts = Array.isArray(post.attachments)
            ? post.attachments.map((a) => ({ ...a, status: approve ? "approved" : "hidden" }))
            : post.attachments;
          store.saveEntity("forumPosts", { ...post, mediaHidden: !approve, attachments: nextAtts }, data, nick);
          store.applyToData(data, getActiveState(ctx?.state));
        }
        store.updateReportState(reportId, { status: "resolved", mediaApproved: approve, mediaHidden: !approve }, {
          decision: approve ? "approveMedia" : "hideMedia", reason: cleanReason, moderator: nick,
          entryId: report.entryId, title: report.title, target: report.raw?.target
        });
        if (!silentRender) notify(approve ? "Медиавложения одобрены" : "Медиавложения скрыты", ctx);
      }

      rebuildReportIndex(data);
      updateOwnerBarCounts();
      if (!silentRender) {
        ctx?.refresh?.();
        if (serverMutated) await refreshReports(ctx);
        else {
          rt.drawerApi?.renderReports?.();
          if (rt.studioCtx) hooks.rerenderStudio?.();
          if (rt.ownerCtx) hooks.decorateCards?.();
        }
      }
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
            const snap = captureSearchFocus(rootEl, "[data-mod-search]");
            f.query = searchInput.value;
            rerender();
            restoreSearchFocus(rootEl, snap);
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
          const visibleIds = new Set([...queue.querySelectorAll("[data-report-card]")].map((el) => el.dataset.reportCard));
          const allReps = getFormattedReports(data);
          const targets = allReps.filter((r) => visibleIds.has(r.id) && f.selected.has(r.id));
          if (!targets.length) return;
          const bulkBtns = [...queue.querySelectorAll("[data-mod-bulk]")];
          bulkBtns.forEach((b) => { b.disabled = true; });
          let processed = 0;
          try {
            for (const rep of targets) {
              if (!await performModerationAction(ctx, rep, action, "", { silentRender: true })) continue;
              processed++;
              f.selected.delete(rep.id);
            }
          } finally {
            bulkBtns.forEach((b) => { if (b.isConnected) b.disabled = false; });
          }
          if (targets.some(rep => rep.source === "server")) await refreshReports(ctx);
          notify(`Обработано жалоб: ${processed} из ${targets.length}`, ctx);
          ctx?.refresh?.();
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
