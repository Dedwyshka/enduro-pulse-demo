"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiModerationView = function createUiModerationView({ shared, actions }) {
    const { REPORT_PRESETS, rt, uiState, getStore, esc } = shared;
    const { getFormattedReports } = actions;

    function renderModerationQueueHtml(data, { compact = false } = {}) {
      const store = getStore();
      const allReports = getFormattedReports(data);
      const f = uiState.filters.reports;

      const counts = {
        all: allReports.length,
        new: allReports.filter((r) => r.status.code === "new").length,
        progress: allReports.filter((r) => r.status.code === "progress").length,
        resolved: allReports.filter((r) => r.status.code === "resolved").length,
        dismissed: allReports.filter((r) => r.status.code === "dismissed").length
      };

      const q = f.query.trim().toLowerCase();
      const filtered = allReports.filter((r) => {
        if (f.status !== "all" && r.status.code !== f.status) return false;
        if (f.type !== "all" && r.typeCode !== f.type) return false;
        if (f.reason !== "all" && r.reason.code !== f.reason) return false;
        if (q) {
          const hay = `${r.title} ${r.typeLabel} ${r.sectionLabel} ${r.quote} ${r.complaintText} ${r.author} ${r.reporter} ${r.note} ${r.reason.label}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const visibleIds = filtered.map((r) => r.id);
      const selectedVisible = visibleIds.filter((id) => f.selected.has(id));
      const decisions = store.getMergedDecisions(rt.reportsState.decisions, data, allReports);

      const kpiHtml = `
        <div class="ep-kpi-strip" role="group" aria-label="Фильтр жалоб по статусу">
          <button type="button" class="ep-kpi-btn${f.status === "all" ? " is-active" : ""}" data-mod-kpi="all">
            <span class="ep-kpi-val">${counts.all}</span><span class="ep-kpi-lbl">Всего</span>
          </button>
          <button type="button" class="ep-kpi-btn${f.status === "new" ? " is-active" : ""}" data-mod-kpi="new">
            <span class="ep-kpi-dot is-accent"></span><span class="ep-kpi-val">${counts.new}</span><span class="ep-kpi-lbl">Новые</span>
          </button>
          <button type="button" class="ep-kpi-btn${f.status === "progress" ? " is-active" : ""}" data-mod-kpi="progress">
            <span class="ep-kpi-dot is-warn"></span><span class="ep-kpi-val">${counts.progress}</span><span class="ep-kpi-lbl">В работе</span>
          </button>
          <button type="button" class="ep-kpi-btn${f.status === "resolved" ? " is-active" : ""}" data-mod-kpi="resolved">
            <span class="ep-kpi-dot is-ok"></span><span class="ep-kpi-val">${counts.resolved}</span><span class="ep-kpi-lbl">Решённые</span>
          </button>
          <button type="button" class="ep-kpi-btn${f.status === "dismissed" ? " is-active" : ""}" data-mod-kpi="dismissed">
            <span class="ep-kpi-dot is-muted"></span><span class="ep-kpi-val">${counts.dismissed}</span><span class="ep-kpi-lbl">Отклонённые</span>
          </button>
        </div>`;

      const toolbarHtml = `
        <div class="ep-adm-toolbar">
          <div class="ep-adm-search">
            <input type="search" class="ep-adm-search-input" data-mod-search placeholder="Поиск по тексту, автору, объекту или заметке…" value="${esc(f.query)}">
          </div>
          <div class="ep-adm-filters">
            <select class="ep-adm-select" data-mod-filter-type aria-label="Фильтр по типу объекта">
              <option value="all"${f.type === "all" ? " selected" : ""}>Все типы</option>
              <option value="suggest_inaccuracy"${f.type === "suggest_inaccuracy" ? " selected" : ""}>Неточность на сайте</option>
              <option value="suggest_rental"${f.type === "suggest_rental" ? " selected" : ""}>Предложение проката</option>
              <option value="suggest_event"${f.type === "suggest_event" ? " selected" : ""}>Предложение гонки</option>
              <option value="forum_media"${f.type === "forum_media" ? " selected" : ""}>Медиа форума</option>
              <option value="post"${f.type === "post" ? " selected" : ""}>Пост форума</option>
              <option value="reply"${f.type === "reply" ? " selected" : ""}>Ответ в форуме</option>
              <option value="comment"${f.type === "comment" ? " selected" : ""}>Комментарий</option>
              <option value="review_rental"${f.type === "review_rental" ? " selected" : ""}>Отзыв о прокате</option>
              <option value="review_product"${f.type === "review_product" ? " selected" : ""}>Отзыв о товаре</option>
              <option value="review_event"${f.type === "review_event" ? " selected" : ""}>Отзыв о событии</option>
              <option value="rental"${f.type === "rental" ? " selected" : ""}>Карточка проката</option>
              <option value="news"${f.type === "news" ? " selected" : ""}>Новость</option>
              <option value="event"${f.type === "event" ? " selected" : ""}>Событие</option>
              <option value="product"${f.type === "product" ? " selected" : ""}>Товар</option>
              <option value="other"${f.type === "other" ? " selected" : ""}>Другое</option>
            </select>
            <select class="ep-adm-select" data-mod-filter-reason aria-label="Фильтр по причине">
              <option value="all"${f.reason === "all" ? " selected" : ""}>Все причины</option>
              ${Object.values(store.REASON_META).map((rm) => `<option value="${esc(rm.code)}"${f.reason === rm.code ? " selected" : ""}>${esc(rm.label)}</option>`).join("")}
            </select>
            ${(f.status !== "all" || f.type !== "all" || f.reason !== "all" || f.query)
              ? `<button type="button" class="btn btn-sm" data-mod-reset>Сбросить</button>`
              : ""}
            <button type="button" class="btn btn-sm" data-reports-reload title="Обновить очередь жалоб">↻ Обновить</button>
          </div>
        </div>`;

      const bulkBarHtml = filtered.length ? `
        <div class="ep-adm-bulk-bar">
          <label class="ep-adm-bulk-check">
            <input type="checkbox" data-mod-select-all ${selectedVisible.length && selectedVisible.length === filtered.length ? "checked" : ""}>
            <span>Выбрано: ${selectedVisible.length} из ${filtered.length}</span>
          </label>
          <div class="ep-adm-bulk-actions">
            <button type="button" class="ep-adm-action-btn" data-mod-bulk="progress" ${selectedVisible.length ? "" : "disabled"}>В работу</button>
            <button type="button" class="ep-adm-action-btn is-ok" data-mod-bulk="resolve" ${selectedVisible.length ? "" : "disabled"}>Отметить решёнными</button>
            <button type="button" class="ep-adm-action-btn" data-mod-bulk="dismiss" ${selectedVisible.length ? "" : "disabled"}>Отклонить</button>
            <button type="button" class="ep-adm-action-btn is-danger" data-mod-bulk="hide" ${selectedVisible.length ? "" : "disabled"}>Скрыть контент</button>
            <button type="button" class="ep-adm-action-btn is-danger" data-mod-bulk="delete-report" ${selectedVisible.length ? "" : "disabled"}>Удалить жалобы</button>
          </div>
        </div>` : "";

      const listHtml = filtered.length
        ? `<div class="ep-mod-list">${filtered.map((rep) => {
            const isNoteOpen = f.editingNoteId === rep.id;
            const isChecked = f.selected.has(rep.id);
            const isSuggest = String(rep.typeCode || "").startsWith("suggest_");
            const suggestUrl = isSuggest ? String(rep.raw?.context?.url || "").trim() : "";
            const canEditObj = Boolean(rep.editId && rep.editSection && rep.editSection !== "overview");
            return `
              <article class="ep-report-card ${esc(rep.status.className)}${rep.isHidden ? " is-hidden-entry" : ""}" data-report-card="${esc(rep.id)}">
                <div class="ep-mod-head">
                  <div class="ep-mod-head-left">
                    <input type="checkbox" data-mod-select="${esc(rep.id)}" aria-label="Выбрать жалобу ${esc(rep.displayIndex)}" ${isChecked ? "checked" : ""}>
                    <span class="ep-mod-type-pill">${esc(rep.typeLabel)}</span>
                    <span class="ep-mod-reason-pill ${esc(rep.reason.pillClass)}">${esc(rep.reason.label)}</span>
                    <span class="ep-mod-status-pill ${esc(rep.status.className)}">${esc(rep.status.label)}</span>
                  </div>
                  <div class="ep-mod-head-right">
                    <span class="ep-mod-time">${esc(rep.createdLabel)}</span>
                    <span class="ep-mod-num">${esc(rep.displayIndex)}</span>
                  </div>
                </div>

                <h3 class="ep-mod-title">${esc(rep.title)}</h3>

                <blockquote class="ep-mod-quote ep-report-quote">
                  ${rep.isDeleted
                    ? '<span class="ep-mod-target-flag">Удалено модератором</span> '
                    : rep.isHidden
                      ? '<span class="ep-mod-target-flag">Скрыто модератором</span> '
                      : rep.mediaHidden
                        ? '<span class="ep-mod-target-flag">Медиа скрыто модератором</span> '
                        : rep.mediaApproved
                          ? '<span class="ep-mod-target-flag is-ok">Медиа одобрено</span> '
                          : ""}
                  ${esc(rep.quote)}
                </blockquote>

                ${Array.isArray(rep.attachments) && rep.attachments.length ? `
                <div class="ep-mod-media-grid" data-mod-media-grid>
                  ${rep.attachments.map((att) => `
                    <div class="ep-mod-media-item${att.status === "hidden" || rep.mediaHidden ? " is-media-hidden" : ""}">
                      ${att.type === "video"
                        ? `<video src="${esc(att.url)}"${att.poster ? ` poster="${esc(att.poster)}"` : ""} controls preload="metadata" playsinline></video>`
                        : `<img src="${esc(att.url)}" alt="${esc(att.name || "Вложение поста")}" loading="lazy">`}
                      <span class="ep-mod-media-badge">${att.type === "video" ? "Видео" : "Фото"}${att.status === "approved" && !rep.mediaHidden ? " · Одобрено" : (att.status === "hidden" || rep.mediaHidden ? " · Скрыто" : "")}</span>
                    </div>`).join("")}
                </div>` : ""}

                <div class="ep-mod-reporter-note"><strong>${isSuggest ? "Суть заявки:" : "Пояснение заявителя:"}</strong> «${esc(rep.complaintText)}»</div>

                <div class="ep-mod-meta">
                  ${isSuggest
                    ? `<span class="ep-mod-meta-item">Отправитель: <strong>${esc(rep.reporter)}</strong></span>${suggestUrl ? `<span class="ep-mod-meta-item">Ссылка: <strong>${esc(suggestUrl)}</strong></span>` : ""}`
                    : `<span class="ep-mod-meta-item">Автор: <strong>${esc(rep.author)}</strong></span>
                  <span class="ep-mod-meta-item">Пожаловался: <strong>${esc(rep.reporter)}</strong></span>`}
                  <span class="ep-mod-meta-item">Раздел: <strong>${esc(rep.sectionLabel)}</strong></span>
                </div>

                ${rep.note && !isNoteOpen ? `<div class="ep-mod-note"><strong>Заметка модератора:</strong> ${esc(rep.note)}</div>` : ""}

                ${isNoteOpen ? `
                  <div class="ep-mod-note-editor">
                    <textarea rows="2" maxlength="500" data-mod-note-input placeholder="Внутренняя заметка для команды модерации…">${esc(rep.note)}</textarea>
                    <div class="ep-mod-note-editor-actions">
                      <button type="button" class="btn btn-primary btn-sm" data-mod-note-save="${esc(rep.id)}">Сохранить заметку</button>
                      <button type="button" class="btn btn-sm" data-mod-note-cancel>Отмена</button>
                    </div>
                  </div>` : ""}

                ${!compact ? `
                <div class="ep-report-presets">
                  ${REPORT_PRESETS.map((p) => `<button type="button" class="ep-preset-chip" data-preset="${esc(p)}">${esc(p)}</button>`).join("")}
                </div>` : ""}

                <input class="ep-report-reason-input" type="text" maxlength="500" aria-label="Комментарий к решению" placeholder="Комментарий к решению (необязательно)…" value="">

                <div class="ep-mod-actions">
                  <button type="button" class="ep-adm-action-btn" data-mod-open-hash="${esc(rep.openHash)}" title="${isSuggest ? "Открыть раздел на сайте" : "Открыть объект на сайте без смены профиля"}">${isSuggest ? "Открыть раздел" : "Открыть объект"}</button>
                  ${canEditObj ? `<button type="button" class="ep-adm-action-btn" data-mod-edit-section="${esc(rep.editSection)}" data-mod-edit-id="${esc(rep.editId)}" title="Открыть карточку объекта в редакторе админки">Редактировать объект</button>` : ""}
                  ${rep.isMediaModeration || (rep.attachments && rep.attachments.length) ? `
                    <button type="button" class="ep-adm-action-btn is-ok" data-report-action="approve-media" data-report-id="${esc(rep.id)}" title="Одобрить прикреплённые фото и видео">Одобрить</button>
                    ${!rep.mediaHidden ? `<button type="button" class="ep-adm-action-btn is-warn" data-report-action="hide-media" data-report-id="${esc(rep.id)}" title="Скрыть медиавложения, оставив текст поста">Скрыть медиа</button>` : ""}` : ""}
                  ${rep.status.code === "new" ? `<button type="button" class="ep-adm-action-btn is-warn" data-report-action="progress" data-report-id="${esc(rep.id)}" title="Перевести в статус «В работе»">В работу</button>` : ""}
                  ${isSuggest ? "" : (rep.isHidden || rep.isDeleted
                    ? `<button type="button" class="ep-adm-action-btn is-ok" data-report-action="restore" data-report-id="${esc(rep.id)}" title="Вернуть скрытый контент на сайт">Восстановить</button>`
                    : `<button type="button" class="ep-adm-action-btn is-danger" data-report-action="hide" data-report-id="${esc(rep.id)}" title="Скрыть контент с публичных страниц">Скрыть контент</button>`)}
                  ${!isSuggest && !rep.isDeleted ? `<button type="button" class="ep-adm-action-btn is-danger" data-report-action="delete" data-report-id="${esc(rep.id)}" title="Удалить контент с возможностью отмены">Удалить контент</button>` : ""}
                  ${rep.status.code !== "resolved" ? `<button type="button" class="ep-adm-action-btn is-ok" data-report-action="resolve" data-report-id="${esc(rep.id)}" title="Отметить решённой">Отметить решённой</button>` : ""}
                  ${rep.status.code !== "dismissed" ? `<button type="button" class="ep-adm-action-btn" data-report-action="dismiss" data-report-id="${esc(rep.id)}" title="${isSuggest ? "Отклонить заявку" : "Отклонить жалобу без скрытия контента"}">${isSuggest ? "Отклонить заявку" : "Отклонить жалобу"}</button>` : ""}
                  <button type="button" class="ep-adm-action-btn is-danger" data-report-action="delete-report" data-report-id="${esc(rep.id)}" title="${isSuggest ? "Удалить заявку из очереди" : "Полностью удалить эту жалобу из очереди"}">${isSuggest ? "Удалить заявку" : "Удалить жалобу"}</button>
                  <button type="button" class="ep-adm-action-btn" data-mod-note-toggle="${esc(rep.id)}" title="Добавить или изменить заметку модератора">Заметка модератора</button>
                </div>
              </article>`;
          }).join("")}</div>`
        : `<div class="ep-adm-empty">${allReports.length === 0 ? "Жалоб нет — на сайте чисто." : "По выбранным фильтрам жалоб нет — на сайте чисто."}</div>`;

      const decisionsHtml = `
        <div class="ep-mod-decisions">
          <button class="btn btn-sm" type="button" data-toggle-decisions aria-expanded="${f.showDecisions}">Последние решения (${decisions.length})</button>
          <div class="ep-decisions-list" data-decisions-list ${f.showDecisions ? "" : "hidden"}>
            ${decisions.length
              ? decisions.map((d) => `<div class="ep-decision-row"><strong>${esc(d.decisionLabel)}</strong> · ${esc(d.title)} · ${esc(d.reason)}<br><small>${esc(d.createdLabel)} · Модератор: ${esc(d.moderator)}</small></div>`).join("")
              : '<p style="font-size:12px; color:var(--text-muted); margin:6px 0;">Решений пока нет.</p>'}
          </div>
        </div>`;

      return `<div class="ep-mod-queue" data-mod-queue>${kpiHtml}${toolbarHtml}${bulkBarHtml}${listHtml}${decisionsHtml}</div>`;
    }

    return { renderModerationQueueHtml };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
