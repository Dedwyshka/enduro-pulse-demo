"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiStudioLists = function createUiStudioLists({ shared, formsRender }) {
    const { FORUM_TAGS, rt, uiState, getStore, esc } = shared;
    const { renderEntityFormFields } = formsRender;

    function renderCrudTableSection({ section, kind, title, subtitle, DATA, extraFilterHtml = "", filterPredicate = null, subTabsHtml = "" }) {
      const store = getStore();
      const f = uiState.filters[section] || { status: "all", query: "" };
      const allItems = store.getAllItems(kind, DATA);
      const q = (f.query || "").trim().toLowerCase();

      const statusCounts = {
        all: allItems.length,
        published: allItems.filter((x) => (x.status || "published") === "published").length,
        draft: allItems.filter((x) => x.status === "draft").length,
        hidden: allItems.filter((x) => x.status === "hidden").length
      };

      const filtered = allItems.filter((item) => {
        const st = item.status || "published";
        if (f.status && f.status !== "all" && st !== f.status) return false;
        if (filterPredicate && !filterPredicate(item, f)) return false;
        if (q) {
          const hay = `${store.getItemTitle(kind, item)} ${store.getItemSubtitle(kind, item)} ${item.address || ""} ${item.location || ""} ${item.text || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const isEditingThis = uiState.editing && uiState.editing.kind === kind;
      const foundEditing = isEditingThis && uiState.editing.id
        ? allItems.find((x) => x.id === uiState.editing.id) || null
        : null;
      const missingEditTarget = Boolean(isEditingThis && uiState.editing.id && !foundEditing);
      const editingItem = foundEditing || {};

      const editorBlockHtml = isEditingThis ? (missingEditTarget ? `
        <div class="ep-adm-editor-panel" data-studio-editor>
          <div class="ep-adm-head" style="margin-bottom:8px;">
            <div class="ep-adm-head-copy"><h2 class="ep-adm-title" style="font-size:18px;">Запись не найдена</h2></div>
            <div class="ep-adm-head-actions"><button type="button" class="btn btn-sm" data-studio-cancel-edit>← К списку</button></div>
          </div>
          <p class="ep-adm-sub">Выбранная запись была удалена или недоступна.</p>
        </div>` : `
        <div class="ep-adm-editor-panel" data-studio-editor>
          <div class="ep-adm-head" style="margin-bottom:12px;">
            <div class="ep-adm-head-copy">
              <h2 class="ep-adm-title" style="font-size:18px;">${uiState.editing.id ? `Редактирование: ${esc(store.getItemTitle(kind, editingItem))}` : `Новая запись · ${esc(store.KIND_META[kind]?.singular || "")}`}</h2>
            </div>
            <div class="ep-adm-head-actions">
              <button type="button" class="btn btn-sm" data-studio-cancel-edit>← К списку</button>
            </div>
          </div>
          <form class="form-stack" data-studio-entity-form data-entity-kind="${esc(kind)}" novalidate>
            ${renderEntityFormFields(kind, editingItem)}
            <p role="status" data-studio-form-status style="font-size:13px; color:var(--bad); margin:4px 0;"></p>
            <div class="ep-adm-drawer-foot">
              <div class="ep-adm-drawer-foot-group">
                <button type="submit" class="btn btn-primary">Сохранить</button>
                <button type="button" class="btn btn-sm" data-studio-cancel-edit>Отмена</button>
              </div>
              ${uiState.editing.id && (editingItem.status || "published") === "published" ? `<button type="button" class="btn btn-sm" data-studio-open-site="${esc(store.getItemHash(kind, uiState.editing.id))}">Открыть на сайте ↗</button>` : ""}
            </div>
          </form>
        </div>`) : "";

      return `
        <div class="ep-adm-head">
          <div class="ep-adm-head-copy">
            <div class="ep-adm-title-row"><h1 class="ep-adm-title">${esc(title)}</h1></div>
            <p class="ep-adm-sub">${esc(subtitle)}</p>
          </div>
          <div class="ep-adm-head-actions">
            <button type="button" class="btn btn-primary btn-sm" data-studio-create="${esc(kind)}">+ Добавить</button>
          </div>
        </div>

        ${subTabsHtml}
        ${editorBlockHtml}

        <div class="ep-adm-toolbar">
          <div class="ep-adm-search">
            <input type="search" class="ep-adm-search-input" data-studio-search="${esc(section)}" placeholder="Поиск по названию, категории или адресу…" value="${esc(f.query || "")}">
          </div>
          <div class="ep-adm-filters">
            <div class="ep-adm-status-chips">
              ${[["all", `Все (${statusCounts.all})`], ["published", `Опубликовано (${statusCounts.published})`], ["draft", `Черновик (${statusCounts.draft})`], ["hidden", `Скрыто (${statusCounts.hidden})`]].map(([code, lbl]) => `
                <button type="button" class="ep-adm-chip${(f.status || "all") === code ? " is-active" : ""}" data-studio-status-filter="${esc(section)}" data-status-val="${esc(code)}">${esc(lbl)}</button>`).join("")}
            </div>
            ${extraFilterHtml}
          </div>
        </div>

        <div class="ep-adm-table-wrap">
          ${filtered.length ? `
          <table class="ep-adm-table">
            <thead>
              <tr>
                <th>Объект</th>
                <th>Статус</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.map((item) => {
                const st = item.status || "published";
                const img = typeof store.getSafeImageUrl === "function"
                  ? store.getSafeImageUrl(item)
                  : (item.image || (Array.isArray(item.images) ? item.images[0] : "") || "");
                const itemTitle = store.getItemTitle(kind, item);
                const itemSub = store.getItemSubtitle(kind, item);
                const rowCls = [
                  "ep-adm-row",
                  st === "hidden" ? "is-hidden-entity" : "",
                  st === "draft" ? "is-draft-entity" : "",
                  rt.justSavedId === item.id ? "is-just-saved" : ""
                ].filter(Boolean).join(" ");
                return `
                  <tr class="${rowCls}" data-entity-row="${esc(item.id)}">
                    <td>
                      <div class="ep-adm-cell-main">
                        ${img ? `<img class="ep-adm-thumb" src="${esc(img)}" alt="" loading="lazy">` : `<span class="ep-adm-thumb-fallback" aria-hidden="true">${esc(itemTitle.slice(0, 2).toUpperCase())}</span>`}
                        <div class="ep-adm-row-copy">
                          <div class="ep-adm-row-title">${esc(itemTitle)}</div>
                          ${itemSub ? `<div class="ep-adm-row-sub">${esc(itemSub)}</div>` : ""}
                        </div>
                      </div>
                    </td>
                    <td>
                      <select class="ep-adm-status-select" data-inline-status-kind="${esc(kind)}" data-inline-status-id="${esc(item.id)}" aria-label="Статус записи ${esc(itemTitle)}">
                        ${Object.entries(store.ENTITY_STATUSES).map(([k, v]) => `<option value="${esc(k)}"${st === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
                      </select>
                    </td>
                    <td>
                      <div class="ep-adm-row-actions">
                        <button type="button" class="ep-adm-action-btn is-primary" data-studio-edit-kind="${esc(kind)}" data-studio-edit-id="${esc(item.id)}">Редактировать</button>
                        <button type="button" class="ep-adm-action-btn" data-studio-dup-kind="${esc(kind)}" data-studio-dup-id="${esc(item.id)}">Дублировать</button>
                        <button type="button" class="ep-adm-action-btn" data-studio-open-site="${esc(store.getItemHash(kind, item.id))}"${st !== "published" ? ' disabled title="Доступно после публикации"' : ""}>На сайт</button>
                        <button type="button" class="ep-adm-action-btn is-danger" data-studio-del-kind="${esc(kind)}" data-studio-del-id="${esc(item.id)}">Удалить</button>
                      </div>
                    </td>
                  </tr>`;
              }).join("")}
            </tbody>
          </table>` : `<div class="ep-adm-empty">Записей по текущим фильтрам не найдено.</div>`}
        </div>`;
    }

    function renderNewsSection(ctx) {
      const store = getStore();
      const DATA = ctx.DATA;
      const queue = store.getQueueItems(DATA);
      const subTabsHtml = `
        <div class="ep-adm-subtabs" role="tablist">
          <button type="button" class="ep-adm-subtab${uiState.newsSubTab === "all" ? " is-active" : ""}" data-news-subtab="all">Лента новостей (${store.getAllItems("news", DATA).length})</button>
          <button type="button" class="ep-adm-subtab${uiState.newsSubTab === "queue" ? " is-active" : ""}" data-news-subtab="queue">Входящая очередь (${queue.length})</button>
        </div>`;

      if (uiState.newsSubTab === "queue") {
        return `
          <div class="ep-adm-head">
            <div class="ep-adm-head-copy">
              <h1 class="ep-adm-title">Новости — входящая очередь</h1>
              <p class="ep-adm-sub">Материалы, готовые к публикации в основную ленту.</p>
            </div>
            <div class="ep-adm-head-actions">
              <button type="button" class="btn btn-primary btn-sm" data-studio-create="news">+ Создать новость</button>
            </div>
          </div>
          ${subTabsHtml}
          <div class="ep-adm-table-wrap">
            ${queue.length ? `
              <table class="ep-adm-table">
                <thead><tr><th>Новость из очереди</th><th>Рубрика</th><th>Действия</th></tr></thead>
                <tbody>
                  ${queue.map((item) => {
                    const qImg = typeof store.getSafeImageUrl === "function" ? store.getSafeImageUrl(item) : (item.image || "");
                    const qMeta = [item.region, item.published].filter(Boolean).join(" · ");
                    return `
                    <tr class="ep-adm-row">
                      <td>
                        <div class="ep-adm-cell-main">
                          ${qImg ? `<img class="ep-adm-thumb" src="${esc(qImg)}" alt="" loading="lazy">` : ""}
                          <div class="ep-adm-row-copy">
                            <div class="ep-adm-row-title">${esc(item.title)}</div>
                            ${qMeta ? `<div class="ep-adm-row-sub">${esc(qMeta)}</div>` : ""}
                          </div>
                        </div>
                      </td>
                      <td>${esc(store.NEWS_CATEGORIES[item.category] || item.categoryLabel || "Новости")}</td>
                      <td>
                        <div class="ep-adm-row-actions">
                          <button type="button" class="ep-adm-action-btn is-ok" data-publish-queue-id="${esc(item.id)}">Опубликовать в ленту</button>
                        </div>
                      </td>
                    </tr>`;
                  }).join("")}
                </tbody>
              </table>` : `<div class="ep-adm-empty">Входящая очередь пуста — все материалы опубликованы.</div>`}
          </div>`;
      }

      const f = uiState.filters.news;
      const extraFilterHtml = `
        <select class="ep-adm-select" data-studio-extra-filter="news:category" aria-label="Рубрика">
          <option value="all"${f.category === "all" ? " selected" : ""}>Все рубрики</option>
          ${Object.entries(store.NEWS_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${f.category === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
        </select>`;

      return renderCrudTableSection({
        section: "news",
        kind: "news",
        title: "Новости",
        subtitle: "Управление новостями, рубриками, обложками, тезисами и источниками.",
        DATA,
        subTabsHtml,
        extraFilterHtml,
        filterPredicate: (item, flt) => flt.category === "all" || item.category === flt.category
      });
    }

    function renderEventsSection(ctx) {
      const store = getStore();
      const f = uiState.filters.events;
      const extraFilterHtml = `
        <select class="ep-adm-select" data-studio-extra-filter="events:type" aria-label="Тип события">
          <option value="all"${f.type === "all" ? " selected" : ""}>Все типы</option>
          ${store.EVENT_TYPES.map((t) => `<option value="${esc(t)}"${f.type === t ? " selected" : ""}>${esc(t)}</option>`).join("")}
        </select>
        <select class="ep-adm-select" data-studio-extra-filter="events:level" aria-label="Уровень">
          <option value="all"${f.level === "all" ? " selected" : ""}>Все уровни</option>
          ${Object.entries(store.EVENT_LEVELS).map(([k, v]) => `<option value="${esc(k)}"${f.level === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
        </select>`;
      return renderCrudTableSection({
        section: "events",
        kind: "events",
        title: "Прохваты и турниры",
        subtitle: "Календарь гонок, прохватов МО, трассы, требования и ссылки на регистрацию.",
        DATA: ctx.DATA,
        extraFilterHtml,
        filterPredicate: (item, flt) => (flt.type === "all" || item.type === flt.type) && (flt.level === "all" || item.level === flt.level)
      });
    }

    function renderRentalsSection(ctx) {
      const store = getStore();
      const all = store.getAllItems("rentals", ctx.DATA);
      const districts = [...new Set(all.map((r) => r.district).filter(Boolean))];
      const f = uiState.filters.rentals;
      const extraFilterHtml = `
        <select class="ep-adm-select" data-studio-extra-filter="rentals:district" aria-label="Направление">
          <option value="all"${f.district === "all" ? " selected" : ""}>Все направления</option>
          ${districts.map((d) => `<option value="${esc(d)}"${f.district === d ? " selected" : ""}>${esc(d)}</option>`).join("")}
        </select>`;
      return renderCrudTableSection({
        section: "rentals",
        kind: "rentals",
        title: "Прокаты МО",
        subtitle: "Базы проката, тарифы, парк техники, экипировка, гиды, координаты и ссылки.",
        DATA: ctx.DATA,
        extraFilterHtml,
        filterPredicate: (item, flt) => flt.district === "all" || item.district === flt.district
      });
    }

    function renderShopsSection(ctx) {
      const store = getStore();
      const f = uiState.filters.shops;
      const extraFilterHtml = `
        <select class="ep-adm-select" data-studio-extra-filter="shops:category" aria-label="Категория">
          <option value="all"${f.category === "all" ? " selected" : ""}>Все категории</option>
          ${Object.entries(store.SHOP_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${f.category === k ? " selected" : ""}>${esc(v)}</option>`).join("")}
        </select>`;
      return renderCrudTableSection({
        section: "shops",
        kind: "products",
        title: "Магазины и товары",
        subtitle: "Каталог экипировки, запчастей, брендов, вариантов и цен по магазинам.",
        DATA: ctx.DATA,
        extraFilterHtml,
        filterPredicate: (item, flt) => flt.category === "all" || item.category === flt.category
      });
    }

    function renderForumSection(ctx) {
      const store = getStore();
      const DATA = ctx.DATA;
      const postsCount = store.getAllItems("forumPosts", DATA).length;
      const chCount = store.getAllItems("channels", DATA).length;
      const subTabsHtml = `
        <div class="ep-adm-subtabs" role="tablist">
          <button type="button" class="ep-adm-subtab${uiState.forumSubTab === "posts" ? " is-active" : ""}" data-forum-subtab="posts">Посты форума (${postsCount})</button>
          <button type="button" class="ep-adm-subtab${uiState.forumSubTab === "channels" ? " is-active" : ""}" data-forum-subtab="channels">Каналы и источники (${chCount})</button>
        </div>`;

      if (uiState.forumSubTab === "channels") {
        const fc = uiState.filters.channels;
        const extraFilterHtml = `
          <select class="ep-adm-select" data-studio-extra-filter="channels:platform" aria-label="Платформа">
            <option value="all"${fc.platform === "all" ? " selected" : ""}>Все платформы</option>
            ${["Telegram", "VK", "Web"].map((p) => `<option value="${esc(p)}"${fc.platform === p ? " selected" : ""}>${esc(p)}</option>`).join("")}
          </select>`;
        return renderCrudTableSection({
          section: "channels",
          kind: "channels",
          title: "Форум и источники",
          subtitle: "Telegram-каналы, VK-сообщества и сайты-источники для ленты.",
          DATA,
          subTabsHtml,
          extraFilterHtml,
          filterPredicate: (item, flt) => flt.platform === "all" || item.platform === flt.platform
        });
      }

      const f = uiState.filters.forum;

      const extraFilterHtml = `
        <select class="ep-adm-select" data-studio-extra-filter="forum:tag" aria-label="Тег форума">
          <option value="all"${f.tag === "all" ? " selected" : ""}>Все теги</option>
          ${FORUM_TAGS.map((t) => `<option value="${esc(t)}"${f.tag === t ? " selected" : ""}>${esc(t)}</option>`).join("")}
        </select>`;
      return renderCrudTableSection({
        section: "forum",
        kind: "forumPosts",
        title: "Форум и источники",
        subtitle: "Управление публикациями сообщества, тегами, закреплением и видимостью.",
        DATA,
        subTabsHtml,
        extraFilterHtml,
        filterPredicate: (item, flt) => flt.tag === "all" || item.tag === flt.tag
      });
    }

    return {
      renderCrudTableSection,
      renderNewsSection,
      renderEventsSection,
      renderRentalsSection,
      renderShopsSection,
      renderForumSection
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
