"use strict";
// Persistence, normalization, snapshots, owner profile storage sync, and JSON export for EnduroAdminStore.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storePersistence = function createStorePersistence({ constants }) {
    const { STORAGE_KEY, ACCOUNTS_KEY, OWNER_PROFILE_KEY, COLLECTIONS, clone } = constants;
    const baseSnapshots = new WeakMap();
    let memoryFallback = null;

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
      if (!raw || typeof raw !== "object") return base;
      for (const k of COLLECTIONS) {
        if (raw.overrides && raw.overrides[k] && typeof raw.overrides[k] === "object") {
          base.overrides[k] = clone(raw.overrides[k]);
        }
        if (raw.created && Array.isArray(raw.created[k])) {
          base.created[k] = clone(raw.created[k]);
        }
        if (raw.deleted && Array.isArray(raw.deleted[k])) {
          base.deleted[k] = [...new Set(raw.deleted[k].map(String))];
        }
      }
      if (Array.isArray(raw.publishedQueueIds)) base.publishedQueueIds = [...new Set(raw.publishedQueueIds.map(String))];
      if (raw.commentEdits && typeof raw.commentEdits === "object") base.commentEdits = clone(raw.commentEdits);
      if (Array.isArray(raw.reports)) base.reports = clone(raw.reports);
      if (raw.reportMeta && typeof raw.reportMeta === "object") base.reportMeta = clone(raw.reportMeta);
      if (Array.isArray(raw.decisions)) base.decisions = clone(raw.decisions);
      if (Array.isArray(raw.hiddenEntryIds)) base.hiddenEntryIds = [...new Set(raw.hiddenEntryIds.map(String))];
      if (Array.isArray(raw.deletedEntryIds)) base.deletedEntryIds = [...new Set(raw.deletedEntryIds.map(String))];
      if (Array.isArray(raw.changeLog)) base.changeLog = clone(raw.changeLog).slice(0, 120);
      if (raw.settings && typeof raw.settings === "object") {
        base.settings.supportUrl = typeof raw.settings.supportUrl === "string" ? raw.settings.supportUrl : "";
        base.settings.featuredRentalId = typeof raw.settings.featuredRentalId === "string" ? raw.settings.featuredRentalId : "";
        base.settings.defaultTheme = typeof raw.settings.defaultTheme === "string" ? raw.settings.defaultTheme : "";
        if (raw.settings.ownerProfile && typeof raw.settings.ownerProfile === "object") {
          base.settings.ownerProfile = { ...base.settings.ownerProfile, ...clone(raw.settings.ownerProfile) };
        }
      }
      base.samplesSeeded = Boolean(raw.samplesSeeded);
      return base;
    }

    function loadStore() {
      try {
        if (typeof localStorage !== "undefined" && localStorage?.getItem) {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) {
            memoryFallback = normalizeStore(JSON.parse(raw));
            return memoryFallback;
          }
        }
      } catch {
        // Fallback to in-memory store
      }
      if (!memoryFallback) memoryFallback = createEmptyStore();
      return memoryFallback;
    }

    function saveStore(store) {
      const normalized = normalizeStore(store);
      memoryFallback = normalized;
      try {
        if (typeof localStorage !== "undefined" && localStorage?.setItem) {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        }
      } catch {
        // Ignore quota / private browsing errors
      }
      return normalized;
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

    function syncSnapshotExternalItems(DATA) {
      const snap = ensureBaseSnapshot(DATA);
      if (!snap) return null;
      const store = loadStore();
      // Preserve any newly fetched live items (e.g., live news, catalog products, community forum posts) in snapshot
      for (const kind of COLLECTIONS) {
        const liveArr = Array.isArray(DATA[kind]) ? DATA[kind] : [];
        const createdIds = new Set((store.created[kind] || []).map((x) => x.id));
        const deletedIds = new Set(store.deleted[kind] || []);
        const snapIds = new Set(snap[kind].map((x) => x.id));
        for (const item of liveArr) {
          if (!item?.id || createdIds.has(item.id) || deletedIds.has(item.id)) continue;
          if (!snapIds.has(item.id)) {
            snap[kind].push(clone(item));
            snapIds.add(item.id);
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
          const rawAcc = localStorage.getItem(ACCOUNTS_KEY);
          const accounts = rawAcc ? JSON.parse(rawAcc) : [];
          if (Array.isArray(accounts)) {
            const idx = accounts.findIndex((a) => a?.nick === nick);
            const next = { ...(idx >= 0 ? accounts[idx] : { nick }), ...profilePatch, nick };
            if (idx >= 0) accounts[idx] = next;
            else accounts.push(next);
            localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
          }
          const rawOwner = localStorage.getItem(OWNER_PROFILE_KEY);
          const ownerObj = rawOwner ? JSON.parse(rawOwner) : {};
          localStorage.setItem(OWNER_PROFILE_KEY, JSON.stringify({ ...ownerObj, ...profilePatch, nick }));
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
      ensureBaseSnapshot,
      getBaseSnapshot,
      syncSnapshotExternalItems,
      syncOwnerProfileStorage,
      exportJson
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
