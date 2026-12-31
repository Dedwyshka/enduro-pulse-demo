"use strict";
globalThis.EnduroModules.rentals = function createRentals({
    DATA, state, viewRoot, bikeTooltip, getInitials, esc, renderEmptyState, ratingLabel,
    renderStars, renderBikePreviewSvg, uiIcon, syncYandexLeafletMap, getRentalLinks,
    rentalFeedCaption, rentalInclusions, renderRentalTariffs, formatRentalMinPrice,
    getRentalReviewsCount, getFilteredRentals, getRentalNum, renderCardMenuBtn
  }) {
  const { renderRentalHeader, renderRentalAvatarHtml } = globalThis.EnduroRentalView({ esc, uiIcon, getInitials });

  function updateRentalListRates() {
    if (state.selectedRentalId || state.rentalsMobileView !== "list" ||
        !window.matchMedia("(max-width: 820px)").matches) return false;
    const cards = [...viewRoot.querySelectorAll("[data-rental-card]")];
    const rentals = getFilteredRentals();
    const caption = viewRoot.querySelector(".catalog-check");
    const pending = viewRoot.querySelector(".rentals-list[aria-busy]");
    if (!caption || (!pending && cards.length !== rentals.length) ||
        cards.some((card, i) => card.dataset.rentalCard !== rentals[i]?.id)) return false;
    caption.textContent = rentalFeedCaption();
    cards.forEach((card, i) => {
      const r = rentals[i];
      if (!r?.liveTariffs) return;
      const priceEl = card.querySelector(".rental-price");
      const incEl = card.querySelector(".rental-included");
      const actionsEl = card.querySelector(".rental-actions");
      if (priceEl) priceEl.textContent = formatRentalMinPrice(r);
      if (incEl) incEl.textContent = rentalInclusions(r);
      const old = card.querySelector(".rental-tariffs");
      const focused = old?.contains(document.activeElement);
      old?.remove();
      actionsEl?.insertAdjacentHTML("beforebegin", renderRentalTariffs(r, true));
      if (focused) card.querySelector(".rental-tariffs a")?.focus({ preventScroll: true });
    });
    return true;
  }

  function buildYandexMapUrls(filteredRentals, focusedRental) {
    const withCoords = (filteredRentals || []).filter(
      (r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))
    );
    if (!focusedRental && withCoords.length === 1) focusedRental = withCoords[0];
    const pts = withCoords.map((r) => {
      const num = getRentalNum(r);
      const marker = focusedRental && focusedRental.id === r.id ? `pm2rdl${num}` : `pm2orl${num}`;
      return `${r.lng},${r.lat},${marker}`;
    });
    const ptParam = pts.length ? `&pt=${pts.join("~")}` : "";
    const hasFocused = focusedRental && Number.isFinite(Number(focusedRental.lat)) && Number.isFinite(Number(focusedRental.lng));
    const widgetUrl = hasFocused
      ? `https://yandex.ru/map-widget/v1/?ll=${focusedRental.lng},${focusedRental.lat}&z=13${ptParam}`
      : `https://yandex.ru/map-widget/v1/?ll=37.6176,55.7558&z=9${ptParam}`;
    const externalUrl = hasFocused
      ? `https://yandex.ru/maps/?pt=${focusedRental.lng},${focusedRental.lat}&z=13&l=map`
      : "";
    return { widgetUrl, externalUrl };
  }

  function appendInBatches(list, steps) {
    if (!list || !steps?.length) return;
    list.setAttribute("aria-busy", "true");
    const schedule = () => {
      if (list.classList.contains("shop-category-blocks") && window.requestIdleCallback) {
        window.requestIdleCallback(more, { timeout: 60 });
      } else setTimeout(more, 0);
    };
    const more = () => {
      if (!list.isConnected) return;
      steps.shift()(list);
      if (steps.length) schedule();
      else list.removeAttribute("aria-busy");
    };
    schedule();
  }

  function mountRentalView(early) {
    const deferred = early && !state.selectedRentalId && !early.value &&
      window.matchMedia("(max-width: 820px)").matches ? [] : null;
    const html = renderRentalsView(deferred);
    const intro = early?.closest("[data-rental-intro]");
    const photo = intro?.querySelector("picture.rental-avatar-wrap");
    if (!photo) {
      viewRoot.innerHTML = html;
      appendInBatches(viewRoot.querySelector(".rentals-list"), deferred);
      return;
    }
    const next = document.createElement("template");
    next.innerHTML = html;
    const first = next.content.querySelector("[data-rental-card] > picture.rental-avatar-wrap");
    const image = photo.querySelector("img");
    if (first && first.dataset.lightboxSrc === photo.dataset.lightboxSrc &&
        first.dataset.lightboxCaption === photo.dataset.lightboxCaption &&
        image?.dataset.fallbackRentalAvatar === first.parentElement.dataset.rentalCard) {
      const card = first.parentElement;
      first.remove();
      viewRoot.append(next.content);
      if (card.moveBefore) card.moveBefore(photo, card.firstChild);
      else card.prepend(photo);
      intro.remove();
    } else {
      viewRoot.replaceChildren(next.content);
    }
    appendInBatches(viewRoot.querySelector(".rentals-list"), deferred);
  }

  function renderRentalsView(deferred) {
    const districts = Array.from(new Set(DATA.rentals.map((r) => r.district).filter(Boolean)));
    const filtered = getFilteredRentals();
    const f = state.rentalsFilter;
    const filterCount = [f.district !== "all", f.bikeClass !== "all", f.maxBudget !== "all", f.onlyGear, f.onlyGuide, f.onlyFresh]
      .filter(Boolean).length;

    if (state.selectedRentalId && !filtered.some((r) => r.id === state.selectedRentalId)) {
      state.selectedRentalId = null;
    }
    if (state.focusedRentalId && !filtered.some((r) => r.id === state.focusedRentalId)) {
      state.focusedRentalId = null;
    }
    const focusedRental = filtered.find((r) => r.id === state.focusedRentalId) || null;
    const selectedRental = filtered.find((r) => r.id === state.selectedRentalId) || null;
    const { externalUrl } = buildYandexMapUrls(filtered, focusedRental);

    return `
      ${renderRentalHeader(filtered.length, rentalFeedCaption(), f.query, state.rentalsMobileView, state.rentalsFiltersOpen, filterCount)}

      <div id="rentalFilters" class="rentals-toolbar ${state.rentalsFiltersOpen ? "is-open" : ""}">
        <div class="field">
          <label for="rentalDistrict">Направление</label>
          <select id="rentalDistrict">
            <option value="all" ${f.district === "all" ? "selected" : ""}>Все направления</option>
            ${districts.map((d) => `<option value="${esc(d)}" ${f.district === d ? "selected" : ""}>${esc(d)}</option>`).join("")}
          </select>
        </div>

        <div class="field">
          <label for="rentalClass">Класс байков</label>
          <select id="rentalClass">
            <option value="all" ${f.bikeClass === "all" ? "selected" : ""}>Все классы</option>
            <option value="pitbike" ${f.bikeClass === "pitbike" ? "selected" : ""}>Питбайк</option>
            <option value="soft_enduro" ${f.bikeClass === "soft_enduro" ? "selected" : ""}>Софт-эндуро</option>
            <option value="hard_enduro" ${f.bikeClass === "hard_enduro" ? "selected" : ""}>Хард-эндуро</option>
            <option value="adv_tour" ${f.bikeClass === "adv_tour" ? "selected" : ""}>Турэндуро</option>
          </select>
        </div>

        <div class="field">
          <label for="rentalBudget">Бюджет за выезд</label>
          <select id="rentalBudget">
            <option value="all" ${f.maxBudget === "all" ? "selected" : ""}>Любой бюджет</option>
            <option value="4000" ${f.maxBudget === "4000" ? "selected" : ""}>до 4 000 ₽</option>
            <option value="5000" ${f.maxBudget === "5000" ? "selected" : ""}>до 5 000 ₽</option>
            <option value="6000" ${f.maxBudget === "6000" ? "selected" : ""}>до 6 000 ₽</option>
            <option value="7000" ${f.maxBudget === "7000" ? "selected" : ""}>до 7 000 ₽</option>
            <option value="8000" ${f.maxBudget === "8000" ? "selected" : ""}>до 8 000 ₽</option>
            <option value="12000" ${f.maxBudget === "12000" ? "selected" : ""}>до 12 000 ₽</option>
          </select>
        </div>

        <div class="check-group">
          <label class="check-label"><input id="rentalOnlyGear" type="checkbox" ${f.onlyGear ? "checked" : ""}><span>С экипом</span></label>
          <label class="check-label"><input id="rentalOnlyGuide" type="checkbox" ${f.onlyGuide ? "checked" : ""}><span>С гидом</span></label>
          <label class="check-label"><input id="rentalOnlyFresh" type="checkbox" ${f.onlyFresh ? "checked" : ""}><span>Проверенный тариф за сутки</span></label>
        </div>
      </div>

      ${f.bikeClass !== "all" && f.maxBudget !== "all" ? "<small>Показаны только базы с известным тарифом для выбранного класса.</small>" : ""}
      <div id="rentalResults">${renderRentalResults(filtered, selectedRental, externalUrl, deferred)}</div>
    `;
  }

  function renderRentalCard(r) {
    const isFav = state.favorites.rentals.includes(r.id);
    const isSelected = state.selectedRentalId === r.id;
    const links = isSelected ? getRentalLinks(r) : [];
    const bikes = Array.isArray(r.bikes) ? r.bikes : [];
    const locText = [r.district, r.address].filter(Boolean).join(" · ");
    return `
      <article class="rental-card ${isSelected ? "is-highlighted is-selected" : ""}" data-rental-card="${esc(r.id)}" data-select-rental="${esc(r.id)}">
        ${renderRentalAvatarHtml(r, false)}
        <div class="rental-info">
          <div class="rental-title">
            <h2>${esc(r.name)}</h2>
            <div class="ep-card-tools">
              <div class="rental-price price-num">${esc(formatRentalMinPrice(r))}</div>
              ${typeof renderCardMenuBtn === "function" ? renderCardMenuBtn({ kind: "rental", id: r.id, title: r.name }) : ""}
            </div>
          </div>
          <div class="rental-meta">
            <div class="rental-loc">${uiIcon("pin")} ${esc(locText)}</div>
            ${ratingLabel(r.rating, getRentalReviewsCount(r))}
            <button class="rental-heart" aria-label="${isFav ? "Убрать из избранного" : "В избранное"}" aria-pressed="${isFav}" type="button" data-fav-rental="${esc(r.id)}">${uiIcon("heart")}</button>
          </div>
          <div class="rental-spec">
            ${bikes.length ? `
            <div class="bike-list-compact" aria-label="Мотоциклы парка">
              ${uiIcon("moto")}
              ${bikes.map((b, bIdx) => `<span class="bike-chip" data-bike-hover="1" data-rental-id="${esc(r.id)}" data-bike-idx="${bIdx}" tabindex="0">${esc(b.name)}${b.isNew ? "<sup>нов.</sup>" : ""}</span>`).join("")}
            </div>` : ""}
            ${["archive","community","types","brands"].includes(r.fleetStatus) ? `<small class="rental-fleet-status">${esc(r.fleetNote)}</small>` : ""}
            <div class="rental-included">${esc(rentalInclusions(r))}</div>
          </div>
          ${!isSelected ? renderRentalTariffs(r, true) : ""}
          <div class="rental-actions">
            <button class="link-btn" type="button" data-focus-rental-map="${esc(r.id)}">${uiIcon("pin")} На карте</button>
            <button class="btn btn-primary" type="button" data-open-rental="${esc(r.id)}">Подробнее ${uiIcon("arrow")}</button>
          </div>
        </div>
        ${isSelected ? `
          <div class="rental-inline-details">
            ${r.liveTariffs ? renderRentalTariffs(r) : `<strong>${esc(r.priceNote || formatRentalMinPrice(r))}</strong>`}
            ${r.freshUpdate?.text ? `<div>${esc(r.freshUpdate.updatedAt || "О базе")} · ${esc(r.freshUpdate.text)}</div>` : ""}
            <div class="sources-row">${links.map(s => `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`).join("")}</div>
          </div>` : ""}
      </article>
    `;
  }

  function renderRentalResults(filtered, selectedRental, externalUrl, deferred) {
    const first = deferred ? 3 : filtered.length;
    if (deferred) {
      for (let i = first; i < filtered.length; i += 6) {
        deferred.push(list => list.insertAdjacentHTML("beforeend", filtered.slice(i, i + 6).map(renderRentalCard).join("")));
      }
    }
    return `
      ${filtered.length === 0
        ? renderEmptyState("Подходящих прокатов не найдено", "Измени запрос или сбрось фильтры.")
        : `
      <div class="rentals-split">
        <div class="rentals-list ${state.rentalsMobileView === "map" ? "mobile-hidden" : ""}">
          ${filtered.slice(0, first).map(renderRentalCard).join("")}
        </div>
        <aside class="map-panel ${state.rentalsMobileView === "list" ? "mobile-hidden" : ""}">
          <div class="map-caption">
            <div class="map-mode-tabs">
              <button class="btn btn-sm" type="button" data-focus-rental-map="all">Все базы (${filtered.length})</button>
            </div>
            ${externalUrl ? `<a class="link-btn" href="${esc(externalUrl)}" target="_blank" rel="noopener noreferrer">Открыть в Яндекс.Картах ↗</a>` : "<small>Выбери базу для открытия в Яндекс.Картах</small>"}
          </div>
          <div id="yandexLeafletSlot"></div>
          ${selectedRental ? `
            <div class="map-selected-card">
              <div>
                <div style="font-weight:800; font-size:14px;"><span class="mono" style="color:var(--accent);">#${getRentalNum(selectedRental)}</span> ${esc(selectedRental.name)}</div>
                <div style="font-size:12px; color:var(--text-secondary); margin:2px 0;">${esc(selectedRental.district || selectedRental.address || "")} · <span class="price-num">${esc(formatRentalMinPrice(selectedRental))}</span></div>
                ${renderStars(selectedRental.rating, getRentalReviewsCount(selectedRental))}
              </div>
              <div style="display:flex; gap:6px; flex-shrink:0;">
                <button class="btn btn-sm" type="button" data-focus-rental-map="${esc(selectedRental.id)}">На карте</button>
                <button class="btn btn-primary btn-sm" type="button" data-open-rental="${esc(selectedRental.id)}">Открыть</button>
              </div>
            </div>` : ""}
        </aside>
      </div>`}
    `;
  }

  viewRoot.addEventListener("input", (event) => {
    if (event.target.id !== "rentalSearch") return;
    state.rentalsFilter.query = event.target.value;
    state.selectedRentalId = state.focusedRentalId = null;
    state.selectedFromMap = false;
    const filtered = getFilteredRentals();
    const count = filtered.length;
    const label = ({ one: "база", few: "базы", many: "баз" })[new Intl.PluralRules("ru").select(count)] || "баз";
    const totalEl = viewRoot.querySelector(".rentals-total");
    if (totalEl) totalEl.innerHTML = uiIcon("layers") + " " + count + " " + label;
    const list = viewRoot.querySelector("[data-rentals-mobile=list]");
    const map = viewRoot.querySelector("[data-rentals-mobile=map]");
    if (count === 0 && state.rentalsMobileView === "map") state.rentalsMobileView = "list";
    const mapActive = count > 0 && state.rentalsMobileView === "map";
    if (list) {
      list.textContent = "Список (" + count + ")";
      list.setAttribute("aria-pressed", String(!mapActive));
    }
    if (map) {
      map.disabled = !count;
      map.setAttribute("aria-pressed", String(mapActive));
    }
    hideBikeTooltip();
    const { externalUrl } = buildYandexMapUrls(filtered, null);
    const resultsEl = viewRoot.querySelector("#rentalResults");
    if (resultsEl) resultsEl.innerHTML = renderRentalResults(filtered, null, externalUrl);
    syncYandexLeafletMap(filtered, { fitAll: true });
  });

  function resolveBikePhoto(bikeName) {
    const map = DATA.bikePhotos || {};
    const lower = String(bikeName || "").toLowerCase();
    if (!lower) return null;
    for (const key of Object.keys(map)) {
      const entry = map[key];
      if (typeof entry === "string") {
        if (key.toLowerCase() === lower) return entry;
      } else if (entry && entry.photo && Array.isArray(entry.keywords)) {
        if (entry.keywords.some((kw) => lower.includes(String(kw).toLowerCase()))) return entry.photo;
      }
    }
    return null;
  }

  function showBikeTooltip(targetEl) {
    const rId = targetEl.dataset.rentalId;
    const bIdx = Number(targetEl.dataset.bikeIdx);
    const rental = DATA.rentals.find((r) => r.id === rId);
    const bike = rental && rental.bikes ? rental.bikes[bIdx] : null;
    if (!bike) return;

    const sp = bike.spec || {};
    const photoUrl = bike.photo || resolveBikePhoto(bike.name);
    const isFullBleedPhoto = Boolean(photoUrl && /(hengjian-z300|voge-300-rally)/i.test(photoUrl));
    const previewClass = photoUrl ? (isFullBleedPhoto ? "bike-tooltip-svg is-cover" : "bike-tooltip-svg is-photo") : "bike-tooltip-svg";
    bikeTooltip.innerHTML = `
      <div class="${previewClass}">
        ${photoUrl
          ? `<img class="bike-tooltip-photo" src="${esc(photoUrl)}" alt="${esc(bike.name)}" data-fallback-bike-rental="${esc(rId)}" data-fallback-bike-idx="${bIdx}">`
          : renderBikePreviewSvg(bike)}
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
        <strong style="font-size:13.5px;">${esc(bike.name)}</strong>
        <span class="price-num" style="font-size:12px; color:var(--accent); font-weight:700;">${rental.liveTariffs || !bike.price ? "Цена по запросу" : esc(bike.price)}</span>
      </div>
      <div class="bike-specs-grid">
        ${[["Класс", sp.cls], ["Размер",sp.size], ["Рост",sp.height], ["Колёса",sp.wheels],
          ["Двигатель",sp.engine], ["Мощность / вес",[sp.power,sp.weight].filter(Boolean).join(" · ")], ["Подвеска",sp.suspension]]
          .filter(([,value])=>value).map(([label,value])=>`<div class="bike-spec-cell"><span>${label}</span><strong>${esc(value)}</strong></div>`).join("")}
      </div>
    `;

    bikeTooltip.classList.remove("hidden");
    bikeTooltip.setAttribute("aria-hidden", "false");

    const rect = targetEl.getBoundingClientRect();
    const tipRect = bikeTooltip.getBoundingClientRect();
    const margin = 12;

    let left = rect.left;
    if (left + tipRect.width > window.innerWidth - margin) left = window.innerWidth - tipRect.width - margin;
    if (left < margin) left = margin;

    let top = rect.bottom + 8;
    if (top + tipRect.height > window.innerHeight - margin) top = rect.top - tipRect.height - 8;
    if (top < margin) top = margin;

    bikeTooltip.style.left = `${Math.round(left)}px`;
    bikeTooltip.style.top = `${Math.round(top)}px`;
  }

  function hideBikeTooltip() {
    bikeTooltip.classList.add("hidden");
    bikeTooltip.setAttribute("aria-hidden", "true");
  }

  return {
    renderRentalAvatarHtml, appendInBatches, updateRentalListRates, mountRentalView,
    showBikeTooltip, hideBikeTooltip
  };
};
