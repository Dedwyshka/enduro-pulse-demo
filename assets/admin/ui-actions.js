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
      const nextRows = Array.isArray(rows) ? rows : [];
      const changed = JSON.stringify(nextRows) !== JSON.stringify(rt.active);
      rt.active = nextRows;

      if (typeof store.setServerCorrections === "function") {
        store.setServerCorrections(rt.active);
        store.applyToData(data, getActiveState());
      } else {
        // Fallback when admin-store.js is not loaded (isolated unit tests)
        const support = typeof document !== "undefined" ? document.querySelector?.("#projectSupport") : null;
        if (support) {
          support.hidden = true;
          support.querySelector("[data-support-link]")?.replaceChildren();
        }
        for (const { kind, target, field, value } of rt.active) {
          if (!Object.hasOwn(schema, kind) || !schema[kind].slice(1).includes(field) || typeof value !== "string") continue;
          if (["url", "website", "vk", "telegram"].includes(field) && !store.isValidHttpsUrl(value)) continue;
          if (kind === "support" && support) {
            const a = document.createElement("a");
            Object.assign(a, {
              href: value, target: "_blank", className: "btn",
              rel: "noopener noreferrer", textContent: "Поддержать проект"
            });
            support.querySelector("[data-support-link]")?.replaceChildren(a);
            support.hidden = false;
            continue;
          }
          if (kind === "users") continue;
          const entity = data?.[kind]?.find?.((e) => e.id === target);
          if (entity) entity[field] = value;
        }
      }
      if (rt.ownerCtx) hooks.scheduleDecorate?.();
      return changed;
    }

    function getFormattedReports(data = getActiveData()) {
      const store = getStore();
      return store.getMergedReports(rt.reportsState.reports, data, {
        seedIfEmpty: !rt.reportsState.serverOnline && !rt.reportsState.pending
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
      hooks.syncOwnerBarRouteState?.();
    }

    async function refreshReports(ctx = rt.ownerCtx) {
      const reqId = ++rt.reportsReqId;
      rt.reportsState.pending = true;
      const data = getActiveData(ctx?.data);
      let serverOk = false;
      let nextReports = [];
      let nextDecisions = [];
      if (ctx?.request) {
        try {
          const res = await ctx.request("reports", {}, true);
          if (reqId !== rt.reportsReqId) return false;
          if (res && Array.isArray(res.reports)) {
            serverOk = true;
            nextReports = res.reports;
            nextDecisions = Array.isArray(res.decisions) ? res.decisions : [];
          }
        } catch {
          serverOk = false;
        }
      }
      if (reqId !== rt.reportsReqId) return false;
      rt.reportsState = {
        reports: serverOk ? nextReports : [],
        decisions: serverOk ? nextDecisions : [],
        loaded: true,
        pending: false,
        error: false,
        serverOnline: serverOk
      };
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
      if (kind === "users") {
        return workerSaved?.ok ? workerSaved : { ok: false, offline: true };
      }
      // Always persist locally too so offline/local changes survive reloads!
      if (kind === "support") {
        store.saveSettings({ supportUrl: value || "" }, data, getActiveState(ctx?.state));
      } else if (target) {
        const existing = store.resolveEntity(kind, target, data).entity;
        if (existing) {
          const patch = { id: target, [field]: value === null ? "" : value };
          store.saveEntity(kind, patch, data, getActiveNick(ctx));
          store.applyToData(data, getActiveState(ctx?.state));
        }
      }
      return workerSaved?.ok ? workerSaved : { ok: true, local: true };
    }

    async function banUser(ctx, nick) {
      if (!nick) return false;
      const res = await runEditorChange(ctx, { kind: "users", target: nick, field: "blocked", value: "1" });
      if (res?.ok) {
        notify(`Пользователь ${nick} заблокирован`, ctx);
        rt.drawerApi?.refreshHistory?.();
        return true;
      }
      notify(`Не удалось заблокировать ${nick} — нет связи с сервером`, ctx);
      return false;
    }

    const EVENT_DETAIL_FIELDS = new Set(["description", "route", "requirements", "schedule", "cost", "meetingPoint"]);

    function readSyncFieldValue(kind, item, field) {
      if (!item) return "";
      if (kind === "events" && EVENT_DETAIL_FIELDS.has(field)) return String(item.details?.[field] ?? "").trim();
      if (kind === "news" && field === "summary") return Array.isArray(item.summary) ? item.summary.join("\n").trim() : String(item.summary ?? "").trim();
      if (kind === "news" && field === "fullText") return Array.isArray(item.fullText) ? item.fullText.join("\n\n").trim() : String(item.fullText ?? "").trim();
      if (kind === "rentals" && field === "freshUpdate") return String(item.freshUpdate?.text ?? "").trim();
      const raw = item[field];
      if (raw === undefined || raw === null) return "";
      if (typeof raw === "boolean") return raw ? "1" : "0";
      if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : "";
      if (typeof raw === "string") return raw.trim();
      return "";
    }

    async function syncEntityToWorker(ctx, kind, prevItem, nextItem) {
      if (!ctx?.request || !nextItem?.id || !Object.hasOwn(schema, kind)) return;
      const store = getStore();
      const allowedFields = schema[kind].slice(1);
      for (const field of allowedFields) {
        const prevVal = readSyncFieldValue(kind, prevItem, field);
        const nextVal = readSyncFieldValue(kind, nextItem, field);
        if (nextVal === prevVal) continue;
        const payloadVal = nextVal === "" ? null : nextVal;
        if (payloadVal === null && !prevVal) continue;
        try {
          const preview = await ctx.request("editor", { mode: "preview", kind, target: nextItem.id, field, value: payloadVal }, true);
          if (preview && !preview.offline && preview.ok !== false && preview.version !== undefined) {
            const saved = await ctx.request("editor", { mode: "save", kind, target: nextItem.id, field, value: payloadVal, version: preview.version }, true);
            if (Array.isArray(saved?.corrections)) {
              rt.active = saved.corrections;
              store.setServerCorrections?.(saved.corrections);
            }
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
      const fieldLabelOf = (f) => (typeof store.getFieldLabel === "function" ? store.getFieldLabel(f) : (store.FIELD_LABELS[f] || "Параметр"));
      const fmtVal = (k, f, v) => (typeof store.formatFieldValue === "function" ? store.formatFieldValue(k, f, v) : String(v ?? ""));
      const combined = [
        ...localLog.map((c) => {
          const resolved = store.resolveEntity(c.kind, c.target, data);
          const safeTitle = (c.title && c.title !== c.target) ? c.title : resolved.title;
          return {
            id: c.id,
            source: "local",
            kind: c.kind,
            target: c.target,
            title: safeTitle,
            fieldLabel: fieldLabelOf(c.field),
            before: fmtVal(c.kind, c.field, c.beforeValue),
            after: fmtVal(c.kind, c.field, c.afterValue),
            author: c.author || "Dedwyshka",
            created: c.created
          };
        }),
        ...(Array.isArray(serverHistory) ? serverHistory.map((row) => {
          const resolved = store.resolveEntity(row.kind, row.target, data);
          return {
            id: String(row.id),
            source: "server",
            kind: row.kind,
            target: row.target,
            title: resolved.title,
            fieldLabel: fieldLabelOf(row.field),
            before: fmtVal(row.kind, row.field, row.before_value),
            after: row.value === null || row.value === undefined ? "сброс" : fmtVal(row.kind, row.field, row.value),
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
