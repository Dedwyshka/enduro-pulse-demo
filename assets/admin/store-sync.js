"use strict";
// Comments/reviews aggregation, settings updates, JSON import, and applying store state onto DATA/DOM.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storeSync = function createStoreSync({ constants, persistence, resolver }) {
    const { COLLECTIONS, clone, isValidHttpsUrl } = constants;
    const {
      loadStore,
      saveStore,
      mutateStore,
      syncSnapshotExternalItems,
      syncOwnerProfileStorage
    } = persistence;
    const { getAllItems, getQueueItems, getItemTitle, getItemHash } = resolver;

    function getAllCommentsAndReviews(DATA) {
      const snap = syncSnapshotExternalItems(DATA);
      const store = loadStore();
      const out = [];

      // 1. News comments
      for (const n of getAllItems("news", DATA)) {
        const snapNews = snap?.news?.find((x) => x.id === n.id);
        const baseComments = snapNews?.comments || n.comments || [];
        for (const c of baseComments) {
          const key = `comment:${n.id}:${c.id}`;
          const edit = store.commentEdits[key] || {};
          if (edit.deleted || store.deletedEntryIds.includes(c.id)) continue;
          const hidden = edit.status === "hidden" || store.hiddenEntryIds.includes(c.id);
          out.push({
            key,
            entryId: c.id,
            section: "news",
            sectionLabel: "Новости",
            typeLabel: "Комментарий к новости",
            parentId: n.id,
            parentTitle: n.title,
            openHash: `#/news/${encodeURIComponent(n.id)}`,
            author: c.author || "Участник",
            time: c.time || "",
            text: typeof edit.text === "string" ? edit.text : (c.text || ""),
            rating: null,
            status: hidden ? "hidden" : "published"
          });
        }
      }

      // 2. Forum replies
      for (const p of getAllItems("forumPosts", DATA)) {
        const snapPost = snap?.forumPosts?.find((x) => x.id === p.id);
        const baseReplies = snapPost?.replies || p.replies || [];
        for (const r of baseReplies) {
          const key = `freply:${p.id}:${r.id}`;
          const edit = store.commentEdits[key] || {};
          if (edit.deleted || store.deletedEntryIds.includes(r.id)) continue;
          const hidden = edit.status === "hidden" || store.hiddenEntryIds.includes(r.id);
          out.push({
            key,
            entryId: r.id,
            section: "forum",
            sectionLabel: "Форум",
            typeLabel: "Ответ в форуме",
            parentId: p.id,
            parentTitle: getItemTitle("forumPosts", p),
            openHash: `#/forum/${encodeURIComponent(p.id)}`,
            author: r.author || "Участник",
            time: r.time || "",
            text: typeof edit.text === "string" ? edit.text : (r.text || ""),
            rating: null,
            status: hidden ? "hidden" : "published"
          });
        }
      }

      // 3. Reviews (rentals, events, products)
      const revConfigs = [
        { kind: "rentals", section: "rentals", sectionLabel: "Прокаты МО", typeLabel: "Отзыв о прокате" },
        { kind: "events", section: "events", sectionLabel: "Прохваты и турниры", typeLabel: "Отзыв о событии" },
        { kind: "products", section: "shops", sectionLabel: "Магазины", typeLabel: "Отзыв о товаре" }
      ];
      for (const cfg of revConfigs) {
        for (const ent of getAllItems(cfg.kind, DATA)) {
          const snapEnt = snap?.[cfg.kind]?.find((x) => x.id === ent.id);
          const baseRevs = snapEnt?.reviews || ent.reviews || [];
          baseRevs.forEach((rv, idx) => {
            const rvId = String(rv.id || `idx-${idx}`);
            const key = `review:${cfg.kind}:${ent.id}:${rvId}`;
            const edit = store.commentEdits[key] || {};
            if (edit.deleted || (rv.id && store.deletedEntryIds.includes(rv.id))) return;
            const hidden = edit.status === "hidden" || (rv.id && store.hiddenEntryIds.includes(rv.id));
            out.push({
              key,
              entryId: rv.id || rvId,
              section: cfg.section,
              sectionLabel: cfg.sectionLabel,
              typeLabel: cfg.typeLabel,
              parentId: ent.id,
              parentTitle: getItemTitle(cfg.kind, ent),
              openHash: getItemHash(cfg.kind, ent.id),
              author: rv.author || "Участник",
              time: rv.time || "",
              text: typeof edit.text === "string" ? edit.text : (rv.text || ""),
              rating: Number.isFinite(Number(rv.rating)) ? Number(rv.rating) : null,
              status: hidden ? "hidden" : "published"
            });
          });
        }
      }
      return out;
    }

    function updateCommentItem(key, patch, entryId) {
      return mutateStore((s) => {
        s.commentEdits[key] = { ...(s.commentEdits[key] || {}), ...patch, updatedAt: Date.now() };
        if (entryId) {
          if (patch.status === "hidden") {
            if (!s.hiddenEntryIds.includes(entryId)) s.hiddenEntryIds.push(entryId);
          } else if (patch.status === "published") {
            s.hiddenEntryIds = s.hiddenEntryIds.filter((x) => x !== entryId);
          }
          if (patch.deleted === true) {
            if (!s.deletedEntryIds.includes(entryId)) s.deletedEntryIds.push(entryId);
          } else if (patch.deleted === false) {
            s.deletedEntryIds = s.deletedEntryIds.filter((x) => x !== entryId);
          }
        }
      });
    }

    function applyToData(DATA, state) {
      if (!DATA || typeof DATA !== "object") return;
      const snap = syncSnapshotExternalItems(DATA);
      const store = loadStore();

      // 1. Rebuild public collections (only published items visible on public pages)
      for (const kind of COLLECTIONS) {
        if (!Array.isArray(DATA[kind]) && !(store.created[kind]?.length)) continue;
        const all = getAllItems(kind, DATA);
        const visible = all.filter((item) => {
          if (item.status === "hidden" || item.status === "draft") return false;
          if (kind === "forumPosts" && (store.hiddenEntryIds.includes(item.id) || store.deletedEntryIds.includes(item.id))) return false;
          return true;
        });

        // Apply comment / reply / review edits, hiding, deletions on visible items
        if (kind === "news") {
          for (const n of visible) {
            if (!Array.isArray(n.comments)) continue;
            n.comments = n.comments
              .filter((c) => {
                const edit = store.commentEdits[`comment:${n.id}:${c.id}`];
                if (edit?.deleted || edit?.status === "hidden") return false;
                if (store.hiddenEntryIds.includes(c.id) || store.deletedEntryIds.includes(c.id)) return false;
                return true;
              })
              .map((c) => {
                const edit = store.commentEdits[`comment:${n.id}:${c.id}`];
                return edit && typeof edit.text === "string" ? { ...c, text: edit.text } : c;
              });
          }
        } else if (kind === "forumPosts") {
          for (const p of visible) {
            if (!Array.isArray(p.replies)) continue;
            p.replies = p.replies
              .filter((r) => {
                const edit = store.commentEdits[`freply:${p.id}:${r.id}`];
                if (edit?.deleted || edit?.status === "hidden") return false;
                if (store.hiddenEntryIds.includes(r.id) || store.deletedEntryIds.includes(r.id)) return false;
                return true;
              })
              .map((r) => {
                const edit = store.commentEdits[`freply:${p.id}:${r.id}`];
                return edit && typeof edit.text === "string" ? { ...r, text: edit.text } : r;
              });
          }
        } else if (["rentals", "events", "products"].includes(kind)) {
          for (const ent of visible) {
            if (!Array.isArray(ent.reviews)) continue;
            ent.reviews = ent.reviews
              .map((rv, idx) => ({ rv, rvId: String(rv.id || `idx-${idx}`) }))
              .filter(({ rv, rvId }) => {
                const edit = store.commentEdits[`review:${kind}:${ent.id}:${rvId}`];
                if (edit?.deleted || edit?.status === "hidden") return false;
                if (rv.id && (store.hiddenEntryIds.includes(rv.id) || store.deletedEntryIds.includes(rv.id))) return false;
                return true;
              })
              .map(({ rv, rvId }) => {
                const edit = store.commentEdits[`review:${kind}:${ent.id}:${rvId}`];
                return edit && typeof edit.text === "string" ? { ...rv, text: edit.text } : rv;
              });
          }
        }

        DATA[kind] = visible;
      }

      // 2. Update newsIncomingQueue
      if (snap && Array.isArray(DATA.newsIncomingQueue)) {
        DATA.newsIncomingQueue = getQueueItems(DATA);
      }

      // 3. Apply settings
      if (state && store.settings.featuredRentalId && DATA.rentals?.some((r) => r.id === store.settings.featuredRentalId)) {
        state.featuredRentalId = store.settings.featuredRentalId;
      }
      if (store.settings.ownerProfile && DATA.users) {
        const nick = store.settings.ownerProfile.nick || state?.session?.nick || "Dedwyshka";
        const hasAny = Object.entries(store.settings.ownerProfile).some(([k, v]) => k !== "nick" && Boolean(v));
        if (hasAny) {
          DATA.users[nick] = { ...(DATA.users[nick] || { nick }), ...store.settings.ownerProfile, nick };
        }
      }
      if (typeof document !== "undefined" && store.settings.supportUrl && isValidHttpsUrl(store.settings.supportUrl)) {
        const support = document.querySelector?.("#projectSupport");
        if (support) {
          const a = document.createElement("a");
          Object.assign(a, {
            href: store.settings.supportUrl,
            target: "_blank",
            className: "btn",
            rel: "noopener noreferrer",
            textContent: "Поддержать проект"
          });
          support.querySelector("[data-support-link]")?.replaceChildren(a);
          support.hidden = false;
        }
      }
    }

    function saveSettings(partialSettings, DATA, state) {
      mutateStore((s) => {
        if (partialSettings.supportUrl !== undefined) {
          s.settings.supportUrl = String(partialSettings.supportUrl || "").trim();
        }
        if (partialSettings.featuredRentalId !== undefined) {
          s.settings.featuredRentalId = String(partialSettings.featuredRentalId || "").trim();
        }
        if (partialSettings.defaultTheme !== undefined) {
          s.settings.defaultTheme = String(partialSettings.defaultTheme || "").trim();
        }
        if (partialSettings.ownerProfile && typeof partialSettings.ownerProfile === "object") {
          s.settings.ownerProfile = { ...s.settings.ownerProfile, ...clone(partialSettings.ownerProfile) };
        }
      });
      const store = loadStore();
      // Sync ownerProfile into local accounts storage so ЛК reflects edits immediately
      if (partialSettings.ownerProfile) {
        syncOwnerProfileStorage(store.settings.ownerProfile, DATA, state);
      }
      if (DATA) applyToData(DATA, state);
      return store.settings;
    }

    function importJson(jsonString, DATA, state) {
      const parsed = JSON.parse(jsonString);
      if (!parsed || typeof parsed !== "object") throw new Error("Некорректный формат резервной копии");
      const saved = saveStore(parsed);
      if (DATA) applyToData(DATA, state);
      return saved;
    }

    return {
      getAllCommentsAndReviews,
      updateCommentItem,
      saveSettings,
      importJson,
      applyToData
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
