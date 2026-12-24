"use strict";
globalThis.EnduroModules.admin = function createAdmin({
    DATA, state, clearPrivateView, ownerLogoutPending, switchPrefs, isValidEmail,
    loadAccounts, saveAccounts, loadSession, saveSession, getCurrentUser, getUserProfile, showToast,
    navigateTo, syncFromHash, updateAuthTopbar, refreshNewsFeed,
    renderModalContent, renderActiveView, completeLogin, openNewsCoverHistory
  }) {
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
  let newsAdminExpiry = 0;
  let newsAdminExpiryTimer;
  let adminRefreshPending = false;

  async function ownerApi(action, data = {}, silent = false) {
    try {
      const headers = { "Content-Type": "application/json" };
      if (newsAdminToken) headers.Authorization = "Bearer " + newsAdminToken;
      const res = await fetch(RIDER_API_URL + action, {
        method: "POST", headers, credentials: "include",
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(14000) : undefined,
        body: JSON.stringify({ ...data, as: state.session?.nick })
      });
      const result = await res.json().catch(() => null);
      if (res.ok) return result;
      if (!silent) showToast(result?.error || (action === "editor" && data.mode === "preview" ? "Предпросмотр недоступен. Повтори попытку." : "Не удалось сохранить. Попробуй ещё раз."));
      return null;
    } catch {
      if (!silent) showToast("Нет ответа сервера. Проверь соединение и повтори.");
      return null;
    }
  }

  function syncOwnerUi() {
    if (typeof window !== "object" || !window.EnduroEditor) return;
    if (!dedicatedNewsAdmin && !state.session?.serverOwner) { window.EnduroEditor.unmountOwner?.(); return; }
    window.EnduroEditor.mountOwner?.({ data: DATA, state, request: ownerApi, refresh: renderActiveView, showToast, nick: state.session?.nick || getCurrentUser()?.nick || "" });
  }

  function createNewsCoverHistory() {
    if (dedicatedNewsAdmin || state.session?.serverOwner) syncOwnerUi();

  return { batches: [], nextBefore: null, pending: [], started: false, loaded: false, reading: false, readError: false, writing: false, writeError: false };
  }
  let newsCoverHistory = createNewsCoverHistory();
  const publishedNewsCacheKey = "enduro-pulse-published-news-v3";

  function canViewNewsCoverLog() {
    return newsAdminExpiry > Date.now() && Boolean(state.session?.serverOwner)
      && getCurrentUser()?.email?.toLowerCase() === newsAdminEmail;
  }

  function clearSiteAdminSession(render = true) {
    clearTimeout(newsAdminExpiryTimer);
    newsAdminToken = "";
    newsAdminLogoutProof = "";
    newsAdminEmail = "";
    newsAdminExpiry = 0;
    newsCoverHistory = createNewsCoverHistory();
    try { sessionStorage.removeItem(NEWS_ADMIN_SESSION_KEY); } catch (_) {}
    if (state.session?.serverOwner) {
      if (typeof clearPrivateView === "function") clearPrivateView();
      state.session = null;
      if (typeof switchPrefs === "function") switchPrefs();
      saveSession();
      updateAuthTopbar();
    }
    syncOwnerUi();
    if (render) renderActiveView();
  }

  function setSiteAdminSession(token, expiresAt, account, linkedBrowser = false, logoutProof = "") {
    if (!dedicatedNewsAdmin && ownerLogoutPending()) return false;
    if ((!dedicatedNewsAdmin && (typeof token !== "string" || !token)) || !Number.isFinite(expiresAt) || expiresAt <= Date.now() || !account?.email) return false;
    newsAdminToken = typeof token === "string" ? token : "";
    newsAdminLogoutProof = logoutProof || "";
    newsAdminEmail = account.email.trim().toLowerCase();
    newsAdminExpiry = expiresAt;
    if (newsAdminToken) {
      try { sessionStorage.setItem(NEWS_ADMIN_SESSION_KEY, newsAdminToken); } catch (_) {}
    }
    clearTimeout(newsAdminExpiryTimer);
    newsAdminExpiryTimer = setTimeout(() => {
      if (dedicatedNewsAdmin) {
        clearSiteAdminSession();
        if (typeof window === "object" && window.location?.reload) window.location.reload();
      } else if (linkedBrowser) {
        void restoreBrowserAdminSession({ background: true }).then((restored) => {
          if (!restored && newsAdminExpiry <= Date.now()) clearSiteAdminSession();
        });
      } else {
        clearSiteAdminSession();
      }
    }, Math.max(0, expiresAt - Date.now()));
    syncOwnerUi();
    return true;
  }

  async function disconnectSiteAdminBrowser(token = "", proof = "") {
    if (dedicatedNewsAdmin) return true;
    try {
      if (!proof && !token && localStorage.getItem(NEWS_ADMIN_BROWSER_KEY) !== "linked") return true;
      localStorage.removeItem(NEWS_ADMIN_BROWSER_KEY);
    } catch (_) { if (!token && !proof) return false; }
    try {
      const response = await fetch(NEWS_ADMIN_BROWSER_URL + "/logout", {
        method: "POST", credentials: "include", keepalive: true,
        body: proof ? new URLSearchParams({ logoutProof: proof }) : undefined,
        headers: token && !proof ? { Authorization: "Bearer " + token } : {}, signal: AbortSignal.timeout(10000)
      });
      return proof ? response.ok && (await response.json()).revoked === true : response.ok;
    } catch { return false; }
  }

  async function restoreBrowserAdminSession({ background = false } = {}) {
    if (ownerLogoutPending()) return false;
    try {
      if (localStorage.getItem(NEWS_ADMIN_BROWSER_KEY) !== "linked") return false;
      const url = new URL(NEWS_ADMIN_BROWSER_URL);
      if (background) url.searchParams.set("background", "1");
      const response = await fetch(url, {
        credentials: "include", cache: "no-store", signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) return false;
      const { token, expiresAt, account, logoutProof } = await response.json();
      const wasAdmin = canViewNewsCoverLog();
      if (localStorage.getItem(NEWS_ADMIN_BROWSER_KEY) !== "linked" || !setSiteAdminSession(token, expiresAt, account, true, logoutProof)) return false;
      if (!canViewNewsCoverLog()) {
        state.rememberMe = true;
        completeLogin(getLinkedOwnerProfile(loadAccounts(), account), null, true);
      } else if (!wasAdmin && state.activeTab === "news") {
        renderActiveView();
      }
      syncOwnerUi();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function connectAdminBrowser() {
    if (ownerLogoutPending()) return false;
    if (!EnduroDeployment.matches(location.href)) return false;
    const currentUrl = new URL(location.href);
    if (currentUrl.searchParams.get("connect-admin") === "1") {
      currentUrl.searchParams.delete("connect-admin");
      history.replaceState(history.state, "", currentUrl);
      try {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const verifier = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
        const challenge = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
        sessionStorage.setItem(NEWS_ADMIN_CONNECT_KEY, JSON.stringify({ verifier, hash: currentUrl.hash }));
        const connectUrl = new URL("/connect-site", NEWS_ADMIN_SESSION_URL);
        connectUrl.searchParams.set("challenge", challenge);
        location.replace(connectUrl);
        return true;
      } catch (_) {
        showToast("Не удалось привязать этот браузер.");
      }
    }
    if (currentUrl.hash.startsWith("#admin-connect=")) {
      const code = new URLSearchParams(currentUrl.hash.slice(1)).get("admin-connect") || "";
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
      syncFromHash();
      if (!connection || typeof connection.verifier !== "string" || !connection.verifier) return false;
      if (code === "unavailable") {
        showToast("Сессия админки истекла. Войди в админку и повтори привязку.");
        return false;
      }
      try {
        const response = await fetch(NEWS_ADMIN_BROWSER_URL, {
          method: "POST", body: new URLSearchParams({ code, verifier: connection.verifier }),
          credentials: "include", signal: AbortSignal.timeout(10000),
        });
        if (response.ok) {
          localStorage.setItem(NEWS_ADMIN_BROWSER_KEY, "linked");
          if (await restoreBrowserAdminSession()) return false;
          localStorage.removeItem(NEWS_ADMIN_BROWSER_KEY);
        }
      } catch (_) {
        // Без подтверждённой сессии действующие права не меняются.
      }
      showToast("Не удалось привязать этот браузер.");
    }
    return false;
  }

  async function restoreSiteAdminSession() {
    if (dedicatedNewsAdmin) {
      try {
        const response = await fetch(NEWS_ADMIN_SESSION_URL, {
          credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(6000),
        });
        if (newsAdminExpiry) return;
        if (response.ok) {
          const { expiresAt, account, logoutProof } = await response.json();
          if (newsAdminExpiry) return;
          if (!state.session && setSiteAdminSession("", expiresAt, account, false, logoutProof || "")) {
            state.rememberMe = false;
            completeLogin(getLinkedOwnerProfile(loadAccounts(), account), null, true);
            syncOwnerUi();
            return;
          }
        } else if (response.status === 401) {
          clearSiteAdminSession();
          if (typeof window === "object" && window.location?.reload) window.location.reload();
          return;
        }
      } catch (_) {
        // Без подтверждения сервера права администратора не показываются.
      }
      if (!newsAdminExpiry && state.session?.serverOwner) clearSiteAdminSession();
      return;
    }
    if (ownerLogoutPending()) {
      clearSiteAdminSession(false);
      showToast("Выход владельца ждёт связи с сервером.");
      return;
    }
    if (await restoreBrowserAdminSession()) return;
    try {
      const token = sessionStorage.getItem(NEWS_ADMIN_SESSION_KEY);
      const savedOwner = state.session || loadSession();
      if (!token || !savedOwner?.serverOwner) {
        if (token || state.session?.serverOwner) clearSiteAdminSession();
        return;
      }
      const response = await fetch(NEWS_ADMIN_SESSION_URL, {
        headers: { Authorization: "Bearer " + token }, credentials: "omit", signal: AbortSignal.timeout(6000),
      });
      if (newsAdminExpiry) return;
      if (response.ok) {
        const { expiresAt, account, logoutProof } = await response.json();
        if (newsAdminExpiry) return;
        if (!state.session && setSiteAdminSession(token, expiresAt, account, false, logoutProof)) {
          state.rememberMe = false;
          completeLogin(getLinkedOwnerProfile(loadAccounts(), account), null, true);
          return;
        }
      } else if (response.status === 401) {
        try { sessionStorage.removeItem(NEWS_ADMIN_SESSION_KEY); } catch (_) {}
      }
    } catch (_) {
      // Без подтверждения сервера журнал остаётся скрытым.
    }
    if (!newsAdminExpiry && state.session?.serverOwner) clearSiteAdminSession();
  }

  async function isLinkedOwnerEmail(value) {
    const email = String(value || "").trim().toLowerCase();
    if (!isValidEmail(email) || !crypto.subtle) return false;
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email));
    const digest = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return digest === NEWS_OWNER_EMAIL_DIGEST;
  }

  function getLinkedOwnerProfile(accounts, account) {
    const index = accounts.findIndex((profile) => profile.nick === account.nick || profile.email?.trim().toLowerCase() === account.email);
    let nick = index >= 0 ? accounts[index].nick : account.nick;
    if (index < 0) {
      for (let suffix = 2; DATA.users[nick] && DATA.users[nick].email?.toLowerCase() !== account.email; suffix += 1) {
        nick = `${account.nick}_${suffix}`;
      }
    }
    const profile = { ...getUserProfile(nick), ...accounts[index], nick, email: account.email };
    delete profile.password;
    if (index >= 0) accounts[index] = profile;
    else accounts.push(profile);
    saveAccounts(accounts);
    return profile;
  }

  function submitAdminTicket(ticket) {
    const form = document.createElement("form");
    form.method = "post";
    form.action = new URL("/admin-handoff", NEWS_ADMIN_SESSION_URL).href;
    const code = document.createElement("input");
    code.type = "hidden";
    code.name = "code";
    code.value = ticket;
    form.append(code);
    document.body.append(form);
    try { form.submit(); } finally { form.remove(); }
  }

  async function openAdminReports() {
    if (!canViewNewsCoverLog()) return;
    if (dedicatedNewsAdmin) {
      if (typeof window === "object" && window.location?.assign) window.location.assign("/reports");
      return;
    }
    const token = newsAdminToken;
    try {
      const response = await fetch(NEWS_ADMIN_SESSION_URL + "?handoff=reports", {
        headers: { Authorization: "Bearer " + token }, credentials: "omit",
        cache: "no-store", signal: AbortSignal.timeout(8000)
      });
      if (response.status === 401) return showToast("Сессия истекла. Обнови страницу.");
      if (!response.ok) throw new Error("Handoff failed");
      const { ticket } = await response.json();
      if (!ticket) throw new Error("Missing ticket");
      if (token === newsAdminToken && canViewNewsCoverLog()) submitAdminTicket(ticket);
    } catch {
      showToast("Не удалось открыть жалобы. Попробуй ещё раз.");
    }
  }

  async function signInAsLinkedOwner(form, accounts, email, password) {
    try {
      const remember = !dedicatedNewsAdmin && Boolean(form.querySelector("#loginRemember")?.checked);
      const response = await fetch(NEWS_ADMIN_SESSION_URL + (remember ? "?remember=1" : ""), {
        method: "POST",
        body: new URLSearchParams({ username: email, password, otp: form.querySelector("#ownerCode")?.value || "" }),
        credentials: dedicatedNewsAdmin ? "same-origin" : remember ? "include" : "omit",
        signal: AbortSignal.timeout(10000),
      });
      if (!form.isConnected) return;
      if (response.status === 401 || response.status === 429) {
        state.authError = response.status === 429 ? "Слишком много попыток. Повтори через 10 минут." : "Проверь почту, пароль и код, если включена двухфакторная защита.";
        renderModalContent();
        return;
      }
      if (!response.ok) throw new Error("Admin sign-in unavailable");
      const { token, expiresAt, account, ticket, logoutProof } = await response.json();
      if (!form.isConnected) return;
      if (account?.email?.toLowerCase() !== email || !setSiteAdminSession(token, expiresAt, account, remember, logoutProof)) throw new Error("Invalid admin session");
      if (remember) {
        try { localStorage.setItem(NEWS_ADMIN_BROWSER_KEY, "linked"); } catch (_) {}
      } else if (!dedicatedNewsAdmin) {
        disconnectSiteAdminBrowser();
      }
      const profile = getLinkedOwnerProfile(accounts, account);
      state.rememberMe = remember;
      state.authDraftPhone = "";
      state.authError = "";
      completeLogin(profile, `Вы вошли как ${profile.nick}`, true);
      syncOwnerUi();
      try {
        if (!dedicatedNewsAdmin && ticket && sessionStorage.getItem(NEWS_ADMIN_SESSION_KEY) === token && loadSession()?.serverOwner) {
          submitAdminTicket(ticket);
          return;
        }
      } catch { /* При запрете хранения данных остаёмся на основном сайте. */ }
      navigateTo("#/news");
      openNewsCoverHistory();
      if (state.newsRefreshing) adminRefreshPending = true;
      else void refreshNewsFeed(true);
    } catch (_) {
      if (!form.isConnected) return;
      state.authError = "Не удалось связаться с сервером входа. Попробуй ещё раз.";
      renderModalContent();
    }
  }

  if (dedicatedNewsAdmin || state.session?.serverOwner) syncOwnerUi();

  return {
    publishedNewsFeed, dedicatedNewsAdmin, NEWS_ADMIN_SESSION_URL,
    get newsAdminToken() { return newsAdminToken; },
    get newsAdminLogoutProof() { return newsAdminLogoutProof; },
    get newsAdminExpiry() { return newsAdminExpiry; },
    get adminRefreshPending() { return adminRefreshPending; },
    set adminRefreshPending(value) { adminRefreshPending = value; },
    get newsCoverHistory() { return newsCoverHistory; }, publishedNewsCacheKey, canViewNewsCoverLog,
    clearSiteAdminSession, disconnectSiteAdminBrowser, connectAdminBrowser, restoreSiteAdminSession,
    isLinkedOwnerEmail, openAdminReports, signInAsLinkedOwner
  };
};
