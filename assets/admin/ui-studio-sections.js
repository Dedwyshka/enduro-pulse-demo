"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiStudioSections = function createUiStudioSections({ shared, actions }) {
    const { uiState, getStore, esc, getActiveNick } = shared;
    const { getFormattedReports, countOpenReports, renderChangeLogHtml } = actions;

    function renderOverviewSection(ctx) {
      const store = getStore();
      const DATA = ctx.DATA;
      const allReports = getFormattedReports(DATA);
      const openReportsAll = allReports.filter((r) => r.status.code === "new" || r.status.code === "progress");
      const eventsAll = store.getAllItems("events", DATA);
      const rentalsAll = store.getAllItems("rentals", DATA);
      const stats = [
        { sec: "reports", label: "Открытые жалобы", val: openReportsAll.length, meta: `Всего в очереди: ${allReports.length}`, alert: openReportsAll.length > 0 },
        { sec: "news", label: "Новости", val: store.getAllItems("news", DATA).length, meta: `В очереди: ${store.getQueueItems(DATA).length}` },
        { sec: "events", label: "Прохваты и турниры", val: eventsAll.length, meta: `Опубликовано: ${eventsAll.filter((x) => (x.status || "published") === "published").length}` },
        { sec: "rentals", label: "Прокаты МО", val: rentalsAll.length, meta: `С экипом: ${rentalsAll.filter((x) => x.hasGear).length}` },
        { sec: "shops", label: "Магазины и товары", val: store.getAllItems("products", DATA).length, meta: `Позиций в каталоге` },
        { sec: "comments", label: "Комментарии и отзывы", val: store.getAllCommentsAndReviews(DATA).length, meta: `Источников: ${store.getAllItems("channels", DATA).length}` }
      ];

      const openReports = openReportsAll.slice(0, 4);
      const coverLogHtml = typeof ctx.renderCoverLogHtml === "function" ? ctx.renderCoverLogHtml() : "";

      return `
        <div class="ep-adm-head">
          <div class="ep-adm-head-copy">
            <div class="ep-adm-title-row"><h1 class="ep-adm-title">Панель управления ENDURO.PULSE</h1></div>
            <p class="ep-adm-sub">Единый профиль администратора: <strong>${esc(getActiveNick(ctx))}</strong> · Все изменения сохраняются мгновенно.</p>
          </div>
          <div class="ep-adm-head-actions">
            <button type="button" class="btn btn-sm" data-studio-open-site="#/home">← На сайт</button>
          </div>
        </div>

        <div class="ep-adm-overview-grid">
          ${stats.map((st) => `
            <button type="button" class="ep-adm-stat-card${st.alert ? " is-alert" : ""}" data-studio-nav="${esc(st.sec)}">
              <span class="ep-adm-stat-label">${esc(st.label)}</span>
              <strong class="ep-adm-stat-value">${st.val}</strong>
              <span class="ep-adm-stat-meta">${esc(st.meta)}</span>
            </button>`).join("")}
        </div>

        <div class="ep-adm-quick-title">Быстрое создание</div>
        <div class="ep-adm-quick-grid">
          <button type="button" class="btn btn-sm" data-quick-create-sec="news" data-quick-create-kind="news">+ Новость</button>
          <button type="button" class="btn btn-sm" data-quick-create-sec="events" data-quick-create-kind="events">+ Событие</button>
          <button type="button" class="btn btn-sm" data-quick-create-sec="rentals" data-quick-create-kind="rentals">+ Прокат</button>
          <button type="button" class="btn btn-sm" data-quick-create-sec="shops" data-quick-create-kind="products">+ Товар</button>
          <button type="button" class="btn btn-sm" data-quick-create-sec="forum" data-quick-create-kind="forumPosts">+ Пост форума</button>
          <button type="button" class="btn btn-sm" data-quick-create-sec="forum" data-quick-create-kind="channels">+ Источник</button>
        </div>

        <div class="ep-adm-split">
          <div class="ep-adm-editor-panel">
            <div class="ep-adm-head" style="margin-bottom:10px;">
              <h2 class="ep-adm-title" style="font-size:17px;">Срочные жалобы</h2>
              <button type="button" class="link-btn" data-studio-nav="reports">Все жалобы →</button>
            </div>
            ${openReports.length ? openReports.map((rep) => `
              <div class="ep-adm-history-row">
                <div>
                  <span class="ep-mod-type-pill">${esc(rep.typeLabel)}</span>
                  <span class="ep-mod-reason-pill ${esc(rep.reason.pillClass)}">${esc(rep.reason.label)}</span>
                  <div style="margin-top:4px; font-weight:600;">${esc(rep.title)}</div>
                  <small>Автор: ${esc(rep.author)} · Пожаловался: ${esc(rep.reporter)}</small>
                </div>
                <button type="button" class="btn btn-sm" data-studio-nav="reports">Разобрать</button>
              </div>`).join("") : '<div class="ep-adm-empty">Открытых жалоб нет.</div>'}
          </div>

          <div class="ep-adm-editor-panel">
            <div class="ep-adm-head" style="margin-bottom:10px;">
              <h2 class="ep-adm-title" style="font-size:17px;">Последние правки</h2>
            </div>
            ${renderChangeLogHtml(DATA)}
          </div>
        </div>

        ${coverLogHtml ? `<div style="margin-top:16px;">${coverLogHtml}</div>` : ""}`;
    }

    function renderCommentsSection(ctx) {
      const store = getStore();
      const f = uiState.filters.comments;
      const all = store.getAllCommentsAndReviews(ctx.DATA);
      const q = (f.query || "").trim().toLowerCase();
      const filtered = all.filter((item) => {
        if (f.status !== "all" && item.status !== f.status) return false;
        if (f.section !== "all" && item.section !== f.section) return false;
        if (q) {
          const hay = `${item.text} ${item.author} ${item.parentTitle} ${item.typeLabel}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      return `
        <div class="ep-adm-head">
          <div class="ep-adm-head-copy">
            <h1 class="ep-adm-title">Комментарии и отзывы</h1>
            <p class="ep-adm-sub">Сводная модерация комментариев новостей, ответов форума и отзывов (${all.length}).</p>
          </div>
        </div>

        <div class="ep-adm-toolbar">
          <div class="ep-adm-search">
            <input type="search" class="ep-adm-search-input" data-studio-search="comments" placeholder="Поиск по тексту, автору или объекту…" value="${esc(f.query)}">
          </div>
          <div class="ep-adm-filters">
            <div class="ep-adm-status-chips">
              ${[["all", "Все"], ["published", "Опубликовано"], ["hidden", "Скрыто"]].map(([code, lbl]) => `
                <button type="button" class="ep-adm-chip${f.status === code ? " is-active" : ""}" data-studio-status-filter="comments" data-status-val="${esc(code)}">${esc(lbl)}</button>`).join("")}
            </div>
            <select class="ep-adm-select" data-studio-extra-filter="comments:section" aria-label="Раздел">
              <option value="all"${f.section === "all" ? " selected" : ""}>Все разделы</option>
              <option value="news"${f.section === "news" ? " selected" : ""}>Новости</option>
              <option value="forum"${f.section === "forum" ? " selected" : ""}>Форум</option>
              <option value="rentals"${f.section === "rentals" ? " selected" : ""}>Прокаты МО</option>
              <option value="events"${f.section === "events" ? " selected" : ""}>Прохваты и турниры</option>
              <option value="shops"${f.section === "shops" ? " selected" : ""}>Магазины</option>
            </select>
          </div>
        </div>

        <div class="ep-adm-table-wrap">
          ${filtered.length ? `
            <table class="ep-adm-table">
              <thead><tr><th>Материал и текст</th><th>Автор</th><th>Статус</th><th>Действия</th></tr></thead>
              <tbody>
                ${filtered.map((item) => {
                  const isEditing = f.editingKey === item.key;
                  return `
                    <tr class="ep-adm-row${item.status === "hidden" ? " is-hidden-entity" : ""}">
                      <td>
                        <div class="ep-adm-row-copy">
                          <div class="ep-adm-row-meta">
                            <span class="ep-mod-type-pill">${esc(item.typeLabel)}</span>
                            ${item.rating ? `<span class="pill pill-warn">★ ${item.rating}/5</span>` : ""}
                          </div>
                          <div class="ep-adm-row-title">${esc(item.parentTitle)}</div>
                          ${isEditing ? `
                            <div class="ep-mod-note-editor" style="margin-top:6px;">
                              <textarea rows="2" data-comment-edit-input>${esc(item.text)}</textarea>
                              <div class="ep-mod-note-editor-actions">
                                <button type="button" class="btn btn-primary btn-sm" data-comment-save="${esc(item.key)}" data-comment-entry="${esc(item.entryId)}">Сохранить</button>
                                <button type="button" class="btn btn-sm" data-comment-cancel>Отмена</button>
                              </div>
                            </div>` : `<div class="ep-adm-row-sub" style="white-space:normal;">${esc(item.text || "Без текста")}</div>`}
                        </div>
                      </td>
                      <td><strong>${esc(item.author)}</strong><br><small>${esc(item.time)}</small></td>
                      <td><span class="ep-adm-status-pill is-${esc(item.status)}">${item.status === "hidden" ? "Скрыто" : "Опубликовано"}</span></td>
                      <td>
                        <div class="ep-adm-row-actions">
                          <button type="button" class="ep-adm-action-btn" data-comment-edit="${esc(item.key)}">Править текст</button>
                          ${item.status === "hidden"
                            ? `<button type="button" class="ep-adm-action-btn is-ok" data-comment-toggle="${esc(item.key)}" data-comment-entry="${esc(item.entryId)}" data-next-status="published">Опубликовать</button>`
                            : `<button type="button" class="ep-adm-action-btn is-warn" data-comment-toggle="${esc(item.key)}" data-comment-entry="${esc(item.entryId)}" data-next-status="hidden">Скрыть</button>`}
                          <button type="button" class="ep-adm-action-btn" data-studio-open-site="${esc(item.openHash)}">На сайт</button>
                          <button type="button" class="ep-adm-action-btn is-danger" data-comment-delete="${esc(item.key)}" data-comment-entry="${esc(item.entryId)}">Удалить</button>
                        </div>
                      </td>
                    </tr>`;
                }).join("")}
              </tbody>
            </table>` : `<div class="ep-adm-empty">Комментариев и отзывов по текущим фильтрам нет.</div>`}
        </div>`;
    }

    function renderSettingsSection(ctx) {
      const store = getStore();
      const s = store.loadStore().settings;
      const nick = getActiveNick(ctx);
      const liveProfile = (ctx.DATA?.users && ctx.DATA.users[nick]) || {};
      const savedProf = s.ownerProfileSaved
        ? (s.ownerProfile || {})
        : Object.fromEntries(Object.entries(s.ownerProfile || {}).filter(([k, v]) => k !== "nick" && Boolean(v)));
      const prof = { ...liveProfile, ...savedProf, nick };
      const rentals = store.getAllItems("rentals", ctx.DATA).filter((r) => (r.status || "published") === "published");
      const featuredId = s.featuredRentalId || ctx.state?.featuredRentalId || "";
      const curTheme = s.defaultTheme || ctx.state?.theme || "dark";

      return `
        <div class="ep-adm-head">
          <div class="ep-adm-head-copy">
            <h1 class="ep-adm-title">Профиль и настройки сайта</h1>
            <p class="ep-adm-sub">Единый профиль администратора <strong>${esc(nick)}</strong>, глобальные параметры и резервные копии.</p>
          </div>
        </div>

        <div class="ep-adm-settings-grid">
          <form class="ep-adm-editor-panel form-stack" data-settings-profile-form>
            <h2 class="ep-adm-title" style="font-size:17px;">Профиль администратора (${esc(nick)})</h2>
            <div class="ep-adm-field"><label>Статус<input type="text" name="status" maxlength="120" value="${esc(prof.status || "")}" placeholder="Например: Основатель ENDURO.PULSE"></label></div>
            <div class="ep-adm-grid-2">
              <div class="ep-adm-field"><label>Мотоцикл<input type="text" name="bike" maxlength="120" value="${esc(prof.bike || "")}" placeholder="KTM 300 EXC"></label></div>
              <div class="ep-adm-field"><label>Город<input type="text" name="city" maxlength="120" value="${esc(prof.city || "")}" placeholder="Москва"></label></div>
            </div>
            <div class="ep-adm-grid-2">
              <div class="ep-adm-field"><label>Email<input type="email" name="email" maxlength="160" value="${esc(prof.email || "")}"></label></div>
              <div class="ep-adm-field"><label>Телефон<input type="tel" name="phone" maxlength="40" value="${esc(prof.phone || "")}"></label></div>
            </div>
            <div class="ep-adm-drawer-foot">
              <button type="submit" class="btn btn-primary btn-sm">Сохранить профиль</button>
              ${typeof ctx.openProfileSettings === "function" ? '<button type="button" class="btn btn-sm" data-open-avatar-studio>Студия аватара и баннера</button>' : ""}
            </div>
          </form>

          <form class="ep-adm-editor-panel form-stack" data-settings-site-form novalidate>
            <h2 class="ep-adm-title" style="font-size:17px;">Настройки сайта</h2>
            <div class="ep-adm-field">
              <label>Ссылка «Поддержать проект» (HTTPS)
                <input type="url" name="supportUrl" maxlength="500" value="${esc(s.supportUrl || "")}" placeholder="https://... (пусто = скрыть блок в футере)">
              </label>
            </div>
            <div class="ep-adm-field">
              <label>Рекомендуемый прокат на Главной
                <select name="featuredRentalId">
                  <option value="">По умолчанию (автовыбор)</option>
                  ${rentals.map((r) => `<option value="${esc(r.id)}"${featuredId === r.id ? " selected" : ""}>${esc(r.name)}${r.district ? " · " + esc(r.district) : ""}</option>`).join("")}
                </select>
              </label>
            </div>
            <div class="ep-adm-field">
              <label>Тема оформления по умолчанию
                <select name="defaultTheme">
                  <option value="dark"${curTheme === "dark" ? " selected" : ""}>Тёмная (Тармак)</option>
                  <option value="light"${curTheme === "light" ? " selected" : ""}>Светлая (Ралли)</option>
                </select>
              </label>
            </div>
            <p role="status" data-settings-site-status style="font-size:13px; color:var(--bad); margin:0;"></p>
            <div class="ep-adm-drawer-foot">
              <button type="submit" class="btn btn-primary btn-sm">Сохранить настройки</button>
            </div>
          </form>
        </div>

        <div class="ep-adm-danger-zone" style="margin-top:16px;">
          <h2 class="ep-adm-title" style="font-size:16px;">Резервное копирование и сброс</h2>
          <p class="ep-adm-sub" style="margin-bottom:10px;">Экспортируйте все локальные правки, созданные карточки и журнал модерации в JSON или восстановите из файла.</p>
          <div class="ep-adm-row-actions">
            <button type="button" class="btn btn-sm" data-settings-export>Экспорт JSON</button>
            <label class="btn btn-sm" style="cursor:pointer;">Импорт JSON<input type="file" accept="application/json,.json" data-settings-import hidden></label>
            <button type="button" class="btn btn-sm" data-settings-reset style="color:var(--bad);">Сбросить все локальные правки</button>
          </div>
        </div>`;
    }

    return {
      renderOverviewSection,
      renderCommentsSection,
      renderSettingsSection
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
