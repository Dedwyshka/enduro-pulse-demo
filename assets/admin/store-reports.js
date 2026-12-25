"use strict";
// Reports, moderation decisions, sample report seeding, and entry hide/restore state transitions.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.storeReports = function createStoreReports({ constants, persistence, resolver }) {
    const {
      formatTime,
      parseBodyText,
      classifyReason,
      getDecisionLabel,
      getStatusMeta
    } = constants;
    const { loadStore, mutateStore } = persistence;
    const { parseTargetDescriptor, findItemInAnySource, getItemTitle } = resolver;

    function formatReport(row, DATA, index = 0) {
      const store = loadStore();
      const metaOverride = (row?.id && store.reportMeta[row.id]) || {};
      const desc = parseTargetDescriptor(row, DATA);
      const complaintText = parseBodyText(row?.body || row?.complaintText || "");
      const reason = classifyReason(complaintText, metaOverride.reasonCode || row?.reasonCode);

      const hiddenBy = metaOverride.hiddenBy !== undefined ? metaOverride.hiddenBy : row?.context?.hiddenBy;
      const isHidden = Boolean(hiddenBy) || (desc.entryId && store.hiddenEntryIds.includes(desc.entryId));
      const isDeleted = Boolean(metaOverride.deleted) || (desc.entryId && store.deletedEntryIds.includes(desc.entryId));

      let statusCode = metaOverride.status || row?.status;
      if (!statusCode) {
        statusCode = isHidden ? "resolved" : "new";
      }
      const status = getStatusMeta(statusCode);

      let quote = row?.context?.text ? String(row.context.text).trim() : "";
      if (!quote && desc.typeCode === "comment" && desc.entityId) {
        const newsItem = findItemInAnySource("news", desc.entityId, DATA);
        const c = newsItem?.comments?.find((x) => x.id === desc.entryId);
        if (c?.text) quote = c.text;
      }
      if (!quote && desc.typeCode.startsWith("review_") && desc.entityId) {
        const ent = findItemInAnySource(desc.entityKind, desc.entityId, DATA);
        const r = ent?.reviews?.find((x, idx) => String(x.id ?? idx) === String(desc.entryId));
        if (r?.text) quote = r.text;
      }
      if (!quote && desc.typeCode === "post" && desc.entityId) {
        const post = findItemInAnySource("forumPosts", desc.entityId, DATA);
        if (post?.text) quote = post.text;
      }
      if (!quote) quote = isDeleted ? "Контент удалён модератором" : "Текст материала недоступен";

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
        complaintText: complaintText || "Причина не указана заявителем",
        author: row?.context?.author || row?.contentAuthor || "Автор не указан",
        reporter: row?.author || "Участник клуба",
        reason,
        status,
        isHidden: Boolean(isHidden),
        isDeleted: Boolean(isDeleted),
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

    function ensureSampleReports(DATA) {
      const store = loadStore();
      if (store.samplesSeeded || store.reports.length > 0) return store.reports;
      const now = Date.now();
      const rental1 = DATA?.rentals?.[0];
      const news1 = DATA?.news?.[0];
      const prod1 = DATA?.products?.[0];
      const comment1 = news1?.comments?.[0];

      const samples = [];
      if (rental1) {
        samples.push({
          id: "local-rep-1",
          target: `review:rentals:${rental1.id}:demo-rev-1`,
          author: "Alex_EXC",
          body: JSON.stringify({ text: "Реклама стороннего Telegram-канала и накрученный отзыв со ссылками" }),
          created: now - 35 * 60 * 1000,
          status: "new",
          reasonCode: "spam",
          note: "",
          source: "sample",
          context: {
            id: "demo-rev-1",
            kind: "rentals",
            target: rental1.id,
            author: "PromoBot_99",
            text: "Скидки на запчасти только в нашем канале, переходите по ссылке в профиле!"
          }
        });
      }
      if (news1) {
        samples.push({
          id: "local-rep-2",
          target: `comment:${news1.id}:${comment1?.id || "c101"}`,
          author: "KtmRider_MO",
          body: JSON.stringify({ text: "Переход на личности и грубое оскорбление участников обсуждения" }),
          created: now - 2 * 60 * 60 * 1000,
          status: "new",
          reasonCode: "insult",
          note: "",
          source: "sample",
          context: {
            id: comment1?.id || "c101",
            kind: "comment",
            target: news1.id,
            author: comment1?.author || "Димон_300",
            text: comment1?.text || "Если реально низы поправили на TBI без сторонней прошивки — это огромный плюс для леса."
          }
        });
      }
      if (prod1) {
        samples.push({
          id: "local-rep-3",
          target: `review:products:${prod1.id}:demo-rev-2`,
          author: "MotoTrail_77",
          body: JSON.stringify({ text: "Неактуальная информация о цене и наличии в магазине, модель уже обновилась" }),
          created: now - 6 * 60 * 60 * 1000,
          status: "progress",
          reasonCode: "outdated",
          note: "Проверяем актуальный прайс у дилера",
          source: "sample",
          context: {
            id: "demo-rev-2",
            kind: "products",
            target: prod1.id,
            author: "OldPriceUser",
            text: "Видел эти боты за 15 000 ₽ на рынке в прошлом году, тут завышено."
          }
        });
      }

      mutateStore((s) => {
        s.reports = samples;
        s.samplesSeeded = true;
      });
      return loadStore().reports;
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
        s.samplesSeeded = true;
      });
      return formatReport(row, DATA, 0);
    }

    function getOpenReportsCount(DATA) {
      const store = loadStore();
      if (DATA && store.reports.length === 0 && !store.samplesSeeded) {
        ensureSampleReports(DATA);
      }
      const fresh = loadStore();
      let count = 0;
      for (const r of fresh.reports || []) {
        const meta = fresh.reportMeta[r.id] || {};
        const st = meta.status || r.status || (r.context?.hiddenBy ? "resolved" : "new");
        if (st === "new" || st === "progress") count += 1;
      }
      return count;
    }

    function getMergedReports(serverReports = [], DATA, { seedIfEmpty = false } = {}) {
      const store = loadStore();
      if (seedIfEmpty && (!Array.isArray(serverReports) || serverReports.length === 0) && store.reports.length === 0 && !store.samplesSeeded) {
        ensureSampleReports(DATA);
      }
      const fresh = loadStore();
      const byId = new Map();
      for (const r of Array.isArray(serverReports) ? serverReports : []) {
        if (r?.id) byId.set(r.id, { ...r, source: "server" });
      }
      for (const r of fresh.reports || []) {
        if (r?.id && !byId.has(r.id)) byId.set(r.id, r);
      }
      const sorted = [...byId.values()].sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0));
      return sorted.map((row, idx) => formatReport(row, DATA, idx));
    }

    function getMergedDecisions(serverDecisions = [], DATA, formattedReports = []) {
      const store = loadStore();
      const combined = [
        ...(store.decisions || []),
        ...(Array.isArray(serverDecisions) ? serverDecisions : [])
      ];
      const seen = new Set();
      const unique = [];
      for (const d of combined) {
        const key = d.id || `${d.report || d.reportId || ""}:${d.entry || d.entryId || ""}:${d.decision}:${d.created}`;
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(formatDecision(d, DATA, formattedReports));
      }
      return unique.sort((a, b) => b.created - a.created).slice(0, 80);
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
        s.deletedEntryIds = s.deletedEntryIds.filter((x) => x !== entryId);
        if (reportId && s.reportMeta[reportId]) {
          s.reportMeta[reportId].deleted = false;
          s.reportMeta[reportId].status = "progress";
        }
      });
    }

    return {
      formatReport,
      formatDecision,
      ensureSampleReports,
      addReport,
      getOpenReportsCount,
      getMergedReports,
      getMergedDecisions,
      updateReportState,
      undoDeleteEntry
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
