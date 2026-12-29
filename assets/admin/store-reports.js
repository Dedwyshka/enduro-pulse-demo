"use strict";
// Reports, moderation decisions, and entry hide/restore state transitions.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storeReports = function createStoreReports({ constants, persistence, resolver }) {
    const {
      formatTime,
      parseBodyText,
      classifyReason,
      getDecisionLabel,
      getStatusMeta,
      getReviewId
    } = constants;
    const { loadStore, mutateStore, isLegacySeedReport } = persistence;
    const { parseTargetDescriptor, findItemInAnySource, getItemTitle } = resolver;

    function formatReport(row, DATA, index = 0, storeArg) {
      const store = storeArg || loadStore();
      const metaOverride = (row?.id && store.reportMeta[row.id]) || {};
      const desc = parseTargetDescriptor(row, DATA, store);
      const complaintText = parseBodyText(row?.body || row?.complaintText || "");
      const inaccuracy = desc.typeCode === "inaccuracy";
      const reason = classifyReason(complaintText, inaccuracy ? "inaccuracy" : metaOverride.reasonCode || row?.reasonCode);

      const hiddenBy = metaOverride.hiddenBy !== undefined ? metaOverride.hiddenBy : row?.context?.hiddenBy;
      const isHidden = Boolean(hiddenBy) || (desc.entryId && store.hiddenEntryIds.includes(desc.entryId));
      const isDeleted = Boolean(metaOverride.deleted) || (desc.entryId && store.deletedEntryIds.includes(desc.entryId));

      let statusCode = metaOverride.status || row?.status;
      if (!statusCode) {
        statusCode = isHidden ? "resolved" : "new";
      }
      const status = getStatusMeta(statusCode);

      let quote = row?.context?.text ? String(row.context.text).trim() : "";
      if (!quote && inaccuracy) quote = complaintText.replace(/^Неточность: /i, "").split(" · ").slice(1).join(" · ") || complaintText;
      let resolvedAuthor = "";
      let postEntity = null;
      if (desc.typeCode === "comment" && desc.entityId) {
        const newsItem = findItemInAnySource("news", desc.entityId, DATA, store);
        const c = newsItem?.comments?.find((x) => x.id === desc.entryId);
        if (c) {
          if (!quote && c.text) quote = c.text;
          if (c.author) resolvedAuthor = c.author;
        }
      } else if (desc.typeCode === "reply" && desc.entityId) {
        const post = findItemInAnySource("forumPosts", desc.entityId, DATA, store);
        const r = post?.replies?.find((x) => x.id === desc.entryId);
        if (r) {
          if (!quote && r.text) quote = r.text;
          if (r.author) resolvedAuthor = r.author;
        }
      } else if (desc.typeCode.startsWith("review_") && desc.entityId) {
        const ent = findItemInAnySource(desc.entityKind, desc.entityId, DATA, store);
        const r = ent?.reviews?.find((x, idx) => getReviewId(x) === String(desc.entryId) || String(x.id ?? idx) === String(desc.entryId));
        if (r) {
          if (!quote && r.text) quote = r.text;
          if (r.author) resolvedAuthor = r.author;
        }
      } else if ((desc.typeCode === "post" || desc.typeCode === "forum_media") && desc.entityId) {
        postEntity = findItemInAnySource("forumPosts", desc.entityId, DATA, store);
        if (postEntity) {
          if (!quote && postEntity.text) quote = postEntity.text;
          if (postEntity.author) resolvedAuthor = postEntity.author;
        }
      } else if (!quote && desc.entityKind && desc.entityId) {
        const ent = findItemInAnySource(desc.entityKind, desc.entityId, DATA, store);
        if (ent) {
          const sum = Array.isArray(ent.summary) ? ent.summary.join(" · ") : ent.summary;
          quote = String(sum || ent.details?.description || ent.priceNote || ent.address || ent.brand || "").trim();
        }
      }
      const rawAtts = Array.isArray(postEntity?.attachments) && postEntity.attachments.length
        ? postEntity.attachments
        : (Array.isArray(row?.context?.attachments) ? row.context.attachments : []);
      const isSafeMediaUrl = (u) => {
        const s = String(u || "").trim();
        if (!s || /[\u0000-\u001f"'<>]/.test(s)) return false;
        return s.startsWith("./assets/") || s.startsWith("https://") || s.startsWith("blob:")
          || /^data:(?:image|video)\/[a-z0-9.+-]+;base64,/i.test(s);
      };
      const attachments = rawAtts
        .filter((a) => a && typeof a === "object" && isSafeMediaUrl(a.url))
        .map((a, i) => ({
          id: String(a.id || `att-${i + 1}`),
          type: a.type === "video" ? "video" : "image",
          url: String(a.url).trim(),
          poster: isSafeMediaUrl(a.poster) ? String(a.poster).trim() : "",
          name: String(a.name || "").trim(),
          status: String(a.status || (metaOverride.mediaHidden ? "hidden" : metaOverride.mediaApproved ? "approved" : "pending"))
        }));
      const isMediaModeration = desc.typeCode === "forum_media";
      const mediaHidden = Boolean(metaOverride.mediaHidden ?? postEntity?.mediaHidden);
      const mediaApproved = Boolean(metaOverride.mediaApproved)
        || (attachments.length > 0 && attachments.every((a) => a.status === "approved") && !mediaHidden);
      if (!quote) quote = isDeleted ? "Контент удалён модератором" : (attachments.length ? "Пост с медиавложениями" : "Текст материала недоступен");

      return {
        id: String(row?.id || `rep-${index + 1}`),
        displayIndex: `#${index + 1}`,
        typeCode: desc.typeCode,
        typeLabel: desc.typeLabel,
        sectionLabel: desc.sectionLabel,
        title: desc.title,
        entityKind: desc.entityKind,
        entityId: desc.entityId,
        entryId: desc.entryId,
        openHash: desc.openHash,
        editSection: desc.editSection,
        editId: desc.editId,
        quote: quote.slice(0, 320),
        complaintText: complaintText || (isMediaModeration ? "Проверка медиавложений поста" : "Причина не указана заявителем"),
        author: row?.context?.author || row?.contentAuthor || resolvedAuthor || "Автор не указан",
        reporter: row?.author || "Участник клуба",
        reason,
        status,
        isHidden: Boolean(isHidden),
        isDeleted: Boolean(isDeleted),
        isMediaModeration,
        mediaHidden,
        mediaApproved,
        attachments,
        note: typeof metaOverride.note === "string" ? metaOverride.note : (row?.note || ""),
        created: Number(row?.created) || Date.now(),
        createdLabel: formatTime(row?.created || Date.now()),
        source: row?.source || "server",
        raw: row
      };
    }

    function formatDecision(d, DATA, reportsIndex = []) {
      const label = getDecisionLabel(d.decision);
      let title = d.title || "";
      if (!title && d.target) {
        title = parseTargetDescriptor({ target: d.target }, DATA).title;
      }
      if (!title && (d.report || d.reportId)) {
        const matched = reportsIndex.find((r) => r.id === (d.report || d.reportId));
        if (matched) title = matched.title;
      }
      if (!title && d.entry) {
        // Try finding entry across forum/news/reviews
        const post = findItemInAnySource("forumPosts", d.entry, DATA);
        if (post) title = `Пост форума «${getItemTitle("forumPosts", post)}»`;
        else title = "Материал сообщества";
      }
      if (!title) title = "Обращение в модерацию";
      return {
        id: d.id || `${d.report || d.entry || "dec"}-${d.created || 0}`,
        decision: d.decision,
        decisionLabel: label,
        title,
        reason: d.reason || "Без комментария",
        moderator: d.moderator || "Dedwyshka",
        created: Number(d.created) || Date.now(),
        createdLabel: formatTime(d.created || Date.now())
      };
    }

    function addReport({ target, reason, details, text, author = "Dedwyshka", reasonCode, context }, DATA) {
      const id = `local-rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const bodyText = String(text || [reason, details].filter(Boolean).join(" — ") || "").trim();
      const row = {
        id,
        target: String(target || ""),
        author: String(author || "Участник клуба"),
        body: JSON.stringify({ text: bodyText }),
        created: Date.now(),
        status: "new",
        reasonCode: reasonCode || classifyReason(bodyText || reason).code,
        note: "",
        source: "local",
        context: context || null
      };
      mutateStore((s) => {
        s.reports.unshift(row);
      });
      return formatReport(row, DATA, 0);
    }

    function getOpenReportsCount() {
      const fresh = loadStore();
      const deletedSet = new Set(fresh.deletedReportIds || []);
      let count = 0;
      for (const r of fresh.reports || []) {
        if (!r?.id || isLegacySeedReport(r) || deletedSet.has(String(r.id))) continue;
        const meta = fresh.reportMeta[r.id] || {};
        const st = meta.status || r.status || (r.context?.hiddenBy ? "resolved" : "new");
        if (st === "new" || st === "progress") count += 1;
      }
      return count;
    }

    function getMergedReports(serverReports = [], DATA) {
      const fresh = loadStore();
      const deletedSet = new Set(fresh.deletedReportIds || []);
      const byId = new Map();
      for (const r of Array.isArray(serverReports) ? serverReports : []) {
        if (r?.id && !isLegacySeedReport(r) && !deletedSet.has(String(r.id))) byId.set(r.id, { ...r, source: "server" });
      }
      for (const r of fresh.reports || []) {
        if (r?.id && !isLegacySeedReport(r) && !deletedSet.has(String(r.id)) && !byId.has(r.id)) byId.set(r.id, r);
      }
      const sorted = [...byId.values()].sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0));
      return sorted.map((row, idx) => formatReport(row, DATA, idx, fresh));
    }

    function getMergedDecisions(serverDecisions = [], DATA, formattedReports = []) {
      const store = loadStore();
      const combined = [
        ...(store.decisions || []).map((d) => ({ ...d, _src: "local" })),
        ...(Array.isArray(serverDecisions) ? serverDecisions.map((d) => ({ ...d, _src: "server" })) : [])
      ].filter((d) => d && typeof d === "object");
      const seen = new Set();
      const kept = [];
      for (const d of combined) {
        const repKey = String(d.report || d.reportId || "");
        const entKey = String(d.entry || d.entryId || "");
        const decKey = String(d.decision || "");
        const ts = Number(d.created) || 0;
        const exactKey = d.id || `${repKey}:${entKey}:${decKey}:${ts}`;
        if (seen.has(exactKey)) continue;
        // Deduplicate paired local+server decisions for the same report/entry within 15s
        const isPairDup = repKey && kept.some((k) =>
          k._repKey === repKey &&
          (k._decKey === decKey || (k._decKey === "dismiss" && decKey === "resolve") || (k._decKey === "resolve" && decKey === "dismiss")) &&
          Math.abs(k.created - ts) < 15000
        );
        if (isPairDup) continue;
        seen.add(exactKey);
        const formatted = formatDecision(d, DATA, formattedReports);
        kept.push({ ...formatted, _repKey: repKey, _decKey: decKey });
      }
      return kept
        .sort((a, b) => b.created - a.created)
        .slice(0, 80)
        .map(({ _repKey, _decKey, ...rest }) => rest);
    }

    function updateReportState(reportId, patch, { decision, reason, moderator = "Dedwyshka", entryId, title, target } = {}) {
      return mutateStore((s) => {
        const local = s.reports.find((r) => r.id === reportId);
        if (local) {
          Object.assign(local, patch);
          if (patch.hiddenBy !== undefined && local.context) {
            local.context.hiddenBy = patch.hiddenBy;
          }
        }
        s.reportMeta[reportId] = { ...(s.reportMeta[reportId] || {}), ...patch, updatedAt: Date.now() };
        if (entryId) {
          if (decision === "hide" || decision === "hideDirect") {
            if (!s.hiddenEntryIds.includes(entryId)) s.hiddenEntryIds.push(entryId);
          } else if (decision === "restore" || decision === "restoreDirect") {
            s.hiddenEntryIds = s.hiddenEntryIds.filter((x) => x !== entryId);
            s.deletedEntryIds = s.deletedEntryIds.filter((x) => x !== entryId);
          } else if (decision === "delete") {
            if (!s.deletedEntryIds.includes(entryId)) s.deletedEntryIds.push(entryId);
          }
        }
        if (decision) {
          s.decisions.unshift({
            id: `dec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            reportId,
            target: target || local?.target || "",
            entry: entryId || "",
            decision,
            reason: reason || getDecisionLabel(decision),
            moderator,
            title: title || "",
            created: Date.now()
          });
          s.decisions = s.decisions.slice(0, 100);
        }
      });
    }

    function undoDeleteEntry(entryId, reportId) {
      return mutateStore((s) => {
        if (entryId) {
          s.deletedEntryIds = s.deletedEntryIds.filter((x) => x !== entryId);
          s.hiddenEntryIds = s.hiddenEntryIds.filter((x) => x !== entryId);
        }
        if (reportId) {
          const local = s.reports.find((r) => r.id === reportId);
          if (local) {
            local.deleted = false;
            local.hiddenBy = null;
            local.status = "progress";
            if (local.context) local.context.hiddenBy = null;
          }
          s.reportMeta[reportId] = {
            ...(s.reportMeta[reportId] || {}),
            deleted: false,
            hiddenBy: null,
            status: "progress",
            updatedAt: Date.now()
          };
        }
      });
    }

    function deleteReport(reportId, { moderator = "Dedwyshka", title = "", target = "", entryId = "" } = {}) {
      if (!reportId) return false;
      const rid = String(reportId);
      mutateStore((s) => {
        s.reports = (s.reports || []).filter((r) => String(r?.id) !== rid);
        if (s.reportMeta) delete s.reportMeta[rid];
        if (!Array.isArray(s.deletedReportIds)) s.deletedReportIds = [];
        if (!s.deletedReportIds.includes(rid)) s.deletedReportIds.push(rid);
        s.decisions.unshift({
          id: `dec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          reportId: rid,
          target: target || "",
          entry: entryId || "",
          decision: "deleteReport",
          reason: "Жалоба удалена модератором",
          moderator,
          title: title || "Жалоба",
          created: Date.now()
        });
        s.decisions = s.decisions.slice(0, 100);
      });
      return true;
    }

    return {
      formatReport,
      formatDecision,
      addReport,
      getOpenReportsCount,
      getMergedReports,
      getMergedDecisions,
      updateReportState,
      undoDeleteEntry,
      deleteReport
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
