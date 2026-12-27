// Один шаблон для первого экрана сборки и списка после фильтрации.
globalThis.EnduroRentalView=({esc,uiIcon,getInitials})=>{
  function renderRentalHeader(total,caption,query="",view="list",open=false,filterCount=0,loading=false) {
    const countForms = { one: "база", few: "базы", many: "баз" };
    return `
      <div class="section-head rentals-heading">
        <h1>Прокаты эндуро</h1>
        <span>${uiIcon("pin")} Москва и область</span>
        <span class="rentals-total" role="status">${uiIcon("layers")} ${total} ${countForms[new Intl.PluralRules("ru").select(total)] || "баз"}</span>
        <button class="btn btn-sm" type="button" data-open-suggest="rental">Предложить базу / неточность</button>
      </div>

      <p class="catalog-check" role="status">${esc(caption)}</p>
      <label class="rental-search">
        ${uiIcon("search")}
        <input id="rentalSearch" type="search" aria-label="Поиск по прокатам" aria-controls="rentalResults" autocomplete="off" placeholder="Название, адрес или мотоцикл" value="${esc(query || "")}">
      </label>
      <div class="rentals-mobile-controls">
        <div class="mobile-view-switch" aria-label="Вид результатов" role="group">
          <button class="btn" type="button" ${loading?"disabled":""} data-rentals-mobile="list" aria-pressed="${view === "list" || total === 0}">Список (${total})</button>
          <button class="btn" type="button" ${loading?"disabled":""} data-rentals-mobile="map" aria-pressed="${view === "map" && total > 0}" ${!loading && total === 0 ? "disabled" : ""}>${uiIcon("pin")} Карта</button>
        </div>
        <button class="btn" type="button" ${loading?"disabled":""} data-toggle-rental-filters="1" aria-controls="rentalFilters" aria-expanded="${open}">
          ${uiIcon("filters")} Фильтры${filterCount ? ` (${filterCount})` : ""}
        </button>
      </div>
    `;
  }

  function renderRentalAvatarHtml(rental, isModal) {
    const cls = `rental-avatar-wrap${isModal ? " is-modal" : ""}`;
    if (rental && rental.photo) {
      const thumb = !isModal && /^r([1-9]|1\d|2[0-7])$/.test(rental.id) ? "./assets/thumbs/"+rental.id : "";
      return `
        <picture class="${cls}" data-lightbox-src="${esc(rental.photo)}" data-lightbox-caption="${esc(rental.name)}">
          ${thumb ? `<source type="image/avif" srcset="${thumb}.avif">` : ""}
          <img class="rental-avatar" src="${esc(thumb ? thumb+".webp" : rental.photo)}" alt="${esc(rental.name)}" ${rental.id==="r1"?'fetchpriority="high"':'loading="lazy"'} decoding="async" data-fallback-rental-avatar="${esc(rental.id)}">
        </picture>
      `;
    }
    return `
      <div class="${cls}" style="cursor:default;">
        <div class="rental-avatar-fallback">${esc(getInitials(rental && rental.name))}</div>
      </div>
    `;
  }

  return {renderRentalHeader,renderRentalAvatarHtml};
};
