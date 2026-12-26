"use strict";
globalThis.EnduroModules.dialogsRental = function createDialogsRental({
    DATA, state, esc, partialReviews, renderStars, renderAuthorInline, reviewKey,
    renderReportBtn, renderStarRatingField, getRentalLinks, rentalClassLabels,
    renderRentalTariffs, freshRental, formatRentalMinPrice, getRentalReviewsCount,
    getRentalNum, renderRentalAvatarHtml, epIcon
  }) {
  const icon = epIcon || ((name, opts) => globalThis.EP_ICONS?.render(name, opts) || "");
  function renderRentalModalHtml() {
    const rental = DATA.rentals.find((r) => r.id === state.modal.id);
    if (!rental) return "";
    const isFav = state.favorites.rentals.includes(rental.id);
    const links = getRentalLinks(rental);
    const classLabels = rentalClassLabels(rental);
    const bikes = Array.isArray(rental.bikes) ? rental.bikes : [];
    const fleet = Array.isArray(rental.fleet) ? rental.fleet : [];
    const reviews = Array.isArray(rental.reviews) ? rental.reviews : [];
    const reviewsCount = getRentalReviewsCount(rental);
    const hasCoords = Number.isFinite(Number(rental.lat)) && Number.isFinite(Number(rental.lng));

    return `
      <div class="modal-meta-row">
        <span class="rental-num-badge">#${getRentalNum(rental)}</span>
        ${rental.district ? `<span class="pill pill-neutral">${esc(rental.district)}</span>` : ""}
        ${renderStars(rental.rating, reviewsCount)}
      </div>
      <div class="rental-head-left" style="margin:6px 0 8px; align-items:center;">
        ${renderRentalAvatarHtml(rental, true)}
        <div style="min-width:0; flex:1;">
          <h2 id="modalTitle" class="modal-title" style="margin:0 0 4px;">${esc(rental.name)}</h2>
          <p style="margin:0; color:var(--text-secondary); font-size:13px;">${esc(rental.address || rental.district || "")} · <span class="price-num" style="color:var(--accent); font-weight:700;">${esc(rental.liveTariffs ? formatRentalMinPrice(rental) : rental.priceNote || formatRentalMinPrice(rental))}</span></p>
        </div>
      </div>

      ${renderRentalTariffs(rental)}
      <div class="rental-tags">
        ${classLabels.map((lbl) => `<span class="pill pill-neutral">${esc(lbl)}</span>`).join("")}
        ${rental.hasGear ? `<span class="pill pill-ok">Экип включён</span>` : ""}
        ${rental.hasGuide ? `<span class="pill pill-neutral">Выезд с гидом</span>` : `<span class="pill pill-warn">Без гида / стадион</span>`}
        <div style="margin-left:auto; display:flex; align-items:center; gap:6px;">
          <button class="btn btn-sm" type="button" data-focus-rental-map="${esc(rental.id)}">На карте</button>
          <button class="fav-btn ${isFav ? "is-fav" : ""}" type="button" data-fav-rental="${esc(rental.id)}">
            ${icon(isFav ? "star-filled" : "star", { size: 14 })} ${isFav ? "В избранном" : "В избранное"}
          </button>
        </div>
      </div>

      ${rental.freshUpdate && rental.freshUpdate.text
        ? `<div class="rental-fresh" style="margin-top:12px;"><strong style="color:var(--accent);">${freshRental(rental) ? "Свежий завоз" : "О базе"}:</strong> ${esc(rental.freshUpdate.text)}</div>`
        : ""}

      ${bikes.length > 0 ? `
      <div class="modal-section">
        <h3>${rental.liveTariffs ? "Парк техники" : "Парк техники и тарифы"}</h3>
        <p class="form-hint">Нажмите на байк, чтобы посмотреть характеристики.</p>
        <ul class="fleet-list">
          ${bikes.map((b, bIdx) => `
            <li class="fleet-item bike-chip" style="border-radius:7px;" data-bike-hover="1" data-rental-id="${esc(rental.id)}" data-bike-idx="${bIdx}" tabindex="0">
              <span>
                <strong>${esc(b.name)}</strong>
                ${b.isNew ? `<span class="pill pill-accent" style="margin-left:6px;">NEW</span>` : ""}
              </span>
              <span class="price-num" style="font-weight:700; color:var(--accent);">${rental.liveTariffs ? "" : esc(b.price || "")}</span>
            </li>`).join("")}
        </ul>
      </div>` : fleet.length > 0 ? `
      <div class="modal-section">
        <h3>Парк техники и условия</h3>
        <ul class="fleet-list">
          ${fleet.map((item) => `<li class="fleet-item">${esc(item)}</li>`).join("")}
        </ul>
      </div>` : ""}

      <div class="modal-section">
        <h3>Ссылки и запись</h3>
        <div class="sources-row">
          ${links.filter((s) => /^https?:\/\//i.test(String(s?.url || "").trim())).map((s) => `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`).join("")}
          ${hasCoords
            ? `<a class="source-link" href="https://yandex.ru/maps/?rtext=~${encodeURIComponent(rental.lat)},${encodeURIComponent(rental.lng)}" target="_blank" rel="noopener noreferrer">Маршрут в Яндекс.Картах ↗</a>`
            : ""}
        </div>
      </div>

      <div id="rentalReviewsSection" class="modal-section">
        <h3>Отзывы райдеров (${reviews.length})</h3>
        ${partialReviews(rental)}
        ${reviews.length === 0
          ? `<p style="color:var(--text-muted); font-size:13px; margin:0 0 12px;">${rental.reviewsCount ? "" : "Текстовых отзывов пока нет — оставьте первый."}</p>`
          : reviews.map((rv) => `
            <div class="comment-box">
              <div class="comment-head">
                ${renderAuthorInline(rv.author)}
                ${renderStars(rv.rating)}
              </div>
              ${rv.text ? `<div style="margin:6px 0;">${esc(rv.text)}</div>` : ""}
              <div style="display:flex; justify-content:flex-end; ${rv.text ? "" : "margin-top:6px;"}">
                ${renderReportBtn(reviewKey("rentals", rental.id, rv), rv.author)}
              </div>
            </div>`).join("")}

        <form id="rentalReviewForm" class="form-stack" data-rental-id="${esc(rental.id)}" style="margin-top:12px;">
          <div class="form-grid">
            <div class="field">
              <label for="reviewRating">Оценка</label>
              ${renderStarRatingField({
                id: "reviewRating",
                labels: {
                  5: "5 — Отлично",
                  4: "4 — Хорошо",
                  3: "3 — Нормально",
                  2: "2 — Есть вопросы",
                  1: "1 — Плохо"
                }
              })}
            </div>
            <div class="field">
              <label for="reviewText">Описание (необязательно)</label>
              <input id="reviewText" type="text" placeholder="Как состояние резины, тормозов и маршрута? (необязательно)">
            </div>
          </div>
          <div>
            <button class="btn btn-primary" type="submit">Опубликовать отзыв</button>
          </div>
        </form>
      </div>
    `;
  }

  function renderReportModalHtml() {
    const reportKey = String(state.modal.id || "");
    const targetNick = String(state.modal.meta || "участника").replace(/^(Комментарий|Отзыв|Пост|Ответ)\s+/i, "").replace(/^@+/, "").trim() || "участника";
    const subjectLabel = reportKey.startsWith("review:")
      ? "отзыв"
      : reportKey.startsWith("forum:")
      ? "пост на форуме"
      : reportKey.startsWith("freply:")
      ? "ответ на форуме"
      : "комментарий";
    return `
      <div class="modal-meta-row">
        <span class="pill pill-bad">Модерация</span>
      </div>
      <h2 id="modalTitle" class="modal-title">Пожаловаться на ${subjectLabel} · @${esc(targetNick)}</h2>

      <form id="reportForm" class="form-stack" data-submit-report-key="${esc(reportKey)}">
        <label class="alert-option is-selected">
          <input type="radio" name="reportReason" value="Спам / реклама" checked>
          <span>Спам / реклама</span>
        </label>
        <label class="alert-option">
          <input type="radio" name="reportReason" value="Оскорбления / токсичность">
          <span>Оскорбления / токсичность</span>
        </label>
        <label class="alert-option">
          <input type="radio" name="reportReason" value="Дезинформация / фейк">
          <span>Дезинформация / фейк</span>
        </label>
        <label class="alert-option">
          <input type="radio" name="reportReason" value="Мошенничество">
          <span>Мошенничество</span>
        </label>
        <label class="alert-option">
          <input type="radio" name="reportReason" value="Другое">
          <span>Другое</span>
        </label>

        <div class="field">
          <label for="reportDetails">Детали жалобы (необязательно)</label>
          <textarea id="reportDetails" rows="3" placeholder="Опишите нарушение..." style="min-height:76px; resize:vertical;"></textarea>
        </div>

        <div style="display:flex; justify-content:flex-end; gap:8px;">
          <button class="btn" type="button" data-close-modal="1">Отмена</button>
          <button class="btn btn-primary" type="submit">Отправить жалобу</button>
        </div>
      </form>
    `;
  }

  return { renderRentalModalHtml, renderReportModalHtml };
};
