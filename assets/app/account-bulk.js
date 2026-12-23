"use strict";
globalThis.EnduroModules.accountBulk = function createAccountBulk({
    DATA, state, viewRoot, profileBtn, profileDropdown, bulkUndo, bulkUndoStatus, bulkUndoButton,
    getValidFavorites, saveChange, esc, showToast, requireAuth, renderModalContent,
    renderActiveView, renderLkPanel
  }) {
  function getLkVisibleKeys() {
    if (state.lkTab === "favorites") {
      const vf = getValidFavorites();
      if (state.lkFavCat === "shops") return DATA.products.filter((p) => vf.shops.includes(p.id)).map((p) => `fav:shops:${p.id}`);
      if (state.lkFavCat === "events") return DATA.events.filter((e) => vf.events.includes(e.id)).map((e) => `fav:events:${e.id}`);
      return DATA.rentals.filter((r) => vf.rentals.includes(r.id)).map((r) => `fav:rentals:${r.id}`);
    }
    const keys = [];
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => {
        const ck = `${n.id}:${c.id}`;
        if (state.likedCommentKeys.includes(ck)) keys.push(`like:comment:${ck}`);
      });
    });
    DATA.forumPosts.forEach((fp) => {
      if (state.likedForumPostIds.includes(fp.id)) keys.push(`like:forum:${fp.id}`);
    });
    return keys;
  }

  function getProfileLikedVisibleKeys() {
    const keys = [];
    const vf = getValidFavorites();
    DATA.products.filter((p) => vf.shops.includes(p.id)).forEach((p) => keys.push(`fav:shops:${p.id}`));
    DATA.events.filter((e) => vf.events.includes(e.id)).forEach((e) => keys.push(`fav:events:${e.id}`));
    DATA.rentals.filter((r) => vf.rentals.includes(r.id)).forEach((r) => keys.push(`fav:rentals:${r.id}`));
    return keys;
  }

  function renderBulkBar(scope, visibleKeys, selectedSet) {
    if (!visibleKeys || visibleKeys.length === 0) return "";
    const selectedCount = visibleKeys.filter((k) => selectedSet.has(k)).length;
    const allSelected = selectedCount > 0 && selectedCount === visibleKeys.length;
    const isIndeterminate = selectedCount > 0 && !allSelected;
    return `
      <div class="lk-bulk-bar" data-bulk-scope="${esc(scope)}">
        <label class="lk-bulk-all">
          <input type="checkbox" class="lk-select-check" data-bulk-toggle-all="${esc(scope)}" ${allSelected ? "checked" : ""} data-indeterminate="${isIndeterminate ? "1" : "0"}">
          <span>${allSelected ? "Снять выбор" : "Выбрать все"}</span>
        </label>
        <button class="btn btn-sm lk-bulk-delete" type="button" data-bulk-delete="${esc(scope)}" ${selectedCount === 0 ? "disabled" : ""}>
          Удалить выбранные (${selectedCount})
        </button>
      </div>
    `;
  }

  function syncBulkIndeterminate(root) {
    if (!root) return;
    root.querySelectorAll("[data-bulk-toggle-all]").forEach((master) => {
      master.indeterminate = master.dataset.indeterminate === "1";
    });
  }

  const pendingBulkUndo = new Map();
  let bulkUndoTimer;
  let bulkUndoScope;

  function getBulkEntry(key) {
    const [type, kind, ...parts] = key.split(":");
    const id = parts.join(":");
    if (type === "fav") return { list: state.favorites[kind], id };
    if (kind === "news") {
      return { list: state.likedNewsIds, id, item: DATA.news.find((news) => news.id === id) };
    }
    if (kind === "comment") {
      const [newsId, commentId] = parts;
      const news = DATA.news.find((entry) => entry.id === newsId);
      return { list: state.likedCommentKeys, id, item: news?.comments?.find((comment) => comment.id === commentId) };
    }
    return { list: state.likedForumPostIds, id, item: DATA.forumPosts.find((post) => post.id === id) };
  }

  function bulkRollback(keys) {
    const undo = new Map(pendingBulkUndo);
    const lists = new Map(), likes = new Map();
    for (const key of keys) {
      const { list, item } = getBulkEntry(key);
      if (!lists.has(list)) lists.set(list, list.slice());
      if (item) likes.set(item, item.likes);
    }
    return () => {
      for (const [list, values] of lists) list.splice(0, list.length, ...values);
      for (const [item, count] of likes) item.likes = count;
      pendingBulkUndo.clear();
      for (const [key, value] of undo) pendingBulkUndo.set(key, value);
    };
  }

  function renderBulkChanges() {
    state.favorites = getValidFavorites();
    renderActiveView();
    renderModalContent();
    renderLkPanel();
  }

  function clearBulkUndo() {
    clearTimeout(bulkUndoTimer);
    pendingBulkUndo.clear();
    bulkUndo.classList.add("hidden");
  }

  function scheduleBulkUndoExpiry() {
    clearTimeout(bulkUndoTimer);
    if (pendingBulkUndo.size && !bulkUndo.matches(":hover, :focus-within")) {
      bulkUndoTimer = setTimeout(clearBulkUndo, 12000);
    }
  }

  function deleteBulkKeys(keys, scope, fromKeyboard) {
    if (!requireAuth("Войдите, чтобы управлять избранным и понравившимися.")) return;
    const rollback = bulkRollback(keys);
    let removed = 0;
    for (const key of keys) {
      const { list, id, item } = getBulkEntry(key);
      const index = list.indexOf(id);
      if (index === -1) continue;

      list.splice(index, 1);
      const before = item?.likes;
      const after = Math.max(0, (before || 1) - 1);
      if (item) item.likes = after;
      pendingBulkUndo.delete(key);
      pendingBulkUndo.set(key, { index, before, after });
      removed += 1;
    }
    if (!removed || !saveChange(rollback)) return;
    (scope === "lk" ? state.lkSelectedKeys : state.profileSelectedKeys).clear();

    renderBulkChanges();
    bulkUndoScope = scope;
    bulkUndoStatus.textContent = "Удалено: " + pendingBulkUndo.size;
    bulkUndo.classList.remove("hidden");
    if (fromKeyboard) bulkUndoButton.focus({ preventScroll: true });
    scheduleBulkUndoExpiry();
  }

  bulkUndoButton.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!state.session || !pendingBulkUndo.size) return;
    const rollback = bulkRollback(pendingBulkUndo.keys());
    let restored = 0;
    for (const [key, { index, before, after }] of Array.from(pendingBulkUndo).reverse()) {
      const { list, id, item } = getBulkEntry(key);
      if (list.includes(id)) continue;

      list.splice(index, 0, id);
      if (item) {
        item.likes = item.likes === after ? before : Math.max(0, (item.likes || 0) + (before || 0) - after);
      }
      restored += 1;
    }

    if (!saveChange(rollback)) return;
    const restoreFocus = document.activeElement === bulkUndoButton;
    clearBulkUndo();
    renderBulkChanges();
    if (restoreFocus) {
      const source = bulkUndoScope === "lk" && state.lkOpen ? profileDropdown : viewRoot;
      const selectAll = source.querySelector("[data-bulk-toggle-all]");
      const next = selectAll || (bulkUndoScope === "lk" ? profileBtn : viewRoot);
      next.focus({ preventScroll: true });
    }
    showToast(restored ? "Восстановлено: " + restored : "Все позиции уже восстановлены");
  });

  bulkUndo.addEventListener("pointerenter", scheduleBulkUndoExpiry);
  bulkUndo.addEventListener("pointerleave", scheduleBulkUndoExpiry);
  bulkUndo.addEventListener("focusin", scheduleBulkUndoExpiry);
  bulkUndo.addEventListener("focusout", () => queueMicrotask(scheduleBulkUndoExpiry));

  return {
    getLkVisibleKeys, getProfileLikedVisibleKeys, renderBulkBar, syncBulkIndeterminate,
    clearBulkUndo, deleteBulkKeys
  };
};
