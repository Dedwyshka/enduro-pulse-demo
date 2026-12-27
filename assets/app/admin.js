"use strict";
globalThis.EnduroModules.admin = function createAdmin({
    DATA, state, clearPrivateView, ownerLogoutPending, switchPrefs, isValidEmail,
    loadAccounts, saveAccounts, loadSession, saveSession, getCurrentUser, getUserProfile, showToast,
    navigateTo, syncFromHash, updateAuthTopbar, refreshNewsFeed,
    renderModalContent, renderActiveView, completeLogin, openNewsCoverHistory, updateAdminBadge
  }) {
  const OWNER_NICK = "Dedwyshka";
  const publishedNewsFeed = document.querySelector('meta[name="enduro-news-feed"]')?.content;
  const dedicatedNewsAdmin = document.querySelector('meta[name="enduro-admin"]')?.content === "1";
  const NEWS_ADMIN_SESSION_URL = dedicatedNewsAdmin && typeof location === "object" && location?.origin && location.origin !== "null"
    ? new URL("/api/admin/session", location.origin).href
    : new URL("/api/admin/session", EnduroDeployment.api).href;
  const NEWS_ADMIN_BROWSER_URL = new URL("/api/admin/browser-session", NEWS_ADMIN_SESSION_URL).href;
  const NEWS_ADMIN_BROWSER_KEY = "enduro-pulse-admin-browser";
  const NEWS_ADMIN_CONNECT_KEY = "enduro-pulse-admin-connect";
  const NEWS_ADMIN_SESSION_KEY = "enduro-pulse-news-admin";
  const NEWS_OWNER_EMAIL_DIGEST = "3c4351758a1e3498c4c87606c885b3c32572c3d10b8cb6cc0e0c8417b7e8457e";
  const RIDER_API_URL = new URL("/api/riders/", NEWS_ADMIN_SESSION_URL).href;
  let newsAdminToken = "";
  let newsAdminLogoutProof = "";
  let newsAdminEmail = "";
  let newsAdminExpiry = Number.MAX_SAFE_INTEGER;
  let newsAdminExpiryTimer;
  let adminRefreshPending = false;

  function isLocalOrigin() {
    if (dedicatedNewsAdmin) return false;
    try {
      const loc = typeof location === "object" ? location : null;
      if (!loc) return false;
      const host = String(loc.hostname || "").toLowerCase();
      return loc.protocol === "file:" || host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    } catch {
      return false;
    }
  }

  async function ownerApi(action, data = {}, silent = false) {
    if (isLocalOrigin()) {
      return { ok: false, offline: true };
    }
    try {
      const headers = { "Content-Type": "application/json" };
      if (newsAdminToken) headers.Authorization = "Bearer " + newsAdminToken;
      const res = await fetch(RIDER_API_URL + action, {
        method: "POST", headers, credentials: "include",
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(14000) : undefined,
        body: JSON.stringify({ ...data, as: state.session?.nick || OWNER_NICK })
      });
      const result = await res.json().catch(() => null);
      if (res.ok) return result;
      return { ok: false, offline: true, status: res.status, error: result?.error || "" };
    } catch {
      return { ok: false, offline: true };
    }
  }

  function timeoutSignal(ms) {
    return typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(ms) : undefined;
  }

  function ensureOwnerSession() {
    if (!state.session || state.session.nick !== OWNER_NICK || !state.session.serverOwner) {
      state.session = { nick: OWNER_NICK, serverOwner: true };
    }
    const accounts = loadAccounts();
    const saved = accounts.find((a) => a?.nick === OWNER_NICK) || null;
    const base = getUserProfile(OWNER_NICK);
    const merged = {
      ...base,
      ...(saved || {}),
      ...(Object.hasOwn(DATA.users, OWNER_NICK) ? DATA.users[OWNER_NICK] : {}),
      nick: OWNER_NICK
    };
    if (!Number.isFinite(merged.registeredAt) || merged.registeredAt <= 0 || merged.registeredAt > Date.now()) {
      merged.registeredAt = Date.now();
    }
    DATA.users[OWNER_NICK] = merged;
    delete DATA.users[OWNER_NICK].password;
    saveSession();
    return state.session;
  }

  function syncOwnerUi() {
    if (typeof window !== "object" || !window.EnduroEditor) return;
    ensureOwnerSession();
    window.EnduroEditor.mountOwner?.({
      data: DATA,
      state,
      request: ownerApi,
      refresh: renderActiveView,
      showToast,
      navigateTo,
      openAdminReports,
      updateAdminBadge,
      nick: state.session?.nick || OWNER_NICK
    });
  }

  function createNewsCoverHistory() {
    return { batches: [], nextBefore: null, pending: [], started: false, loaded: false, reading: false, readError: false, writing: false, writeError: false };
  }
  let newsCoverHistory = createNewsCoverHistory();
  const publishedNewsCacheKey = "enduro-pulse-published-news-v3";

  function canViewNewsCoverLog() {
    return true;
  }

  function clearSiteAdminSession() {
    clearTimeout(newsAdminExpiryTimer);
    newsAdminToken = "";
    newsAdminLogoutProof = "";
    newsAdminEmail = "";
    newsAdminExpiry = Number.MAX_SAFE_INTEGER;
    try { sessionStorage.removeItem(NEWS_ADMIN_SESSION_KEY); } catch (_) {}
    ensureOwnerSession();
    syncOwnerUi();
  }

  function setSiteAdminSession(token, expiresAt, account, linkedBrowser = false, logoutProof = "") {
    if (typeof token === "string" && token) {
      newsAdminToken = token;
      try { sessionStorage.setItem(NEWS_ADMIN_SESSION_KEY, newsAdminToken); } catch (_) {}
    }
    newsAdminLogoutProof = logoutProof || "";
    if (account?.email) newsAdminEmail = account.email.trim().toLowerCase();
    if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
      newsAdminExpiry = expiresAt;
      clearTimeout(newsAdminExpiryTimer);
      if (linkedBrowser) {
        newsAdminExpiryTimer = setTimeout(() => {
          void restoreBrowserAdminSession({ background: true });
        }, Math.max(0, expiresAt - Date.now()));
      }
    }
    ensureOwnerSession();
    syncOwnerUi();
    return true;
  }

  async function disconnectSiteAdminBrowser() {
    return true;
  }

  async function restoreBrowserAdminSession({ background = false } = {}) {
    if (isLocalOrigin()) return false;
    try {
      if (localStorage.getItem(NEWS_ADMIN_BROWSER_KEY) !== "linked") return false;
      const url = new URL(NEWS_ADMIN_BROWSER_URL);
      if (background) url.searchParams.set("background", "1");
      const response = await fetch(url, {
        credentials: "include", cache: "no-store", signal: timeoutSignal(6000),
      });
      if (!response.ok) return false;
      const { token, expiresAt, account, logoutProof } = await response.json();
      if (account?.nick !== OWNER_NICK) return false;
      setSiteAdminSession(token, expiresAt, account, true, logoutProof);
      if (account?.email) getLinkedOwnerProfile(loadAccounts(), account);
      return true;
    } catch (_) {
      return false;
    }
  }

  function deviceVerified() {
    return dedicatedNewsAdmin || (Boolean(newsAdminToken) && newsAdminExpiry > Date.now());
  }

  async function acceptDevice(response) {
    if (!response.ok) return false;
    const { token, account, expiresAt, logoutProof } = await response.json();
    if (account?.nick !== OWNER_NICK || !token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
    setSiteAdminSession(token, expiresAt, account, true, logoutProof);
    try { localStorage.setItem(NEWS_ADMIN_BROWSER_KEY, "linked"); } catch {}
    return true;
  }

  async function verifyOwnerDevice(password, otp) {
    if (!password || isLocalOrigin() || dedicatedNewsAdmin || !EnduroDeployment.matches(location.href)) return false;
    const url = new URL(NEWS_ADMIN_SESSION_URL);
    url.searchParams.set("remember", "1");
    return acceptDevice(await fetch(url, {
      method: "POST", credentials: "include", redirect: "error", signal: timeoutSignal(12000),
      body: new URLSearchParams({ username: OWNER_NICK, password, otp: otp || "" })
    }));
  }

  async function connectAdminBrowser() {
    if (isLocalOrigin()) return false;
    if (!EnduroDeployment.matches(location.href)) return false;
    const currentUrl = new URL(location.href);
    if (currentUrl.searchParams.get("connect-admin") === "1") {
      currentUrl.searchParams.delete("connect-admin");
      history.replaceState(history.state, "", currentUrl);
      const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
      const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
      sessionStorage.setItem(NEWS_ADMIN_CONNECT_KEY, JSON.stringify({ verifier, hash: currentUrl.hash }));
      const connect = new URL("/connect-site", NEWS_ADMIN_SESSION_URL);
      connect.searchParams.set("challenge", challenge);
      location.replace(connect.href);
      return true;
    }
    if (currentUrl.hash.startsWith("#admin-connect=")) {
      const code = currentUrl.hash.slice("#admin-connect=".length);
      let connection = null;
      try {
        connection = JSON.parse(sessionStorage.getItem(NEWS_ADMIN_CONNECT_KEY) || "null");
      } catch (_) {
        connection = null;
      }
      try {
        sessionStorage.removeItem(NEWS_ADMIN_CONNECT_KEY);
      } catch (_) {
        // Storage may be unavailable in restricted/private contexts.
      }
      currentUrl.hash = connection?.hash?.startsWith("#/") ? connection.hash : "#/news";
      history.replaceState(history.state, "", currentUrl);
      if (connection?.verifier && code && code !== "unavailable") {
        try {
          await acceptDevice(await fetch(NEWS_ADMIN_BROWSER_URL, {
            method: "POST", credentials: "include", redirect: "error", signal: timeoutSignal(10000),
            body: new URLSearchParams({ code, verifier: connection.verifier })
          }));
        } catch { showToast("Не удалось связать устройство с профилем."); }
      }
      syncFromHash();
      return false;
    }
    return false;
  }

  async function restoreSiteAdminSession() {
    ensureOwnerSession();
    syncOwnerUi();
    if (isLocalOrigin()) return;
    if (dedicatedNewsAdmin) {
      try {
        const response = await fetch(NEWS_ADMIN_SESSION_URL, {
          credentials: "same-origin", cache: "no-store", signal: timeoutSignal(6000),
        });
        if (response.ok) {
          const { expiresAt, account, logoutProof } = await response.json();
          setSiteAdminSession("", expiresAt, account, false, logoutProof || "");
          if (account?.email) getLinkedOwnerProfile(loadAccounts(), account);
        }
      } catch (_) {
        // Работаем локально без сброса сессии владельца.
      }
      return;
    }
    if (deviceVerified() || await restoreBrowserAdminSession()) return;
    try {
      const token = sessionStorage.getItem(NEWS_ADMIN_SESSION_KEY);
      if (!token) return;
      const response = await fetch(NEWS_ADMIN_SESSION_URL, {
        headers: { Authorization: "Bearer " + token }, credentials: "omit", signal: timeoutSignal(6000),
      });
      if (response.ok) {
        const { expiresAt, account, logoutProof } = await response.json();
        setSiteAdminSession(token, expiresAt, account, false, logoutProof);
        if (account?.email) getLinkedOwnerProfile(loadAccounts(), account);
      } else if (response.status === 401) {
        try { sessionStorage.removeItem(NEWS_ADMIN_SESSION_KEY); } catch (_) {}
      }
    } catch (_) {
      // Работаем локально без сброса сессии владельца.
    }
  }

  async function isLinkedOwnerEmail(value) {
    const email = String(value || "").trim().toLowerCase();
    if (!isValidEmail(email) || !crypto.subtle) return false;
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email));
    const digest = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return digest === NEWS_OWNER_EMAIL_DIGEST;
  }

  function getLinkedOwnerProfile(accounts, account = {}) {
    const list = Array.isArray(accounts) ? accounts : [];
    const index = list.findIndex((profile) =>
      profile?.nick === OWNER_NICK ||
      (account?.email && profile?.email?.trim().toLowerCase() === String(account.email).trim().toLowerCase())
    );
    const existing = index >= 0 ? list[index] : null;
    const inMemory = Object.hasOwn(DATA.users, OWNER_NICK) ? DATA.users[OWNER_NICK] : null;
    const profile = {
      ...getUserProfile(OWNER_NICK),
      ...(existing || {}),
      ...(inMemory || {}),
      nick: OWNER_NICK,
      email: (inMemory?.email || existing?.email || account?.email || "").trim()
    };
    delete profile.password;
    DATA.users[OWNER_NICK] = profile;
    if (index >= 0) list[index] = profile;
    else list.push(profile);
    saveAccounts(list);
    return profile;
  }

  async function openAdminReports() {
    ensureOwnerSession();
    if (typeof navigateTo === "function") {
      navigateTo("#/admin/reports");
      return;
    }
    if (typeof window === "object") {
      window.EnduroEditor?.open?.({
        tab: "reports",
        data: DATA,
        state,
        request: ownerApi,
        refresh: renderActiveView,
        showToast,
        navigateTo
      });
    }
  }

  async function signInAsLinkedOwner() {
    ensureOwnerSession();
    syncOwnerUi();
    updateAuthTopbar?.();
    navigateTo?.("#/admin");
  }

  return {
    OWNER_NICK, publishedNewsFeed, dedicatedNewsAdmin, NEWS_ADMIN_SESSION_URL,
    get newsAdminToken() { return newsAdminToken; },
    get newsAdminLogoutProof() { return newsAdminLogoutProof; },
    get newsAdminExpiry() { return newsAdminExpiry; },
    get adminRefreshPending() { return adminRefreshPending; },
    set adminRefreshPending(value) { adminRefreshPending = value; },
    get newsCoverHistory() { return newsCoverHistory; }, publishedNewsCacheKey,
    ownerApi, isLocalOrigin, deviceVerified, verifyOwnerDevice, ensureOwnerSession, syncOwnerUi, canViewNewsCoverLog,
    clearSiteAdminSession, disconnectSiteAdminBrowser, connectAdminBrowser, restoreSiteAdminSession,
    isLinkedOwnerEmail, getLinkedOwnerProfile, openAdminReports, signInAsLinkedOwner
  };
};
