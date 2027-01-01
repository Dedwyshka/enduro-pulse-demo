"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiNewsQueue = function createUiNewsQueue({ shared }) {
    const { rt, uiState, getStore, esc, notify } = shared;
    const TOKEN_KEY = "enduro-pulse-news-admin";
    const CATEGORIES = [
      ["new_bikes", "Новые байки"], ["adv_tour", "Турэндуро"], ["tournaments", "Турниры"],
      ["ru_scene", "РФ-сцена"], ["gear_parts", "Экип и запчасти"]
    ];
    const CAT_LABELS = Object.fromEntries(CATEGORIES);
    const REGIONS = ["РФ", "Мир"];
    const FILTERS = [["pending", "На проверке"], ["approved", "Опубликовано"], ["rejected", "Отклонено"]];

    function getQueueState() {
      return uiState.newsQueue && typeof uiState.newsQueue === "object" ? uiState.newsQueue : (uiState.newsQueue = {
        loading: false, loaded: false, error: "", items: [], counts: { pending: 0, approved: 0, rejected: 0 },
        filter: "pending", editingId: null, highlightId: null, lastHashQueueId: "", busyId: null, topicBusy: false, telegramTopicReady: null
      });
    }

    function toMs(val) {
      if (typeof val === "number" && Number.isFinite(val)) return val > 1e11 ? val : val * 1000;
      if (typeof val === "string" && val.trim()) {
        const n = Number(val);
        if (Number.isFinite(n) && n > 0) return n > 1e11 ? n : n * 1000;
        const p = Date.parse(val);
        if (Number.isFinite(p)) return p;
      }
      return 0;
    }

    function formatMsk(ms, withDate) {
      if (!ms) return "";
      try {
        const opts = withDate ? { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" } : { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" };
        return new Intl.DateTimeFormat("ru-RU", opts).format(new Date(ms));
      } catch { return ""; }
    }

    function formatRemaining(autoPublishAt, now) {
      const target = toMs(autoPublishAt);
      if (!target) return "";
      const diff = target - now;
      if (diff <= 0) return "скоро выйдет автоматически";
      const minsAll = Math.max(1, Math.ceil(diff / 60000)), h = Math.floor(minsAll / 60), m = minsAll % 60;
      if (h > 0 && m > 0) return `осталось ${h} ч ${m} мин`;
      return h > 0 ? `осталось ${h} ч` : `осталось ${m} мин`;
    }

    function formatActor(resolvedBy) {
      const raw = String(resolvedBy || "").trim();
      if (!raw) return "Модератор";
      if (raw === "auto:3h") return "Автопубликация (3 ч)";
      return (raw === "auto:1h" || raw === "auto" || raw.startsWith("auto:")) ? "Автопубликация (1 ч)" : raw;
    }

    function formatStatusInfo(item, now) {
      const st = item?.status || "pending";
      if (st === "approved" || st === "rejected") {
        const when = formatMsk(toMs(item.resolvedAt), true);
        return { cls: st === "approved" ? "is-approved" : "is-rejected", label: st === "approved" ? "Опубликовано" : "Отклонено", detail: [formatActor(item.resolvedBy), when ? `${when} МСК` : ""].filter(Boolean).join(" · ") };
      }
      const autoMs = toMs(item?.autoPublishAt), t = formatMsk(autoMs, false), rem = formatRemaining(autoMs, now);
      return { cls: "is-pending", label: "На проверке", detail: t ? `автопубликация в ${t} МСК${rem ? ` (${rem})` : ""}` : "ожидает решения модератора" };
    }

    const getPayload = (it) => (it?.payload && typeof it.payload === "object" ? it.payload : (it || {}));
    const getSummaryText = (p) => (Array.isArray(p?.summary) ? p.summary.map((s) => String(s || "").trim()).filter(Boolean).join("\n") : String(p?.summary || "").trim());
    const getCategoryLabel = (p) => {
      const c = String(p?.category || "").trim();
      return CAT_LABELS[c] || getStore().NEWS_CATEGORIES?.[c] || String(p?.categoryLabel || "").trim() || "Новости";
    };

    function getSourceInfo(p) {
      const first = Array.isArray(p?.sources) ? p.sources[0] : null;
      const rawUrl = String(p?.sourceUrl || first?.url || "").trim();
      return { name: String(p?.source || first?.name || "").trim(), url: /^https?:\/\//i.test(rawUrl) ? rawUrl : "" };
    }

    function getSafeCover(p) {
      const store = getStore(), raw = String(p?.image || p?.imageUrl || (Array.isArray(p?.images) ? p.images[0] : "") || "").trim();
      if (!raw) return "";
      if (typeof store.isValidImageUrl === "function") return store.isValidImageUrl(raw) ? raw : "";
      return (/^(?:\.\/assets\/|https:\/\/)/i.test(raw) && !raw.includes("..")) ? raw : "";
    }

    function recomputeCounts(items) {
      const c = { pending: 0, approved: 0, rejected: 0 };
      for (const it of Array.isArray(items) ? items : []) c[it?.status === "approved" ? "approved" : it?.status === "rejected" ? "rejected" : "pending"] += 1;
      return c;
    }

    function resolveApiOrigin(ctx) {
      const req = ctx?.request || rt.ownerCtx?.request;
      if (req?.apiOrigin) return String(req.apiOrigin).replace(/\/+$/, "");
      if (typeof document === "object" && document.querySelector?.('meta[name="enduro-admin"]')?.content === "1" && typeof location === "object" && location?.origin && location.origin !== "null") {
        return location.origin.replace(/\/+$/, "");
      }
      const dep = root.EnduroDeployment || (typeof window !== "undefined" ? window.EnduroDeployment : null);
      return String(dep?.apiOrigin || dep?.api || "").replace(/\/+$/, "");
    }

    function resolveAuthToken(ctx) {
      const req = ctx?.request || rt.ownerCtx?.request;
      const direct = typeof req?.getToken === "function" ? req.getToken() : "";
      if (direct) return String(direct);
      try { if (typeof sessionStorage !== "undefined") return sessionStorage.getItem(TOKEN_KEY) || ""; } catch {}
      return "";
    }

    function isLocalOrigin(ctx) {
      const req = ctx?.request || rt.ownerCtx?.request;
      if (typeof req?.isLocal === "function") return Boolean(req.isLocal());
      if (typeof document === "object" && document.querySelector?.('meta[name="enduro-admin"]')?.content === "1") return false;
      try {
        const loc = typeof location === "object" ? location : (typeof window !== "undefined" ? window.location : null);
        const host = String(loc?.hostname || "").toLowerCase();
        return Boolean(loc && (loc.protocol === "file:" || host === "localhost" || host === "127.0.0.1" || host === "[::1]"));
      } catch { return false; }
    }

    async function queueFetch(ctx, path, { method = "GET", body = null } = {}) {
      if (typeof fetch !== "function") return { ok: false, error: "Запросы к серверу недоступны в этом окружении" };
      const origin = resolveApiOrigin(ctx), headers = {}, token = resolveAuthToken(ctx);
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== null) headers["Content-Type"] = "application/json";
      try {
        const res = await fetch(origin ? `${origin}${path}` : path, {
          method, headers, credentials: "include", cache: "no-store",
          signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(10000) : undefined,
          body: body !== null ? JSON.stringify(body) : undefined
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          const authErr = res.status === 401 || res.status === 403 ? "Требуется авторизация владельца" : `Ошибка сервера (${res.status})`;
          return { ok: false, status: res.status, error: data?.error || authErr };
        }
        return data && typeof data === "object" ? { ok: true, ...data } : { ok: true };
      } catch { return { ok: false, error: "Сервер предложки временно недоступен" }; }
    }

    function syncDeepLinkFromHash(rawHash) {
      const q = getQueueState(), hash = String(rawHash || (typeof window !== "undefined" ? window.location?.hash : "") || "");
      const qIdx = hash.indexOf("?");
      if (qIdx === -1) return false;
      const params = new URLSearchParams(hash.slice(qIdx + 1));
      if (!params.has("queue")) return false;
      const targetId = (params.get("queue") || "").trim(), marker = targetId || "__tab__";
      if (q.lastHashQueueId === marker) return false;
      q.lastHashQueueId = marker;
      uiState.newsSubTab = "queue";
      if (targetId) {
        q.highlightId = targetId;
        const found = q.items.find((it) => it.id === targetId || it.payload?.id === targetId);
        if (found?.status) q.filter = found.status;
      }
      return true;
    }

    function clearQueueHashParam() {
      if (typeof window !== "undefined" && window.location?.hash?.startsWith("#/admin/news?")) {
        try { window.history?.replaceState?.(window.history.state, "", "#/admin/news"); } catch {}
      }
    }

    function syncItemToData(item, ctx) {
      const list = ctx?.DATA?.news;
      if (!Array.isArray(list) || !item) return;
      const p = getPayload(item), id = p.id || item.id;
      if (!id) return;
      const idx = list.findIndex((n) => n.id === id);
      if (item.status === "rejected") { if (idx >= 0) list.splice(idx, 1); return; }
      if (item.status !== "approved") return;
      const src = getSourceInfo(p), cover = getSafeCover(p);
      const summary = Array.isArray(p.summary) ? p.summary.filter(Boolean) : (getSummaryText(p) ? [getSummaryText(p)] : [p.title || "Новость"]);
      const next = {
        ...(idx >= 0 ? list[idx] : {}), id, title: String(p.title || "Без заголовка").trim(),
        summary, fullText: Array.isArray(p.fullText) && p.fullText.length ? p.fullText : summary,
        category: p.category || "new_bikes", categoryLabel: getCategoryLabel(p),
        region: p.region || (p.category === "ru_scene" ? "РФ" : "Мир"),
        image: cover, images: cover ? [cover] : [],
        published: p.published || p.date || "Сегодня", publishedIso: p.publishedIso || p.publishedAt || new Date().toISOString(),
        sources: Array.isArray(p.sources) && p.sources.length ? p.sources : (src.url ? [{ name: src.name || "Источник", url: src.url }] : []),
        comments: idx >= 0 && Array.isArray(list[idx].comments) ? list[idx].comments : []
      };
      if (idx >= 0) list[idx] = next; else list.unshift(next);
    }

    async function loadQueue(ctx, { rerender, silent = false, skipStartRerender = false } = {}) {
      const q = getQueueState();
      if (q.loading) return false;
      q.loading = true; q.error = "";
      if (!silent && !skipStartRerender) rerender?.();
      const res = await queueFetch(ctx, "/api/admin/news-queue");
      q.loading = false; q.loaded = true;
      if (res.ok && Array.isArray(res.items)) {
        q.items = res.items;
        q.counts = res.counts && typeof res.counts === "object"
          ? { pending: Number(res.counts.pending) || 0, approved: Number(res.counts.approved) || 0, rejected: Number(res.counts.rejected) || 0 }
          : recomputeCounts(res.items);
        if (typeof res.telegramTopicReady === "boolean") q.telegramTopicReady = res.telegramTopicReady;
        if (q.highlightId) {
          const found = q.items.find((it) => it.id === q.highlightId || it.payload?.id === q.highlightId);
          if (found?.status) q.filter = found.status;
        }
      } else if (!silent) {
        q.error = res.error || "Не удалось загрузить предложку новостей";
      }
      rerender?.();
      return res.ok;
    }

    async function runAction(ctx, id, action, patch, rerender) {
      const q = getQueueState();
      if (!id || q.busyId) return false;
      q.busyId = id; rerender?.();
      const res = await queueFetch(ctx, "/api/admin/news-queue/action", { method: "POST", body: patch ? { id, action, patch } : { id, action } });
      q.busyId = null;
      if (!res.ok) { notify(res.error || "Не удалось выполнить действие", ctx); rerender?.(); return false; }
      if (res.item && typeof res.item === "object") {
        const idx = q.items.findIndex((it) => it.id === id);
        const prevSt = idx >= 0 ? (q.items[idx]?.status || "pending") : null;
        const nextSt = res.item.status || "pending";
        if (idx >= 0) q.items[idx] = res.item; else q.items.unshift(res.item);
        if (prevSt && prevSt !== nextSt && q.counts) {
          q.counts[prevSt] = Math.max(0, (Number(q.counts[prevSt]) || 0) - 1);
          q.counts[nextSt] = (Number(q.counts[nextSt]) || 0) + 1;
        } else if (!prevSt) {
          q.counts = recomputeCounts(q.items);
        }
        syncItemToData(res.item, ctx);
      }
      if (q.editingId === id) q.editingId = null;
      const tg = res.telegramUpdated ? " · Telegram обновлён" : "";
      notify(({ approve: `Новость опубликована${tg}`, reject: `Новость отклонена${tg}`, save: `Изменения сохранены${tg}` })[action] || "Готово", ctx);
      ctx?.onDataChange?.();
      rerender?.();
      return true;
    }

    async function initTopic(ctx, rerender) {
      const q = getQueueState();
      if (q.topicBusy) return false;
      q.topicBusy = true; rerender?.();
      const res = await queueFetch(ctx, "/api/admin/news-queue/init-topic", { method: "POST", body: {} });
      q.topicBusy = false;
      if (!res.ok) { notify(res.error || "Не удалось создать тему в Telegram", ctx); rerender?.(); return false; }
      q.telegramTopicReady = true;
      notify(res.created ? "Тема «Предложка новостей» создана в Telegram" : "Тема в Telegram уже подключена", ctx);
      rerender?.();
      return true;
    }

    function renderEditForm(item, busy) {
      const p = getPayload(item), dis = busy ? " disabled" : "";
      const cat = CAT_LABELS[p.category] ? p.category : "new_bikes", reg = p.region === "РФ" ? "РФ" : "Мир";
      return `<form class="ep-nq-edit-form form-stack" data-nq-edit-form="${esc(item.id)}" novalidate>
        <div class="ep-adm-field"><label>Заголовок<input type="text" name="title" maxlength="260" required value="${esc(p.title || "")}"></label></div>
        <div class="ep-adm-field"><label>Лид / краткое описание<textarea name="summary" rows="3" maxlength="1200">${esc(getSummaryText(p))}</textarea></label></div>
        <div class="ep-nq-edit-grid">
          <div class="ep-adm-field"><label>Рубрика<select name="category">${CATEGORIES.map(([c, l]) => `<option value="${esc(c)}"${cat === c ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label></div>
          <div class="ep-adm-field"><label>Регион<select name="region">${REGIONS.map((r) => `<option value="${esc(r)}"${reg === r ? " selected" : ""}>${esc(r)}</option>`).join("")}</select></label></div>
        </div>
        <div class="ep-adm-field"><label>URL обложки<input type="url" name="image" maxlength="800" placeholder="https://... или ./assets/..." value="${esc(p.image || "")}"></label></div>
        <p class="ep-nq-form-error" role="status" data-nq-form-error></p>
        <div class="ep-nq-edit-actions">
          <button type="submit" class="btn btn-primary btn-sm"${dis}>Сохранить и опубликовать</button>
          <button type="button" class="btn btn-sm" data-nq-save-only="${esc(item.id)}"${dis}>Сохранить без публикации</button>
          <button type="button" class="btn btn-sm" data-nq-edit-cancel${dis}>Отмена</button>
        </div>
      </form>`;
    }

    function renderCard(item, q, now) {
      const p = getPayload(item), st = item.status || "pending", info = formatStatusInfo(item, now);
      const cover = getSafeCover(p), src = getSourceInfo(p), summary = getSummaryText(p);
      const region = p.region || (p.category === "ru_scene" ? "РФ" : "Мир"), dis = q.busyId === item.id ? " disabled" : "";
      const hi = q.highlightId && (q.highlightId === item.id || q.highlightId === p.id) ? " is-highlighted" : "";
      const editBtn = `<button type="button" class="ep-adm-action-btn is-primary" data-nq-edit="${esc(item.id)}"${dis}>Править</button>`;
      const pubBtn = `<button type="button" class="ep-adm-action-btn is-ok" data-nq-action="approve" data-nq-id="${esc(item.id)}"${dis}>Опубликовать</button>`;
      const rejBtn = `<button type="button" class="ep-adm-action-btn is-danger" data-nq-action="reject" data-nq-id="${esc(item.id)}"${dis}>${st === "approved" ? "Снять с публикации" : "Отклонить"}</button>`;
      const actions = st === "pending" ? `${pubBtn}${editBtn}${rejBtn}` : st === "approved" ? `${editBtn}${rejBtn}` : `${editBtn}${pubBtn}`;
      return `<article class="ep-nq-card ${info.cls}${hi}" data-nq-card="${esc(item.id)}">
        <div class="ep-nq-status-row"><span class="ep-nq-status-pill ${info.cls}">${esc(info.label)}</span>${info.detail ? `<span class="ep-nq-status-detail">${esc(info.detail)}</span>` : ""}</div>
        <div class="ep-nq-card-body${cover ? "" : " is-no-cover"}">
          ${cover ? `<div class="ep-nq-cover-wrap"><img class="ep-nq-cover" src="${esc(cover)}" alt="" loading="lazy"></div>` : ""}
          <div class="ep-nq-copy">
            <div class="ep-nq-meta"><span class="ep-mod-type-pill">${esc(getCategoryLabel(p))}</span><span>${esc(region)}</span>${src.name ? `<span>· ${esc(src.name)}</span>` : ""}${src.url ? `<a class="ep-nq-source-link" href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">Оригинал ↗</a>` : ""}</div>
            <h2 class="ep-nq-title">${esc(p.title || "Без заголовка")}</h2>
            ${summary ? `<p class="ep-nq-summary">${esc(summary)}</p>` : ""}
          </div>
        </div>
        ${q.editingId === item.id ? renderEditForm(item, q.busyId === item.id) : ""}
        <div class="ep-nq-actions">${actions}</div>
      </article>`;
    }

    function renderQueueSection(ctx, subTabsHtml, { rerender } = {}) {
      const q = getQueueState();
      if (!q.loaded && !q.loading && typeof rerender === "function") void loadQueue(ctx, { rerender, skipStartRerender: true });
      const counts = q.counts || recomputeCounts(q.items), visible = q.items.filter((it) => (it?.status || "pending") === q.filter);
      const empty = { pending: "Новых материалов на проверке сейчас нет.", approved: "Опубликованных из предложки материалов пока нет.", rejected: "Отклонённых материалов нет." };
      return `<div class="ep-adm-head"><div class="ep-adm-head-copy"><h1 class="ep-adm-title">Предложка новостей</h1><p class="ep-adm-sub">Премодерация входящих новостей перед публикацией. Без ручного решения материал выходит автоматически через 1 час.</p></div><div class="ep-adm-head-actions">${q.telegramTopicReady === false ? `<button type="button" class="btn btn-sm" data-nq-init-topic${q.topicBusy ? " disabled" : ""}>${q.topicBusy ? "Создаём тему…" : "Создать тему в Telegram"}</button>` : ""}<button type="button" class="btn btn-sm" data-nq-refresh${q.loading ? " disabled" : ""}>${q.loading ? "Обновляем…" : "↻ Обновить"}</button></div></div>${subTabsHtml}<div class="ep-adm-toolbar ep-nq-bar"><div class="ep-adm-status-chips">${FILTERS.map(([c, l]) => `<button type="button" class="ep-adm-chip${q.filter === c ? " is-active" : ""}" data-nq-filter="${esc(c)}">${esc(l)} (${counts[c] || 0})</button>`).join("")}</div></div>${q.error ? `<div class="ep-nq-error" role="alert">${esc(q.error)}</div>` : ""}${q.loading && !q.items.length ? '<div class="ep-adm-empty" role="status">Загружаем предложку новостей…</div>' : visible.length ? `<div class="ep-nq-list">${visible.map((it) => renderCard(it, q, Date.now())).join("")}</div>` : `<div class="ep-adm-empty">${esc(empty[q.filter] || "Список пуст.")}</div>`}`;
    }

    function submitEditForm(form, id, action, ctx, rerender) {
      const store = getStore(), title = String(form.elements.title?.value || "").trim();
      const summary = String(form.elements.summary?.value || "").trim(), cat = String(form.elements.category?.value || "new_bikes").trim();
      const region = form.elements.region?.value === "РФ" ? "РФ" : "Мир", image = String(form.elements.image?.value || "").trim();
      const errEl = form.querySelector("[data-nq-form-error]");
      const fail = (msg) => { if (errEl) errEl.textContent = msg; return false; };
      if (!title) return fail("Укажите заголовок новости.");
      if (image && typeof store.isValidImageUrl === "function" && !store.isValidImageUrl(image)) {
        return fail("Обложка должна быть корректной HTTPS-ссылкой или путём ./assets/...");
      }
      if (errEl) errEl.textContent = "";
      const safeCat = CAT_LABELS[cat] ? cat : "new_bikes";
      return runAction(ctx, id, action, { title, summary, category: safeCat, categoryLabel: CAT_LABELS[safeCat], region, image }, rerender);
    }

    function bindForm(rootEl, ctx, rerender) {
      const q = getQueueState(), form = rootEl?.querySelector?.("[data-nq-edit-form]");
      if (form) form.onsubmit = (e) => { e.preventDefault(); void submitEditForm(form, form.dataset.nqEditForm, "approve", ctx, rerender); };
      if (q.highlightId && rootEl?.querySelector) {
        rootEl.querySelector(`[data-nq-card="${q.highlightId.replace(/"/g, '\\"')}"]`)?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
      }
    }

    function handleEvent(e, ctx, rerender) {
      const q = getQueueState(), sub = e.target?.closest?.("[data-news-subtab]");
      if (sub) {
        const next = sub.dataset.newsSubtab === "queue" ? "queue" : "all";
        uiState.newsSubTab = next; uiState.editing = null;
        if (next === "all") { q.highlightId = null; q.lastHashQueueId = ""; clearQueueHashParam(); }
        else if (!q.loaded && !q.loading) void loadQueue(ctx, { rerender, skipStartRerender: true });
        rerender?.(); return true;
      }
      const flt = e.target?.closest?.("[data-nq-filter]");
      if (flt) { q.filter = flt.dataset.nqFilter; q.editingId = null; rerender?.(); return true; }
      if (e.target?.closest?.("[data-nq-refresh]")) { void loadQueue(ctx, { rerender }); return true; }
      if (e.target?.closest?.("[data-nq-init-topic]")) { void initTopic(ctx, rerender); return true; }
      const editBtn = e.target?.closest?.("[data-nq-edit]");
      if (editBtn) { const id = editBtn.dataset.nqEdit; q.editingId = q.editingId === id ? null : id; rerender?.(); return true; }
      if (e.target?.closest?.("[data-nq-edit-cancel]")) { q.editingId = null; rerender?.(); return true; }
      const saveOnly = e.target?.closest?.("[data-nq-save-only]");
      if (saveOnly) {
        const form = saveOnly.closest("[data-nq-edit-form]");
        if (form) void submitEditForm(form, saveOnly.dataset.nqSaveOnly, "save", ctx, rerender);
        return true;
      }
      const actBtn = e.target?.closest?.("[data-nq-action]");
      if (actBtn) { void runAction(ctx, actBtn.dataset.nqId, actBtn.dataset.nqAction, null, rerender); return true; }
      return false;
    }

    function maybePrefetchCounts(ctx, rerender) {
      const q = getQueueState();
      if (!q.loaded && !q.loading && !isLocalOrigin(ctx)) void loadQueue(ctx, { rerender, silent: true });
    }

    return {
      getQueueState, formatStatusInfo, formatActor, syncDeepLinkFromHash,
      loadQueue, runAction, initTopic, renderQueueSection, bindForm, handleEvent, maybePrefetchCounts
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
