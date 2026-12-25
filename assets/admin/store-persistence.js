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
        decisions: [],
        hiddenEntryIds: [],
        deletedEntryIds: [],
        changeLog: [],
        settings: {
          supportUrl: "",
          featuredRentalId: "",
          defaultTheme: "",
          ownerProfileSaved: false,
          ownerProfile: {
            nick: "Dedwyshka",
            status: "",
            bike: "",
            city: "",
            email: "",
            phone: ""
          }
        },
        samplesSeeded: false
      };
    }

    function normalizeStore(raw) {
      const base = createEmptyStore();
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
      for (const k of COLLECTIONS) {
        if (raw.overrides && raw.overrides[k]) {
          base.overrides[k] = sanitizePlainMap(raw.overrides[k]);
        }
        if (raw.created && Array.isArray(raw.created[k])) {
          base.created[k] = sanitizeObjectArray(raw.created[k], true);
        }
        if (raw.deleted && Array.isArray(raw.deleted[k])) {
          base.deleted[k] = [...new Set(raw.deleted[k].filter(Boolean).map(String))];
        }
      }
      if (Array.isArray(raw.publishedQueueIds)) base.publishedQueueIds = [...new Set(raw.publishedQueueIds.filter(Boolean).map(String))];
      if (raw.commentEdits) base.commentEdits = sanitizePlainMap(raw.commentEdits);
      if (Array.isArray(raw.reports)) base.reports = sanitizeObjectArray(raw.reports, true);
      if (raw.reportMeta) base.reportMeta = sanitizePlainMap(raw.reportMeta);
      if (Array.isArray(raw.decisions)) base.decisions = sanitizeObjectArray(raw.decisions, false);
      if (Array.isArray(raw.hiddenEntryIds)) base.hiddenEntryIds = [...new Set(raw.hiddenEntryIds.filter(Boolean).map(String))];
      if (Array.isArray(raw.deletedEntryIds)) base.deletedEntryIds = [...new Set(raw.deletedEntryIds.filter(Boolean).map(String))];
      if (Array.isArray(raw.changeLog)) base.changeLog = sanitizeObjectArray(raw.changeLog, false).slice(0, 120);
      if (raw.settings && typeof raw.settings === "object" && !Array.isArray(raw.settings)) {
        base.settings.supportUrl = typeof raw.settings.supportUrl === "string" ? raw.settings.supportUrl : "";
        base.settings.featuredRentalId = typeof raw.settings.featuredRentalId === "string" ? raw.settings.featuredRentalId : "";
        base.settings.defaultTheme = typeof raw.settings.defaultTheme === "string" ? raw.settings.defaultTheme : "";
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
      base.samplesSeeded = Boolean(raw.samplesSeeded);
      return base;
    }

    function loadStore() {
      if (!storageWriteFailed) {
        try {
          if (typeof localStorage !== "undefined" && localStorage?.getItem) {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
              if (raw === cachedRawJson && memoryFallback) return memoryFallback;
              memoryFallback = normalizeStore(JSON.parse(raw));
              cachedRawJson = raw;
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
      const empty = createEmptyStore();
      empty.samplesSeeded = true;
      return saveStore(empty);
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
          if (!item?.id || createdIds.has(item.id) || deletedIds.has(item.id)) continue;
          const existing = snapById.get(item.id);
          if (!existing) {
            const copy = clone(item);
            snap[kind].push(copy);
            snapById.set(item.id, copy);
          } else {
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
      syncOwnerProfileStorage,
      exportJson
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
