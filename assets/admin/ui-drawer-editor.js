"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiDrawerEditor = function createUiDrawerEditor({ shared, actions, formsRender, formsParse }) {
    const { getStore, esc, getActiveNick, notify, showUndoBar, navigateHash } = shared;
    const { apply, runEditorChange, syncEntityToWorker, renderChangeLogHtml } = actions;
    const { renderEntityFormFields } = formsRender;
    const { bindFormInteractiveControls, extractEntityFormPayload } = formsParse;

    function createDrawerEditorRenderer({ ctx, editorPanel, drawerFooter, drawerState, close, refreshHistory }) {
      const store = getStore();
      const editableKinds = [
        ["rentals", "Прокаты МО"],
        ["news", "Новости"],
        ["events", "Прохваты и турниры"],
        ["products", "Магазины и товары"],
        ["forumPosts", "Посты форума"],
        ["channels", "Каналы и источники"],
        ["support", "Поддержка проекта"]
      ];

      function renderEditorPanel() {
        const items = drawerState.selectedKind !== "support"
          ? store.getAllItems(drawerState.selectedKind, ctx.data)
          : [];
        if (!drawerState.isCreatingNew && drawerState.selectedKind !== "support" && !drawerState.selectedTarget && items.length) {
          drawerState.selectedTarget = items[0].id;
        }
        const currentItem = (!drawerState.isCreatingNew && drawerState.selectedKind !== "support" && drawerState.selectedTarget)
          ? items.find((x) => x.id === drawerState.selectedTarget) || null
          : null;
        const currentResolved = currentItem ? store.resolveEntity(drawerState.selectedKind, currentItem.id, ctx.data) : null;

        const filteredPicker = items.filter((item) => {
          if (!drawerState.pickerQuery.trim()) return true;
          const q = drawerState.pickerQuery.trim().toLowerCase();
          const title = store.getItemTitle(drawerState.selectedKind, item).toLowerCase();
          const sub = store.getItemSubtitle(drawerState.selectedKind, item).toLowerCase();
          return title.includes(q) || sub.includes(q);
        }).slice(0, 14);

        const adminSec = store.KIND_META[drawerState.selectedKind]?.adminSection || "overview";

        editorPanel.innerHTML = `
          <div class="ep-adm-editor-panel">
            <div class="ep-adm-grid-2">
              <div class="ep-adm-field">
                <label>Раздел сайта
                  <select data-drawer-kind>
                    ${editableKinds.map(([k, lbl]) => `<option value="${esc(k)}"${drawerState.selectedKind === k ? " selected" : ""}>${esc(lbl)}</option>`).join("")}
                  </select>
                </label>
              </div>
              ${drawerState.selectedKind !== "support" ? `
              <div class="ep-adm-field" style="justify-content:flex-end;">
                <button type="button" class="btn btn-sm" data-drawer-create-new>${drawerState.isCreatingNew ? "← К выбору объекта" : "+ Создать новую запись"}</button>
              </div>` : ""}
            </div>

            ${drawerState.selectedKind !== "support" && !drawerState.isCreatingNew ? `
            <div class="ep-adm-entity-picker">
              <label>Выбор объекта по названию
                <input type="search" data-picker-search placeholder="Начните вводить название, район или бренд…" value="${esc(drawerState.pickerQuery)}" autocomplete="off">
              </label>
              ${currentResolved ? `
                <div class="ep-adm-picker-selected">
                  <div class="ep-adm-picker-selected-info">
                    <div class="ep-adm-picker-selected-title">${esc(currentResolved.title)}</div>
                    <div class="ep-adm-picker-selected-sub">${esc(currentResolved.subtitle || currentResolved.kindLabel)}</div>
                  </div>
                  <span class="ep-adm-status-pill is-${esc(currentResolved.status)}">${esc(store.ENTITY_STATUSES[currentResolved.status] || "Опубликовано")}</span>
                </div>` : ""}
              <div class="ep-editor-matches" data-picker-list ${drawerState.pickerQuery.trim() ? "" : "hidden"}>
                ${filteredPicker.length
                  ? filteredPicker.map((item) => `
                    <button type="button" class="ep-editor-match-btn" data-pick-id="${esc(item.id)}">
                      <span>${esc(store.getItemTitle(drawerState.selectedKind, item))}</span>
                      <small>${esc(store.getItemSubtitle(drawerState.selectedKind, item) || store.ENTITY_STATUSES[item.status || "published"])}</small>
                    </button>`).join("")
                  : '<div style="padding:8px 10px; font-size:12px; color:var(--text-muted);">Ничего не найдено</div>'}
              </div>
              ${!drawerState.pickerQuery.trim() && items.length > 1 ? `
                <label style="margin-top:6px;">Быстрый выбор из списка
                  <select data-picker-select>
                    ${items.map((item) => `<option value="${esc(item.id)}"${item.id === drawerState.selectedTarget ? " selected" : ""}>${esc(store.getItemTitle(drawerState.selectedKind, item))}${store.getItemSubtitle(drawerState.selectedKind, item) ? " · " + esc(store.getItemSubtitle(drawerState.selectedKind, item).slice(0, 42)) : ""}</option>`).join("")}
                  </select>
                </label>` : ""}
            </div>` : ""}

            <form id="epDrawerEntityForm" class="form-stack" data-drawer-entity-form novalidate>
              <input type="hidden" name="target" value="${esc(drawerState.selectedKind === "support" ? "footer" : (drawerState.isCreatingNew ? "" : drawerState.selectedTarget))}">
              ${renderEntityFormFields(drawerState.selectedKind, drawerState.isCreatingNew ? {} : (currentItem || {}), { compact: true })}
              <p role="status" data-editor-status style="font-size:13px; color:var(--text-secondary); margin:4px 0;"></p>
            </form>

            <details style="margin-top:14px;">
              <summary>Журнал изменений</summary>
              <div data-history style="margin-top:8px;">${renderChangeLogHtml(ctx.data, drawerState.serverHistory)}</div>
            </details>
          </div>`;

        const footHtml = `
          <div class="ep-adm-drawer-foot">
            <div class="ep-adm-drawer-foot-group">
              <button class="btn btn-primary" type="submit" form="epDrawerEntityForm">Сохранить</button>
              ${drawerState.selectedKind !== "support" && !drawerState.isCreatingNew && currentItem ? `
                <button class="btn btn-sm" type="button" data-drawer-duplicate>Дублировать</button>
                <button class="btn btn-sm" type="button" data-drawer-delete style="color:var(--bad);">Удалить</button>` : ""}
            </div>
            <button class="link-btn" type="button" data-drawer-open-section="${esc(adminSec)}" data-drawer-open-item="${esc(drawerState.isCreatingNew ? "new" : drawerState.selectedTarget)}" data-drawer-open-kind="${esc(drawerState.selectedKind)}">Открыть в полной админке →</button>
          </div>`;
        if (drawerFooter) {
          drawerFooter.innerHTML = footHtml;
          drawerFooter.hidden = drawerState.activeTab !== "editor";
        } else {
          editorPanel.querySelector("[data-drawer-entity-form]")?.insertAdjacentHTML?.("beforeend", footHtml);
        }

        const form = editorPanel.querySelector("[data-drawer-entity-form]");
        bindFormInteractiveControls(form);

        const kindSel = editorPanel.querySelector("[data-drawer-kind]");
        kindSel.onchange = () => {
          drawerState.selectedKind = kindSel.value;
          drawerState.selectedTarget = "";
          drawerState.isCreatingNew = false;
          drawerState.pickerQuery = "";
          renderEditorPanel();
        };

        const createBtn = editorPanel.querySelector("[data-drawer-create-new]");
        if (createBtn) {
          createBtn.onclick = () => {
            drawerState.isCreatingNew = !drawerState.isCreatingNew;
            renderEditorPanel();
          };
        }

        const pSearch = editorPanel.querySelector("[data-picker-search]");
        if (pSearch) {
          pSearch.oninput = () => {
            drawerState.pickerQuery = pSearch.value;
            const list = editorPanel.querySelector("[data-picker-list]");
            if (!list) return;
            const hits = items.filter((item) => {
              const q = drawerState.pickerQuery.trim().toLowerCase();
              if (!q) return false;
              return store.getItemTitle(drawerState.selectedKind, item).toLowerCase().includes(q)
                || store.getItemSubtitle(drawerState.selectedKind, item).toLowerCase().includes(q);
            }).slice(0, 14);
            list.hidden = !drawerState.pickerQuery.trim();
            list.innerHTML = hits.length
              ? hits.map((item) => `<button type="button" class="ep-editor-match-btn" data-pick-id="${esc(item.id)}"><span>${esc(store.getItemTitle(drawerState.selectedKind, item))}</span><small>${esc(store.getItemSubtitle(drawerState.selectedKind, item))}</small></button>`).join("")
              : '<div style="padding:8px 10px; font-size:12px; color:var(--text-muted);">Ничего не найдено</div>';
          };
        }

        const pSelect = editorPanel.querySelector("[data-picker-select]");
        if (pSelect) {
          pSelect.onchange = () => {
            drawerState.selectedTarget = pSelect.value;
            drawerState.pickerQuery = "";
            renderEditorPanel();
          };
        }

        const handleDrawerClick = async (e) => {
          const pickBtn = e.target.closest("[data-pick-id]");
          if (pickBtn) {
            drawerState.selectedTarget = pickBtn.dataset.pickId;
            drawerState.pickerQuery = "";
            renderEditorPanel();
            return;
          }
          const dupBtn = e.target.closest("[data-drawer-duplicate]");
          if (dupBtn && currentItem) {
            const copy = store.duplicateEntity(drawerState.selectedKind, currentItem.id, ctx.data, getActiveNick(ctx));
            if (copy) {
              store.applyToData(ctx.data, ctx.state);
              drawerState.selectedTarget = copy.id;
              notify("Создана копия в статусе «Черновик»", ctx);
              ctx.refresh?.();
              renderEditorPanel();
            }
            return;
          }
          const delBtn = e.target.closest("[data-drawer-delete]");
          if (delBtn && currentItem) {
            const kind = drawerState.selectedKind, id = currentItem.id;
            const removed = store.deleteEntity(kind, id, ctx.data, getActiveNick(ctx));
            if (removed) {
              const syncForumServer = kind === "forumPosts" && ctx.request && !String(id).startsWith("fp-adm-");
              if (syncForumServer) void ctx.request("resolve", { entryId: id, decision: "hideDirect", reason: "Удалено администратором" }, true).catch(() => {});
              if (kind === "forumPosts" && typeof window !== "undefined") window.EnduroAppBridge?.pruneClubEntry?.(id);
              store.applyToData(ctx.data, ctx.state);
              drawerState.selectedTarget = "";
              ctx.refresh?.();
              renderEditorPanel();
              showUndoBar(`Удалено: ${removed.title}`, () => {
                store.restoreDeletedEntity(removed.kind, removed.id);
                if (syncForumServer) void ctx.request("resolve", { entryId: id, decision: "restoreDirect", reason: "Удаление отменено" }, true).catch(() => {});
                store.applyToData(ctx.data, ctx.state);
                drawerState.selectedTarget = removed.id;
                ctx.refresh?.();
                if (editorPanel.isConnected) renderEditorPanel();
              }, ctx);
            }
            return;
          }
          const openSecBtn = e.target.closest("[data-drawer-open-section]");
          if (openSecBtn) {
            const sec = openSecBtn.dataset.drawerOpenSection;
            const itm = openSecBtn.dataset.drawerOpenItem;
            const openKind = openSecBtn.dataset.drawerOpenKind;
            if (openKind === "channels") shared.uiState.forumSubTab = "channels";
            else if (openKind === "forumPosts") shared.uiState.forumSubTab = "posts";
            else if (openKind === "news") shared.uiState.newsSubTab = "all";
            close();
            navigateHash(itm && sec !== "settings" ? `#/admin/${sec}/${encodeURIComponent(itm)}` : `#/admin/${sec}`, ctx);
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
                  apply(ctx.data, res.corrections);
                  undone = true;
                  await refreshHistory();
                }
              } catch {
                undone = false;
              }
            } else {
              undone = Boolean(store.undoChange(id, ctx.data, ctx.state));
            }
            if (!undone) {
              notify("Не удалось отменить изменение", ctx);
              return;
            }
            ctx.refresh?.();
            notify("Изменение отменено", ctx);
            renderEditorPanel();
          }
        };
        editorPanel.onclick = handleDrawerClick;
        if (drawerFooter) drawerFooter.onclick = handleDrawerClick;

        form.onsubmit = async (e) => {
          e.preventDefault();
          const statusEl = editorPanel.querySelector("[data-editor-status]");
          const extracted = extractEntityFormPayload(drawerState.selectedKind, form, drawerState.isCreatingNew ? {} : (currentItem || {}));
          if (extracted.error) {
            if (statusEl) statusEl.textContent = extracted.error;
            return;
          }
          if (drawerState.selectedKind === "support") {
            await runEditorChange(ctx, { kind: "support", target: "footer", field: "url", value: extracted.data.url || null });
            notify("Настройки поддержки сохранены", ctx);
            ctx.refresh?.();
            if (statusEl) statusEl.textContent = "Сохранено.";
            renderEditorPanel();
            return;
          }
          const saved = store.saveEntity(drawerState.selectedKind, extracted.data, ctx.data, getActiveNick(ctx));
          if (!saved) return;
          store.applyToData(ctx.data, ctx.state);
          void syncEntityToWorker(ctx, drawerState.selectedKind, currentItem, saved);
          drawerState.selectedTarget = saved.id;
          drawerState.isCreatingNew = false;
          notify("Сохранено", ctx);
          ctx.refresh?.();
          renderEditorPanel();
        };
      }

      return renderEditorPanel;
    }

    return { createDrawerEditorRenderer };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
