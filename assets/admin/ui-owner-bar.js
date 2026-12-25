"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiOwnerBar = function createUiOwnerBar({ shared, actions, moderation, hooks }) {
    const { rt, getStore, esc, getActiveNick, notify, navigateHash } = shared;
    const { countOpenReports, refreshReports, runEditorChange, banUser } = actions;
    const { executeHideAndMaybeBan } = moderation;

    function isOnAdminRoute() {
      if (typeof window !== "undefined" && /^#\/admin(?:\/|$|\?)/i.test(String(window.location?.hash || ""))) return true;
      if (typeof document !== "undefined" && document.getElementById("viewRoot")?.querySelector?.(".ep-adm-root")) return true;
      return false;
    }

    function syncOwnerBarRouteState() {
      if (typeof document === "undefined") return;
      const studioBtn = document.querySelector(".ep-owner-bar [data-owner-open-studio]");
      if (!studioBtn) return;
      const inAdmin = isOnAdminRoute();
      studioBtn.hidden = inAdmin;
      studioBtn.style.display = inAdmin ? "none" : "";
      studioBtn.classList?.toggle?.("hidden", inAdmin);
      studioBtn.setAttribute?.("aria-hidden", String(inAdmin));
    }

    function removeInlineBars() {
      if (typeof document === "undefined") return;
      document.querySelectorAll(".ep-inline-mod-bar, .ep-inline-card-bar").forEach((el) => el.remove());
    }

    function scheduleDecorate() {
      if (!rt.ownerCtx || rt.decorateScheduled) return;
      rt.decorateScheduled = true;
      const run = () => {
        rt.decorateScheduled = false;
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
      syncOwnerBarRouteState();
      if (!rt.ownerCtx || !rt.cardsEnabled || viewRoot.querySelector(".ep-adm-root")) {
        removeInlineBars();
        return;
      }
      const ctx = rt.ownerCtx;
      const data = ctx.data || {};
      const now = Date.now();
      for (const [rid, exp] of rt.savedRentalBadges.entries()) {
        if (exp <= now) rt.savedRentalBadges.delete(rid);
      }

      // 1. Forum posts (.forum-post is a CSS Grid -> .ep-inline-mod-bar has grid-column: 1 / -1)
      viewRoot.querySelectorAll(".forum-post[data-forum-id]").forEach((card) => {
        const id = card.dataset.forumId;
        if (!id) return;
        const openRep = rt.openReportByEntryId.get(id) || null;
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
            const postTitle = post ? getStore().getItemTitle("forumPosts", post) : "";
            const postTarget = `forum:${id}`;
            if (btn.dataset.inlineHideReport) {
              await executeHideAndMaybeBan(ctx, { reportId: btn.dataset.inlineHideReport, entryId: btn.dataset.entryId, ban: false, title: postTitle, target: postTarget });
            } else if (btn.dataset.inlineHideBanReport) {
              await executeHideAndMaybeBan(ctx, { reportId: btn.dataset.inlineHideBanReport, entryId: btn.dataset.entryId, author: btn.dataset.author, ban: true, title: postTitle, target: postTarget });
            } else if (btn.dataset.inlineHideDirect) {
              await executeHideAndMaybeBan(ctx, { entryId: btn.dataset.inlineHideDirect, ban: false, title: postTitle, target: postTarget });
            } else if (btn.dataset.inlineHideBanDirect) {
              await executeHideAndMaybeBan(ctx, { entryId: btn.dataset.inlineHideBanDirect, author: btn.dataset.author, ban: true, title: postTitle, target: postTarget });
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
        const hasNoteCorrection = rt.active.some((row) => row.kind === "rentals" && row.target === id && row.field === "priceNote");
        const justSaved = (rt.savedRentalBadges.get(id) || 0) > now;
        bar.innerHTML = `
          <button type="button" class="ep-inline-btn" data-inline-edit-note="${esc(id)}">✏️ Править примечание</button>
          <button type="button" class="ep-inline-btn" data-inline-open-kind="rentals" data-inline-open-id="${esc(id)}">⚙️ Все поля</button>
          ${justSaved ? '<span class="ep-inline-saved" role="status">✓ Сохранено</span>' : ""}
          ${hasNoteCorrection && rental?.priceNote ? `<span class="ep-inline-note-preview" style="flex-basis:100%; font-size:12px; color:var(--text-secondary);">Примечание: ${esc(rental.priceNote)}</span>` : ""}`;
        bar.addEventListener("click", (e) => {
          e.stopPropagation();
          const openBtn = e.target.closest("[data-inline-open-kind]");
          if (openBtn) {
            hooks.open?.({ ...ctx, tab: "editor", kind: openBtn.dataset.inlineOpenKind, target: openBtn.dataset.inlineOpenId });
            return;
          }
          const editBtn = e.target.closest("[data-inline-edit-note]");
          if (editBtn) {
            const existingForm = bar.querySelector(".ep-inline-note-form");
            if (existingForm) { existingForm.remove(); return; }
            const curRental = data.rentals?.find?.((r) => r.id === id);
            const form = document.createElement("form");
            form.className = "ep-inline-note-form";
            form.innerHTML = `<input type="text" name="priceNote" maxlength="500" aria-label="Примечание к тарифу" placeholder="Новое примечание к тарифу..." value="${esc(curRental?.priceNote || "")}">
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
                notify("Не удалось сохранить примечание.", ctx);
                return;
              }
              rt.savedRentalBadges.set(id, Date.now() + 4500);
              setTimeout(() => {
                if ((rt.savedRentalBadges.get(id) || 0) <= Date.now()) {
                  rt.savedRentalBadges.delete(id);
                  card.querySelector(".ep-inline-saved")?.remove();
                }
              }, 4600);
              ctx.refresh?.();
              rt.drawerApi?.refreshHistory?.();
            };
            bar.append(form);
            form.elements.priceNote.focus();
          }
        });
        infoBox.append(bar);
      });

      // 3. Shop cards, News cards, Event cards -> compact "Править" opening upgraded drawer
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
            if (btn) hooks.open?.({ ...ctx, tab: "editor", kind: btn.dataset.inlineOpenKind, target: btn.dataset.inlineOpenId });
          });
          card.append(bar);
        });
      }
    }

    function renderOwnerBar() {
      if (typeof document === "undefined" || !rt.ownerCtx) return;
      let bar = document.querySelector(".ep-owner-bar");
      if (!bar) {
        bar = document.createElement("div");
        bar.className = "ep-owner-bar";
        bar.setAttribute("role", "region");
        bar.setAttribute("aria-label", "Панель администратора");
        const header = document.querySelector("header.topbar");
        if (header?.parentNode) header.parentNode.insertBefore(bar, header);
        else document.body?.prepend?.(bar);
      }
      const nick = getActiveNick(rt.ownerCtx);
      const openCount = countOpenReports(rt.ownerCtx.data);
      const onAdmin = isOnAdminRoute();
      bar.innerHTML = `
        <div class="ep-owner-bar-group">
          <span class="ep-owner-badge">Режим администратора${nick ? " · " + esc(nick) : ""}</span>
          <button type="button" class="ep-owner-btn${rt.cardsEnabled ? " is-active" : ""}" data-owner-toggle-cards aria-pressed="${rt.cardsEnabled}">
            Кнопки на карточках: ${rt.cardsEnabled ? "Вкл" : "Выкл"}
          </button>
        </div>
        <div class="ep-owner-bar-group">
          <button type="button" class="ep-owner-btn" data-owner-open-reports>
            Жалобы <span class="ep-owner-count${openCount ? " has-open" : ""}" data-owner-reports-count>${openCount}</span>
          </button>
          <button type="button" class="ep-owner-btn" data-owner-open-editor>Быстрый редактор</button>
          <button type="button" class="ep-owner-btn is-accent${onAdmin ? " hidden" : ""}" data-owner-open-studio${onAdmin ? ' hidden aria-hidden="true" style="display:none"' : ""}>Полная админка →</button>
        </div>`;
      bar.onclick = (e) => {
        if (e.target.closest("[data-owner-toggle-cards]")) {
          rt.cardsEnabled = !rt.cardsEnabled;
          renderOwnerBar();
          decorateCards();
          return;
        }
        if (e.target.closest("[data-owner-open-reports]")) {
          hooks.open?.({ ...rt.ownerCtx, tab: "reports" });
          return;
        }
        if (e.target.closest("[data-owner-open-editor]")) {
          hooks.open?.({ ...rt.ownerCtx, tab: "editor" });
          return;
        }
        if (e.target.closest("[data-owner-open-studio]")) {
          rt.drawerApi?.close?.();
          navigateHash("#/admin/overview", rt.ownerCtx);
        }
      };
    }

    function mountOwner(ctx) {
      const hadPending = rt.reportsState.pending && rt.ownerCtx?.request === ctx?.request;
      rt.ownerCtx = { ...ctx };
      if (ctx?.data) getStore().applyToData(ctx.data, ctx.state);
      if (ctx?.request && !rt.reportsState.loaded) {
        rt.reportsState.pending = true;
      }
      renderOwnerBar();
      if (typeof window !== "undefined" && !rt.ownerHashHandler) {
        rt.ownerHashHandler = () => syncOwnerBarRouteState();
        window.addEventListener?.("hashchange", rt.ownerHashHandler);
      }
      if (typeof MutationObserver === "function" && typeof document !== "undefined") {
        const viewRoot = document.getElementById("viewRoot");
        if (viewRoot && !rt.observer) {
          rt.observer = new MutationObserver((records) => {
            if (viewRoot.querySelector(".ep-adm-root")) {
              syncOwnerBarRouteState();
              return;
            }
            const onlyInline = records.every((rec) => {
              const nodes = [...rec.addedNodes, ...rec.removedNodes];
              return nodes.length > 0 && nodes.every((n) => n.nodeType === 1 && (n.classList?.contains("ep-inline-mod-bar") || n.classList?.contains("ep-inline-card-bar") || n.classList?.contains("ep-inline-note-form")));
            });
            if (!onlyInline) scheduleDecorate();
          });
          rt.observer.observe(viewRoot, { childList: true, subtree: true });
        }
      }
      scheduleDecorate();
      if (!hadPending) void refreshReports(rt.ownerCtx);
    }

    function unmountOwner() {
      rt.ownerCtx = null;
      rt.reportsState = { reports: [], decisions: [], loaded: false, pending: false, error: false, serverOnline: false };
      rt.openReportByEntryId.clear();
      if (rt.observer) { rt.observer.disconnect(); rt.observer = null; }
      if (rt.ownerHashHandler && typeof window !== "undefined") {
        window.removeEventListener?.("hashchange", rt.ownerHashHandler);
        rt.ownerHashHandler = null;
      }
      rt.drawerApi?.close?.();
      if (typeof document !== "undefined") {
        document.querySelector(".ep-owner-bar")?.remove();
        removeInlineBars();
      }
    }

    return {
      removeInlineBars,
      scheduleDecorate,
      decorateCards,
      renderOwnerBar,
      syncOwnerBarRouteState,
      mountOwner,
      unmountOwner
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
