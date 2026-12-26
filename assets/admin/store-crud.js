"use strict";
// Entity CRUD operations, incoming queue publishing, changelog recording, and undo support.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storeCrud = function createStoreCrud({ constants, persistence, resolver, sync }) {
    const {
      KIND_META,
      ENTITY_STATUSES,
      COLLECTIONS,
      clone,
      isValidHttpsUrl
    } = constants;
    const { loadStore, mutateStore, ensureBaseSnapshot, pruneExternalEntries } = persistence;
    const { mergeEntity, getItemTitle, findItemInAnySource } = resolver;
    const { applyToData } = sync;

    const LIVE_NESTED_KEYS = ["comments", "reviews", "replies"];
    function stripNestedForOverride(obj) {
      const out = clone(obj);
      if (out && typeof out === "object") {
        for (const k of LIVE_NESTED_KEYS) delete out[k];
      }
      return out;
    }

    function recordChange({ kind, target, title, field = "update", beforeValue, afterValue, snapshotBefore, snapshotAfter, author = "Dedwyshka" }) {
      const safeTitle = String(title || "").trim() || KIND_META[kind]?.singular || "Запись";
      return mutateStore((s) => {
        s.changeLog.unshift({
          id: `chg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind,
          target,
          title: safeTitle,
          field,
          beforeValue: beforeValue ?? null,
          afterValue: afterValue ?? null,
          snapshotBefore: snapshotBefore !== undefined ? clone(snapshotBefore) : undefined,
          snapshotAfter: snapshotAfter !== undefined ? clone(snapshotAfter) : undefined,
          author,
          created: Date.now()
        });
        s.changeLog = s.changeLog.slice(0, 120);
      });
    }

    function saveEntity(kind, itemData, DATA, author = "Dedwyshka") {
      if (!COLLECTIONS.includes(kind)) return null;
      ensureBaseSnapshot(DATA);
      loadStore();
      const existing = itemData.id ? findItemInAnySource(kind, itemData.id, DATA) : null;
      const isNew = !existing;
      const prefix = { news: "n", events: "e", rentals: "r", products: "p", forumPosts: "fp", channels: "ch" }[kind] || "item";
      const id = itemData.id || `${prefix}-adm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const clean = clone(itemData);
      clean.id = id;
      if (!clean.status) clean.status = "published";

      const beforeSnap = existing ? stripNestedForOverride(existing) : null;
      mutateStore((s) => {
        if (isNew) {
          s.created[kind].unshift(clean);
        } else {
          const createdIdx = s.created[kind].findIndex((x) => x.id === id);
          if (createdIdx >= 0) {
            s.created[kind][createdIdx] = mergeEntity(s.created[kind][createdIdx], clean, kind);
            delete s.overrides[kind][id];
          } else {
            s.overrides[kind][id] = { ...(s.overrides[kind][id] || {}), ...stripNestedForOverride(clean) };
          }
        }
        s.deleted[kind] = s.deleted[kind].filter((x) => x !== id);
      });

      const saved = findItemInAnySource(kind, id, DATA) || clean;
      const title = getItemTitle(kind, saved) || KIND_META[kind]?.singular || "Запись";
      recordChange({
        kind,
        target: id,
        title,
        field: isNew ? "create" : "update",
        beforeValue: isNew ? "новая запись" : getItemTitle(kind, beforeSnap),
        afterValue: title,
        snapshotBefore: beforeSnap,
        snapshotAfter: saved,
        author
      });
      return saved;
    }

    function duplicateEntity(kind, id, DATA, author = "Dedwyshka") {
      const existing = findItemInAnySource(kind, id, DATA);
      if (!existing) return null;
      const copy = clone(existing);
      delete copy.id;
      if (Array.isArray(copy.comments)) copy.comments = [];
      if (Array.isArray(copy.reviews)) copy.reviews = [];
      if (Array.isArray(copy.replies)) copy.replies = [];
      if (typeof copy.likes === "number") copy.likes = 0;
      if (copy.pinned) copy.pinned = false;
      if (copy.created) copy.created = Date.now();
      if (copy.publishedIso) copy.publishedIso = new Date().toISOString();
      if (copy.title) copy.title = `${copy.title} (копия)`;
      else if (copy.name) copy.name = `${copy.name} (копия)`;
      else if (copy.text) copy.text = `${copy.text} (копия)`;
      copy.status = "draft";
      return saveEntity(kind, copy, DATA, author);
    }

    function setEntityStatus(kind, id, status, DATA, author = "Dedwyshka") {
      if (!COLLECTIONS.includes(kind) || !Object.hasOwn(ENTITY_STATUSES, status)) return null;
      const existing = findItemInAnySource(kind, id, DATA);
      if (!existing) return null;
      const prevStatus = existing.status || "published";
      mutateStore((s) => {
        const createdIdx = s.created[kind].findIndex((x) => x.id === id);
        if (createdIdx >= 0) {
          s.created[kind][createdIdx].status = status;
        } else {
          s.overrides[kind][id] = { ...(s.overrides[kind][id] || {}), status };
        }
      });
      recordChange({
        kind,
        target: id,
        title: getItemTitle(kind, existing),
        field: "status",
        beforeValue: ENTITY_STATUSES[prevStatus] || prevStatus,
        afterValue: ENTITY_STATUSES[status] || status,
        snapshotBefore: { status: prevStatus },
        snapshotAfter: { status },
        author
      });
      return findItemInAnySource(kind, id, DATA);
    }

    function deleteEntity(kind, id, DATA, author = "Dedwyshka") {
      if (!COLLECTIONS.includes(kind)) return null;
      const existing = findItemInAnySource(kind, id, DATA);
      if (!existing) return null;
      mutateStore((s) => {
        if (!s.deleted[kind].includes(id)) s.deleted[kind].push(id);
      });
      recordChange({
        kind,
        target: id,
        title: getItemTitle(kind, existing),
        field: "delete",
        beforeValue: "активна",
        afterValue: "удалена",
        snapshotBefore: existing,
        snapshotAfter: null,
        author
      });
      return { kind, id, title: getItemTitle(kind, existing) };
    }

    function restoreDeletedEntity(kind, id) {
      if (!COLLECTIONS.includes(kind)) return;
      mutateStore((s) => {
        s.deleted[kind] = s.deleted[kind].filter((x) => x !== id);
        s.changeLog = s.changeLog.filter((c) => !(c.kind === kind && c.target === id && c.field === "delete"));
      });
    }

    function publishFromQueue(queueId, DATA, author = "Dedwyshka") {
      const snap = ensureBaseSnapshot(DATA);
      const qItem = (snap?.newsIncomingQueue || []).find((x) => x.id === queueId);
      if (!qItem) return null;
      mutateStore((s) => {
        if (!s.publishedQueueIds.includes(queueId)) s.publishedQueueIds.push(queueId);
        s.deleted.news = s.deleted.news.filter((x) => x !== queueId);
      });
      recordChange({
        kind: "news",
        target: queueId,
        title: qItem.title,
        field: "publish_queue",
        beforeValue: "очередь",
        afterValue: "опубликовано",
        author
      });
      return qItem;
    }

    function undoChange(changeId, DATA, state) {
      const store = loadStore();
      const chg = store.changeLog.find((c) => c.id === changeId);
      if (!chg) return false;
      mutateStore((s) => {
        if (COLLECTIONS.includes(chg.kind)) {
          if (chg.field === "delete") {
            s.deleted[chg.kind] = s.deleted[chg.kind].filter((x) => x !== chg.target);
          } else if (chg.field === "create") {
            s.created[chg.kind] = s.created[chg.kind].filter((x) => x.id !== chg.target);
            delete s.overrides[chg.kind][chg.target];
            if (chg.target && !s.deleted[chg.kind].includes(chg.target)) s.deleted[chg.kind].push(chg.target);
          } else if (chg.field === "publish_queue") {
            s.publishedQueueIds = s.publishedQueueIds.filter((x) => x !== chg.target);
          } else if (chg.snapshotBefore) {
            const idx = s.created[chg.kind].findIndex((x) => x.id === chg.target);
            if (idx >= 0) {
              s.created[chg.kind][idx] = mergeEntity(s.created[chg.kind][idx], chg.snapshotBefore, chg.kind);
              delete s.overrides[chg.kind][chg.target];
            } else if (chg.field === "status") {
              s.overrides[chg.kind][chg.target] = { ...(s.overrides[chg.kind][chg.target] || {}), status: chg.snapshotBefore.status };
            } else {
              s.overrides[chg.kind][chg.target] = stripNestedForOverride(chg.snapshotBefore);
            }
          }
        } else if (chg.kind === "support") {
          s.settings.supportUrl = typeof chg.beforeValue === "string" && isValidHttpsUrl(chg.beforeValue) ? chg.beforeValue : "";
        }
        s.changeLog = s.changeLog.filter((c) => c.id !== changeId);
      });
      if (chg.field === "create" && chg.target && DATA) {
        pruneExternalEntries?.(DATA, [chg.target]);
      }
      if (DATA) applyToData(DATA, state);
      return true;
    }

    return {
      recordChange,
      saveEntity,
      duplicateEntity,
      setEntityStatus,
      deleteEntity,
      restoreDeletedEntity,
      publishFromQueue,
      undoChange
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
