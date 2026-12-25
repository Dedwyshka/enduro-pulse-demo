"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiActions = function createUiActions({ shared, hooks }) {
    const {
      schema, rt, uiState, getStore, esc, formatTime,
      getActiveData, getActiveState, getActiveNick, notify
    } = shared;

    function apply(data, rows = rt.active) {
      const store = getStore();
      const changed = JSON.stringify(rows) !== JSON.stringify(rt.active);
      for (const row of rt.active) {
        const entity = data?.[row.kind]?.find?.((e) => e.id === row.target);
        const old = entity && rt.original.get(entity);
        if (old && Object.hasOwn(old, row.field)) {
          entity[row.field] = old[row.field];
          if (row.field === "category") entity.categoryLabel = old.categoryLabel;
        }
      }
      rt.active = Array.isArray(rows) ? rows : [];
      const support = typeof document !== "undefined" ? document.querySelector?.("#projectSupport") : null;
      if (support) {
        support.hidden = true;
        support.querySelector("[data-support-link]")?.replaceChildren();
      }
      for (const { kind, target, field, value } of rt.active) {
        if (!Object.hasOwn(schema, kind) || !schema[kind].slice(1).includes(field) || typeof value !== "string") continue;
        if (["url", "website", "vk", "telegram"].includes(field)) {
          if (!store.isValidHttpsUrl(value)) continue;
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
        const entity = data?.[kind]?.find?.((e) => e.id === target);
        if (!entity) continue;
        if (!rt.original.has(entity)) rt.original.set(entity, {});
        const old = rt.original.get(entity);
        if (!Object.hasOwn(old, field)) old[field] = entity[field];
        if (field === "category" && kind === "news") {
          if (!Object.hasOwn(store.NEWS_CATEGORIES, value)) continue;
          if (!Object.hasOwn(old, "categoryLabel")) old.categoryLabel = entity.categoryLabel;
          entity.categoryLabel = store.NEWS_CATEGORIES[value];
        }
        entity[field] = value;
      }
      // Layer local admin store overrides, created items, hidden flags & settings
      store.applyToData(data, getActiveState());
      if (rt.ownerCtx) hooks.scheduleDecorate?.();
      return changed;
    }

    function getFormattedReports(data = getActiveData()) {
      const store = getStore();
      return store.getMergedReports(rt.reportsState.reports, data, {
        seedIfEmpty: !rt.reportsState.serverOnline
      });
    }

    function countOpenReports(data = getActiveData()) {
      return getFormattedReports(data).filter((r) => r.status.code === "new" || r.status.code === "progress").length;
    }

    function rebuildReportIndex(data = getActiveData()) {
      rt.openReportByEntryId = new Map();
      for (const rep of getFormattedReports(data)) {
        if (rep.entryId && (rep.status.code === "new" || rep.status.code === "progress") && !rep.isHidden && !rep.isDeleted) {
          if (!rt.openReportByEntryId.has(rep.entryId)) {
            rt.openReportByEntryId.set(rep.entryId, rep.raw || rep);
          }
        }
      }
    }

    function updateOwnerBarCounts() {
      if (typeof document === "undefined") return;
      const n = countOpenReports();
      document.querySelectorAll("[data-owner-reports-count], .ep-nav-badge, #adminNavBadge, #lkAdminReportsBadge").forEach((el) => {
        el.textContent = String(n);
        el.classList.toggle("has-open", n > 0);
        if (el.classList.contains("ep-nav-badge") || el.id === "adminNavBadge") {
          el.hidden = n === 0;
        }
      });
      const tabCount = document.querySelector("[data-drawer-reports-count]");
      if (tabCount) tabCount.textContent = `(${n})`;
      if (typeof window !== "undefined" && typeof window.EnduroAppBridge?.updateAdminBadge === "function") {
        try { window.EnduroAppBridge.updateAdminBadge(n); } catch {}
      }
    }

    async function refreshReports(ctx = rt.ownerCtx) {
      const data = getActiveData(ctx?.data);
      let serverOk = false;
      if (ctx?.request) {
        try {
          const res = await ctx.request("reports", {}, true);
          if (res && Array.isArray(res.reports)) {
            serverOk = true;
            rt.reportsState = {
              reports: res.reports,
              decisions: Array.isArray(res.decisions) ? res.decisions : [],
              loaded: true,
              error: false,
              serverOnline: true
            };
          }
        } catch {
          serverOk = false;
        }
      }
      if (!serverOk) {
        // Offline / local fallback: seed sample queue once and never block moderator UI!
        rt.reportsState = {
          reports: [],
          decisions: [],
          loaded: true,
          error: false,
          serverOnline: false
        };
      }
      rebuildReportIndex(data);
      updateOwnerBarCounts();
      rt.drawerApi?.renderReports?.();
      if (rt.studioCtx && uiState.section === "reports") hooks.rerenderStudio?.();
      if (rt.ownerCtx) hooks.decorateCards?.();
      return true;
    }

    async function runEditorChange(ctx, { kind, target, field, value }) {
      const store = getStore();
      const data = getActiveData(ctx?.data);
      let workerSaved = null;
      if (ctx?.request) {
        try {
          const preview = await ctx.request("editor", { mode: "preview", kind, target, field, value }, true);
          if (preview && !preview.offline && preview.ok !== false && preview.version !== undefined) {
            workerSaved = await ctx.request("editor", {
              mode: "save", kind, target, field, value, version: preview.version
            }, true);
            if (Array.isArray(workerSaved?.corrections)) apply(data, workerSaved.corrections);
          }
        } catch {
          workerSaved = null;
        }
      }
      // Always persist locally too so offline/local changes survive reloads!
      if (kind === "support") {
        store.saveSettings({ supportUrl: value || "" }, data, getActiveState(ctx?.state));
      } else if (kind !== "users" && target) {
        const existing = store.resolveEntity(kind, target, data).entity;
        if (existing) {
          const patch = { id: target, [field]: value === null ? "" : value };
          store.saveEntity(kind, patch, data, getActiveNick(ctx));
          store.applyToData(data, getActiveState(ctx?.state));
        }
      }
      return workerSaved || { ok: true, local: true };
    }

    async function banUser(ctx, nick) {
      if (!nick) return false;
      const res = await runEditorChange(ctx, { kind: "users", target: nick, field: "blocked", value: "1" });
      if (res) {
        notify(`Пользователь ${nick} заблокирован`, ctx);
        rt.drawerApi?.refreshHistory?.();
        return true;
      }
      notify(`Не удалось заблокировать ${nick}`, ctx);
      return false;
    }

    async function syncEntityToWorker(ctx, kind, prevItem, nextItem) {
      if (!ctx?.request || !nextItem?.id || !Object.hasOwn(schema, kind)) return;
      const allowedFields = schema[kind].slice(1);
      for (const field of allowedFields) {
        const prevVal = prevItem ? prevItem[field] : undefined;
        const nextVal = nextItem[field];
        if (nextVal === undefined || String(nextVal) === String(prevVal ?? "")) continue;
        if (typeof nextVal !== "string" && typeof nextVal !== "number" && typeof nextVal !== "boolean") continue;
        const strVal = String(nextVal).trim();
        if (!strVal) continue;
        try {
          const preview = await ctx.request("editor", { mode: "preview", kind, target: nextItem.id, field, value: strVal }, true);
          if (preview && !preview.offline && preview.ok !== false && preview.version !== undefined) {
            await ctx.request("editor", { mode: "save", kind, target: nextItem.id, field, value: strVal, version: preview.version }, true);
          }
        } catch {
          // Offline / Worker unavailable — local persistence already succeeded
          break;
        }
      }
    }

    function renderChangeLogHtml(data, serverHistory = []) {
      const store = getStore();
      const localLog = store.loadStore().changeLog || [];
      const combined = [
        ...localLog.map((c) => ({
          id: c.id,
          source: "local",
          kind: c.kind,
          target: c.target,
          title: c.title || store.resolveEntity(c.kind, c.target, data).title,
          fieldLabel: c.field === "create" ? "Создание" : c.field === "update" ? "Редактирование" : c.field === "delete" ? "Удаление" : c.field === "publish_queue" ? "Публикация из очереди" : (store.FIELD_LABELS[c.field] || c.field),
          before: c.beforeValue,
          after: c.afterValue,
          author: c.author || "Dedwyshka",
          created: c.created
        })),
        ...(Array.isArray(serverHistory) ? serverHistory.map((row) => {
          const resolved = store.resolveEntity(row.kind, row.target, data);
          return {
            id: String(row.id),
            source: "server",
            kind: row.kind,
            target: row.target,
            title: resolved.title,
            fieldLabel: store.FIELD_LABELS[row.field] || row.field,
            before: row.before_value,
            after: row.value ?? "сброс",
            author: row.author || "Dedwyshka",
            created: row.created
          };
        }) : [])
      ].sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0)).slice(0, 40);

      if (!combined.length) {
        return '<div class="ep-adm-empty">История правок пока пуста.</div>';
      }
      return `<div class="ep-adm-history-list">${combined.map((row) => `
        <div class="ep-adm-history-row">
          <div>
            <strong>${esc(row.title)}</strong> · ${esc(row.fieldLabel)}
            <div class="ep-adm-row-sub">${row.before ? `${esc(String(row.before).slice(0, 80))} → ` : ""}${esc(String(row.after ?? "").slice(0, 120))}</div>
            <small>${esc(formatTime(row.created))} · ${esc(row.author)}</small>
          </div>
          <button type="button" class="link-btn" data-undo-change="${esc(row.id)}" data-undo-source="${esc(row.source)}">↺ Откатить</button>
        </div>`).join("")}</div>`;
    }

    return {
      apply,
      getFormattedReports,
      countOpenReports,
      rebuildReportIndex,
      updateOwnerBarCounts,
      refreshReports,
      runEditorChange,
      banUser,
      syncEntityToWorker,
      renderChangeLogHtml
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
