"use strict";
globalThis.EnduroModules.dialogsRental = function createDialogsRental({
    DATA, state, esc, partialReviews, renderStars, renderAuthorInline, reviewKey,
    renderReportBtn, renderStarRatingField, getRentalLinks, rentalClassLabels,
    freshRental, formatRentalMinPrice, getRentalReviewsCount, renderBikePreviewSvg,
    getRentalNum, getInitials, formatPrice, formatMoscowTime, epIcon
  }) {
  const icon = epIcon || ((name, opts) => globalThis.EP_ICONS?.render(name, opts) || "");
  const fmtMoney = (n) => (typeof formatPrice === "function" ? formatPrice(n) : `${Number(n).toLocaleString("ru-RU")} ₽`);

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

  function dedupeClassLabels(labels) {
    const out = [];
    const seen = new Set();
    for (const raw of labels || []) {
      const label = String(raw || "").trim();
      if (!label) continue;
      const norm = label.toLowerCase().replace(/и$/u, "").replace(/ы$/u, "");
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push(label);
    }
    return out;
  }

  function formatDurationBadge(minutes) {
    const m = Number(minutes);
    if (!Number.isFinite(m) || m <= 0) return "";
    if (m === 1440) return "сутки";
    return m % 60 ? `${m} мин` : `${m / 60} ч`;
  }

  function renderTariffCardsBlock(rental) {
    const row = rental.liveTariffs;
    if (row && Array.isArray(row.tariffs) && row.tariffs.length > 0) {
      const age = Date.now() - Date.parse(row.checkedAt);
      const fresh = row.status === "ok" && age >= 0 && age <= 86400000;
      const stamp = typeof formatMoscowTime === "function" ? formatMoscowTime(new Date(row.checkedAt)) : "";
      const cardsHtml = row.tariffs.map((t) => {
        const dur = formatDurationBadge(t.durationMinutes);
        const samePrice = !t.weekendOnly && t.weekdayPrice === t.weekendPrice;
        const primaryPrice = t.weekendOnly
          ? `${t.fromPrice ? "от " : ""}${fmtMoney(t.weekendPrice)}`
          : samePrice
          ? `${t.fromPrice ? "от " : ""}${fmtMoney(t.weekdayPrice)}`
          : `${t.fromPrice ? "от " : ""}${fmtMoney(Math.min(t.weekdayPrice, t.weekendPrice))}`;
        const subParts = [];
        if (t.weekendOnly) subParts.push("только выходные");
        else if (!samePrice) {
          subParts.push(`${t.fridayWeekend ? "пн–чт" : "будни"} ${fmtMoney(t.weekdayPrice)} · ${t.fridayWeekend ? "пт–вс" : "выходные"} ${fmtMoney(t.weekendPrice)}`);
        }
        if (t.deposit) subParts.push(`залог ${fmtMoney(t.deposit)}`);
        if (t.instructorHourlyPrice) subParts.push(`гид ${fmtMoney(t.instructorHourlyPrice)}/ч`);
        return `
          <div class="rm-tariff-card${fresh ? "" : " is-stale"}">
            <div class="rm-tariff-head">
              <span class="rm-tariff-name">${esc(t.label)}</span>
              ${dur ? `<span class="rm-tariff-dur">${esc(dur)}</span>` : ""}
            </div>
            <div class="rm-tariff-price price-num">${esc(primaryPrice)}</div>
            ${subParts.length ? `<div class="rm-tariff-sub">${esc(subParts.join(" · "))}</div>` : ""}
          </div>`;
      }).join("");
      const metaParts = [];
      if (stamp) metaParts.push(`${fresh ? "Проверено" : "Архив цен"} ${stamp} МСК`);
      if (row.note) metaParts.push(row.note);
      metaParts.push("Свободные места, залог и доплаты уточняйте у клуба");
      return `
        <div class="rm-tariffs-grid">${cardsHtml}</div>
        <p class="rm-tariffs-meta">${esc(metaParts.join(" · "))}</p>`;
    }

    const fallbackPrice = formatRentalMinPrice(rental);
    const fallbackNote = rental.seasonNote || rental.priceNote || "Ориентир из каталога. Актуальные цены и места уточняйте у клуба.";
    return `
      <div class="rm-tariffs-grid is-single">
        <div class="rm-tariff-card">
          <div class="rm-tariff-head">
            <span class="rm-tariff-name">Прокат и выезд</span>
            <span class="rm-tariff-dur">Ориентир</span>
          </div>
          <div class="rm-tariff-price price-num">${esc(fallbackPrice)}</div>
          <div class="rm-tariff-sub">${esc(fallbackNote)}</div>
        </div>
      </div>`;
  }

  function renderRentalModalHtml() {
    const rental = DATA.rentals.find((r) => r.id === state.modal.id);
    if (!rental) return "";
    const isFav = state.favorites.rentals.includes(rental.id);
    const links = getRentalLinks(rental).filter((s) => /^https?:\/\//i.test(String(s?.url || "").trim()));
    const classLabels = dedupeClassLabels(rentalClassLabels(rental));
    const bikes = Array.isArray(rental.bikes) ? rental.bikes : [];
    const fleet = Array.isArray(rental.fleet) ? rental.fleet : [];
    const reviews = Array.isArray(rental.reviews) ? rental.reviews : [];
    const reviewsCount = getRentalReviewsCount(rental);
    const hasCoords = Number.isFinite(Number(rental.lat)) && Number.isFinite(Number(rental.lng));
    const primaryLink = links[0] || null;
    const extraLinks = links.slice(1);
    const heroSubtitle = rental.address || rental.district || "";
    const initials = typeof getInitials === "function" ? getInitials(rental.name) : "EP";

    return `
      <div class="rm-modal">
        <div class="rm-scroll">
        <div class="rm-hero${rental.photo ? "" : " is-fallback"}">
          ${rental.photo
            ? `<img class="rm-hero-img" src="${esc(rental.photo)}" alt="${esc(rental.name)}" data-lightbox-src="${esc(rental.photo)}" data-lightbox-caption="${esc(rental.name)}" data-fallback-rental-avatar="${esc(rental.id)}">`
            : `<div class="rm-hero-fallback" aria-hidden="true">${esc(initials)}</div>`}
          <div class="rm-hero-scrim" aria-hidden="true"></div>
          <div class="rm-hero-top">
            <div class="rm-hero-badges">
              <span class="rm-num-pill">#${getRentalNum(rental)}</span>
              ${rental.district ? `<span class="rm-glass-pill">${esc(rental.district)}</span>` : ""}
            </div>
            <button class="rm-hero-fav${isFav ? " is-fav" : ""}" type="button" data-fav-rental="${esc(rental.id)}" aria-label="${isFav ? "Убрать из избранного" : "В избранное"}" title="${isFav ? "В избранном" : "В избранное"}">
              ${icon(isFav ? "star-filled" : "star", { size: 16 })}
            </button>
          </div>
          <div class="rm-hero-copy">
            <h2 id="modalTitle" class="rm-title">${esc(rental.name)}</h2>
            ${heroSubtitle ? `<p class="rm-address">${esc(heroSubtitle)}</p>` : ""}
            <div class="rm-rating-pill">${renderStars(rental.rating, reviewsCount)}</div>
          </div>
        </div>

        <div class="rm-body">
          ${renderTariffCardsBlock(rental)}

          <div class="rm-pills">
            ${rental.hasGear ? `<span class="rm-pill is-ok">${icon("check", { size: 13 })} Экип включён</span>` : ""}
            ${rental.hasGuide ? `<span class="rm-pill">Выезд с гидом</span>` : `<span class="rm-pill is-warn">Без гида / стадион</span>`}
            ${classLabels.map((lbl) => `<span class="rm-pill">${esc(lbl)}</span>`).join("")}
          </div>

          ${rental.freshUpdate && rental.freshUpdate.text ? `
            <div class="rm-note${freshRental(rental) ? " is-fresh" : ""}">
              <span class="rm-note-dot" aria-hidden="true"></span>
              <span><strong>${freshRental(rental) ? "Свежий завоз" : "О базе"}:</strong> ${esc(rental.freshUpdate.text)}</span>
            </div>` : ""}

          ${bikes.length > 0 ? `
            <section class="rm-section">
              <div class="rm-section-head">
                <h3 class="rm-section-title">Парк техники (${bikes.length})</h3>
              </div>
              <ul class="rm-fleet-grid">
                ${bikes.map((b, bIdx) => {
                  const sp = b.spec || {};
                  const photoUrl = b.photo || resolveBikePhoto(b.name);
                  const isCover = Boolean(photoUrl && /(hengjian-z300|voge-300-rally)/i.test(photoUrl));
                  const mediaCls = photoUrl ? (isCover ? "rm-bike-media is-cover" : "rm-bike-media is-photo") : "rm-bike-media";
                  const powerWeight = [sp.power, sp.weight].filter(Boolean).join(" · ") || "—";
                  return `
                    <li class="rm-bike-card">
                      <div class="${mediaCls}">
                        ${photoUrl
                          ? `<img class="rm-bike-photo" src="${esc(photoUrl)}" alt="${esc(b.name)}" loading="lazy" decoding="async" data-lightbox-src="${esc(photoUrl)}" data-lightbox-caption="${esc(b.name)}" data-fallback-bike-rental="${esc(rental.id)}" data-fallback-bike-idx="${bIdx}">`
                          : (typeof renderBikePreviewSvg === "function" ? renderBikePreviewSvg(b) : "")}
                        ${sp.cls ? `<span class="rm-bike-cls">${esc(sp.cls)}</span>` : ""}
                        ${b.isNew ? `<span class="rm-new-pill">NEW</span>` : ""}
                      </div>
                      <div class="rm-bike-body">
                        <div class="rm-bike-head">
                          <strong class="rm-bike-name">${esc(b.name)}</strong>
                          ${!rental.liveTariffs && b.price ? `<span class="rm-bike-price price-num">${esc(b.price)}</span>` : ""}
                        </div>
                        <div class="rm-bike-specs-grid">
                          <div class="rm-bike-spec"><span>Двигатель</span><strong>${esc(sp.engine || "—")}</strong></div>
                          <div class="rm-bike-spec"><span>Мощность / Вес</span><strong>${esc(powerWeight)}</strong></div>
                          <div class="rm-bike-spec is-wide"><span>Подвеска</span><strong>${esc(sp.suspension || "—")}</strong></div>
                        </div>
                      </div>
                    </li>`;
                }).join("")}
              </ul>
            </section>` : fleet.length > 0 ? `
            <section class="rm-section">
              <h3 class="rm-section-title">Парк техники и условия</h3>
              <ul class="fleet-list">
                ${fleet.map((item) => `<li class="fleet-item">${esc(item)}</li>`).join("")}
              </ul>
            </section>` : ""}

          <section id="rentalReviewsSection" class="rm-section rm-reviews">
            <h3 class="rm-section-title">Отзывы райдеров (${reviews.length})</h3>
            ${partialReviews(rental)}
            ${reviews.length === 0
              ? `<p class="rm-empty-reviews">${rental.reviewsCount ? "" : "Текстовых отзывов пока нет — оставьте первый."}</p>`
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
          </section>
        </div>
        </div>

        <div class="rm-footer">
          ${primaryLink
            ? `<a class="btn btn-primary rm-cta" href="${esc(primaryLink.url)}" target="_blank" rel="noopener noreferrer">${esc(primaryLink.label)} ↗</a>`
            : ""}
          ${hasCoords
            ? `<a class="btn rm-action-btn" href="https://yandex.ru/maps/?rtext=~${encodeURIComponent(rental.lat)},${encodeURIComponent(rental.lng)}" target="_blank" rel="noopener noreferrer">Маршрут в Яндекс.Картах ↗</a>`
            : ""}
          <button class="btn rm-action-btn" type="button" data-focus-rental-map="${esc(rental.id)}">На карте</button>
          <button class="btn rm-action-btn rm-share-btn" type="button" data-share-kind="rental" data-share-id="${esc(rental.id)}">
            <svg class="ep-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>
            <span>Поделиться</span>
          </button>
          <button class="btn rm-action-btn" type="button" data-open-suggest="inaccuracy">Неточность?</button>
          ${extraLinks.map((s) => `<a class="btn rm-action-btn" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`).join("")}
        </div>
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
