"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiStudioEvents = function createUiStudioEvents({ shared, actions, moderation, formsParse, hooks }) {
    const { rt, uiState, getStore, getActiveNick, notify, showUndoBar, captureSearchFocus, restoreSearchFocus, navigateHash } = shared;
    const { apply, runEditorChange, syncEntityToWorker } = actions;
    const { bindModerationQueue } = moderation;
    const { bindFormInteractiveControls, extractEntityFormPayload } = formsParse;

    function bindStudioEvents(container, ctx) {
      const store = getStore();
      const rootEl = container;
      if (!rootEl) return;

      const rerender = () => hooks.rerenderStudio?.();
      const syncAfterChange = () => {
        ctx.onDataChange?.();
        if (container.isConnected !== false) rerender();
      };
      const clearEditingRoute = () => {
        uiState.editing = null;
        uiState.lastRouteItemKey = "";
        if (ctx.state) ctx.state.adminItemId = null;
        if (typeof window !== "undefined" && window.location?.hash) {
          const baseHash = `#/admin/${uiState.section}`;
          if (window.location.hash.startsWith(`${baseHash}/`)) {
            try { window.history?.replaceState?.(window.history.state, "", baseHash); } catch {}
          }
        }
      };
      const scrollToEditor = () => {
        rootEl.querySelector?.("[data-studio-editor]")?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
      };

      // Bind Moderation Queue if present
      if (uiState.section === "reports") {
        bindModerationQueue(rootEl, { ...ctx, data: ctx.DATA, refresh: ctx.onDataChange }, rerender);
      }

      // Bind active CRUD form if open
      const entityForm = rootEl.querySelector("[data-studio-entity-form]");
      if (entityForm) {
        bindFormInteractiveControls(entityForm);
        entityForm.onsubmit = async (e) => {
          e.preventDefault();
          const kind = entityForm.dataset.entityKind;
          const existing = uiState.editing?.id ? store.resolveEntity(kind, uiState.editing.id, ctx.DATA).entity : {};
          const extracted = extractEntityFormPayload(kind, entityForm, existing || {});
          const statusEl = entityForm.querySelector("[data-studio-form-status]");
          if (extracted.error) {
            if (statusEl) statusEl.textContent = extracted.error;
            return;
          }
          const saved = store.saveEntity(kind, extracted.data, ctx.DATA, getActiveNick(ctx));
          if (!saved) return;
          store.applyToData(ctx.DATA, ctx.state);
          void syncEntityToWorker({ request: ctx.request }, kind, existing, saved);
          rt.justSavedId = saved.id;
          setTimeout(() => { if (rt.justSavedId === saved.id) rt.justSavedId = null; }, 3000);
          clearEditingRoute();
          notify(store.hasStorageWriteError?.() ? "Сохранено только в текущей вкладке (память браузера заполнена)" : "Сохранено", ctx);
          syncAfterChange();
        };
      }

      // Settings profile form
      const profForm = rootEl.querySelector("[data-settings-profile-form]");
      if (profForm) {
        profForm.onsubmit = (e) => {
          e.preventDefault();
          const nick = getActiveNick(ctx);
          store.saveSettings({
            ownerProfile: {
              nick,
              status: profForm.elements.status.value.trim(),
              bike: profForm.elements.bike.value.trim(),
              city: profForm.elements.city.value.trim(),
              email: profForm.elements.email.value.trim(),
              phone: profForm.elements.phone.value.trim()
            }
          }, ctx.DATA, ctx.state);
          notify("Профиль администратора сохранён", ctx);
          syncAfterChange();
        };
      }

      // Settings site form
      const siteForm = rootEl.querySelector("[data-settings-site-form]");
      if (siteForm) {
        siteForm.onsubmit = async (e) => {
          e.preventDefault();
          const errEl = siteForm.querySelector("[data-settings-site-status]");
          const supportUrl = siteForm.elements.supportUrl.value.trim();
          if (supportUrl && !store.isValidHttpsUrl(supportUrl)) {
            if (errEl) errEl.textContent = "Нужна корректная HTTPS-ссылка без логина и пароля.";
            return;
          }
          if (errEl) errEl.textContent = "";
          const featuredRentalId = siteForm.elements.featuredRentalId.value;
          store.saveSettings({ supportUrl, featuredRentalId }, ctx.DATA, ctx.state);
          await runEditorChange({ ...ctx, data: ctx.DATA }, { kind: "support", target: "footer", field: "url", value: supportUrl || null });
          notify("Настройки сайта сохранены", ctx);
          syncAfterChange();
        };
      }

      // Backup import file input
      const importInput = rootEl.querySelector("[data-settings-import]");
      if (importInput) {
        importInput.onchange = async () => {
          const file = importInput.files?.[0];
          if (!file) return;
          try {
            const text = await file.text();
            store.importJson(text, ctx.DATA, ctx.state);
            notify("Резервная копия успешно импортирована", ctx);
            syncAfterChange();
          } catch {
            notify("Не удалось прочитать JSON-файл резервной копии", ctx);
          } finally {
            importInput.value = "";
          }
        };
      }

      // Search inputs (120ms debounce, preserving focus & caret)
      let searchTimer = null;
      rootEl.querySelectorAll("[data-studio-search]").forEach((inp) => {
        inp.oninput = () => {
          const sec = inp.dataset.studioSearch;
          clearTimeout(searchTimer);
          searchTimer = setTimeout(() => {
            if (uiState.filters[sec]) {
              const snap = captureSearchFocus(rootEl, "[data-studio-search]");
              uiState.filters[sec].query = inp.value;
              rerender();
              restoreSearchFocus(rootEl, snap);
            }
          }, 120);
        };
      });

      // Extra select filters
      rootEl.querySelectorAll("[data-studio-extra-filter]").forEach((sel) => {
        sel.onchange = () => {
          const [sec, key] = sel.dataset.studioExtraFilter.split(":");
          if (uiState.filters[sec]) {
            uiState.filters[sec][key] = sel.value;
            rerender();
          }
        };
      });

      // Inline status selects
      rootEl.querySelectorAll("[data-inline-status-kind]").forEach((sel) => {
        sel.onchange = () => {
          const kind = sel.dataset.inlineStatusKind;
          const id = sel.dataset.inlineStatusId;
          const prev = store.resolveEntity(kind, id, ctx.DATA).entity;
          const next = store.setEntityStatus(kind, id, sel.value, ctx.DATA, getActiveNick(ctx));
          store.applyToData(ctx.DATA, ctx.state);
          if (next) void syncEntityToWorker({ request: ctx.request }, kind, prev, next);
          rt.justSavedId = id;
          setTimeout(() => { if (rt.justSavedId === id) rt.justSavedId = null; }, 2500);
          notify("Статус обновлён", ctx);
          syncAfterChange();
        };
      });

      // Delegated click handlers (use onclick to avoid stacking duplicate listeners on same container!)
      rootEl.onclick = async (e) => {
        const navBtn = e.target.closest("[data-studio-nav]");
        if (navBtn) {
          clearEditingRoute();
          navigateHash(`#/admin/${navBtn.dataset.studioNav}`, ctx);
          return;
        }
        const openSite = e.target.closest("[data-studio-open-site]");
        if (openSite) {
          navigateHash(openSite.dataset.studioOpenSite, ctx);
          return;
        }
        const quickCreate = e.target.closest("[data-quick-create-sec]");
        if (quickCreate) {
          const sec = quickCreate.dataset.quickCreateSec;
          const kind = quickCreate.dataset.quickCreateKind;
          if (kind === "channels") uiState.forumSubTab = "channels";
          if (kind === "forumPosts") uiState.forumSubTab = "posts";
          if (kind === "news") uiState.newsSubTab = "all";
          uiState.editing = { kind, id: null };
          navigateHash(`#/admin/${sec}`, ctx);
          return;
        }
        const createBtn = e.target.closest("[data-studio-create]");
        if (createBtn) {
          uiState.editing = { kind: createBtn.dataset.studioCreate, id: null };
          if (createBtn.dataset.studioCreate === "news") uiState.newsSubTab = "all";
          rerender();
          scrollToEditor();
          return;
        }
        if (e.target.closest("[data-studio-cancel-edit]")) {
          clearEditingRoute();
          rerender();
          return;
        }
        const editBtn = e.target.closest("[data-studio-edit-kind]");
        if (editBtn) {
          uiState.editing = { kind: editBtn.dataset.studioEditKind, id: editBtn.dataset.studioEditId };
          rerender();
          scrollToEditor();
          return;
        }
        const dupBtn = e.target.closest("[data-studio-dup-kind]");
        if (dupBtn) {
          const copy = store.duplicateEntity(dupBtn.dataset.studioDupKind, dupBtn.dataset.studioDupId, ctx.DATA, getActiveNick(ctx));
          if (copy) {
            store.applyToData(ctx.DATA, ctx.state);
            rt.justSavedId = copy.id;
            notify("Создана копия в статусе «Черновик»", ctx);
            syncAfterChange();
          }
          return;
        }
        const delBtn = e.target.closest("[data-studio-del-kind]");
        if (delBtn) {
          const kind = delBtn.dataset.studioDelKind, id = delBtn.dataset.studioDelId;
          const removed = store.deleteEntity(kind, id, ctx.DATA, getActiveNick(ctx));
          if (removed) {
            const syncForumServer = kind === "forumPosts" && ctx.request && !String(id).startsWith("fp-adm-");
            if (syncForumServer) void ctx.request("resolve", { entryId: id, decision: "hideDirect", reason: "Удалено администратором" }, true).catch(() => {});
            if (kind === "forumPosts" && typeof window !== "undefined") window.EnduroAppBridge?.pruneClubEntry?.(id);
            if (uiState.editing?.kind === kind && uiState.editing?.id === id) clearEditingRoute();
            store.applyToData(ctx.DATA, ctx.state);
            syncAfterChange();
            showUndoBar(`Удалено: ${removed.title}`, () => {
              store.restoreDeletedEntity(removed.kind, removed.id);
              if (syncForumServer) void ctx.request("resolve", { entryId: id, decision: "restoreDirect", reason: "Удаление отменено" }, true).catch(() => {});
              store.applyToData(ctx.DATA, ctx.state);
              syncAfterChange();
            }, ctx);
          }
          return;
        }
        const statusChip = e.target.closest("[data-studio-status-filter]");
        if (statusChip) {
          const sec = statusChip.dataset.studioStatusFilter;
          if (uiState.filters[sec]) {
            uiState.filters[sec].status = statusChip.dataset.statusVal;
            rerender();
          }
          return;
        }
        const newsSub = e.target.closest("[data-news-subtab]");
        if (newsSub) {
          uiState.newsSubTab = newsSub.dataset.newsSubtab;
          uiState.editing = null;
          rerender();
          return;
        }
        const forumSub = e.target.closest("[data-forum-subtab]");
        if (forumSub) {
          uiState.forumSubTab = forumSub.dataset.forumSubtab;
          uiState.editing = null;
          rerender();
          return;
        }
        const pubQueue = e.target.closest("[data-publish-queue-id]");
        if (pubQueue) {
          const published = store.publishFromQueue(pubQueue.dataset.publishQueueId, ctx.DATA, getActiveNick(ctx));
          if (published) {
            store.applyToData(ctx.DATA, ctx.state);
            notify(`Опубликовано: ${published.title}`, ctx);
            syncAfterChange();
          }
          return;
        }
        // Comments & reviews actions
        const cEdit = e.target.closest("[data-comment-edit]");
        if (cEdit) {
          uiState.filters.comments.editingKey = cEdit.dataset.commentEdit;
          rerender();
          return;
        }
        if (e.target.closest("[data-comment-cancel]")) {
          uiState.filters.comments.editingKey = null;
          rerender();
          return;
        }
        const cSave = e.target.closest("[data-comment-save]");
        if (cSave) {
          const row = cSave.closest("tr");
          const nextText = row?.querySelector("[data-comment-edit-input]")?.value?.trim() || "";
          if (!nextText) {
            notify("Текст комментария не может быть пустым", ctx);
            return;
          }
          store.updateCommentItem(cSave.dataset.commentSave, { text: nextText }, cSave.dataset.commentEntry);
          store.applyToData(ctx.DATA, ctx.state);
          uiState.filters.comments.editingKey = null;
          notify("Текст обновлён", ctx);
          syncAfterChange();
          return;
        }
        const cToggle = e.target.closest("[data-comment-toggle]");
        if (cToggle) {
          const nextStatus = cToggle.dataset.nextStatus;
          store.updateCommentItem(cToggle.dataset.commentToggle, { status: nextStatus }, cToggle.dataset.commentEntry);
          store.applyToData(ctx.DATA, ctx.state);
          notify(nextStatus === "hidden" ? "Скрыто" : "Опубликовано", ctx);
          syncAfterChange();
          return;
        }
        const cDel = e.target.closest("[data-comment-delete]");
        if (cDel) {
          const key = cDel.dataset.commentDelete;
          const entryId = cDel.dataset.commentEntry;
          store.updateCommentItem(key, { deleted: true }, entryId);
          store.applyToData(ctx.DATA, ctx.state);
          syncAfterChange();
          showUndoBar("Комментарий удалён", () => {
            store.updateCommentItem(key, { deleted: false }, entryId);
            store.applyToData(ctx.DATA, ctx.state);
            syncAfterChange();
          }, ctx);
          return;
        }
        // Settings actions
        if (e.target.closest("[data-open-avatar-studio]")) {
          ctx.openProfileSettings?.();
          return;
        }
        if (e.target.closest("[data-settings-export]")) {
          const json = store.exportJson();
          if (typeof Blob !== "undefined" && typeof URL !== "undefined" && URL.createObjectURL) {
            const blob = new Blob([json], { type: "application/json;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `enduro-admin-backup-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
          notify("Резервная копия выгружена в JSON", ctx);
          return;
        }
        if (e.target.closest("[data-settings-reset]")) {
          const ok = typeof confirm === "function" ? confirm("Сбросить все локальные правки, созданные карточки и настройки админки?") : true;
          if (!ok) return;
          clearEditingRoute();
          store.resetStore();
          store.setServerCorrections?.([]);
          rt.active = [];
          if (ctx.state) ctx.state.featuredRentalId = ctx.DATA?.rentals?.[0]?.id || "";
          store.applyToData(ctx.DATA, ctx.state);
          notify("Локальные правки сброшены", ctx);
          syncAfterChange();
          return;
        }
        const undoBtn = e.target.closest("[data-undo-change]");
        if (undoBtn) {
          const id = undoBtn.dataset.undoChange;
          const src = undoBtn.dataset.undoSource;
          let undone = false;
          if (src === "server" && ctx.request) {
            try {
              const res = await ctx.request("editor", { mode: "undo", id: Number(id) }, true);
              if (res?.ok && res?.corrections) {
                apply(ctx.DATA, res.corrections);
                undone = true;
              }
            } catch {
              undone = false;
            }
          } else {
            const chg = (store.loadStore().changeLog || []).find((c) => c.id === id);
            undone = Boolean(store.undoChange(id, ctx.DATA, ctx.state));
            if (undone && chg?.kind === "forumPosts" && chg.field === "create" && chg.target) {
              if (typeof window !== "undefined") window.EnduroAppBridge?.pruneClubEntry?.(chg.target);
              if (ctx.request && !String(chg.target).startsWith("fp-adm-")) {
                void ctx.request("resolve", { entryId: chg.target, decision: "hideDirect", reason: "Создание отменено администратором" }, true).catch(() => {});
              }
            }
          }
          notify(undone ? "Изменение отменено" : "Не удалось отменить изменение", ctx);
          if (undone) syncAfterChange();
        }
      };
    }

    return { bindStudioEvents };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
