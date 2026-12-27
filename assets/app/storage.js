"use strict";
globalThis.EnduroModules.storage = function createStorage({ DATA, SESSION_STORAGE_KEY, USERDATA_STORAGE_KEY, ACCOUNTS_STORAGE_KEY, state, showToast }) {
  const OWNER_NICK = "Dedwyshka";
  function normalizePhone(raw) {
    let digits = String(raw || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("8") && digits.length === 11) {
      digits = "7" + digits.slice(1);
    } else if (digits.length === 10) {
      digits = "7" + digits;
    }
    return digits;
  }

  function formatRuPhone(raw) {
    let digits = String(raw || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("8")) digits = "7" + digits.slice(1);
    if (!digits.startsWith("7")) digits = "7" + digits;
    digits = digits.slice(0, 11);
    let out = "+7";
    if (digits.length > 1) out += " (" + digits.slice(1, 4);
    if (digits.length >= 4) out += ")";
    if (digits.length > 4) out += " " + digits.slice(4, 7);
    if (digits.length > 7) out += "-" + digits.slice(7, 9);
    if (digits.length > 9) out += "-" + digits.slice(9, 11);
    return out;
  }

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
  }

  function calcPasswordStrength(pass) {
    const val = String(pass || "");
    if (!val) return { score: 0, label: "", pct: 0, color: "var(--border-strong)" };
    if (val.length < 12 || val.length > 128) return { score: 1, label: "От 12 до 128 символов", pct: 33, color: "var(--bad)" };
    let pts = 0;
    if (val.length >= 6) pts += 1;
    if (val.length >= 9) pts += 1;
    if (/[A-ZА-Я]/.test(val) && /[a-zа-я]/.test(val)) pts += 1;
    if (/\d/.test(val)) pts += 1;
    if (/[^A-Za-zА-Яа-я0-9]/.test(val)) pts += 1;
    if (pts <= 1) return { score: 1, label: "Слабый", pct: 33, color: "var(--bad)" };
    if (pts <= 3) return { score: 2, label: "Средний", pct: 66, color: "var(--warn)" };
    return { score: 3, label: "Надёжный", pct: 100, color: "var(--ok)" };
  }

  // Legacy demo accounts are never accepted as credentials.
  function cleanStoredProfiles(){
    try {
      const keys=[ACCOUNTS_STORAGE_KEY,USERDATA_STORAGE_KEY,"ep-owner-profile"];
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(key?.startsWith(USERDATA_STORAGE_KEY+":"))keys.push(key);
      }
      for(const key of keys){
        try {
          const raw=localStorage.getItem(key);
          if(!raw)continue;
          const value=JSON.parse(raw);
          if(Array.isArray(value))value.forEach((v,i)=>value[i]=storedProfile(v));
          else if(value && typeof value==="object") for(const [id,v] of Object.entries(value.users||{}))value.users[id]=storedProfile(v);
          const safe=JSON.stringify(value);
          if(raw!==safe)localStorage.setItem(key,safe);
        }catch{state.profileCleanupFailed=true;}
      }
    }catch{state.profileCleanupFailed=true;}
  }

  function loadAccounts() {
    try { return JSON.parse(localStorage.getItem("ep-owner-profile") || "[]").map(storedProfile); }
    catch { return []; }
  }

  function saveAccounts(list) {
    try { localStorage.setItem("ep-owner-profile",JSON.stringify(list.map(storedProfile))); } catch {}
  }

  function legacyProfile() {
    return null;
  }

  function importDemo(){
    return false;
  }

  function isLocalDevOrigin() {
    try {
      if (typeof document === "object" && document.querySelector?.('meta[name="enduro-admin"]')?.content === "1") return false;
      const loc = typeof location === "object" ? location : null;
      if (!loc) return false;
      const host = String(loc.hostname || "").toLowerCase();
      return loc.protocol === "file:" || host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    } catch {
      return false;
    }
  }

  function prefKey() { return USERDATA_STORAGE_KEY + (state.session?.nick ? ":user:" + state.session.nick : ":guest"); }

  function loadSession() {
    try {
      const raw = window.localStorage?.getItem?.(SESSION_STORAGE_KEY)
        || window.sessionStorage?.getItem?.(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.nick === "string" && parsed.nick.trim()) {
          const nick = parsed.nick.trim();
          return parsed.serverOwner ? { nick, serverOwner: true } : { nick };
        }
      }
      if (isLocalDevOrigin() && !window.localStorage?.getItem?.("ep-logged-out")) {
        return { nick: OWNER_NICK, serverOwner: true };
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function saveSession() {
    try {
      window.sessionStorage?.removeItem?.(SESSION_STORAGE_KEY);
      window.localStorage?.removeItem?.(SESSION_STORAGE_KEY);
      if (state.session && state.session.nick) {
        window.localStorage?.removeItem?.("ep-logged-out");
        const active = state.session.serverOwner
          ? { nick: state.session.nick, serverOwner: true }
          : { nick: state.session.nick };
        const target = state.rememberMe === false ? window.sessionStorage : window.localStorage;
        target?.setItem?.(SESSION_STORAGE_KEY, JSON.stringify(active));
      }
    } catch (_) {
      // ignore
    }
  }

  function storedProfile(profile){
    const {password,...safe}=profile||{};
    return safe;
  }

  function snapshotPrefs(){
    const {notifications,seen,garage,interests,wishlist,favorites,likedNewsIds,likedCommentKeys,
      likedForumPostIds,likedForumReplyKeys,likedReviewKeys,repostedNewsIds,repostedForumIds,reportedKeys,channelsConfig,customForumTags}=state;
    return structuredClone({users:state.session?{[state.session.nick]:storedProfile(getCurrentUser())}:{},
      notifications,seen,garage,interests,wishlist,favorites,likedNewsIds,likedCommentKeys,
      likedForumPostIds,likedForumReplyKeys,likedReviewKeys,repostedNewsIds,repostedForumIds,reportedKeys,channelsConfig,customForumTags});
  }

  function loadUserData() {
    state.prefBase=null;
    try {
      let raw = window.localStorage.getItem(prefKey());
      if (!raw && state.session?.serverOwner) {
        const old = JSON.parse(localStorage.getItem(USERDATA_STORAGE_KEY)||"null");
        const profile = old?.users?.[state.session.nick];
        if(profile) raw=JSON.stringify({...old,users:{[state.session.nick]:profile}});
      }
      const saved = JSON.parse(raw||"{}");
      if (Array.isArray(saved.notifications)) state.notifications = saved.notifications;
      if (saved.seen && typeof saved.seen === "object" && !Array.isArray(saved.seen)) state.seen = saved.seen;
      if (Array.isArray(saved.garage)) state.garage = saved.garage;
      if (typeof saved.interests === "string") state.interests = saved.interests;
      const nick = state.session?.nick || "";
      if(nick && Object.hasOwn(saved.users||{},nick)){
        const base = typeof getUserProfile === "function" && !Object.hasOwn(DATA.users, nick) ? getUserProfile(nick) : {};
        DATA.users[nick]={...base,...DATA.users[nick],...storedProfile(saved.users[nick])};
      } else if (nick && state.session?.serverOwner && typeof loadAccounts === "function" && typeof getUserProfile === "function") {
        const ownerAccounts = loadAccounts();
        const savedOwner = ownerAccounts.find((a) => a?.nick === nick) || ownerAccounts[0];
        DATA.users[nick] = { ...getUserProfile(nick), ...DATA.users[nick], ...(savedOwner ? storedProfile(savedOwner) : {}), nick };
      }
      for(const field of ["likedForumReplyKeys","likedReviewKeys","reportedKeys"])if(Array.isArray(saved[field]))state[field]=saved[field];
      if (Array.isArray(saved.wishlist)) state.wishlist = saved.wishlist;
      if (saved.favorites) state.favorites = { ...state.favorites, ...saved.favorites };
      if (Array.isArray(saved.likedNewsIds)) state.likedNewsIds = saved.likedNewsIds;
      if (Array.isArray(saved.likedCommentKeys)) state.likedCommentKeys = saved.likedCommentKeys;
      if (Array.isArray(saved.likedForumPostIds)) state.likedForumPostIds = saved.likedForumPostIds;
      if (Array.isArray(saved.repostedNewsIds)) state.repostedNewsIds = saved.repostedNewsIds;
      if (Array.isArray(saved.repostedForumIds)) state.repostedForumIds = saved.repostedForumIds;
      if (Array.isArray(saved.customForumTags)) {
        const merged = [...(Array.isArray(state.customForumTags) ? state.customForumTags : []), ...saved.customForumTags]
          .map((t) => String(t || "").trim().toLowerCase())
          .filter((t) => /^#[a-zа-яё0-9_]{1,32}$/i.test(t));
        state.customForumTags = [...new Set(merged)].slice(0, 60);
      }
      if (saved.channelsConfig) state.channelsConfig = { ...state.channelsConfig, ...saved.channelsConfig };
    } catch (_) {
      // ignore
    }
    sanitizeUserData();
    state.prefBase=snapshotPrefs();
  }

  function getValidFavorites() {

    const rentalIds = new Set(DATA.rentals.map((r) => r.id));
    const uniqValid = (arr, validSet) =>
      Array.from(new Set(Array.isArray(arr) ? arr : [])).filter((id) => validSet.has(id));
    return {
      shops: [...new Set((state.favorites?.shops || []).filter(id=>typeof id==="string"&&id))],
      events: Array.from(new Set(state.favorites?.events || [])),
      rentals: uniqValid(state.favorites && state.favorites.rentals, rentalIds)
    };
  }

  function sanitizeUserData() {
    state.favorites = getValidFavorites();
    const newsIds = new Set(DATA.news.map((n) => n.id));
    const validComments = new Set();
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => validComments.add(`${n.id}:${c.id}`));
    });

    const legacySeedKeyRe = /:(?:demo-rev-[12]|c(?:101|102|201|301|401|601|801))$/;
    state.likedNewsIds = Array.from(new Set(state.likedNewsIds || [])).filter((id) => newsIds.has(id) || String(id).startsWith("live_"));
    state.likedCommentKeys = Array.from(new Set(state.likedCommentKeys || [])).filter((k) => !legacySeedKeyRe.test(String(k)) && (validComments.has(k) || String(k).startsWith("live_")));
    state.likedForumPostIds = Array.from(new Set(state.likedForumPostIds || []));
    state.likedReviewKeys = Array.from(new Set(state.likedReviewKeys || [])).filter((k) => !legacySeedKeyRe.test(String(k)));
    state.reportedKeys = Array.from(new Set(state.reportedKeys || [])).filter((k) => !legacySeedKeyRe.test(String(k)));
    state.wishlist = (state.wishlist || []).filter((w) => typeof w?.productId==="string" && w.productId);
  }

  // Apply only local edits to the newest snapshot, including explicit deletions.
  function mergePrefs(base,local,remote){
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    if(remote===undefined||same(remote,base)||same(local,remote))return local;
    if(same(local,base))return remote;
    if(Array.isArray(local)&&Array.isArray(base)&&Array.isArray(remote)){
      const key=v=>v?.id??JSON.stringify(v);
      const old=new Map(base.map(v=>[key(v),v]));
      const next=new Map(local.map(v=>[key(v),v]));
      const current=new Map(remote.map(v=>[key(v),v]));
      for(const k of old.keys())if(!next.has(k))current.delete(k);
      const added=[];
      for(const [k,v] of next){
        if(!old.has(k)&&!current.has(k))added.push(v);
        else if(!same(old.get(k),v)&&current.has(k))current.set(k,v);
      }
      return added.concat([...current.values()]);
    }
    if(local&&remote&&typeof local==="object"&&typeof remote==="object"&&!Array.isArray(local)){
      const result={...remote};
      for(const k of Object.keys(base||{}))if(!Object.hasOwn(local,k))delete result[k];
      for(const [k,v] of Object.entries(local))result[k]=mergePrefs(base?.[k],v,remote[k]);
      return result;
    }
    return local;
  }

  function settingsVersion(){
    try{
      if(!state.session?.nick)return null;
      const data=JSON.parse(localStorage.getItem(prefKey())||"{}");
      return JSON.stringify([data.users?.[state.session.nick],data.channelsConfig,data.interests]);
    }catch{return null;}
  }

  function saveUserData() {
    try {
      const key=prefKey();
      const raw=window.localStorage.getItem(key);
      const latest=JSON.parse(raw||"{}");
      const local=snapshotPrefs();
      const merged={...latest};
      for(const field of Object.keys(local)){
        merged[field]=mergePrefs(state.prefBase?.[field],local[field],latest[field]);
      }
      const rawWishlist=Array.isArray(merged.wishlist)?merged.wishlist:[];
      merged.wishlist=[...new Map(rawWishlist.map(w=>[JSON.stringify([w.productId,w.variantLabel]),w])).values()];
      const nick=state.session?.nick;
      merged.users=nick?{[nick]:storedProfile(merged.users?.[nick]||local.users[nick])}:{};
      const serialized=JSON.stringify(merged);
      if(serialized!==raw)window.localStorage.setItem(key,serialized);
      for(const field of Object.keys(local)){
        if(field!=="users"&&JSON.stringify(local[field])!==JSON.stringify(merged[field]))state[field]=merged[field];
      }
      if(nick){
        Object.assign(getCurrentUser(),merged.users[nick]);
        if(state.session?.serverOwner && typeof loadAccounts === "function" && typeof saveAccounts === "function"){
          const ownerAccounts = loadAccounts();
          const idx = ownerAccounts.findIndex((a) => a?.nick === nick);
          const cleanOwner = storedProfile(merged.users[nick]);
          if (idx >= 0) ownerAccounts[idx] = { ...ownerAccounts[idx], ...cleanOwner, nick };
          else ownerAccounts.push({ ...cleanOwner, nick });
          saveAccounts(ownerAccounts);
        }
      }
      state.prefBase=structuredClone(merged);
      return true;
    } catch (_) {
      return false;
    }
  }

  function saveChange(undo){
    if(saveUserData())return true;
    undo();
    showToast("Не удалось сохранить. Проверь доступ к хранилищу и свободное место.");
    return false;
  }

  function getCurrentUser() {
    if (!state.session?.nick) return null;
    const nick = state.session.nick;
    if (!Object.hasOwn(DATA.users, nick)) {
      const ownerAccounts = state.session.serverOwner ? loadAccounts() : [];
      const savedOwner = state.session.serverOwner
        ? (ownerAccounts.find((a) => a?.nick === nick) || (nick === OWNER_NICK ? ownerAccounts[0] : null))
        : null;
      DATA.users[nick] = { ...getUserProfile(nick), ...(savedOwner ? storedProfile(savedOwner) : {}), nick };
    }
    return DATA.users[nick];
  }

  function getInitials(nick) {
    const clean = String(nick || "EP").replace(/[^A-Za-zА-Яа-я0-9]/g, "");
    return clean.slice(0, 2).toUpperCase() || "EP";
  }

  function getUserProfile(nick) {
    if (Object.hasOwn(DATA.users,nick)) return DATA.users[nick];
    return {
      nick,
      initials: getInitials(nick),
      avatarPreset: "emblem:visor",
      avatarUrl: null,
      bannerPreset: "blank",
      bannerUrl: null,
      joinedAt: "Участник клуба",
      bike: "",
      city: "",
      status: "",
      email: "",
      phone: "",
      birthday: "",
      privacy: { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true }
    };
  }

  return {
    normalizePhone, formatRuPhone, isValidEmail, calcPasswordStrength, cleanStoredProfiles,
    loadAccounts, saveAccounts, legacyProfile, importDemo, prefKey, loadSession, saveSession,
    loadUserData, getValidFavorites, sanitizeUserData, settingsVersion, saveUserData, saveChange,
    getCurrentUser, getInitials, getUserProfile
  };
};
