"use strict";
globalThis.EnduroModules.search = function createSearch({
    catalogStore, state, viewRoot, globalSearchInput, globalSearchDropdown, esc,
    renderEmptyState, renderProductPhotoFallback, renderImageSource,
    matchSearchSections, collectGlobalSearchMatches, highlightSearchMatch, renderSearchSectionIcon
  }) {
  function closeGlobalSearchDropdown() {
    if (!globalSearchDropdown) return;
    globalSearchDropdown.classList.add("hidden");
    globalSearchDropdown.innerHTML = "";
    if (globalSearchInput) {
      globalSearchInput.setAttribute("aria-expanded", "false");
      globalSearchInput.removeAttribute("aria-activedescendant");
    }
  }

  function renderGlobalSearchDropdown(query) {
    if (!globalSearchDropdown) return;
    const q = (query || "").trim();
    if (q.length < 2) {
      closeGlobalSearchDropdown();
      return;
    }
    const secMatches = matchSearchSections(q);
    const res = collectGlobalSearchMatches(q);
    const sections = [
      { title: "Прокаты", items: res.rentals.slice(0, 3) },
      { title: "Магазины", items: res.products.slice(0, 3) },
      { title: "Новости", items: res.news.slice(0, 3) },
      { title: "Прохваты и турниры", items: res.events.slice(0, 3) },
      { title: "Форум", items: res.forum.slice(0, 3) }
    ].filter((s) => s.items.length > 0);
    const totalCount = res.rentals.length + res.products.length + res.news.length + res.events.length + res.forum.length;

    let html = "";
    if (secMatches.length > 0) {
      html += `<div class="search-dd-quick-wrap">${secMatches
        .map(
          (sec) =>
            `<button class="search-dd-quick" type="button" data-search-nav="${esc(sec.id)}" data-search-nav-label="${esc(sec.label)}"><span>${esc(sec.cta)}</span><span>→</span></button>`
        )
        .join("")}</div>`;
    }

    if (sections.length > 0) {
      html += sections
        .map(
          (g) => `
          <div class="search-dd-group-title">${esc(g.title)}</div>
          ${g.items
            .map(
              (item) => `
            <button class="search-dd-item" type="button" ${item.action}="${esc(item.id)}">
              <span class="search-dd-item-main">
                <span class="search-dd-item-title">${esc(item.title)}</span>
                <span class="search-dd-item-sub">${esc(item.detail)}</span>
              </span>
              ${item.meta ? `<span class="search-dd-meta">${esc(item.meta)}</span>` : ""}
            </button>
          `
            )
            .join("")}
        `
        )
        .join("");
      html += `<button class="search-dd-footer" type="button" data-search-all="${esc(q)}">Показать все результаты («${esc(q)}» · ${totalCount})</button>`;
    } else if (secMatches.length === 0) {
      html += `<div class="search-dd-empty">Ничего не найдено по запросу «${esc(q)}»</div>`;
    }

    const previous = globalSearchDropdown.querySelector('[aria-selected="true"]');
    globalSearchInput?.removeAttribute("aria-activedescendant");
    globalSearchDropdown.innerHTML = html;
    const choices = globalSearchDropdown.querySelectorAll("button");
    choices.forEach((button, index) => {
      button.id = "search-option-" + index;
      button.tabIndex = -1;
      button.setAttribute("role", "option");
      const selected = previous && JSON.stringify(previous.dataset) === JSON.stringify(button.dataset);
      button.setAttribute("aria-selected", String(!!selected));
      if (selected) globalSearchInput?.setAttribute("aria-activedescendant", button.id);
    });
    if (!choices.length) {
      const empty = globalSearchDropdown.querySelector(".search-dd-empty");
      empty?.setAttribute("role", "option"); empty?.setAttribute("aria-disabled", "true");
    }
    globalSearchDropdown.classList.remove("hidden");
    if (globalSearchInput) globalSearchInput.setAttribute("aria-expanded", "true");
  }

  let lastGlobalSearchItems = [];
  let lastGlobalSearchQuery = "";
  let lastGlobalSearchActiveIdx = 0;

  function renderSearchPreviewMedia(item) {
    if (!item) return "";
    if (item.photo) {
      const fbAttr =
        item.sectionKey === "products"
          ? ` data-fallback-product="${esc(item.id)}" data-fallback-view="side"`
          : item.sectionKey === "news"
          ? ` data-fallback-news="${esc(item.id)}"`
          : "";
      return `<img ${renderImageSource(item.photo)} alt="${esc(item.title)}" loading="eager" decoding="async"${fbAttr}>`;
    }
    if (item.sectionKey === "products" && item.raw) {
      return renderProductPhotoFallback(item.raw, "side");
    }
    return `
      <div class="search-preview-fallback">
        ${renderSearchSectionIcon(item.sectionKey)}
        <span>${esc(item.sectionLabel)}</span>
      </div>`;
  }

  function renderSearchPreviewCardInner(item, query) {
    if (!item) return "";
    const mediaClass = `search-preview-media${item.isProduct && item.photo ? " is-product" : ""}`;
    return `
      <div class="${mediaClass}">
        ${renderSearchPreviewMedia(item)}
      </div>
      <div class="search-preview-body">
        <div class="search-preview-top">
          <span class="search-preview-badge">${esc(item.sectionLabel)}</span>
          ${item.meta ? `<span class="search-preview-meta">${esc(item.meta)}</span>` : ""}
        </div>
        <h3 class="search-preview-title">${highlightSearchMatch(item.title, query)}</h3>
        ${item.detail ? `<div class="search-preview-sub">${highlightSearchMatch(item.detail, query)}</div>` : ""}
        ${item.snippet && item.snippet !== item.title ? `<p class="search-preview-snippet">${highlightSearchMatch(item.snippet, query)}</p>` : ""}
        <button class="btn btn-primary btn-sm search-preview-cta" type="button" ${item.action}="${esc(item.id)}">${esc(item.cta || "Открыть")} →</button>
      </div>
    `;
  }

  function setActiveSearchPreview(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= lastGlobalSearchItems.length) return;
    if (idx === lastGlobalSearchActiveIdx) return;
    lastGlobalSearchActiveIdx = idx;
    const prev = viewRoot.querySelector(".search-feed-row.is-active");
    if (prev) prev.classList.remove("is-active");
    const nextRow = viewRoot.querySelector(`.search-feed-row[data-search-idx="${idx}"]`);
    if (nextRow) nextRow.classList.add("is-active");
    const card = viewRoot.querySelector("#searchPreviewCard");
    if (card) {
      card.innerHTML = renderSearchPreviewCardInner(lastGlobalSearchItems[idx], lastGlobalSearchQuery);
    }
  }

  function renderGlobalSearchView(query) {
    const q = (query || "").trim();
    if (state.searchLastQuery !== q) {
      state.searchLastQuery = q;
      state.searchSectionFilter = "all";
    }
    const secMatches = matchSearchSections(q);
    const res = collectGlobalSearchMatches(q);
    const orderedSections = [
      { key: "products", label: "Магазины", items: res.products },
      { key: "rentals", label: "Прокаты", items: res.rentals },
      { key: "news", label: "Новости", items: res.news },
      { key: "events", label: "Прохваты и турниры", items: res.events },
      { key: "forum", label: "Форум", items: res.forum }
    ].filter((s) => s.items.length > 0);

    const totalCount = orderedSections.reduce((sum, s) => sum + s.items.length, 0);
    if (q && !totalCount && !secMatches.length && !catalogStore.catalogLoading && !catalogStore.catalogFailed && state.lastEmptyQuery !== q) {
      state.lastEmptyQuery = q; window.EnduroDiagnostics?.count("search_empty");
    }
    const activeFilter =
      state.searchSectionFilter !== "all" && orderedSections.some((s) => s.key === state.searchSectionFilter)
        ? state.searchSectionFilter
        : "all";
    const visibleSections = activeFilter === "all" ? orderedSections : orderedSections.filter((s) => s.key === activeFilter);
    const PER_SECTION_LIMIT = 8;

    lastGlobalSearchItems = [];
    lastGlobalSearchQuery = q;
    lastGlobalSearchActiveIdx = 0;

    const sectionsHtml = visibleSections
      .map((sec) => {
        const limit = activeFilter === "all" ? PER_SECTION_LIMIT : sec.items.length;
        const shown = sec.items.slice(0, limit);
        const rowsHtml = shown
          .map((item) => {
            const idx = lastGlobalSearchItems.length;
            lastGlobalSearchItems.push(item);
            const isAct = idx === 0;
            const thumbHtml = item.photo
              ? `<span class="search-row-mobile-thumb${item.isProduct ? " is-product" : ""}"><img ${renderImageSource(item.photo)} alt="" loading="lazy" decoding="async"${item.sectionKey === "news" ? ` data-fallback-news="${esc(item.id)}"` : ""}></span>`
              : "";
            return `
              <button class="search-feed-row${isAct ? " is-active" : ""}" type="button" ${item.action}="${esc(item.id)}" data-search-idx="${idx}">
                <span class="search-feed-copy">
                  <span class="search-feed-title">${highlightSearchMatch(item.title, q)}</span>
                  ${item.detail ? `<span class="search-feed-sub">${highlightSearchMatch(item.detail, q)}</span>` : ""}
                </span>
                <span class="search-feed-right">
                  ${item.meta ? `<span class="search-feed-meta">${esc(item.meta)}</span>` : ""}
                  ${thumbHtml}
                  <svg class="search-feed-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
                </span>
              </button>`;
          })
          .join("");

        const moreBtn =
          activeFilter === "all" && sec.items.length > limit
            ? `<button class="search-feed-more" type="button" data-search-filter="${esc(sec.key)}">Показать все ${sec.items.length} в разделе «${esc(sec.label)}» →</button>`
            : "";

        return `
          <section class="search-feed-section" data-search-section="${esc(sec.key)}">
            <div class="search-feed-head">
              <h2 class="search-feed-head-title">${renderSearchSectionIcon(sec.key)}<span>${esc(sec.label)}</span></h2>
              <span class="search-feed-head-count">${sec.items.length}</span>
            </div>
            <div class="search-feed-list">${rowsHtml}</div>
            ${moreBtn}
          </section>`;
      })
      .join("");

    const filterBarHtml =
      totalCount > 0
        ? `
          <div class="search-filter-bar" role="tablist" aria-label="Разделы поиска">
            <button type="button" class="search-filter-pill${activeFilter === "all" ? " is-active" : ""}" data-search-filter="all" role="tab" aria-selected="${activeFilter === "all" ? "true" : "false"}">
              <span>Все</span><span class="search-filter-pill-count">${totalCount}</span>
            </button>
            ${orderedSections
              .map(
                (sec) => `
              <button type="button" class="search-filter-pill${activeFilter === sec.key ? " is-active" : ""}" data-search-filter="${esc(sec.key)}" role="tab" aria-selected="${activeFilter === sec.key ? "true" : "false"}">
                <span>${esc(sec.label)}</span><span class="search-filter-pill-count">${sec.items.length}</span>
              </button>`
              )
              .join("")}
          </div>`
        : "";

    const firstItem = lastGlobalSearchItems[0] || null;

    return `
      <div class="section-head">
        <div>
          <h1>Глобальный поиск${q ? `: «${esc(q)}»` : ""}</h1>
          <p class="section-sub" role="status">${q ? `Найдено по всем разделам: ${totalCount}` : "Введите запрос в строке поиска сверху."}</p>
        </div>
        <button class="btn" type="button" data-action="reset-filters">На главную</button>
      </div>
      ${secMatches.length > 0
        ? `<div class="chips-row">${secMatches
            .map(
              (sec) =>
                `<button class="btn btn-primary btn-sm" type="button" data-search-nav="${esc(sec.id)}" data-search-nav-label="${esc(sec.label)}">${esc(sec.cta)} →</button>`
            )
            .join("")}</div>`
        : ""}
      ${filterBarHtml}
      ${totalCount
        ? `
        <div class="search-spotlight">
          <div class="search-feed">${sectionsHtml}</div>
          <aside class="search-preview-pane" aria-label="Предпросмотр выбранного результата">
            <div class="search-preview-card" id="searchPreviewCard">
              ${renderSearchPreviewCardInner(firstItem, q)}
            </div>
          </aside>
        </div>`
        : renderEmptyState("Ничего не найдено", "Попробуйте название мотоцикла, магазина, бренда экипировки или населённого пункта.")}
    `;
  }

  return {
    closeGlobalSearchDropdown, renderGlobalSearchDropdown, setActiveSearchPreview,
    renderGlobalSearchView
  };
};
