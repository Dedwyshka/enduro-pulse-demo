"use strict";
globalThis.EnduroModules.adminHistory = function createAdminHistory({
    viewRoot, adminSession, renderNewsCoverLog
  }) {
  const NEWS_COVER_HISTORY_URL = new URL("/api/admin/cover-history", adminSession.NEWS_ADMIN_SESSION_URL).href;
  const NEWS_COVER_PENDING_KEY = "enduro-pulse-news-cover-pending";
  const NEWS_COVER_LOCAL_KEY = "enduro-pulse-news-cover-log-v1";
  const MAX_LOCAL_BATCHES = 20;

  function readLocalCoverBatches() {
    try {
      if (typeof localStorage === "undefined") return [];
      const parsed = JSON.parse(localStorage.getItem(NEWS_COVER_LOCAL_KEY) || "[]");
      return Array.isArray(parsed) ? parsed.filter((b) => b && typeof b === "object" && Array.isArray(b.entries)) : [];
    } catch (_) {
      return [];
    }
  }

  function writeLocalCoverBatches(batches) {
    try {
      if (typeof localStorage === "undefined") return;
      const trimmed = (Array.isArray(batches) ? batches : []).slice(0, MAX_LOCAL_BATCHES);
      localStorage.setItem(NEWS_COVER_LOCAL_KEY, JSON.stringify(trimmed));
    } catch (_) {}
  }

  function createNewsCoverHistory() {
    return { batches: readLocalCoverBatches(), nextBefore: null, pending: [], started: false, loaded: false, reading: false, readError: false, writing: false, writeError: false };
  }

  function updateNewsCoverHistoryView() {
    const panel = viewRoot.querySelector("[data-news-cover-log]");
    if (!panel || !adminSession.canViewNewsCoverLog()) return;
    const hadFocus = panel.contains(document.activeElement);
    const control = document.activeElement?.getAttribute("data-cover-history-action");
    panel.outerHTML = renderNewsCoverLog();
    if (hadFocus) {
      const current = viewRoot.querySelector("[data-news-cover-log]");
      if (!current) return;
      const target = Array.from(current.querySelectorAll("[data-cover-history-action]"))
        .find((button) => button.dataset.coverHistoryAction === control && !button.disabled);
      (target || current.querySelector("summary"))?.focus({ preventScroll: true });
    }
  }

  function mergeNewsCoverHistory(history, batches) {
    const incoming = Array.isArray(batches) ? batches.filter(Boolean) : [];
    const byId = new Map([...history.batches, ...incoming].map((batch) => [batch.id, batch]));
    history.batches = [...byId.values()].sort((a, b) => (b.recordedAt || 0) - (a.recordedAt || 0) || (b.sequence || 0) - (a.sequence || 0));
    writeLocalCoverBatches(history.batches);
  }

  function canRequestRemoteCoverHistory() {
    if (adminSession.isLocalOrigin?.()) return false;
    return Boolean(adminSession.dedicatedNewsAdmin || adminSession.newsAdminToken);
  }

  async function requestNewsCoverHistory(url, options = {}) {
    if (!canRequestRemoteCoverHistory()) throw new Error("Cover history is offline");
    const headers = new Headers(options.headers);
    if (!adminSession.dedicatedNewsAdmin && adminSession.newsAdminToken) {
      headers.set("Authorization", "Bearer " + adminSession.newsAdminToken);
    }
    const response = await fetch(url, {
      ...options, headers, credentials: adminSession.dedicatedNewsAdmin ? "same-origin" : "omit",
      signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(8000) : undefined,
    });
    if (response.status === 401) {
      adminSession.clearSiteAdminSession();
    }
    if (!response.ok) throw new Error("Cover history is unavailable");
    return response.json();
  }

  function rememberPendingNewsCoverHistory(history) {
    try {
      if (history.pending.length) sessionStorage.setItem(NEWS_COVER_PENDING_KEY, JSON.stringify(history.pending));
      else sessionStorage.removeItem(NEWS_COVER_PENDING_KEY);
    } catch (_) {}
  }

  function openNewsCoverHistory() {
    const history = adminSession.newsCoverHistory;
    if (!adminSession.canViewNewsCoverLog() || history.started) return;
    history.started = true;
    mergeNewsCoverHistory(history, readLocalCoverBatches());
    try {
      const pending = JSON.parse(sessionStorage.getItem(NEWS_COVER_PENDING_KEY) || "[]");
      if (Array.isArray(pending)) history.pending = pending;
    } catch (_) {}
    void loadNewsCoverHistory();
    void saveNewsCoverHistory();
  }

  async function loadNewsCoverHistory(older = false) {
    const history = adminSession.newsCoverHistory;
    if (!adminSession.canViewNewsCoverLog() || history.reading || (older && !history.nextBefore)) return;
    mergeNewsCoverHistory(history, readLocalCoverBatches());
    if (!canRequestRemoteCoverHistory()) {
      history.loaded = true;
      history.readError = false;
      updateNewsCoverHistoryView();
      return;
    }
    history.reading = true;
    history.readError = false;
    updateNewsCoverHistoryView();
    try {
      const url = new URL(NEWS_COVER_HISTORY_URL);
      if (older) url.searchParams.set("before", history.nextBefore);
      const { batches, nextBefore } = await requestNewsCoverHistory(url);
      if (history !== adminSession.newsCoverHistory) return;
      mergeNewsCoverHistory(history, batches);
      history.nextBefore = nextBefore;
      history.loaded = true;
    } catch (_) {
      history.readError = true;
    } finally {
      history.reading = false;
      if (history === adminSession.newsCoverHistory) updateNewsCoverHistoryView();
    }
  }

  async function saveNewsCoverHistory() {
    const history = adminSession.newsCoverHistory;
    if (!adminSession.canViewNewsCoverLog() || history.writing || !history.pending.length) return;
    mergeNewsCoverHistory(history, history.pending);
    history.loaded = true;
    if (!canRequestRemoteCoverHistory()) {
      history.pending.length = 0;
      rememberPendingNewsCoverHistory(history);
      updateNewsCoverHistoryView();
      return;
    }
    history.writing = true;
    history.writeError = false;
    updateNewsCoverHistoryView();
    try {
      while (history === adminSession.newsCoverHistory && adminSession.canViewNewsCoverLog() && history.pending.length) {
        const nextBatch = history.pending[0];
        const remoteEntries = Array.isArray(nextBatch?.entries)
          ? nextBatch.entries.filter((e) => e && e.outcome !== "ok")
          : [];
        if (!remoteEntries.length) {
          history.pending.shift();
          rememberPendingNewsCoverHistory(history);
          continue;
        }
        const body = JSON.stringify({ ...nextBatch, entries: remoteEntries });
        const saved = await requestNewsCoverHistory(NEWS_COVER_HISTORY_URL, {
          method: "POST", headers: { "Content-Type": "application/json" }, body,
          keepalive: new TextEncoder().encode(body).byteLength <= 60 * 1024,
        });
        if (history !== adminSession.newsCoverHistory) return;
        mergeNewsCoverHistory(history, [saved]);
        history.pending.shift();
        rememberPendingNewsCoverHistory(history);
      }
    } catch (_) {
      history.writeError = true;
    } finally {
      history.writing = false;
      if (history === adminSession.newsCoverHistory) updateNewsCoverHistoryView();
    }
  }

  // Гидратируем локальный журнал обложек сразу при инициализации (без сетевых запросов).
  if (adminSession?.newsCoverHistory) {
    mergeNewsCoverHistory(adminSession.newsCoverHistory, readLocalCoverBatches());
    if (!canRequestRemoteCoverHistory()) adminSession.newsCoverHistory.loaded = true;
  }

  return {
    createNewsCoverHistory, rememberPendingNewsCoverHistory, openNewsCoverHistory,
    loadNewsCoverHistory, saveNewsCoverHistory
  };
};
