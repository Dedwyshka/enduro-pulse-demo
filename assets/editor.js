"use strict";
window.EnduroEditor = (() => {
  const schema = {
    rentals: ["Прокаты", "name", "address", "website", "priceNote"],
    products: ["Товары", "name", "brand"],
    news: ["Новости", "title", "category"],
    events: ["События", "title", "location", "url"],
    channels: ["Источники", "title", "url"],
    users: ["Пользователи", "blocked"],
    support: ["Поддержка проекта", "url"]
  };
  const labels = {
    name: "Название", title: "Заголовок", brand: "Бренд", address: "Адрес",
    location: "Место", website: "Сайт", priceNote: "Примечание к ориентиру",
    url: "HTTPS-ссылка", category: "Рубрика", blocked: "Блокировка публикаций"
  };
  const categories = {
    gear_parts: "Экип и запчасти", tournaments: "Турниры",
    new_bikes: "Новые байки", ru_scene: "РФ-сцена", adv_tour: "Турэндуро"
  };
  const REPORT_PRESETS = [
    "Спам и мошенничество (п. 1 Правил)",
    "Оскорбления и травля (п. 1)",
    "Чужие персональные данные",
    "Нарушений правил не обнаружено"
  ];
  const original = new WeakMap();
  let active = [];
  let ownerCtx = null;
  let cardsEnabled = true;
  let reportsState = { reports: [], decisions: [], loaded: false, error: false };
  let openReportByEntryId = new Map();
  let drawerApi = null;
  let observer = null;
  let decorateScheduled = false;
  const savedRentalBadges = new Map();

  function esc(v) {
    return String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function parseBodyText(raw) {
    if (!raw) return "";
    if (typeof raw === "object") return String(raw.text || raw.reason || "");
    try {
      const parsed = JSON.parse(raw);
      return String(parsed?.text || parsed?.reason || raw);
    } catch {
      return String(raw);
    }
  }

  function formatTime(ts) {
    if (!Number.isFinite(Number(ts))) return "";
    try { return new Date(Number(ts)).toLocaleString("ru-RU"); } catch { return ""; }
  }

  function pruneHiddenEntry(data, entryId) {
    if (!data || !entryId) return;
    if (Array.isArray(data.forumPosts)) {
      data.forumPosts = data.forumPosts.filter((p) => p.id !== entryId);
      for (const p of data.forumPosts) {
        if (Array.isArray(p.replies)) p.replies = p.replies.filter((r) => r.id !== entryId);
      }
    }
    if (Array.isArray(data.news)) {
      for (const n of data.news) {
        if (Array.isArray(n.comments)) n.comments = n.comments.filter((c) => c.id !== entryId);
      }
    }
    for (const k of ["products", "events", "rentals"]) {
      if (!Array.isArray(data[k])) continue;
      for (const item of data[k]) {
        if (Array.isArray(item.reviews)) item.reviews = item.reviews.filter((r) => r.id !== entryId);
      }
    }
  }

  function apply(data, rows = active) {
    const changed = JSON.stringify(rows) !== JSON.stringify(active);
    for (const row of active) {
      const entity = data[row.kind]?.find?.((e) => e.id === row.target);
      const old = entity && original.get(entity);
      if (old && Object.hasOwn(old, row.field)) {
        entity[row.field] = old[row.field];
        if (row.field === "category") entity.categoryLabel = old.categoryLabel;
      }
    }
    active = rows;
    const support = typeof document !== "undefined" ? document.querySelector?.("#projectSupport") : null;
    if (support) {
      support.hidden = true;
      support.querySelector("[data-support-link]")?.replaceChildren();
    }
    for (const { kind, target, field, value } of rows) {
      if (!Object.hasOwn(schema, kind) || !schema[kind].slice(1).includes(field) || typeof value !== "string") continue;
      if (field === "url" || field === "website") {
        try {
          const u = new URL(value);
          if (u.protocol !== "https:" || u.username || u.password) continue;
        } catch { continue; }
      }
      if (kind === "support") {
        if (support) {
          const a = document.createElement("a");
          Object.assign(a, {
            href: value, target: "_blank", className: "btn",
            rel: "noopener noreferrer", textContent: "Поддержать проект"
          });
          support.querySelector("[data-support-link]")?.replaceChildren(a);
          support.hidden = false;
        }
        continue;
      }
      if (kind === "users") continue;
      const entity = data[kind]?.find((e) => e.id === target);
      if (!entity) continue;
      if (!original.has(entity)) original.set(entity, {});
      const old = original.get(entity);
      if (!Object.hasOwn(old, field)) old[field] = entity[field];
      if (field === "category") {
        if (!Object.hasOwn(categories, value)) continue;
        if (!Object.hasOwn(old, "categoryLabel")) old.categoryLabel = entity.categoryLabel;
        entity.categoryLabel = categories[value];
      }
      entity[field] = value;
    }
    if (ownerCtx) scheduleDecorate();
    return changed;
  }

  function countOpenReports() {
    return (reportsState.reports || []).filter((r) => !r.context?.hiddenBy).length;
  }

  function rebuildReportIndex() {
    openReportByEntryId = new Map();
    for (const row of reportsState.reports || []) {
      const entryId = row.context?.id;
      if (entryId && !row.context?.hiddenBy && !openReportByEntryId.has(entryId)) {
        openReportByEntryId.set(entryId, row);
      }
    }
  }

  function updateOwnerBarCounts() {
    if (typeof document === "undefined") return;
    const n = countOpenReports();
    document.querySelectorAll("[data-owner-reports-count]").forEach((el) => {
      el.textContent = String(n);
      el.classList.toggle("has-open", n > 0);
    });
    const tabCount = document.querySelector("[data-drawer-reports-count]");
    if (tabCount) tabCount.textContent = `(${n})`;
  }

  async function refreshReports(ctx = ownerCtx) {
    if (!ctx?.request) return false;
    const res = await ctx.request("reports", {}, true);
    if (!res || !Array.isArray(res.reports)) {
      reportsState.error = true;
      drawerApi?.renderReports?.();
      return false;
    }
    reportsState = {
      reports: res.reports,
      decisions: Array.isArray(res.decisions) ? res.decisions : [],
      loaded: true,
      error: false
    };
    rebuildReportIndex();
    updateOwnerBarCounts();
    drawerApi?.renderReports?.();
    if (ownerCtx) decorateCards();
    return true;
  }

  async function runEditorChange(ctx, { kind, target, field, value }) {
    const preview = await ctx.request("editor", { mode: "preview", kind, target, field, value }, true);
    if (!preview) return null;
    const saved = await ctx.request("editor", {
      mode: "save", kind, target, field, value, version: preview.version
    }, true);
    if (!saved) return null;
    if (Array.isArray(saved.corrections)) apply(ctx.data, saved.corrections);
    return saved;
  }

  async function banUser(ctx, nick) {
    if (!nick) return false;
    const res = await runEditorChange(ctx, { kind: "users", target: nick, field: "blocked", value: "1" });
    if (res) {
      ctx.showToast?.(`Пользователь ${nick} заблокирован`);
      drawerApi?.refreshHistory?.();
      return true;
    }
    ctx.showToast?.(`Не удалось заблокировать ${nick}`);
    return false;
  }

  async function executeHideAndMaybeBan(ctx, { reportId, entryId, author, reason, ban }) {
    const cleanReason = String(reason || "").trim() || REPORT_PRESETS[0];
    const payload = reportId
      ? { target: reportId, decision: "hide", reason: cleanReason }
      : { entryId, decision: "hideDirect", reason: cleanReason };
    const resolved = await ctx.request("resolve", payload, false);
    if (!resolved?.ok) return false;
    const hiddenEntryId = entryId || resolved.id;
    if (hiddenEntryId) pruneHiddenEntry(ctx.data, hiddenEntryId);
    if (ban && author) await banUser(ctx, author);
    ctx.showToast?.(ban && author ? `Пост скрыт, ${author} забанен` : "Материал скрыт");
    ctx.refresh?.();
    await refreshReports(ctx);
    return true;
  }

  function removeInlineBars() {
    if (typeof document === "undefined") return;
    document.querySelectorAll(".ep-inline-mod-bar, .ep-inline-card-bar").forEach((el) => el.remove());
  }

  function scheduleDecorate() {
    if (!ownerCtx || decorateScheduled) return;
    decorateScheduled = true;
    const run = () => {
      decorateScheduled = false;
      decorateCards();
    };
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else if (typeof setTimeout === "function") setTimeout(run, 0);
    else run();
  }

  function decorateCards() {
    if (typeof document === "undefined") return;
    const viewRoot = document.getElementById("viewRoot");
    if (!viewRoot) return;
    if (!ownerCtx || !cardsEnabled) {
      removeInlineBars();
      return;
    }
    const ctx = ownerCtx;
    const data = ctx.data || {};
    const now = Date.now();

    // 1. Forum posts (.forum-post is a CSS Grid -> .ep-inline-mod-bar has grid-column: 1 / -1)
    viewRoot.querySelectorAll(".forum-post[data-forum-id]").forEach((card) => {
      const id = card.dataset.forumId;
      if (!id) return;
      const openRep = openReportByEntryId.get(id) || null;
      const sig = openRep ? `rep:${openRep.id}` : "direct";
      const existing = card.querySelector(":scope > .ep-inline-mod-bar");
      if (existing && existing.dataset.modSig === sig) return;
      existing?.remove();

      const post = data.forumPosts?.find?.((p) => p.id === id);
      const author = post?.author || card.querySelector(".author-link")?.textContent?.trim() || "";
      const bar = document.createElement("div");
      bar.className = "ep-inline-mod-bar";
      bar.dataset.modSig = sig;
      bar.innerHTML = openRep
        ? `<span class="ep-inline-flag">🚩 Жалоба</span>
           <button type="button" class="ep-inline-btn is-danger" data-inline-hide-report="${esc(openRep.id)}" data-entry-id="${esc(id)}">👁️ Скрыть</button>
           ${author ? `<button type="button" class="ep-inline-btn is-danger" data-inline-hide-ban-report="${esc(openRep.id)}" data-entry-id="${esc(id)}" data-author="${esc(author)}">🚫 Скрыть + Бан ${esc(author)}</button>` : ""}`
        : `<button type="button" class="ep-inline-btn is-danger" data-inline-hide-direct="${esc(id)}">👁️ Скрыть пост</button>
           ${author ? `<button type="button" class="ep-inline-btn is-danger" data-inline-hide-ban-direct="${esc(id)}" data-author="${esc(author)}">🚫 Скрыть + Бан ${esc(author)}</button>
           <button type="button" class="ep-inline-btn" data-inline-ban="${esc(author)}">🚫 Бан ${esc(author)}</button>` : ""}`;
      bar.addEventListener("click", async (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;
        e.stopPropagation();
        btn.disabled = true;
        try {
          if (btn.dataset.inlineHideReport) {
            await executeHideAndMaybeBan(ctx, { reportId: btn.dataset.inlineHideReport, entryId: btn.dataset.entryId, ban: false });
          } else if (btn.dataset.inlineHideBanReport) {
            await executeHideAndMaybeBan(ctx, { reportId: btn.dataset.inlineHideBanReport, entryId: btn.dataset.entryId, author: btn.dataset.author, ban: true });
          } else if (btn.dataset.inlineHideDirect) {
            await executeHideAndMaybeBan(ctx, { entryId: btn.dataset.inlineHideDirect, ban: false });
          } else if (btn.dataset.inlineHideBanDirect) {
            await executeHideAndMaybeBan(ctx, { entryId: btn.dataset.inlineHideBanDirect, author: btn.dataset.author, ban: true });
          } else if (btn.dataset.inlineBan) {
            await banUser(ctx, btn.dataset.inlineBan);
          }
        } finally {
          if (btn.isConnected) btn.disabled = false;
        }
      });
      card.append(bar);
    });

    // 2. Rental cards (.rental-card -> inside .rental-info)
    viewRoot.querySelectorAll(".rental-card[data-rental-card]").forEach((card) => {
      const id = card.dataset.rentalCard;
      const infoBox = card.querySelector(".rental-info");
      if (!id || !infoBox || infoBox.querySelector(".ep-inline-card-bar")) return;
      const bar = document.createElement("div");
      bar.className = "ep-inline-card-bar";
      const rental = data.rentals?.find?.((r) => r.id === id);
      const hasNoteCorrection = active.some((row) => row.kind === "rentals" && row.target === id && row.field === "priceNote");
      const justSaved = (savedRentalBadges.get(id) || 0) > now;
      bar.innerHTML = `
        <button type="button" class="ep-inline-btn" data-inline-edit-note="${esc(id)}">✏️ Править примечание</button>
        <button type="button" class="ep-inline-btn" data-inline-open-kind="rentals" data-inline-open-id="${esc(id)}">⚙️ Все поля</button>
        ${justSaved ? '<span class="ep-inline-saved" role="status">✓ Сохранено</span>' : ""}
        ${hasNoteCorrection && rental?.priceNote ? `<span class="ep-inline-note-preview" style="flex-basis:100%; font-size:12px; color:var(--text-secondary);">Примечание: ${esc(rental.priceNote)}</span>` : ""}`;
      bar.addEventListener("click", (e) => {
        e.stopPropagation();
        const openBtn = e.target.closest("[data-inline-open-kind]");
        if (openBtn) {
          open({ ...ctx, tab: "editor", kind: openBtn.dataset.inlineOpenKind, target: openBtn.dataset.inlineOpenId });
          return;
        }
        const editBtn = e.target.closest("[data-inline-edit-note]");
        if (editBtn) {
          const existingForm = bar.querySelector(".ep-inline-note-form");
          if (existingForm) { existingForm.remove(); return; }
          const rental = data.rentals?.find?.((r) => r.id === id);
          const form = document.createElement("form");
          form.className = "ep-inline-note-form";
          form.innerHTML = `<input type="text" name="priceNote" maxlength="500" aria-label="Примечание к ориентиру" placeholder="Новое примечание к тарифу..." value="${esc(rental?.priceNote || "")}">
            <button type="submit" class="btn btn-primary btn-sm">Сохранить</button>
            <button type="button" class="btn btn-sm" data-inline-cancel>Отмена</button>`;
          form.addEventListener("click", (ev) => ev.stopPropagation());
          form.querySelector("[data-inline-cancel]").onclick = () => form.remove();
          form.onsubmit = async (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const submitBtn = form.querySelector("[type=submit]");
            const val = form.elements.priceNote.value.trim();
            submitBtn.disabled = true;
            const saved = await runEditorChange(ctx, { kind: "rentals", target: id, field: "priceNote", value: val || null });
            submitBtn.disabled = false;
            if (!saved) {
              ctx.showToast?.("Не удалось сохранить примечание.");
              return;
            }
            savedRentalBadges.set(id, Date.now() + 4500);
            ctx.refresh?.();
            drawerApi?.refreshHistory?.();
          };
          bar.append(form);
          form.elements.priceNote.focus();
        }
      });
      infoBox.append(bar);
    });

    // 3. Shop cards, News cards, Event cards -> compact "✏️ Править" opening drawer pre-selected
    const cardKinds = [
      ["[data-shop-card]", "shopCard", "products"],
      [".news-card-feed[data-news-id], .news-card[data-news-id]", "newsId", "news"],
      [".event-card[data-event-id]", "eventId", "events"]
    ];
    for (const [selector, dataProp, kind] of cardKinds) {
      viewRoot.querySelectorAll(selector).forEach((card) => {
        const id = card.dataset[dataProp];
        if (!id || card.querySelector(":scope > .ep-inline-card-bar")) return;
        const bar = document.createElement("div");
        bar.className = "ep-inline-card-bar";
        bar.innerHTML = `<button type="button" class="ep-inline-btn" data-inline-open-kind="${kind}" data-inline-open-id="${esc(id)}">✏️ Править</button>`;
        bar.addEventListener("click", (e) => {
          e.stopPropagation();
          const btn = e.target.closest("[data-inline-open-kind]");
          if (btn) open({ ...ctx, tab: "editor", kind: btn.dataset.inlineOpenKind, target: btn.dataset.inlineOpenId });
        });
        card.append(bar);
      });
    }
  }

  function renderOwnerBar() {
    if (typeof document === "undefined" || !ownerCtx) return;
    let bar = document.querySelector(".ep-owner-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "ep-owner-bar";
      bar.setAttribute("role", "region");
      bar.setAttribute("aria-label", "Панель владельца");
      const header = document.querySelector("header.topbar");
      if (header?.parentNode) header.parentNode.insertBefore(bar, header);
      else document.body?.prepend?.(bar);
    }
    const nick = ownerCtx.nick || ownerCtx.state?.session?.nick || "";
    const openCount = countOpenReports();
    bar.innerHTML = `
      <div class="ep-owner-bar-group">
        <span class="ep-owner-badge">⚡ Режим владельца${nick ? " · " + esc(nick) : ""}</span>
        <button type="button" class="ep-owner-btn${cardsEnabled ? " is-active" : ""}" data-owner-toggle-cards aria-pressed="${cardsEnabled}">
          Кнопки на карточках: ${cardsEnabled ? "Вкл" : "Выкл"}
        </button>
      </div>
      <div class="ep-owner-bar-group">
        <button type="button" class="ep-owner-btn" data-owner-open-reports>
          🛡️ Жалобы <span class="ep-owner-count${openCount ? " has-open" : ""}" data-owner-reports-count>${openCount}</span>
        </button>
        <button type="button" class="ep-owner-btn" data-owner-open-editor>✏️ Редактор</button>
      </div>`;
    bar.onclick = (e) => {
      if (e.target.closest("[data-owner-toggle-cards]")) {
        cardsEnabled = !cardsEnabled;
        renderOwnerBar();
        decorateCards();
        return;
      }
      if (e.target.closest("[data-owner-open-reports]")) {
        open({ ...ownerCtx, tab: "reports" });
        return;
      }
      if (e.target.closest("[data-owner-open-editor]")) {
        open({ ...ownerCtx, tab: "editor" });
      }
    };
  }

  function mountOwner(ctx) {
    ownerCtx = { ...ctx };
    renderOwnerBar();
    if (typeof MutationObserver === "function" && typeof document !== "undefined") {
      const viewRoot = document.getElementById("viewRoot");
      if (viewRoot && !observer) {
        observer = new MutationObserver(() => scheduleDecorate());
        observer.observe(viewRoot, { childList: true, subtree: true });
      }
    }
    scheduleDecorate();
    void refreshReports(ownerCtx);
  }

  function unmountOwner() {
    ownerCtx = null;
    reportsState = { reports: [], decisions: [], loaded: false, error: false };
    openReportByEntryId.clear();
    if (observer) { observer.disconnect(); observer = null; }
    drawerApi?.close?.();
    if (typeof document !== "undefined") {
      document.querySelector(".ep-owner-bar")?.remove();
      removeInlineBars();
    }
  }

  function open({ data, request, refresh, showToast, tab = "editor", kind, target, field } = {}) {
    const ctx = {
      data: data || ownerCtx?.data || {},
      request: request || ownerCtx?.request,
      refresh: refresh || ownerCtx?.refresh || (() => {}),
      showToast: showToast || ownerCtx?.showToast || (() => {})
    };
    if (drawerApi) {
      drawerApi.switchTab(tab);
      if (kind || target || field) drawerApi.prefill({ kind, target, field });
      return;
    }

    const backdrop = document.createElement("div");
    backdrop.className = "ep-admin-backdrop";

    const drawer = document.createElement("aside");
    drawer.className = "ep-admin-drawer edit-catalog";
    drawer.setAttribute("open", "");
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-label", "Панель владельца");
    drawer.innerHTML = `
      <div class="ep-admin-drawer-head">
        <h2>Панель владельца</h2>
        <button class="btn btn-sm" type="button" data-close aria-label="Закрыть панель">✕ Закрыть</button>
      </div>
      <div class="ep-admin-drawer-tabs" role="tablist">
        <button class="ep-admin-tab" type="button" role="tab" data-drawer-tab="reports">🛡️ Жалобы <span data-drawer-reports-count>(${countOpenReports()})</span></button>
        <button class="ep-admin-tab" type="button" role="tab" data-drawer-tab="editor">✏️ Редактор и журнал</button>
      </div>
      <div class="ep-admin-drawer-body">
        <section class="ep-admin-panel" data-drawer-panel="reports" hidden>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <strong style="font-size:13px;">Очередь жалоб</strong>
            <button class="btn btn-sm" type="button" data-reports-reload>↻ Обновить</button>
          </div>
          <div data-reports-list></div>
          <div style="margin-top:6px;">
            <button class="btn btn-sm" type="button" data-toggle-decisions aria-expanded="false">Последние решения (0)</button>
            <div class="ep-decisions-list" data-decisions-list hidden></div>
          </div>
        </section>

        <section class="ep-admin-panel" data-drawer-panel="editor" hidden>
          <form class="form-stack">
            <label>Раздел<select name="kind"></select></label>
            <div class="ep-editor-search-wrap">
              <label>Поиск по названию<input type="search" data-editor-search placeholder="Начните вводить название..." autocomplete="off"></label>
              <div class="ep-editor-matches" data-editor-matches hidden></div>
            </div>
            <label>Карточка или ник<input list="edit-items" name="target" required maxlength="200" autocomplete="off"></label>
            <datalist id="edit-items"></datalist>
            <label>Поле<select name="field"></select></label>
            <label>Новое значение<input name="value" maxlength="500" required></label>
            <label><input type="checkbox" name="hide"> Снять исправление, скрыть поддержку или разблокировать</label>
            <button class="btn" type="submit">Предпросмотр</button>
          </form>
          <div class="ep-editor-diff" data-editor-diff hidden></div>
          <p role="status" data-editor-status></p>
          <button class="btn btn-primary" type="button" data-apply hidden>Сохранить</button>
          <div data-history-error role="status" hidden>Журнал не загрузился. <button class="link-btn" type="button" data-history-retry>Повторить загрузку</button></div>
          <details><summary>Журнал изменений</summary><div data-history></div></details>
        </section>
      </div>`;

    const form = drawer.querySelector("form");
    const f = form.elements;
    const saveBtn = drawer.querySelector("[data-apply]");
    const info = drawer.querySelector("[data-editor-status]");
    const diffBox = drawer.querySelector("[data-editor-diff]");
    const searchInput = drawer.querySelector("[data-editor-search]");
    const matchesBox = drawer.querySelector("[data-editor-matches]");
    const historyError = drawer.querySelector("[data-history-error]");
    const retryBtn = drawer.querySelector("[data-history-retry]");
    const reportsList = drawer.querySelector("[data-reports-list]");
    const decisionsBtn = drawer.querySelector("[data-toggle-decisions]");
    const decisionsList = drawer.querySelector("[data-decisions-list]");
    const api = (payload) => ctx.request("editor", payload);

    let historyVersion = 0;
    let formVersion = 0;

    function close() {
      document.removeEventListener("keydown", onKeyDown);
      backdrop.remove();
      drawer.remove();
      drawerApi = null;
    }
    function onKeyDown(e) { if (e.key === "Escape") close(); }

    function switchTab(nextTab) {
      const activeTab = nextTab === "reports" ? "reports" : "editor";
      drawer.querySelectorAll("[data-drawer-tab]").forEach((btn) => {
        const isOn = btn.dataset.drawerTab === activeTab;
        btn.classList.toggle("is-active", isOn);
        btn.setAttribute("aria-selected", String(isOn));
      });
      drawer.querySelectorAll("[data-drawer-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.drawerPanel !== activeTab;
      });
      if (activeTab === "reports") void refreshReports(ctx);
    }

    function renderReports() {
      updateOwnerBarCounts();
      const rows = reportsState.reports || [];
      const decisions = reportsState.decisions || [];
      decisionsBtn.textContent = `Последние решения (${decisions.length})`;
      decisionsList.innerHTML = decisions.length
        ? decisions.map((d) => `<div class="ep-decision-row"><strong>${esc(d.decision)}</strong> · ${esc(d.entry || d.report)} · ${esc(d.reason)}<br><small>${esc(formatTime(d.created))} · ${esc(d.moderator || "")}</small></div>`).join("")
        : '<p style="font-size:12px; color:var(--text-muted); margin:4px 0;">Решений пока нет.</p>';

      if (reportsState.error) {
        reportsList.innerHTML = '<p style="font-size:13px; color:var(--bad);">Не удалось загрузить жалобы.</p>';
        return;
      }
      if (!reportsState.loaded) {
        reportsList.innerHTML = '<p style="font-size:13px; color:var(--text-muted);" role="status">Загружаем жалобы…</p>';
        return;
      }
      if (!rows.length) {
        reportsList.innerHTML = '<p style="font-size:13px; color:var(--text-muted);">Открытых жалоб нет — на сайте чисто.</p>';
        return;
      }
      reportsList.innerHTML = rows.map((row) => {
        const c = row.context;
        const isHidden = Boolean(c?.hiddenBy);
        const complaintText = parseBodyText(row.body);
        const quote = c?.text ? String(c.text).slice(0, 280) : "Материал удалён или не найден";
        return `
          <article class="ep-report-card${isHidden ? " is-hidden-entry" : ""}" data-report-card="${esc(row.id)}">
            <div class="ep-report-meta">
              <span><strong>${esc(c?.author || "Автор неизвестен")}</strong> · ${esc(c?.kind || row.target)}</span>
              <span>${esc(formatTime(row.created))}</span>
            </div>
            <blockquote class="ep-report-quote">${esc(quote)}</blockquote>
            <div style="font-size:12px; color:var(--text-secondary);">Жалоба от <strong>${esc(row.author)}</strong>: ${esc(complaintText || "без комментария")}</div>
            <div class="ep-report-presets">
              ${REPORT_PRESETS.map((p) => `<button type="button" class="ep-preset-chip" data-preset="${esc(p)}">${esc(p)}</button>`).join("")}
            </div>
            <input class="ep-report-reason-input" type="text" maxlength="500" placeholder="Причина решения..." value="${esc(isHidden ? "Материал восстановлен модератором" : REPORT_PRESETS[0])}">
            <div class="ep-report-actions">
              ${isHidden
                ? `<button type="button" class="btn btn-sm" data-report-action="restore" data-report-id="${esc(row.id)}">Вернуть</button>`
                : `<button type="button" class="btn btn-primary btn-sm" data-report-action="hide" data-report-id="${esc(row.id)}" data-entry-id="${esc(c?.id || "")}">👁️ Скрыть</button>
                   ${c?.author ? `<button type="button" class="btn btn-sm" data-report-action="hide-ban" data-report-id="${esc(row.id)}" data-entry-id="${esc(c?.id || "")}" data-author="${esc(c.author)}">🚫 Скрыть + Бан</button>` : ""}
                   <button type="button" class="btn btn-sm" data-report-action="dismiss" data-report-id="${esc(row.id)}">Отклонить</button>`}
            </div>
          </article>`;
      }).join("");
    }

    reportsList.addEventListener("click", async (e) => {
      const preset = e.target.closest("[data-preset]");
      if (preset) {
        const card = preset.closest("[data-report-card]");
        const inp = card?.querySelector(".ep-report-reason-input");
        if (inp) inp.value = preset.dataset.preset;
        return;
      }
      const actionBtn = e.target.closest("[data-report-action]");
      if (!actionBtn) return;
      const card = actionBtn.closest("[data-report-card]");
      const reason = card?.querySelector(".ep-report-reason-input")?.value?.trim() || "";
      const action = actionBtn.dataset.reportAction;
      const reportId = actionBtn.dataset.reportId;
      actionBtn.disabled = true;
      try {
        if (action === "hide") {
          await executeHideAndMaybeBan(ctx, { reportId, entryId: actionBtn.dataset.entryId, reason, ban: false });
        } else if (action === "hide-ban") {
          await executeHideAndMaybeBan(ctx, { reportId, entryId: actionBtn.dataset.entryId, author: actionBtn.dataset.author, reason, ban: true });
        } else if (action === "dismiss" || action === "restore") {
          const fallbackReason = action === "dismiss" ? "Нарушений правил не обнаружено" : "Материал восстановлен модератором";
          const res = await ctx.request("resolve", { target: reportId, decision: action, reason: reason || fallbackReason }, false);
          if (res?.ok) {
            ctx.showToast?.(action === "dismiss" ? "Жалоба отклонена" : "Материал восстановлен");
            ctx.refresh?.();
            await refreshReports(ctx);
          }
        }
      } finally {
        if (actionBtn.isConnected) actionBtn.disabled = false;
      }
    });

    decisionsBtn.onclick = () => {
      const next = decisionsList.hidden;
      decisionsList.hidden = !next;
      decisionsBtn.setAttribute("aria-expanded", String(next));
    };
    drawer.querySelector("[data-reports-reload]").onclick = () => void refreshReports(ctx);

    const history = async () => {
      const current = ++historyVersion;
      retryBtn.disabled = true;
      const result = await ctx.request("editor", { mode: "history" }, true);
      if (current !== historyVersion) return;
      retryBtn.disabled = false;
      historyError.hidden = Array.isArray(result?.history);
      if (!historyError.hidden) return;
      drawer.querySelector("[data-history]").replaceChildren(...result.history.map((row) => {
        const el = document.createElement("p");
        const btn = document.createElement("button");
        el.textContent = formatTime(row.created) + " · " + row.author + " · " + row.target + " · " + (labels[row.field] || row.field) + " → " + (row.value ?? "сброс") + " ";
        btn.type = "button";
        btn.textContent = "↺ Откатить";
        btn.className = "link-btn";
        btn.onclick = async () => { if (confirm("Вернуть предыдущее значение?")) await commit({ mode: "undo", id: row.id }); };
        el.append(btn);
        return el;
      }));
    };
    retryBtn.onclick = history;

    const commit = async (payload) => {
      saveBtn.hidden = true;
      const result = await api(payload);
      if (!result) { info.textContent = "Не удалось сохранить. Обнови журнал."; return; }
      apply(ctx.data, result.corrections);
      ctx.refresh();
      diffBox.hidden = true;
      info.textContent = "Изменения сохранены.";
      await history();
    };

    for (const [key, [name]] of Object.entries(schema)) f.kind.add(new Option(name, key));

    function renderSearchMatches() {
      const kindVal = f.kind.value;
      const items = Array.isArray(ctx.data[kindVal]) ? ctx.data[kindVal] : [];
      const q = searchInput.value.trim().toLowerCase();
      if (!q || !items.length) {
        matchesBox.hidden = true;
        matchesBox.replaceChildren();
        return;
      }
      const hits = items.filter((e) => {
        const title = String(e.name || e.title || "").toLowerCase();
        const id = String(e.id || "").toLowerCase();
        return title.includes(q) || id.includes(q);
      }).slice(0, 12);
      if (!hits.length) {
        matchesBox.hidden = true;
        matchesBox.replaceChildren();
        return;
      }
      matchesBox.replaceChildren(...hits.map((e) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ep-editor-match-btn";
        b.innerHTML = `<span>${esc(e.name || e.title || e.id)}</span><small>${esc(e.id)}</small>`;
        b.onclick = () => {
          f.target.value = e.id;
          searchInput.value = e.name || e.title || e.id;
          matchesBox.hidden = true;
          const currentVal = e[f.field.value];
          if (typeof currentVal === "string" && !f.value.readOnly && !f.hide.checked) f.value.value = currentVal;
          formVersion++;
          saveBtn.hidden = true;
          diffBox.hidden = true;
        };
        return b;
      }));
      matchesBox.hidden = false;
    }

    function selectKind() {
      const k = f.kind.value;
      f.field.replaceChildren(...schema[k].slice(1).map((key) => new Option(labels[key], key)));
      f.target.value = k === "support" ? "footer" : "";
      f.target.readOnly = k === "support";
      f.value.value = k === "users" ? "1" : "";
      f.value.readOnly = k === "users";
      f.hide.checked = false;
      f.value.disabled = false;
      searchInput.value = "";
      searchInput.disabled = ["support", "users"].includes(k);
      matchesBox.hidden = true;
      const items = Array.isArray(ctx.data[k]) ? ctx.data[k] : [];
      drawer.querySelector("datalist").replaceChildren(...items.map((e) => new Option(e.name || e.title || e.id, e.id)));
    }

    function prefill({ kind: nextKind, target: nextTarget, field: nextField }) {
      if (nextKind && Object.hasOwn(schema, nextKind)) {
        f.kind.value = nextKind;
        selectKind();
      }
      if (nextField && schema[f.kind.value]?.slice(1).includes(nextField)) {
        f.field.value = nextField;
      }
      if (nextTarget) {
        f.target.value = nextTarget;
        const item = ctx.data[f.kind.value]?.find?.((e) => e.id === nextTarget);
        if (item) {
          searchInput.value = item.name || item.title || nextTarget;
          if (!f.value.readOnly && typeof item[f.field.value] === "string") f.value.value = item[f.field.value];
        }
      }
    }

    f.kind.onchange = selectKind;
    selectKind();
    searchInput.oninput = renderSearchMatches;
    f.field.onchange = () => {
      if (f.field.value === "category") {
        info.textContent = Object.entries(categories).map(([v, k]) => k + " — " + v).join(", ");
      }
      const item = ctx.data[f.kind.value]?.find?.((e) => e.id === f.target.value.trim());
      if (item && !f.value.readOnly && typeof item[f.field.value] === "string") f.value.value = item[f.field.value];
    };
    f.hide.onchange = () => { f.value.disabled = f.hide.checked; };
    form.oninput = () => { formVersion++; saveBtn.hidden = true; diffBox.hidden = true; info.textContent = ""; };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const seq = ++formVersion;
      saveBtn.hidden = true;
      diffBox.hidden = true;
      info.textContent = "Проверяем изменения…";
      const change = {
        kind: f.kind.value,
        target: f.target.value.trim(),
        field: f.field.value,
        value: f.hide.checked ? null : f.value.value
      };
      const current = ctx.data[change.kind]?.find?.((row) => row.id === change.target);
      if (!current && !["support", "users"].includes(change.kind)) {
        info.textContent = "Выбери ID из списка загруженных карточек.";
        return;
      }
      const preview = await api({ ...change, mode: "preview" });
      if (formVersion !== seq) return;
      if (!preview) {
        saveBtn.hidden = true;
        info.textContent = "Предпросмотр недоступен. Повтори попытку.";
        return;
      }
      const prevText = preview.previous ?? current?.[change.field] ?? "нет";
      const nextText = preview.value ?? "сброс";
      diffBox.innerHTML = `<div><strong>${esc(labels[change.field] || change.field)}</strong></div><div><span class="ep-diff-old">${esc(prevText)}</span> → <span class="ep-diff-new">${esc(nextText)}</span></div>`;
      diffBox.hidden = false;
      info.textContent = (labels[change.field] || change.field) + " · " + prevText + " → " + nextText;
      saveBtn.hidden = false;
      saveBtn.onclick = () => commit({ ...change, mode: "save", version: preview.version });
    };

    drawer.querySelectorAll("[data-drawer-tab]").forEach((btn) => {
      btn.onclick = () => switchTab(btn.dataset.drawerTab);
    });
    drawer.querySelector("[data-close]").onclick = close;
    backdrop.onclick = close;
    document.addEventListener("keydown", onKeyDown);
    document.body.append(backdrop, drawer);

    drawerApi = { close, switchTab, prefill, renderReports, refreshHistory: history };
    if (kind || target || field) prefill({ kind, target, field });
    switchTab(tab);
    void history();
  }

  return { open, apply, mountOwner, unmountOwner, decorateCards, refreshReports };
})();
