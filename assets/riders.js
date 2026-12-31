"use strict";
// Community client, initialized after the main application state.
window.createRiderClub = function ({state, DATA, esc, showToast, saveUserData, renderNotifications,
  getUserProfile, renderActiveView, requireAuth, navigateTo, access, endpoint, yandexTiles, loadMap, testTransport}) {
  let entries = [], recentEntries = [], reputation = [], joins = [], lastNetworkError = null;
  const LOCAL_KEY = "ep_local_club_entries_v1", AUTH_WRITES = new Set(["publish","prefsGet","prefsSave","newsLike","join","respect","visibility","editEntry","removeEntry","bump","editReview"]);
  const money = n => Number(n).toLocaleString("ru-RU") + " ₽", terms = s => String(s || "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
  const reqSignal = sig => typeof AbortSignal?.timeout === "function" ? (sig && typeof AbortSignal.any === "function" ? AbortSignal.any([sig, AbortSignal.timeout(14000)]) : sig || AbortSignal.timeout(14000)) : sig;
  const isDedicated = () => typeof document === "object" && document.querySelector?.('meta[name="enduro-admin"]')?.content === "1";
  const isLocalOrigin = () => { try { if (isDedicated() || typeof location !== "object" || !location?.hostname) return false; const h = String(location.hostname).toLowerCase(); return location.protocol === "file:" || h === "localhost" || h === "127.0.0.1" || h === "[::1]"; } catch { return false; } };
  const ownerOffline = () => Boolean(state.session?.serverOwner && !isDedicated() && typeof location === "object" && location?.hostname && (isLocalOrigin() || !access?.()));
  const readLocal = () => { try { const p = typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]") : []; return Array.isArray(p) ? p.filter(x => x && typeof x === "object" && x.id) : []; } catch { return []; } };
  const writeLocal = list => { try { if (typeof localStorage !== "undefined") localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, 500))); } catch {} };
  const saveLocalEntry = row => writeLocal([row, ...readLocal().filter(x => x.id !== row.id)]);
  const updateLocalEntry = (id, patch) => { const list = readLocal(), i = list.findIndex(x => x.id === id); if (i < 0) return false; list[i] = { ...list[i], ...patch }; writeLocal(list); return true; };
  const pruneLocal = ids => { if (!ids?.length) return; const h = new Set(ids.map(String)), list = readLocal(), next = list.filter(x => !h.has(String(x.id)) && !(x.kind === "reply" && h.has(String(x.target)))); if (next.length !== list.length) writeLocal(next); };

  const netFail = (action, reason, silent, signal, toast) => {
    if (!signal?.aborted) { lastNetworkError = { action, reason, at: Date.now() }; window.EnduroDiagnostics?.count("api_error", { action, reason }); }
    if (!silent && !signal?.aborted && !state.session?.serverOwner) showToast(toast);
    return null;
  };
  async function request(action, data = {}, silent = false, signal) {
    if (!endpoint || typeof fetch !== "function" || isLocalOrigin() || (ownerOffline() && AUTH_WRITES.has(action))) return null;
    if (typeof navigator === "object" && navigator.onLine === false) return netFail(action, "offline", silent, signal, "Нет подключения к сети. Проверь интернет и повтори попытку.");
    try {
      const headers = { "Content-Type": "application/json" };
      if (access?.()) headers.Authorization = "Bearer " + access();
      const res = await fetch(endpoint + action, {
        method: "POST", headers, credentials: "include", signal: reqSignal(signal),
        body: JSON.stringify({ ...data, as: state.session?.nick, profile: action === "load" && state.activeTab === "profile" ? state.viewingProfileNick : undefined })
      });
      const result = await res.json().catch(() => null);
      if (signal?.aborted) return null;
      if (!res.ok) {
        if (res.status >= 500) { lastNetworkError = { action, reason: "http_" + res.status, at: Date.now() }; window.EnduroDiagnostics?.count("api_error", { action, status: res.status }); }
        if (action === "publish" && data.kind === "post" && result?.retryAfter) {
          const btn = document.querySelector("#forumComposerForm [type=submit]");
          if (btn) {
            const until = Date.now() + result.retryAfter * 1000;
            const tick = () => { if (!btn.isConnected) return; const s = Math.ceil((until - Date.now()) / 1000); btn.disabled = s > 0; btn.textContent = s > 0 ? "Новая тема через " + s + " с" : "Опубликовать"; if (s > 0) setTimeout(tick, 1000); };
            tick();
          }
        }
        if (!silent && !(res.status === 401 && state.session?.serverOwner)) showToast(result?.error || (action === "editor" && data.mode === "preview" ? "Предпросмотр недоступен. Повтори попытку." : "Не удалось сохранить. Попробуй ещё раз."));
        return null;
      }
      lastNetworkError = null;
      return result;
    } catch (err) {
      const timeout = err?.name === "TimeoutError";
      return netFail(action, timeout ? "timeout" : "network", silent, signal, timeout ? "Сервер долго не отвечает. Проверь данные перед повтором." : "Нет ответа сервера. Результат неизвестен. Проверь данные перед повтором.");
    }
  }

  function notify(id, title, meta, nav, targetId, extra = {}) {
    if (!state.session || Object.hasOwn(state.seen, id)) return;
    state.seen[id] = Date.now();
    if (!state.channelsConfig.site) return;
    testTransport?.({ id, nav });
    state.notifications.unshift({ id, title, meta, nav, targetId, unread: true, time: new Date().toLocaleString("ru-RU"), ...extra });
    state.notifications.length = Math.min(80, state.notifications.length);
  }

  function evaluate() {
    const nick = state.session?.nick;
    if (!nick) return;
    const byId = new Map(entries.map(x => [x.id, x]));
    // Only the latest page can generate alerts. Archive rows still resolve parents.
    for (const entry of recentEntries) {
      if (entry.author === nick || !["reply", "post", "comment"].includes(entry.kind)) continue;
      const parent = byId.get(entry.target);
      const reply = entry.replyTo === nick || parent?.author === nick;
      const mentioned = [...String(entry.text || "").matchAll(/(?:^|[^\p{L}\p{N}_@-])@([\p{L}][\p{L}\p{N}_-]*)/gu)]
        .some(match => match[1].toLowerCase() === nick.toLowerCase());
      if (reply || mentioned) {
        const forum = entry.kind !== "comment";
        const target = entry.kind === "post" ? entry.id : entry.target;
        notify(entry.id, entry.author + (reply ? " ответил" : " упомянул тебя"), (entry.text || "Стикер").slice(0, 100),
          forum ? "forum" : "news", target, { openThread: forum, openComments: !forum });
      }
    }
    for (const wish of state.wishlist) {
      const p = DATA.products.find(x => x.id === wish.productId);
      const idx = p?.variants.findIndex(v => v.label === wish.variantLabel);
      if (!(idx >= 0)) continue;
      const { isGroupedShopVariant, shopFieldIsConfirmed } = globalThis.EnduroMarket;
      if (isGroupedShopVariant(p.variants[idx])) continue;
      const now = Date.now();
      const offers = p.variants[idx].offers || [];
      const stock = offers.filter(o => typeof o.inStock === "boolean" && shopFieldIsConfirmed(o, "stock", now));
      if (!stock.length) continue;
      const best = stock.filter(o => o.inStock === true && o.price > 0 && shopFieldIsConfirmed(o, "price", now)).sort((a, b) => a.price - b.price)[0];
      const key = "price:" + wish.id;
      const prev = state.seen[key];
      const available = stock.some(o => o.inStock === true);
      const absent = stock.length === offers.length && stock.every(o => o.inStock === false);
      const price = best?.price;
      const previous = typeof prev === "number" ? prev : prev?.price;
      const before = typeof prev === "number" ? prev > 0 : prev?.available;
      const hit = wish.mode === "instock" ? available && before === false :
        wish.mode === "below" ? wish.targetPrice > 0 && price <= wish.targetPrice && (previous > wish.targetPrice || (previous == null && before === false)) :
        wish.mode === "discount" && previous > 0 && price < previous;
      if (hit) {
        const observed = wish.mode === "instock"
          ? Math.max(...stock.filter(o => o.inStock === true).map(o => Date.parse(o.stockCheckedAt)))
          : Date.parse(best.priceCheckedAt);
        notify(key + ":" + wish.mode + ":" + observed + ":" + (wish.mode === "instock" ? "stock" : price), p.name,
          wish.variantLabel + (price ? " · " + money(price) : " · В наличии"), "shops", p.id, { variantIdx: idx });
      }
      state.seen[key] = { price: price ?? previous, available: available ? true : absent ? false : before };
    }
    for (const ev of DATA.events) {
      const key = "race:" + ev.id, prev = state.seen[key], statusKey = key + ":status";
      if (!state.favorites.events.includes(ev.id) && !joins.some(j => j.mine && j.event === ev.id)) {
        delete state.seen[key]; delete state.seen[statusKey]; continue;
      }
      if (ev.stale || !ev.startDate) continue;
      const moved = prev && prev !== ev.startDate;
      const status = ev.registrationStatus && ev.registrationStatus !== "unknown" ? ev.registrationStatus : null;
      const changed = status && state.seen[statusKey] && state.seen[statusKey] !== status;
      const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
      const days = (Date.parse(ev.startDate) - Date.parse(today)) / 86400000;
      const soon = "soon:" + key + ev.startDate;
      if (moved || changed) {
        const revision = state.seen[key + ":revision"] = (state.seen[key + ":revision"] || 0) + 1;
        const title = changed ? (moved ? "Дата и статус изменились" : "Статус изменился") : "Дата изменилась";
        notify(key + ":" + revision + ":" + ev.startDate, title, [ev.title, ev.startDate, changed && ev.registrationLabel].filter(Boolean).join(" · "), "events", ev.id);
        if (days >= 0 && days <= 2) state.seen[soon] = Date.now();
      } else if (days >= 0 && days <= 2 && status !== "cancelled") {
        notify(soon, "Скоро старт", ev.title + " · " + ev.startDate, "events", ev.id);
      }
      if (status) state.seen[statusKey] = status;
      state.seen[key] = ev.startDate;
    }
    saveUserData();
    renderNotifications();
  }

  let nextCursor = null, ratings = [], pending = readLocal(), loadedOlder = false, prefsSyncedFor = null, prefsTimer = null, lastPrefsJson = "";
  if (pending.length) entries = pending.slice();
  const operations = new Map(), baseline = new WeakMap();
  const buildPrefsPayload = () => ({
    v: 1, garage: Array.isArray(state.garage) ? state.garage : [], wishlist: Array.isArray(state.wishlist) ? state.wishlist : [],
    favorites: { shops: [...(state.favorites?.shops || [])], rentals: [...(state.favorites?.rentals || [])], events: [...(state.favorites?.events || [])] },
    interests: typeof state.interests === "string" ? state.interests : ""
  });
  const clearPrefsTimer = () => { if (prefsTimer && typeof clearTimeout === "function") clearTimeout(prefsTimer); prefsTimer = null; };
  function schedulePrefsSave(delay = 450) {
    if (!endpoint || typeof fetch !== "function" || typeof setTimeout !== "function" || !state.session?.nick) return;
    const nick = state.session.nick;
    clearPrefsTimer();
    prefsTimer = setTimeout(async () => {
      if (state.session?.nick !== nick) return;
      const payload = buildPrefsPayload(), raw = JSON.stringify(payload);
      if (raw === lastPrefsJson || (typeof TextEncoder === "function" ? new TextEncoder().encode(raw).length : raw.length) > 60000) return;
      const saved = await request("prefsSave", { payload }, true);
      if (saved?.ok && state.session?.nick === nick) lastPrefsJson = raw;
    }, delay);
  }
  async function pullPrefs(nick = state.session?.nick) {
    if (!nick || !endpoint || typeof fetch !== "function" || state.session?.nick !== nick) return false;
    const res = await request("prefsGet", {}, true);
    if (!res || state.session?.nick !== nick) return false;
    const remote = res.payload;
    if (remote && typeof remote === "object" && !Array.isArray(remote)) {
      const before = JSON.stringify(buildPrefsPayload());
      const mergeUniq = (cur, inc, key) => {
        const seen = new Set((cur || []).map(key));
        return [...(cur || []), ...(Array.isArray(inc) ? inc.filter(x => x && !seen.has(key(x))) : [])];
      };
      if (Array.isArray(remote.garage) && remote.garage.length) {
        const maxYr = new Date().getFullYear() + 1;
        state.garage = mergeUniq(state.garage, remote.garage.map(b => ({ model: String(b?.model || "").trim().slice(0, 120), year: Number(b?.year) })).filter(b => b.model && Number.isInteger(b.year) && b.year >= 1960 && b.year <= maxYr), b => `${b?.model || ""}:${b?.year || ""}`);
      }
      if (Array.isArray(remote.wishlist) && remote.wishlist.length) state.wishlist = mergeUniq(state.wishlist, remote.wishlist, w => `${w?.productId || ""}:${w?.variantLabel || ""}`);
      if (remote.favorites && typeof remote.favorites === "object") {
        state.favorites ||= { shops: [], rentals: [], events: [] };
        for (const k of ["shops", "rentals", "events"]) if (Array.isArray(remote.favorites[k])) state.favorites[k] = [...new Set([...(state.favorites[k] || []), ...remote.favorites[k].filter(x => typeof x === "string" && x)])];
      }
      if (typeof remote.interests === "string" && remote.interests && !state.interests) state.interests = remote.interests;
      const after = JSON.stringify(buildPrefsPayload());
      lastPrefsJson = after;
      if (after !== before) { saveUserData?.(); renderActiveView?.(); }
      return true;
    }
    const local = buildPrefsPayload(), raw = JSON.stringify(local);
    lastPrefsJson = raw;
    if (remote === null && (local.garage.length || local.wishlist.length || local.favorites.shops.length || local.favorites.rentals.length || local.favorites.events.length || local.interests)) {
      lastPrefsJson = "";
      schedulePrefsSave(400);
    }
    return true;
  }

  function rememberRating(parent) {
    if (!baseline.has(parent)) { const count = parent.reviewsCount ?? parent.reviews?.length ?? 0; baseline.set(parent, { count, points: count * (parent.rating || 0) }); }
    return baseline.get(parent);
  }

  function merge() {
    if (!pending.length && !ratings.length) return;
    const indexes = new Map(), known = new WeakMap();
    const lookup = field => indexes.get(field) || (indexes.set(field, new Map((DATA[field] || []).map(x => [x.id, x]))), indexes.get(field));
    const format = x => ({ ...x, time: x.created != null && Number.isFinite(new Date(x.created).getTime()) ? new Date(x.created).toLocaleString("ru-RU") : "Дата неизвестна", likes: 0 });
    const adminStore = typeof window !== "undefined" ? window.EnduroAdminStore?.loadStore?.() : null;
    const blockedIds = adminStore ? new Set([...(adminStore.deleted?.forumPosts || []), ...(adminStore.hiddenEntryIds || []), ...(adminStore.deletedEntryIds || [])]) : null;
    const posts = lookup("forumPosts"), fresh = [];
    for (const x of pending) {
      if (x.kind !== "post" || posts.has(x.id) || blockedIds?.has(x.id)) continue;
      const post = { ...format(x), handle: "@" + x.author, replies: [], reposts: 0, views: 0, accent: "#ff493e" };
      posts.set(x.id, post); fresh.push(post);
    }
    if (fresh.length) { DATA.forumPosts.unshift(...fresh); DATA.forumPosts.sort((a, b) => (b.created || 0) - (a.created || 0)); }
    const waiting = [];
    for (const x of [...pending].reverse()) {
      const review = ["products", "events", "rentals"].includes(x.kind);
      const field = review ? x.kind : x.kind === "reply" ? "forumPosts" : x.kind === "comment" ? "news" : null;
      if (!field || blockedIds?.has(x.id)) continue;
      const parent = lookup(field).get(x.target);
      if (!parent) { waiting.push(x); continue; }
      const list = parent[review ? "reviews" : x.kind === "reply" ? "replies" : "comments"] ??= [];
      if (!known.has(list)) known.set(list, new Set(list.map(v => v.id)));
      if (known.get(list).has(x.id)) continue;
      known.get(list).add(x.id);
      if (review) {
        rememberRating(parent); list.unshift(format(x));
        if (!ratings.some(r => r.kind === x.kind && r.target === x.target)) {
          parent.reviewsCount = list.length;
          parent.rating = list.length ? Math.round((list.reduce((a, r) => a + (Number(r.rating) || 0), 0) / list.length) * 10) / 10 : 0;
        }
      } else list.push(format(x));
    }
    pending = waiting.reverse();
    for (const row of ratings) {
      const parent = lookup(row.kind).get(row.target);
      if (!parent) continue;
      const base = rememberRating(parent);
      parent.reviewsCount = base.count + row.total;
      parent.rating = parent.reviewsCount > 0 ? Math.round((base.points + row.points) * 10 / parent.reviewsCount) / 10 : 0;
    }
  }

  function removeHidden(ids, syncSnapshot = false) {
    if (!ids?.length) return false;
    pruneLocal(ids);
    if (syncSnapshot && typeof window !== "undefined") window.EnduroAdminStore?.pruneExternalEntries?.(DATA, ids);
    const hidden = new Set(ids), visible = x => !hidden.has(x.id) && !(x.kind === "reply" && hidden.has(x.target));
    entries = entries.filter(visible); recentEntries = recentEntries.filter(visible); pending = pending.filter(visible);
    let changed = false;
    const prune = list => { for (let i = (list?.length || 0) - 1; i >= 0; i--) if (hidden.has(list[i].id)) { list.splice(i, 1); changed = true; } };
    prune(DATA.forumPosts);
    for (const post of DATA.forumPosts || []) prune(post.replies);
    for (const item of DATA.news || []) prune(item.comments);
    for (const field of ["products", "events", "rentals"]) for (const parent of DATA[field] || []) {
      if (!parent.reviews?.some(x => hidden.has(x.id))) continue;
      prune(parent.reviews);
      const base = baseline.get(parent);
      if (base) { parent.reviewsCount = base.count; parent.rating = base.count ? base.points / base.count : 0; }
    }
    if (state.notifications) { prune(state.notifications); state.notifications = state.notifications.filter(n => n.nav !== "forum" || !hidden.has(n.targetId)); }
    return changed;
  }

  const visibility = new Map(), awardCounts = new Map();

  function apply(result, older = false) {
    const viewed = state.activeTab === "profile" && (state.viewingProfileNick || state.session?.nick);
    const signature = () => viewed && JSON.stringify([visibility.get(viewed), awardCounts.get(viewed),
      reputation.find(r => r.recipient === viewed)]);
    const before = signature();
    if (!older && !result.nextCursor) awardCounts.clear();
    for (const row of result.visibility || []) {
      if (!row.public || !row.awards) awardCounts.delete(row.nick);
      visibility.set(row.nick, { profilePublic: !!row.public, showAwards: !!row.awards });
      if (row.nick === state.session?.nick && DATA.users?.[row.nick]) DATA.users[row.nick].privacy = { ...DATA.users[row.nick].privacy, ...visibility.get(row.nick) };
    }
    for (const row of result.awardCounts || []) awardCounts.set(row.nick, row);
    const changed = removeHidden(result.hiddenIds, true), displayed = new Map();
    for (const topic of DATA.forumPosts || []) { displayed.set(topic.id, topic); for (const row of topic.replies || []) displayed.set(row.id, row); }
    const incomingEntries = Array.isArray(result?.entries) ? result.entries : [];
    for (const row of incomingEntries) { const item = displayed.get(row.id); if (item) Object.assign(item, { text: row.text, bumped: row.bumped, edited: row.edited }); }
    const previous = new Set(entries.map(x => x.id)), incoming = incomingEntries.filter(x => !previous.has(x.id));
    for (const row of incomingEntries) {
      if (!previous.has(row.id) || !["rentals", "events", "products"].includes(row.kind)) continue;
      const item = DATA[row.kind]?.find(p => p.id === row.target)?.reviews?.find(r => r.id === row.id);
      if (item) Object.assign(item, { rating: row.rating, text: row.text });
    }
    if (older) loadedOlder = true;
    else recentEntries = incomingEntries.slice().reverse().sort((a, b) => a.created - b.created);
    entries = [...new Map([...entries, ...incomingEntries].map(x => [x.id, x])).values()];
    if (older || !loadedOlder) nextCursor = result.nextCursor || null;
    ratings = result.ratings || [];
    pending.push(...incoming);
    reputation = result.reputation || [];
    const totals = new Map();
    for (const row of result.joins || []) {
      const current = totals.get(row.event) || { event: row.event, count: 0, mine: false };
      current.count += row.count ?? 1;
      current.mine ||= row.mine === true || Boolean(row.author && row.author === state.session?.nick);
      totals.set(row.event, current);
    }
    joins = [...totals.values()];
    merge();
    DATA.forumPosts?.sort((a, b) => (b.bumped || b.created || 0) - (a.bumped || a.created || 0));
    for (const topic of DATA.forumPosts || []) topic.replies?.sort((a, b) => a.created - b.created || String(a.id).localeCompare(String(b.id)));
    if (!older) {
      evaluate();
      if (result.me?.nick && state.session?.nick === result.me.nick && prefsSyncedFor !== result.me.nick) {
        prefsSyncedFor = result.me.nick;
        void pullPrefs(result.me.nick);
      } else if (state.session?.nick && prefsSyncedFor === state.session.nick && JSON.stringify(buildPrefsPayload()) !== lastPrefsJson) {
        schedulePrefsSave();
      }
    }
    return changed || before !== signature();
  }

  async function publish(form, kind, target, text, extra = {}, silent = false) {
    if (form.dataset.sending) return false;
    const session = state.session, key = JSON.stringify([session?.nick, kind, target, text, extra]);
    form.dataset.sending = "1";
    if (!operations.has(key)) operations.set(key, crypto.randomUUID());
    let r = await request("publish", { kind, target, text, ...extra, operation: operations.get(key) }, silent || Boolean(session?.serverOwner));
    delete form.dataset.sending;
    if (session !== state.session) return false;
    if (!r && session?.serverOwner && ["comment", "products", "events", "rentals", "post", "reply"].includes(kind)) {
      const pfx = { comment: "cm", post: "fp", reply: "fr" }[kind] || "rev", created = Date.now();
      const id = `${pfx}-local-${created.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      saveLocalEntry({ id, kind, target, text, author: session.nick, created, ...extra });
      r = { id, created, local: true };
    }
    if (!r) return false;
    operations.delete(key);
    if (["products", "events", "rentals"].includes(kind)) {
      const parent = DATA[kind].find(x => x.id === target);
      if (parent) { rememberRating(parent); if (r.summary) ratings = ratings.filter(x => x.kind !== kind || x.target !== target).concat(r.summary); }
    }
    if (["post", "reply", "comment"].includes(kind) && !entries.some(x => x.id === r.id)) {
      const row = { ...r, kind, target, text, author: session.nick, ...extra };
      entries.unshift(row); pending.push(row); merge();
    }
    return r;
  }

  const panel = (title, body, open = false) => '<details class="club-panel" ' + (open ? 'open' : '') + '><summary>' + esc(title) + '</summary><div class="club-body">' + body + '</div></details>';

  // GeoNames cities500 (CC BY 4.0), settlement centres only. Never use as a start pin.
  const placesByEvent = {
    e2: [47.543, 14.887, "Айзенерц", 2780207], e5: [45.8, 24.15, "Сибиу", 667268], e8: [36.59778, 30.56056, "Кемер", 308220],
    e9: [56.273296, 37.557675, "Курово, район Сорочан", "https://kamaran.ru/moskovskaya-oblast/dmitrov/sportivnyj-kompleks-sorochany-876"],
    e10: [55.93389, 37.18917, "Брёхово", 571661], "ec-1286": [55.47426, 65.08449, "Введенское", 1486677],
    "ec-1281": [44.2626, 38.8585, "Новомихайловский", 518585], "tg-raceenduro-2985": [44.2626, 38.8585, "Новомихайловский", 518585]
  };
  const placesByCity = {
    "уфа": [54.74306, 55.96779, "Уфа", 479561], "новороссийск": [44.73188, 37.76176, "Новороссийск", 518255],
    "электросталь": [55.78647, 38.45713, "Электросталь", 563523], "кабардинка": [44.65202, 37.93661, "Кабардинка", 554668], "гудермес": [43.35082, 46.10095, "Гудермес", 558118]
  };
  function locateEvent(ev) {
    if (Number.isFinite(ev.coords?.lat) && Number.isFinite(ev.coords?.lng) && Math.abs(ev.coords.lat) <= 90 && Math.abs(ev.coords.lng) <= 180) return ev;
    const loc = placesByEvent[ev.id] || placesByCity[String(ev.city || "").trim().toLowerCase()];
    if (!loc) return null;
    const [lat, lng, place, source] = loc;
    return { ...ev, coords: { lat, lng }, place, geoSource: typeof source === "string" ? source : "https://www.geonames.org/" + source };
  }
  const getClubData = () => ({ entries, reputation, joins, visibility, awardCounts });
  const garageApi = globalThis.EnduroRiders?.createGarage
    ? globalThis.EnduroRiders.createGarage({ state, DATA, esc, getUserProfile, money, terms, panel, getClubData })
    : {
      normalized: s => String(s).toLowerCase().replace(/[^a-zа-яё0-9]/gi, ""), fit: () => ({ confirmed: false, code: "" }),
      fitLabel: () => "", garage: () => "", bikeMatch: () => true, history: () => "", matches: () => false,
      respectButton: () => "", awardStyle: () => "compact", achievements: () => "", joinButton: () => "",
      bindEvents() {}, setFilter() {}, resetBikeFilter() {}
    };
  const mapApi = globalThis.EnduroRiders?.createMap ? globalThis.EnduroRiders.createMap({ esc, panel, locateEvent, yandexTiles, loadMap, navigateTo }) : { mapPanel: () => "", mount() {} };
  const saveUserDataSynced = () => { const ok = saveUserData?.(); if (state.session?.nick && prefsSyncedFor === state.session.nick) schedulePrefsSave(); return ok; };
  garageApi.bindEvents({ requireAuth, showToast, saveUserData: saveUserDataSynced, renderActiveView, request, apply, getNextCursor: () => nextCursor });
  if (endpoint && typeof document === "object" && typeof document.addEventListener === "function") {
    const prefSel = "[data-fav-shop],[data-fav-rental],[data-fav-event],[data-remove-wishlist],[data-wl-mode-btn],.shop-alert-inline-form,#clubBike,[data-bike-remove],[data-bulk-delete],#bulkUndoButton,#accountSettingsForm";
    const onPref = e => { const nick = state.session?.nick; if (nick && e.target?.closest?.(prefSel) && typeof setTimeout === "function") setTimeout(() => { if (state.session?.nick === nick && JSON.stringify(buildPrefsPayload()) !== lastPrefsJson) schedulePrefsSave(450); }, 0); };
    document.addEventListener("click", onPref, true); document.addEventListener("submit", onPref, true);
  }
  return {
    visibility, hasProfile: nick => awardCounts.has(nick) || visibility.has(nick),
    moreButton: () => nextCursor ? '<button class="btn" type="button" data-older-entries>Загрузить более ранние записи</button>' : "",
    resetBikeFilter: garageApi.resetBikeFilter,
    resetSession() { clearPrefsTimer(); prefsSyncedFor = null; lastPrefsJson = ""; operations.clear(); awardCounts.clear(); joins = joins.map(({ event, count }) => ({ event, count })); reputation = []; garageApi.resetBikeFilter(); },
    request, apply, publish, updateLocalEntry, syncPrefs: pullPrefs, pushPrefs: schedulePrefsSave, getLastError: () => lastNetworkError,
    garage: garageApi.garage, bikeMatch: garageApi.bikeMatch, history: garageApi.history, matches: garageApi.matches,
    awardStyle: garageApi.awardStyle, achievements: garageApi.achievements, respectButton: garageApi.respectButton,
    joinButton: garageApi.joinButton, fitLabel: garageApi.fitLabel, fit: garageApi.fit,
    mapPanel: mapApi.mapPanel, mount: mapApi.mount, merge, evaluate, locateEvent, removeHidden
  };
};
