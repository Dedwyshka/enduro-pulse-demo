"use strict";
globalThis.EnduroModules.home = function createHome({
    moscowDay, DATA, catalogStore, state, viewRoot, esc, showToast, uiIcon, getEntityImages, renderImageSource,
    getSortedNews, newsSource, formatRentalMinPrice, eventRegion, forumNotice, renderActiveView,
    club
  }) {
  function renderHomeRow({ title, detail, action, id, aside = "" }) {
    return `
      <button class="home-row" type="button" ${action}="${esc(id)}">
        ${aside}
        <span class="home-row-copy"><strong>${esc(title)}</strong><small>${esc(detail)}</small></span>
        ${uiIcon("chevron")}
      </button>`;
  }

  const coverLabels = {
    r2: "Истра", r4: "Домодедово", r12: "Звенигород", r1: "Яхрома",
    r3: "Дзержинский · Гараж", r5: "Пушкино", r6: "Одинцово", r7: "Дзержинский · Crossmania",
    r8: "Щёлково", r9: "Брёхово", r10: "Ногинск", r11: "Поярково", r13: "Купавна",
    r14: "Серпухов", r15: "Москва · Project 18", r16: "Москва · BMW",
    r17: "Петрово-Дальнее", r18: "Дзержинский · Федерация", r19: "Дедовск",
    r20: "Орлово", r21: "Салтыковка", r22: "Дзержинский · Prokatpit",
    r23: "Ерино", r24: "Богородский", r25: "Домодедово · Pro_kat",
    r26: "Крылатское · Клуб", r27: "Тучково"
  };

  function coverLocations() {
    const order = Object.keys(coverLabels);
    const items = DATA.rentals.map(r => ({
      id: r.id, city: coverLabels[r.id] || r.name,
      image: r.photo || "./assets/profile/banner-forest.webp"
    }));
    if (!items.some(r => r.id === state.featuredRentalId)) state.featuredRentalId = items[0]?.id;
    const rank = item => order.includes(item.id) ? order.indexOf(item.id) : order.length;
    return items.sort((a,b) => rank(a) - rank(b));
  }

  function renderCoverCaption() {
    const rental = DATA.rentals.find((item) => item.id === state.featuredRentalId) || DATA.rentals[0];
    if (!rental) return "";
    return `
      <button class="cover-caption" type="button" data-open-rental="${esc(rental.id)}">
        <span><strong>${esc(rental.name)}</strong><small>${esc(rental.district)}</small></span>
        <span class="cover-price">${esc(formatRentalMinPrice(rental, "all"))}<u>${rental.fleetStatus === "community" ? "О сообществе" : "Цены и отзывы"}</u></span>
      </button>`;
  }

  const BLOCKED_HOME_NEWS_HOST_RE = /(?:^|\.)advpulse\.com$/i;
  const failedHomeNewsUrls = new Set();

  function isSafeHomeNewsImageUrl(url) {
    const raw = String(url || "").trim();
    if (!raw || failedHomeNewsUrls.has(raw)) return false;
    if (/^(?:\.?\/|assets\/)/i.test(raw) && !raw.startsWith("//")) return true;
    if (!/^https?:\/\//i.test(raw)) return false;
    try {
      return !BLOCKED_HOME_NEWS_HOST_RE.test(new URL(raw).hostname);
    } catch {
      return false;
    }
  }

  function getSafeHomeNewsImages(article) {
    return (getEntityImages(article) || []).filter(isSafeHomeNewsImageUrl);
  }

  let selectedArea="Москва и МО";
  try{selectedArea=localStorage.getItem("ep-event-area")||selectedArea;}catch{}
  viewRoot?.addEventListener?.("error", (event) => {
    const img = event.target;
    if (!img || img.tagName !== "IMG" || !img.dataset?.homeNewsImg) return;
    const failedSrc = String(img.getAttribute?.("src") || img.src || "").trim();
    if (failedSrc) failedHomeNewsUrls.add(failedSrc);
    const directFallback = String(img.dataset.homeFallbackSrc || "").trim();
    if (directFallback && directFallback !== failedSrc && isSafeHomeNewsImageUrl(directFallback)) {
      delete img.dataset.homeFallbackSrc;
      img.src = directFallback;
      return;
    }
    const article = (DATA.news || []).find((n) => n.id === img.dataset.homeNewsImg);
    const nextUrl = article ? getSafeHomeNewsImages(article).find((u) => u !== failedSrc) : "";
    if (nextUrl) { img.src = nextUrl; return; }
    img.closest?.(".home-news-feature")?.classList?.add("is-no-media");
    img.remove?.();
  }, true);
  viewRoot.addEventListener("click",event=>{
    const shopCat = event.target.closest("[data-home-shop-cat]");
    if (shopCat) {
      state.shopsMode = "catalog";
      state.shopsSelectedId = null;
      if (state.shopsFilter) {
        Object.assign(state.shopsFilter, { category: shopCat.dataset.homeShopCat || "all", subcategory: "all", brand: "", size: "" });
      }
      state.shopVisibleCounts?.clear?.();
      window.location.hash = "#/shops";
      return;
    }
    if(!event.target.closest("[data-area-picker]"))return;
    if(!window.EnduroRideHome?.chooseArea)return;
    const regions=[...new Set(["Москва и МО",selectedArea,...DATA.events.map(eventRegion)])]
      .filter(x=>x!=="За рубежом"&&x!=="Место уточняется").sort((a,b)=>a.localeCompare(b,"ru"));
    window.EnduroRideHome.chooseArea(regions,selectedArea,DATA.events.map(ev=>({
      region:eventRegion(ev),coords:club.locateEvent(ev)?.coords
    })),region=>{
      selectedArea=region;
      try{localStorage.setItem("ep-event-area",region)}catch{showToast("Регион выбран только до обновления страницы")}
      renderActiveView();
      viewRoot.querySelector("[data-area-picker]")?.focus();
    });
  });
  function readShopSummaryMeta() {
    if (catalogStore.verifiedCatalog?.products?.length) {
      const models = catalogStore.verifiedCatalog.products.length;
      const health = globalThis.EnduroMarket?.shopHealth?.(catalogStore.verifiedCatalog);
      return { models, total: health?.total || 0, prices: health?.prices || 0, stocks: health?.stocks || 0 };
    }
    try {
      const raw = typeof document !== "undefined" ? document.getElementById("shopSummary")?.textContent : "";
      if (!raw) return null;
      const info = JSON.parse(raw);
      const now = Date.now();
      const maxAge = 12 * 60 * 60 * 1000;
      let total = 0, prices = 0, stocks = 0;
      for (const [p, s, n] of Array.isArray(info.groups) ? info.groups : []) {
        const count = Number(n) || 0;
        total += count;
        if (Number.isFinite(p) && p <= now && now - p <= maxAge) prices += count;
        if (Number.isFinite(s) && s <= now && now - s <= maxAge) stocks += count;
      }
      return {
        models: Number(info.models) || 0,
        total: total || Number(info.monitor?.total) || 0,
        prices: prices || Number(info.monitor?.prices) || 0,
        stocks: stocks || Number(info.monitor?.stocks) || 0
      };
    } catch {
      return null;
    }
  }

  function renderHomeShopPreview(products) {
    const meta = readShopSummaryMeta();
    const statsParts = [];
    if (meta?.models > 0) statsParts.push(`<strong>${meta.models}</strong> моделей`);
    if (meta?.total > 0) statsParts.push(`<strong>${meta.total}</strong> предложений`);
    if (meta?.prices > 0) statsParts.push(`цены: <strong>${meta.prices}</strong>`);
    const summaryHtml = statsParts.length
      ? `<div class="home-shop-summary" data-home-shop-summary>${statsParts.join(" · ")}</div>`
      : '<div class="home-shop-summary" data-home-shop-summary>Сравнение цен и наличия в мотомагазинах</div>';

    if (products.length) {
      return summaryHtml + products
        .map((p) => renderHomeRow({ title: p.name, detail: p.categoryLabel, action: "data-open-shop-product", id: p.id }))
        .join("");
    }
    const categories = Array.isArray(DATA.shopCategories) && DATA.shopCategories.length
      ? DATA.shopCategories.slice(0, 6)
      : [];
    const previewRows = categories.length
      ? categories.map((cat) => {
          const subs = (DATA.shopSubcategories?.[cat.id] || []).slice(0, 4).map((s) => s.label).join(" · ");
          return renderHomeRow({
            title: cat.label,
            detail: subs || "Сравнение цен и наличия",
            action: "data-home-shop-cat",
            id: cat.id
          });
        }).join("")
      : (DATA.products || []).slice(0, 6)
          .map((p) => renderHomeRow({ title: p.name, detail: p.categoryLabel || p.brand || "Каталог", action: "data-open-shop-product", id: p.id }))
          .join("");
    return `${summaryHtml}${previewRows}<button class="btn btn-sm home-catalog-load-btn" type="button" data-home-catalog>Показать подборку товаров</button>`;
  }

  function renderHomeView() {
    const [leadNews, ...otherNews] = newsSource.initialPublishedNewsPending ? [] : getSortedNews();
    const [leadNewsImage] = getSafeHomeNewsImages(leadNews);
    const leadNewsPrimarySrc = leadNewsImage === "./assets/news/n1.jpg" && !failedHomeNewsUrls.has("./assets/thumbs/n1.webp")
      ? "./assets/thumbs/n1.webp" : leadNewsImage;
    const leadNewsFallbackAttr = leadNewsImage === "./assets/news/n1.jpg" && leadNewsPrimarySrc !== leadNewsImage
      ? ` data-home-fallback-src="${esc(leadNewsImage)}"` : "";
    const today = moscowDay();
    const upcoming = DATA.events.filter(ev => ev.startDate && eventRegion(ev)!=="За рубежом" && (ev.endDate || ev.startDate) >= today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    const local=upcoming.filter(ev=>eventRegion(ev)===selectedArea).slice(0,6);
    const national=upcoming.filter(ev=>eventRegion(ev)!==selectedArea).slice(0,6);
    const events=[...local,...national];
    const locations = coverLocations();
    const rentals = DATA.rentals;
    const products = catalogStore.shopCatalogProducts.slice(0, 6);
    const discussions = DATA.forumPosts.slice(0, 6);

    const locationBook = !locations.length ? "" : `
      <section class="roadbook home-location-book" aria-labelledby="homeLocationTitle">
        <div class="cover-intro">
          <p class="cover-region">${uiIcon("pin")} Московская область</p>
          ${window.EnduroRideHome ? '<h2 id="homeLocationTitle">Базы Подмосковья</h2>' : '<h1 id="homeLocationTitle">Где катать эндуро?</h1>'}
          <div class="cover-bottom">
            <p>Мотопрокаты Подмосковья, сравнение цен в магазинах, новости сцены и календарь прохватов.</p>
            <div class="cover-actions">
              <button class="btn" type="button" data-nav-jump="rentals">Найти прокат</button>
              <button class="link-btn" type="button" data-nav-jump="events">Прохваты и турниры</button>
            </div>
          </div>
        </div>
        <div class="cover-locations">
          <div class="cover-photo" id="coverLocation">
            ${locations
              .map(({ id, image }) => {
                const selected = id === state.featuredRentalId;
                return `<img class="location-image${selected ? " is-current" : ""}" data-location-image="${esc(id)}" ${selected?'src':'hidden data-src'}="${esc(image)}" alt="" width="900" height="600" ${window.EnduroRideHome ? 'loading="lazy" decoding="async"' : `fetchpriority="${selected ? "high" : "low"}"`}>`;
              })
              .join("")}
            <div class="location-details" aria-live="polite">${renderCoverCaption()}</div>
          </div>
          <div class="location-picker" role="group" aria-label="Выберите направление">
            <button class="location-step" type="button" data-location-step="-1" aria-label="Предыдущий прокат">${uiIcon("chevron")}</button>
            <div class="location-track">
            ${locations
              .map(
                ({ id, city }) =>
                  `<button type="button" aria-controls="coverLocation" aria-pressed="${state.featuredRentalId === id}" data-cover-location="${esc(id)}">${esc(city)}</button>`
              )
              .join("")}
            </div>
            <button class="location-step" type="button" data-location-step="1" aria-label="Следующий прокат">${uiIcon("chevron")}</button>
          </div>
        </div>
      </section>`;

    return `
      ${window.EnduroRideHome ? "" : locationBook}
      <div class="home-editorial-grid">
        <section class="home-editorial-col home-events-col" aria-labelledby="homeEventsTitle">
          <div class="home-section-head">
            <h2 id="homeEventsTitle" class="home-section-title">Ближайшие выезды</h2>
            <button class="link-btn" type="button" data-nav-jump="events">Календарь</button>
          </div>
          <div class="home-events-slot">
            <div class="home-list-panel home-events-list">
              <button type="button" class="link-btn area-choice" data-area-picker>${uiIcon("pin")} ${esc(selectedArea)} · Изменить</button>
              ${local.length?"":'<p class="section-sub">В выбранном регионе пока нет ближайших выездов. <button class="link-btn" type="button" data-nav-jump="events">Вся афиша</button></p>'}
              ${events
                .map((ev,i) =>
                  (i===local.length?'<h3 class="area-heading">По России</h3>':"")+
                  renderHomeRow({
                    title: ev.title,
                    detail: ev.location,
                    action: "data-lk-open-event",
                    id: ev.id,
                    aside: `<span class="home-date"><strong>${esc(ev.day)}</strong><small>${esc(ev.month)}</small></span>`
                  })
                )
                .join("")}
            </div>
          </div>
        </section>

        <section class="home-editorial-col home-news-col" aria-labelledby="homeNewsTitle">
          <div class="home-section-head">
            <h2 id="homeNewsTitle" class="home-section-title">Новости</h2>
            <button class="link-btn" type="button" data-nav-jump="news">Все новости</button>
          </div>
          <div class="home-news-body">
            ${
              newsSource.initialPublishedNewsPending
                ? '<p class="section-sub" role="status">Загружаем свежие новости…</p>'
                : leadNews
                ? `<button class="home-news-feature ${leadNewsPrimarySrc ? "" : "is-no-media"}" type="button" data-jump-news="${esc(leadNews.id)}">
              ${leadNewsPrimarySrc ? `<img ${renderImageSource(leadNewsPrimarySrc)} alt="" loading="lazy" decoding="async" data-home-news-img="${esc(leadNews.id)}" data-fallback-news="${esc(leadNews.id)}"${leadNewsFallbackAttr}>` : ""}
              <span class="home-news-copy">
                <small>${esc(leadNews.categoryLabel)} · ${esc(leadNews.published)}</small>
                <strong>${esc(leadNews.title)}</strong>
              </span>
            </button>`
                : ""
            }
            <div class="home-list-panel home-news-list">
              ${otherNews
                .slice(0, 3)
                .map((n) => renderHomeRow({ title: n.title, detail: `${n.categoryLabel} · ${n.published}`, action: "data-jump-news", id: n.id }))
                .join("")}
            </div>
          </div>
        </section>
      </div>

      ${window.EnduroRideHome ? locationBook : ""}
      <div class="home-secondary-grid">
        <section class="home-list-panel">
          <div class="panel-head">
            <h2 class="panel-title">О прокатах</h2>
            <button class="link-btn" type="button" data-nav-jump="rentals">Карта</button>
          </div>
          <div class="home-secondary-scroll">
            ${rentals
              .map((r) => renderHomeRow({ title: r.name, detail: [r.district, formatRentalMinPrice(r, "all")].filter(Boolean).join(" · "), action: "data-open-rental", id: r.id }))
              .join("")}
          </div>
        </section>
        <section class="home-list-panel">
          <div class="panel-head">
            <h2 class="panel-title">Магазины</h2>
            <button class="link-btn" type="button" data-nav-jump="shops">Каталог</button>
          </div>
          <div class="home-secondary-scroll">
            ${renderHomeShopPreview(products)}
          </div>
        </section>
        <section class="home-list-panel">
          <div class="panel-head">
            <h2 class="panel-title">Форум</h2>
            <button class="link-btn" type="button" data-nav-jump="forum">На форум</button>
          </div>
          <div class="home-secondary-scroll${discussions.length ? "" : " is-forum-empty"}">
            ${forumNotice()}
            ${discussions.length
              ? discussions.map((p) => renderHomeRow({ title: p.text, detail: `${p.author} · ${p.tag}`, action: "data-jump-forum", id: p.id })).join("")
              : (state.forumStatus !== "loading" && state.forumStatus !== "error"
                ? '<button class="btn btn-sm home-forum-cta" type="button" data-nav-jump="forum">Создать первую тему</button>'
                : "")}
          </div>
        </section>
      </div>`;
  }

  return { renderCoverCaption, renderHomeView };
};
