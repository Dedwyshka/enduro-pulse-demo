"use strict";
// Comments/reviews aggregation, settings updates, JSON import, and applying store state onto DATA/DOM.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storeSync = function createStoreSync({ constants, persistence, resolver }) {
    const {
      COLLECTIONS, NEWS_CATEGORIES, EVENT_LEVELS, SHOP_CATEGORIES, ENTITY_STATUSES,
      isValidHttpsUrl, isValidImageUrl, getReviewId, clone
    } = constants;
    const {
      loadStore,
      saveStore,
      mutateStore,
      syncSnapshotExternalItems,
      syncOwnerProfileStorage,
      isLegacySeedReview,
      isLegacySeedEntryId
    } = persistence;
    const { getAllItems, getQueueItems, getItemTitle, getItemHash } = resolver;

    const NUMBER_FIELDS = new Set(["minPrice", "lat", "lng"]);
    const BOOLEAN_FIELDS = new Set(["hasGear", "hasGuide", "autoParse", "pinned"]);
    const HTTPS_FIELDS = new Set(["url", "website", "vk", "telegram"]);
    const EVENT_DETAIL_FIELDS = new Set(["description", "route", "requirements", "schedule", "cost", "meetingPoint"]);
    let serverCorrections = [];

    function setServerCorrections(rows) {
      serverCorrections = Array.isArray(rows) ? rows.filter((r) => r && typeof r === "object") : [];
    }

    function filterAndMapEntries(list, makeKey, getId, store) {
      if (!Array.isArray(list)) return list;
      const out = [];
      for (const item of list) {
        const eid = getId(item);
        const edit = store.commentEdits[makeKey(eid)];
        if (edit?.deleted || edit?.status === "hidden") continue;
        if (store.hiddenEntryIds.includes(eid) || store.deletedEntryIds.includes(eid)) continue;
        out.push(edit && typeof edit.text === "string" ? { ...item, text: edit.text } : item);
      }
      return out;
    }

    function applyOneServerCorrection(entity, kind, field, value) {
      if (typeof value !== "string") return;
      const v = value.trim();
      if (HTTPS_FIELDS.has(field)) {
        if (!isValidHttpsUrl(v)) return;
        entity[field] = v;
        return;
      }
      if (field === "image") {
        if (!isValidImageUrl(v)) return;
        entity.image = v;
        return;
      }
      if (NUMBER_FIELDS.has(field)) {
        const num = Number(v);
        if (Number.isFinite(num)) entity[field] = num;
        return;
      }
      if (BOOLEAN_FIELDS.has(field)) {
        if (["0", "1", "true", "false"].includes(v)) entity[field] = v === "1" || v === "true";
        return;
      }
      if (field === "status") {
        if (Object.hasOwn(ENTITY_STATUSES, v)) entity.status = v;
        return;
      }
      if (field === "category" && kind === "news") {
        if (Object.hasOwn(NEWS_CATEGORIES, v)) { entity.category = v; entity.categoryLabel = NEWS_CATEGORIES[v]; }
        return;
      }
      if (field === "category" && kind === "products") {
        if (Object.hasOwn(SHOP_CATEGORIES, v)) { entity.category = v; entity.categoryLabel = SHOP_CATEGORIES[v]; }
        return;
      }
      if (field === "level" && kind === "events") {
        if (Object.hasOwn(EVENT_LEVELS, v)) { entity.level = v; entity.levelLabel = EVENT_LEVELS[v]; }
        return;
      }
      if (kind === "events" && EVENT_DETAIL_FIELDS.has(field)) {
        entity.details = { ...(entity.details || {}), [field]: v };
        return;
      }
      if (kind === "news" && field === "summary") {
        entity.summary = v.split(/\n+/).map((s) => s.trim()).filter(Boolean);
        return;
      }
      if (kind === "news" && field === "fullText") {
        entity.fullText = v.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
        return;
      }
      if (kind === "rentals" && field === "freshUpdate") {
        entity.freshUpdate = { ...(entity.freshUpdate || {}), text: v };
        return;
      }
      entity[field] = v;
    }

    function getAllCommentsAndReviews(DATA) {
      const snap = syncSnapshotExternalItems(DATA);
      const store = loadStore();
      const out = [];

      // 1. News comments
      for (const n of getAllItems("news", DATA)) {
        const snapNews = snap?.news?.find((x) => x.id === n.id);
        const baseComments = snapNews?.comments || n.comments || [];
        for (const c of baseComments) {
          if (isLegacySeedEntryId?.(c?.id)) continue;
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
          baseRevs.forEach((rv) => {
            if (isLegacySeedReview?.(rv)) return;
            const rvId = getReviewId(rv);
            const key = `review:${cfg.kind}:${ent.id}:${rvId}`;
            const edit = store.commentEdits[key] || {};
            if (edit.deleted || store.deletedEntryIds.includes(rvId)) return;
            const hidden = edit.status === "hidden" || store.hiddenEntryIds.includes(rvId);
            const hasRating = rv.rating !== null && rv.rating !== undefined && rv.rating !== "" && Number.isFinite(Number(rv.rating));
            out.push({
              key,
              entryId: rvId,
              section: cfg.section,
              sectionLabel: cfg.sectionLabel,
              typeLabel: cfg.typeLabel,
              parentId: ent.id,
              parentTitle: getItemTitle(cfg.kind, ent),
              openHash: getItemHash(cfg.kind, ent.id),
              author: rv.author || "Участник",
              time: rv.time || "",
              text: typeof edit.text === "string" ? edit.text : (rv.text || ""),
              rating: hasRating ? Number(rv.rating) : null,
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

      // 1. Rebuild public collections (base + server corrections + local overrides; only published visible)
      for (const kind of COLLECTIONS) {
        if (!Array.isArray(DATA[kind]) && !(store.created[kind]?.length)) continue;
        const all = getAllItems(kind, DATA, store);
        const kindCorrections = serverCorrections.filter((r) => r.kind === kind);
        if (kindCorrections.length) {
          const byId = new Map(all.map((item) => [item.id, item]));
          const localOverrides = store.overrides[kind] || {};
          for (const row of kindCorrections) {
            const entity = byId.get(row.target);
            if (!entity) continue;
            const ov = localOverrides[row.target];
            const hasLocalField = ov && Object.hasOwn(ov, row.field);
            if (!hasLocalField) applyOneServerCorrection(entity, kind, row.field, row.value);
          }
        }
        const visible = all.filter((item) => {
          if (item.status === "hidden" || item.status === "draft") return false;
          if (store.hiddenEntryIds.includes(item.id) || store.deletedEntryIds.includes(item.id)) return false;
          return true;
        });

        // Apply comment / reply / review edits, hiding, deletions on visible items
        if (kind === "news") {
          for (const n of visible) {
            const cleanComments = Array.isArray(n.comments) ? n.comments.filter((c) => !isLegacySeedEntryId?.(c?.id)) : n.comments;
            n.comments = filterAndMapEntries(cleanComments, (id) => `comment:${n.id}:${id}`, (c) => c.id, store);
          }
        } else if (kind === "forumPosts") {
          for (const p of visible) p.replies = filterAndMapEntries(p.replies, (id) => `freply:${p.id}:${id}`, (r) => r.id, store);
        } else if (["rentals", "events", "products"].includes(kind)) {
          for (const ent of visible) {
            const cleanRevs = Array.isArray(ent.reviews) ? ent.reviews.filter((rv) => !isLegacySeedReview?.(rv)) : ent.reviews;
            ent.reviews = filterAndMapEntries(cleanRevs, (id) => `review:${kind}:${ent.id}:${id}`, getReviewId, store);
          }
        }

        DATA[kind] = visible;
      }

      // 2. Update newsIncomingQueue
      if (snap && Array.isArray(DATA.newsIncomingQueue)) {
        DATA.newsIncomingQueue = getQueueItems(DATA);
      }

      // 3. Apply settings
      if (state) {
        if (store.settings.featuredRentalId && DATA.rentals?.some((r) => r.id === store.settings.featuredRentalId)) {
          state.featuredRentalId = store.settings.featuredRentalId;
        }
        if (store.settings.defaultTheme) {
          state.theme = store.settings.defaultTheme;
        }
      }
      if (typeof document !== "undefined" && store.settings.defaultTheme) {
        document.documentElement?.setAttribute?.("data-theme", store.settings.defaultTheme);
      }
      if (store.settings.ownerProfile && DATA.users) {
        const nick = store.settings.ownerProfile.nick || state?.session?.nick || "Dedwyshka";
        if (store.settings.ownerProfileSaved) {
          DATA.users[nick] = { ...(DATA.users[nick] || { nick }), ...store.settings.ownerProfile, nick };
        } else {
          const nonEmpty = {};
          for (const [k, v] of Object.entries(store.settings.ownerProfile)) {
            if (k !== "nick" && Boolean(v)) nonEmpty[k] = v;
          }
          if (Object.keys(nonEmpty).length) {
            DATA.users[nick] = { ...(DATA.users[nick] || { nick }), ...nonEmpty, nick };
          }
        }
      }
      if (typeof document !== "undefined") {
        const support = document.querySelector?.("#projectSupport");
        if (support) {
          const serverSupport = serverCorrections.find((r) => r.kind === "support" && r.field === "url" && isValidHttpsUrl(r.value));
          const resolvedUrl = isValidHttpsUrl(store.settings.supportUrl)
            ? store.settings.supportUrl
            : (store.settings.supportUrl === "" && serverSupport ? serverSupport.value : "");
          if (resolvedUrl) {
            const a = document.createElement("a");
            Object.assign(a, {
              href: resolvedUrl,
              target: "_blank",
              className: "btn",
              rel: "noopener noreferrer",
              textContent: "Поддержать проект"
            });
            support.querySelector("[data-support-link]")?.replaceChildren(a);
            support.hidden = false;
          } else {
            support.querySelector("[data-support-link]")?.replaceChildren();
            support.hidden = true;
          }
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
          s.settings.ownerProfileSaved = true;
        }
      });
      const store = loadStore();
      if (state && partialSettings.featuredRentalId === "") {
        state.featuredRentalId = DATA?.rentals?.[0]?.id || "";
      }
      if (partialSettings.supportUrl === "") {
        serverCorrections = serverCorrections.filter((r) => !(r.kind === "support" && r.field === "url"));
      }
      // Sync ownerProfile into local accounts storage so ЛК reflects edits immediately
      if (partialSettings.ownerProfile) {
        syncOwnerProfileStorage(store.settings.ownerProfile, DATA, state);
      }
      if (DATA) applyToData(DATA, state);
      return store.settings;
    }

    function importJson(jsonString, DATA, state) {
      const parsed = JSON.parse(jsonString);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Некорректный формат резервной копии");
      }
      const expectedKeys = ["version", "overrides", "created", "deleted", "reports", "settings", "changeLog", "decisions", "commentEdits"];
      if (!expectedKeys.some((k) => Object.hasOwn(parsed, k))) {
        throw new Error("Файл не содержит данных резервной копии админки");
      }
      const saved = saveStore(parsed);
      if (saved.settings?.ownerProfileSaved) {
        syncOwnerProfileStorage(saved.settings.ownerProfile, DATA, state);
      }
      if (DATA) applyToData(DATA, state);
      return saved;
    }

    return {
      getAllCommentsAndReviews,
      updateCommentItem,
      saveSettings,
      importJson,
      setServerCorrections,
      getServerCorrections: () => serverCorrections,
      applyToData
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
