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

  ownerApi.apiOrigin = new URL(NEWS_ADMIN_SESSION_URL).origin;
  ownerApi.getToken = () => newsAdminToken;
  ownerApi.dedicatedAdmin = dedicatedNewsAdmin;
  ownerApi.isLocal = isLocalOrigin;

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
    const isOwner = Boolean(state.session?.serverOwner);
    if (typeof document !== "undefined") {
      document.querySelector?.('#sectionNav [data-nav="admin"]')?.classList?.toggle?.("hidden", !isOwner);
      const siteEditorBtn = document.getElementById?.("siteEditor");
      if (siteEditorBtn) siteEditorBtn.hidden = !isOwner;
    }
    if (typeof window !== "object" || !window.EnduroEditor) return;
    if (!isOwner) {
      window.EnduroEditor.unmountOwner?.();
      return;
    }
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
    return Boolean(state.session?.serverOwner);
  }

  function clearSiteAdminSession(dropSession = true) {
    clearTimeout(newsAdminExpiryTimer);
    newsAdminToken = "";
    newsAdminLogoutProof = "";
    newsAdminEmail = "";
    newsAdminExpiry = 0;
    try { sessionStorage.removeItem(NEWS_ADMIN_SESSION_KEY); } catch (_) {}
    try { localStorage.removeItem(NEWS_ADMIN_BROWSER_KEY); } catch (_) {}
    if (dropSession && state.session?.serverOwner) {
      clearPrivateView();
      state.session = null;
      switchPrefs();
      saveSession();
      updateAuthTopbar();
      syncOwnerUi();
      if (state.activeTab === "admin") navigateTo("#/home");
      else renderActiveView();
      return;
    }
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

  function disconnectSiteAdminBrowser(token = "", logoutProof = "") {
    try { localStorage.removeItem(NEWS_ADMIN_BROWSER_KEY); } catch (_) {}
    if (isLocalOrigin()) return Promise.resolve(true);
    const headers = {};
    let body;
    if (logoutProof) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams({ logoutProof });
    } else if (token) {
      headers.Authorization = "Bearer " + token;
    }
    return fetch(new URL("/api/admin/browser-session/logout", NEWS_ADMIN_SESSION_URL), {
      method: "POST", headers, credentials: "include", signal: timeoutSignal(8000), body
    }).then((r) => r.ok || r.status === 204 || r.status === 401).catch(() => false);
  }

  async function restoreBrowserAdminSession({ background = false } = {}) {
    if (isLocalOrigin() || ownerLogoutPending?.()) return false;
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
      const profile = getLinkedOwnerProfile(loadAccounts(), account);
      setSiteAdminSession(token, expiresAt, account, true, logoutProof);
      if (!state.session?.serverOwner) completeLogin?.(profile, null, true);
      return true;
    } catch (_) {
      return false;
    }
  }

  const deviceVerified = () => dedicatedNewsAdmin || (Boolean(newsAdminToken) && newsAdminExpiry > Date.now());
  async function acceptDevice(response) {
    if (!response.ok) return false;
    const { token, account, expiresAt, logoutProof } = await response.json();
    if (account?.nick !== OWNER_NICK || !token || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
    setSiteAdminSession(token, expiresAt, account, true, logoutProof);
    try { localStorage.setItem(NEWS_ADMIN_BROWSER_KEY, "linked"); } catch (_) {}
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
    if (isLocalOrigin() || !EnduroDeployment.matches(location.href)) return false;
    const currentUrl = new URL(location.href);
    if (currentUrl.searchParams.get("connect-admin") === "1") {
      currentUrl.searchParams.delete("connect-admin");
      history.replaceState(history.state, "", currentUrl);
      const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
      const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
      sessionStorage.setItem(NEWS_ADMIN_CONNECT_KEY, JSON.stringify({ verifier, hash: currentUrl.hash }));
      const connect = new URL("/connect-site", NEWS_ADMIN_SESSION_URL);
      connect.searchParams.set("challenge", challenge);
      location.replace(connect.href);
      return true;
    }
    if (!currentUrl.hash.startsWith("#admin-connect=")) return false;
    const code = currentUrl.hash.slice("#admin-connect=".length);
    let connection = null;
    try { connection = JSON.parse(sessionStorage.getItem(NEWS_ADMIN_CONNECT_KEY) || "null"); } catch (_) {}
    try { sessionStorage.removeItem(NEWS_ADMIN_CONNECT_KEY); } catch (_) {}
    currentUrl.hash = connection?.hash?.startsWith("#/") ? connection.hash : "#/news";
    history.replaceState(history.state, "", currentUrl);
    if (connection?.verifier && code && code !== "unavailable") {
      try {
        await acceptDevice(await fetch(NEWS_ADMIN_BROWSER_URL, {
          method: "POST", credentials: "include", redirect: "error", signal: timeoutSignal(10000),
          body: new URLSearchParams({ code, verifier: connection.verifier })
        }));
      } catch (_) { showToast("Не удалось связать устройство с профилем."); }
    }
    syncFromHash();
    return false;
  }

  async function restoreSiteAdminSession() {
    if (isLocalOrigin()) {
      if (state.session?.serverOwner) ensureOwnerSession();
      syncOwnerUi();
      return;
    }
    if (ownerLogoutPending?.()) { syncOwnerUi(); return; }
    if (dedicatedNewsAdmin) {
      try {
        const res = await fetch(NEWS_ADMIN_SESSION_URL, { credentials: "same-origin", cache: "no-store", signal: timeoutSignal(6000) });
        if (res.ok) {
          const { expiresAt, account, logoutProof } = await res.json();
          const profile = getLinkedOwnerProfile(loadAccounts(), account);
          setSiteAdminSession("", expiresAt, account, false, logoutProof || "");
          if (!state.session?.serverOwner) completeLogin?.(profile, null, true);
        } else if (res.status === 401 && state.session?.serverOwner) clearSiteAdminSession(true);
      } catch (_) {}
      syncOwnerUi();
      return;
    }
    if (deviceVerified() || await restoreBrowserAdminSession()) return;
    try {
      const token = sessionStorage.getItem(NEWS_ADMIN_SESSION_KEY);
      if (!token) { syncOwnerUi(); return; }
      const res = await fetch(NEWS_ADMIN_SESSION_URL, { headers: { Authorization: "Bearer " + token }, credentials: "omit", signal: timeoutSignal(6000) });
      if (res.ok) {
        const { expiresAt, account, logoutProof } = await res.json();
        const profile = getLinkedOwnerProfile(loadAccounts(), account);
        setSiteAdminSession(token, expiresAt, account, false, logoutProof);
        if (!state.session?.serverOwner) completeLogin?.(profile, null, true);
      } else if (res.status === 401) {
        try { sessionStorage.removeItem(NEWS_ADMIN_SESSION_KEY); } catch (_) {}
        if (state.session?.serverOwner) clearSiteAdminSession(true);
      }
    } catch (_) {}
    syncOwnerUi();
  }

  async function isLinkedOwnerEmail(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (!raw) return false;
    if (raw === OWNER_NICK.toLowerCase()) return true;
    if (!isValidEmail(raw) || !crypto.subtle) return false;
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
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
    if (!state.session?.serverOwner) return;
    if (typeof navigateTo === "function") return navigateTo("#/admin/reports");
    if (typeof window === "object") {
      window.EnduroEditor?.open?.({ tab: "reports", data: DATA, state, request: ownerApi, refresh: renderActiveView, showToast, navigateTo });
    }
  }

  async function signInAsLinkedOwner(form, accounts, identifier, password) {
    const remember = Boolean(form?.querySelector?.("#loginRemember")?.checked);
    const setErr = (msg) => { state.authError = msg; renderModalContent(); return false; };
    if (isLocalOrigin()) {
      state.rememberMe = remember;
      state.authError = "";
      const profile = getLinkedOwnerProfile(accounts, isValidEmail(identifier) ? { email: identifier } : {});
      completeLogin(profile, `Добро пожаловать, ${profile.nick}`, true);
      syncOwnerUi();
      return true;
    }
    const otp = String(form?.querySelector?.("#ownerCode")?.value || "").trim();
    const url = new URL(NEWS_ADMIN_SESSION_URL);
    if (remember) url.searchParams.set("remember", "1");
    const body = new URLSearchParams({ username: String(identifier || "").trim(), password: String(password || "") });
    if (otp) body.set("otp", otp);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        credentials: remember || dedicatedNewsAdmin ? "include" : "omit",
        signal: timeoutSignal(14000),
        body
      });
      if (response.status === 429) return setErr("Слишком много попыток. Повтори через 10 минут.");
      if (response.status === 401) return setErr("Неверный логин, пароль или код подтверждения.");
      if (!response.ok) return setErr("Не удалось войти. Попробуй ещё раз.");
      const { token, expiresAt, account, logoutProof } = await response.json();
      if (remember && !dedicatedNewsAdmin) try { localStorage.setItem(NEWS_ADMIN_BROWSER_KEY, "linked"); } catch (_) {}
      state.rememberMe = remember;
      state.authError = "";
      const profile = getLinkedOwnerProfile(accounts, { ...account, ...(isValidEmail(identifier) ? { email: identifier } : {}) });
      setSiteAdminSession(token || "", expiresAt, account || {}, remember, logoutProof || "");
      completeLogin(profile, `Добро пожаловать, ${profile.nick}`, true);
      syncOwnerUi();
      return true;
    } catch (_) {
      return setErr("Сервер авторизации недоступен. Проверь соединение.");
    }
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
