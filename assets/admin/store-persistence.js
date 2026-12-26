"use strict";
// Persistence, normalization, snapshots, owner profile storage sync, and JSON export for EnduroAdminStore.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storePersistence = function createStorePersistence({ constants }) {
    const { STORAGE_KEY, ACCOUNTS_KEY, OWNER_PROFILE_KEY, COLLECTIONS, clone, getReviewId } = constants;
    const baseSnapshots = new WeakMap();
    let memoryFallback = null;
    let cachedRawJson = null;
    let storageWriteFailed = false;

    const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
    const LEGACY_SEED_REPORT_IDS = new Set(["local-rep-1", "local-rep-2", "local-rep-3"]);
    const LEGACY_SEED_ENTRY_IDS = new Set(["demo-rev-1", "demo-rev-2", "c101", "c102", "c201", "c301", "c401", "c601", "c801"]);
    const LEGACY_SEED_ENTRY_RE = /:(?:demo-rev-[12]|c(?:101|102|201|301|401|601|801))$/;
    const LEGACY_SEED_SIGNATURES = [
      { author: "Alex_EXC", contextAuthor: "PromoBot_99", text: "Реклама стороннего Telegram-канала и накрученный отзыв со ссылками" },
      { author: "KtmRider_MO", text: "Переход на личности и грубое оскорбление участников обсуждения" },
      { author: "MotoTrail_77", contextAuthor: "OldPriceUser", text: "Неактуальная информация о цене и наличии в магазине, модель уже обновилась" }
    ];

    function isLegacySeedEntryId(id) {
      const s = String(id || "").trim();
      if (!s) return false;
      return LEGACY_SEED_ENTRY_IDS.has(s) || LEGACY_SEED_ENTRY_RE.test(s);
    }

    function isLegacySeedReview(rv) {
      if (!rv || typeof rv !== "object") return false;
      if (isLegacySeedEntryId(rv.id)) return true;
      if (rv.author === "PromoBot_99" && String(rv.text || "").includes("Скидки на запчасти только в нашем канале")) return true;
      if (rv.author === "OldPriceUser" && String(rv.text || "").includes("Видел эти боты за 15 000")) return true;
      return false;
    }

    function isLegacySeedReport(row) {
      if (!row || typeof row !== "object") return false;
      if (row.source === "sample") return true;
      if (LEGACY_SEED_REPORT_IDS.has(String(row.id || ""))) return true;
      if (isLegacySeedEntryId(row.context?.id) || isLegacySeedEntryId(row.target)) return true;
      const bodyStr = typeof row.body === "string" ? row.body : JSON.stringify(row.body || "");
      return LEGACY_SEED_SIGNATURES.some((sig) =>
        row.author === sig.author &&
        (!sig.contextAuthor || !row.context?.author || row.context.author === sig.contextAuthor) &&
        bodyStr.includes(sig.text)
      );
    }

    function stripLegacySeedReviews(item) {
      if (!item || typeof item !== "object") return item;
      if (Array.isArray(item.reviews)) {
        const filtered = item.reviews.filter((rv) => !isLegacySeedReview(rv));
        if (filtered.length !== item.reviews.length) {
          item.reviews = filtered;
          if (filtered.length === 0) {
            item.reviewsCount = 0;
            item.rating = 0;
          }
        }
      }
      if (Array.isArray(item.comments)) {
        item.comments = item.comments.filter((c) => !isLegacySeedEntryId(c?.id));
      }
      return item;
    }

    function sanitizePlainMap(obj) {
      const out = {};
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
      for (const [k, v] of Object.entries(obj)) {
        if (UNSAFE_KEYS.has(k) || !v || typeof v !== "object") continue;
        out[k] = clone(v);
      }
      return out;
    }
    function sanitizeObjectArray(arr, requireId = false) {
      if (!Array.isArray(arr)) return [];
      return arr
        .filter((x) => x && typeof x === "object" && !Array.isArray(x) && (!requireId || x.id))
        .map(clone);
    }

    function createEmptyStore() {
      return {
        version: 1,
        overrides: { news: {}, events: {}, rentals: {}, products: {}, forumPosts: {}, channels: {} },
        created: { news: [], events: [], rentals: [], products: [], forumPosts: [], channels: [] },
        deleted: { news: [], events: [], rentals: [], products: [], forumPosts: [], channels: [] },
        publishedQueueIds: [],
        commentEdits: {},
        reports: [],
        reportMeta: {},
        deletedReportIds: [],
        decisions: [],
        hiddenEntryIds: [],
        deletedEntryIds: [],
        changeLog: [],
        settings: {
          supportUrl: "",
          featuredRentalId: "",
          ownerProfileSaved: false,
          ownerProfile: { nick: "Dedwyshka", status: "", bike: "", city: "", email: "", phone: "" }
        }
      };
    }

    function normalizeStore(raw) {
      const base = createEmptyStore();
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
      for (const k of COLLECTIONS) {
        if (raw.overrides && raw.overrides[k]) {
          const map = sanitizePlainMap(raw.overrides[k]);
          if (["rentals", "events", "products", "news"].includes(k)) {
            for (const ent of Object.values(map)) stripLegacySeedReviews(ent);
          }
          base.overrides[k] = map;
        }
        if (raw.created && Array.isArray(raw.created[k])) {
          const list = sanitizeObjectArray(raw.created[k], true);
          if (["rentals", "events", "products", "news"].includes(k)) list.forEach(stripLegacySeedReviews);
          base.created[k] = list;
        }
        if (raw.deleted && Array.isArray(raw.deleted[k])) {
          base.deleted[k] = [...new Set(raw.deleted[k].filter(Boolean).map(String))];
        }
      }
      if (Array.isArray(raw.publishedQueueIds)) base.publishedQueueIds = [...new Set(raw.publishedQueueIds.filter(Boolean).map(String))];
      if (raw.commentEdits) {
        const edits = sanitizePlainMap(raw.commentEdits);
        for (const key of Object.keys(edits)) {
          if (isLegacySeedEntryId(key)) delete edits[key];
        }
        base.commentEdits = edits;
      }
      if (Array.isArray(raw.deletedReportIds)) {
        base.deletedReportIds = [...new Set(raw.deletedReportIds.filter(Boolean).map(String))];
      }
      const deletedReportsSet = new Set(base.deletedReportIds);
      const purgedReportIds = new Set(LEGACY_SEED_REPORT_IDS);
      if (Array.isArray(raw.reports)) {
        const cleanReports = [];
        for (const r of sanitizeObjectArray(raw.reports, true)) {
          if (isLegacySeedReport(r)) {
            if (r.id) purgedReportIds.add(String(r.id));
            continue;
          }
          if (r.id && deletedReportsSet.has(String(r.id))) continue;
          cleanReports.push(r);
        }
        base.reports = cleanReports;
      }
      if (raw.reportMeta) {
        const meta = sanitizePlainMap(raw.reportMeta);
        for (const key of Object.keys(meta)) {
          if (purgedReportIds.has(key) || deletedReportsSet.has(key)) delete meta[key];
        }
        base.reportMeta = meta;
      }
      if (Array.isArray(raw.decisions)) {
        base.decisions = sanitizeObjectArray(raw.decisions, false).filter((d) => {
          const repId = String(d.reportId || d.report || "");
          const entId = String(d.entry || d.entryId || "");
          if (repId && purgedReportIds.has(repId)) return false;
          if (entId && isLegacySeedEntryId(entId)) return false;
          if (d.target && isLegacySeedEntryId(d.target)) return false;
          return true;
        });
      }
      if (Array.isArray(raw.hiddenEntryIds)) {
        base.hiddenEntryIds = [...new Set(raw.hiddenEntryIds.filter(Boolean).map(String).filter((id) => !isLegacySeedEntryId(id)))];
      }
      if (Array.isArray(raw.deletedEntryIds)) {
        base.deletedEntryIds = [...new Set(raw.deletedEntryIds.filter(Boolean).map(String).filter((id) => !isLegacySeedEntryId(id)))];
      }
      if (Array.isArray(raw.changeLog)) base.changeLog = sanitizeObjectArray(raw.changeLog, false).slice(0, 120);
      if (raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings)) {
        base.settings.supportUrl = typeof raw.settings.supportUrl === "string" ? raw.settings.supportUrl : "";
        base.settings.featuredRentalId = typeof raw.settings.featuredRentalId === "string" ? raw.settings.featuredRentalId : "";
        if (raw.settings.ownerProfile && typeof raw.settings.ownerProfile === "object" && !Array.isArray(raw.settings.ownerProfile)) {
          const cleanProf = {};
          for (const [pk, pv] of Object.entries(raw.settings.ownerProfile)) {
            if (!UNSAFE_KEYS.has(pk) && typeof pv === "string") cleanProf[pk] = pv;
          }
          base.settings.ownerProfile = { ...base.settings.ownerProfile, ...cleanProf };
          const hasSavedFields = Object.entries(cleanProf).some(([pk, pv]) => pk !== "nick" && Boolean(pv));
          base.settings.ownerProfileSaved = Boolean(raw.settings.ownerProfileSaved || hasSavedFields);
        }
      }
      return base;
    }

    function loadStore() {
      if (!storageWriteFailed) {
        try {
          if (typeof localStorage !== "undefined" && localStorage?.getItem) {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
              if (raw === cachedRawJson && memoryFallback) return memoryFallback;
              const parsed = JSON.parse(raw);
              const normalized = normalizeStore(parsed);
              memoryFallback = normalized;
              const serialized = JSON.stringify(normalized);
              if (serialized !== raw && localStorage?.setItem) {
                try {
                  localStorage.setItem(STORAGE_KEY, serialized);
                  cachedRawJson = serialized;
                } catch {
                  cachedRawJson = raw;
                }
              } else {
                cachedRawJson = raw;
              }
              return memoryFallback;
            }
          }
        } catch {
          // Fallback to in-memory store
        }
      }
      if (!memoryFallback) memoryFallback = createEmptyStore();
      return memoryFallback;
    }

    function saveStore(store) {
      const normalized = normalizeStore(store);
      memoryFallback = normalized;
      try {
        if (typeof localStorage !== "undefined" && localStorage?.setItem) {
          const serialized = JSON.stringify(normalized);
          localStorage.setItem(STORAGE_KEY, serialized);
          cachedRawJson = serialized;
          storageWriteFailed = false;
        }
      } catch {
        storageWriteFailed = true;
      }
      return normalized;
    }

    function hasStorageWriteError() {
      return storageWriteFailed;
    }

    function mutateStore(fn) {
      const store = loadStore();
      const res = fn(store);
      saveStore(store);
      return res !== undefined ? res : store;
    }

    function resetStore() {
      return saveStore(createEmptyStore());
    }

    function ensureBaseSnapshot(DATA) {
      if (!DATA || typeof DATA !== "object") return null;
      if (baseSnapshots.has(DATA)) return baseSnapshots.get(DATA);
      const snap = {
        news: clone(Array.isArray(DATA.news) ? DATA.news : []),
        newsIncomingQueue: clone(Array.isArray(DATA.newsIncomingQueue) ? DATA.newsIncomingQueue : []),
        events: clone(Array.isArray(DATA.events) ? DATA.events : []),
        rentals: clone(Array.isArray(DATA.rentals) ? DATA.rentals : []),
        products: clone(Array.isArray(DATA.products) ? DATA.products : []),
        forumPosts: clone(Array.isArray(DATA.forumPosts) ? DATA.forumPosts : []),
        channels: clone(Array.isArray(DATA.channels) ? DATA.channels : [])
      };
      baseSnapshots.set(DATA, snap);
      return snap;
    }

    function getBaseSnapshot(DATA) {
      if (!DATA || typeof DATA !== "object") return undefined;
      return baseSnapshots.get(DATA);
    }

    function mergeNestedUnique(snapItem, liveItem, field, keyFn) {
      if (!Array.isArray(liveItem?.[field]) || !liveItem[field].length) return;
      if (!Array.isArray(snapItem[field])) snapItem[field] = [];
      const seen = new Set(snapItem[field].map(keyFn));
      for (const entry of liveItem[field]) {
        if (!entry || typeof entry !== "object") continue;
        const k = keyFn(entry);
        if (!seen.has(k)) {
          snapItem[field].push(clone(entry));
          seen.add(k);
        }
      }
    }

    function syncSnapshotExternalItems(DATA) {
      const snap = ensureBaseSnapshot(DATA);
      if (!snap) return null;
      const store = loadStore();
      // Preserve newly fetched live items and live comments/replies/reviews in snapshot
      for (const kind of COLLECTIONS) {
        const liveArr = Array.isArray(DATA[kind]) ? DATA[kind] : [];
        const createdIds = new Set((store.created[kind] || []).map((x) => x.id));
        const deletedIds = new Set(store.deleted[kind] || []);
        const snapById = new Map(snap[kind].map((x) => [x.id, x]));
        for (const item of liveArr) {
          if (!item?.id || createdIds.has(item.id) || deletedIds.has(item.id) || /-adm-/.test(String(item.id))) continue;
          const existing = snapById.get(item.id);
          if (!existing) {
            const copy = clone(item);
            snap[kind].push(copy);
            snapById.set(item.id, copy);
          } else {
            // Тарифы обновляются после создания снимка, в том числе при переходе в архив.
            if (kind === "rentals" && item.liveTariffs) existing.liveTariffs = clone(item.liveTariffs);
            if (kind === "news") mergeNestedUnique(existing, item, "comments", (c) => String(c.id || `${c.author}:${c.text}`));
            else if (kind === "forumPosts") mergeNestedUnique(existing, item, "replies", (r) => String(r.id || `${r.author}:${r.text}`));
            else if (["rentals", "events", "products"].includes(kind)) mergeNestedUnique(existing, item, "reviews", (rv) => getReviewId(rv));
          }
        }
      }
      if (Array.isArray(DATA.newsIncomingQueue)) {
        const qIds = new Set(snap.newsIncomingQueue.map((x) => x.id));
        for (const qItem of DATA.newsIncomingQueue) {
          if (qItem?.id && !qIds.has(qItem.id)) {
            snap.newsIncomingQueue.push(clone(qItem));
            qIds.add(qItem.id);
          }
        }
      }
      return snap;
    }

    function syncOwnerProfileStorage(profilePatch, DATA, state) {
      const nick = profilePatch.nick || state?.session?.nick || "Dedwyshka";
      if (DATA?.users) {
        DATA.users[nick] = { ...(DATA.users[nick] || { nick }), ...profilePatch, nick };
      }
      try {
        if (typeof localStorage !== "undefined" && localStorage?.getItem) {
          const upsertProfileList = (storageKey) => {
            const raw = localStorage.getItem(storageKey);
            let parsed = [];
            try { parsed = raw ? JSON.parse(raw) : []; } catch { parsed = []; }
            const list = Array.isArray(parsed) ? parsed : [];
            const idx = list.findIndex((a) => a?.nick === nick);
            const next = { ...(idx >= 0 ? list[idx] : { nick }), ...profilePatch, nick };
            if (idx >= 0) list[idx] = next;
            else list.push(next);
            localStorage.setItem(storageKey, JSON.stringify(list));
          };
          upsertProfileList(ACCOUNTS_KEY);
          upsertProfileList(OWNER_PROFILE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
    }

    function pruneExternalEntries(DATA, ids) {
      const snap = getBaseSnapshot(DATA);
      if (!Array.isArray(ids) || !ids.length) return;
      const hidden = new Set(ids.map(String));
      const pruneTarget = (obj) => {
        if (!obj) return;
        for (const k of COLLECTIONS) {
          if (Array.isArray(obj[k])) obj[k] = obj[k].filter((x) => !hidden.has(String(x?.id || "")));
        }
        for (const p of obj.forumPosts || []) if (Array.isArray(p.replies)) p.replies = p.replies.filter((r) => !hidden.has(String(r?.id || "")));
        for (const n of obj.news || []) if (Array.isArray(n.comments)) n.comments = n.comments.filter((c) => !hidden.has(String(c?.id || "")));
        for (const k of ["rentals", "events", "products"]) {
          for (const item of obj[k] || []) if (Array.isArray(item.reviews)) item.reviews = item.reviews.filter((rv) => !hidden.has(getReviewId(rv)));
        }
      };
      if (snap) pruneTarget(snap);
      if (DATA && typeof DATA === "object") pruneTarget(DATA);
    }

    function exportJson() {
      return JSON.stringify(loadStore(), null, 2);
    }

    return {
      createEmptyStore,
      normalizeStore,
      loadStore,
      saveStore,
      mutateStore,
      resetStore,
      hasStorageWriteError,
      ensureBaseSnapshot,
      getBaseSnapshot,
      syncSnapshotExternalItems,
      pruneExternalEntries,
      syncOwnerProfileStorage,
      exportJson,
      isLegacySeedReport,
      isLegacySeedReview,
      isLegacySeedEntryId
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
