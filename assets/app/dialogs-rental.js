"use strict";
globalThis.EnduroModules.dialogsRental = function createDialogsRental({
    DATA, state, esc, partialReviews, renderStars, renderAuthorInline, reviewKey,
    renderReportBtn, renderStarRatingField, getRentalLinks, rentalClassLabels,
    freshRental, formatRentalMinPrice, getRentalReviewsCount, renderBikePreviewSvg,
    getRentalNum, getInitials, formatPrice, formatMoscowTime, epIcon, renderCardMenuBtn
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

  function renderPriceRows(tariffs) {
    // Only combine matching tours when no individual terms would be lost.
    const pair = ["pit", "full"].map((kind) => [180, 300].map((minutes) =>
      tariffs.find((t) => t.id === `${kind}-${minutes}` && t.durationMinutes === minutes)));
    if (tariffs.length === 4 && pair.flat().every((t) => t && !t.weekendOnly &&
        t.weekdayPrice === t.weekendPrice && !t.deposit && !t.instructorHourlyPrice && !t.fromPrice) &&
        pair.flat().map((t) => t.label).join("|") ===
          "Тур на питбайке 125 см³|Тур «Экстрим» на питбайке 125 см³|Тур на полноразмерном мотоцикле|Тур «Экстрим» на полноразмерном мотоцикле") {
      return `<thead><tr><th>Техника</th><th>Тур · 3&nbsp;ч</th><th>Экстрим · 5&nbsp;ч</th></tr></thead>
        <tbody>${pair.map((tours, i) => `<tr><th scope="row">${i ? "Полно&shy;размерный мотоцикл" : "Питбайк 125 см³"}</th>
          ${tours.map((t) => `<td>${esc(fmtMoney(t.weekdayPrice))}</td>`).join("")}</tr>`).join("")}</tbody>`;
    }
    return `<thead><tr><th>Тариф</th><th>Цена</th></tr></thead><tbody>${tariffs.map((t) => {
      const terms = [formatDurationBadge(t.durationMinutes)];
      if (t.weekendOnly) terms.push("только выходные");
      if (t.deposit) terms.push(`залог ${fmtMoney(t.deposit)}`);
      if (t.instructorHourlyPrice) terms.push(`гид ${fmtMoney(t.instructorHourlyPrice)}/ч`);
      const price = (n) => esc((t.fromPrice ? "от " : "") + fmtMoney(n));
      const amount = t.weekendOnly ? price(t.weekendPrice) : t.weekdayPrice === t.weekendPrice
        ? price(t.weekdayPrice)
        : `<span><small>${t.fridayWeekend ? "пн–чт" : "будни"}</small>${price(t.weekdayPrice)}</span>
           <span><small>${t.fridayWeekend ? "пт–вс" : "выходные"}</small>${price(t.weekendPrice)}</span>`;
      return `<tr><th scope="row">${esc(t.label)}<small>${esc(terms.filter(Boolean).join(" · "))}</small></th><td>${amount}</td></tr>`;
    }).join("")}</tbody>`;
  }

  function renderPrices(rental) {
    if (rental.fleetStatus === "community") return "";
    const row = rental.liveTariffs;
    const live = Array.isArray(row?.tariffs) && row.tariffs.length;
    const included = live && row.note === "Туры с экипировкой и гидом-инструктором.";
    const age = Date.now() - Date.parse(row?.checkedAt);
    const fresh = row?.status === "ok" && age >= 0 && age <= 86400000;
    const stamp = live && Number.isFinite(age) && typeof formatMoscowTime === "function"
      ? formatMoscowTime(new Date(row.checkedAt)) : "";
    const info = live ? [included ? "Цены за одного райдера." : row.note,
      "Места, залог и доплаты уточни у клуба.", stamp && `${fresh ? "Проверено" : "Архив цен"} ${stamp} МСК`]
      : [rental.seasonNote || rental.priceNote || "Ориентир из каталога. Уточни цены и наличие мест у клуба."];
    return `<section>
      <div class="rm-section-head">
        <h3 class="rm-section-title">${included ? "Стоимость тура" : "Стоимость проката"}</h3>
        <div class="rm-benefits">
          ${included || rental.hasGear ? `<span>${icon("check", { size: 16 })}${included ? "Экипировка включена" : "Есть экипировка"}</span>` : ""}
          ${included || rental.hasGuide ? `<span>${icon("check", { size: 16 })}Гид-инструктор</span>` : "Без гида"}
        </div>
      </div>
      <table class="rm-prices">${live ? renderPriceRows(row.tariffs) :
        `<tbody><tr><th scope="row">Прокат и выезд</th><td>${esc(formatRentalMinPrice(rental))}</td></tr></tbody>`}</table>
      <p class="rm-tariffs-meta">${esc(info.filter(Boolean).join(" "))}</p>
    </section>`;
  }

  function renderRentalModalHtml() {
    const rental = DATA.rentals.find((r) => r.id === state.modal.id);
    if (!rental) return "";
    const isFav = state.favorites.rentals.includes(rental.id);
    const links = getRentalLinks(rental).filter((s) => /^https?:\/\//i.test(String(s?.url || "").trim()));
    const classLabels = dedupeClassLabels(rentalClassLabels(rental));
    const bikes = Array.isArray(rental.bikes) ? rental.bikes : [];
    const fleet = Array.isArray(rental.fleet) ? rental.fleet : [];
    const fleetInfo = rental.fleetNote ? `<p class="rm-fleet-note">${esc(rental.fleetNote)}
      ${/^https:\/\//i.test(rental.fleetSource) ? `<a href="${esc(rental.fleetSource)}" target="_blank" rel="noopener noreferrer">Источник</a>` : ""}</p>` : "";
    const reviews = Array.isArray(rental.reviews) ? rental.reviews : [];
    const reviewsCount = getRentalReviewsCount(rental) || reviews.length;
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
            <div class="rm-hero-actions">
              <button class="rm-hero-fav${isFav ? " is-fav" : ""}" type="button" data-fav-rental="${esc(rental.id)}" aria-label="${isFav ? "Убрать из избранного" : "В избранное"}" title="${isFav ? "В избранном" : "В избранное"}">
                ${icon(isFav ? "star-filled" : "star", { size: 16 })}
              </button>
              ${typeof renderCardMenuBtn === "function" ? renderCardMenuBtn({ kind: "rental", id: rental.id, title: rental.name, glass: true }) : ""}
            </div>
          </div>
          <div class="rm-hero-copy">
            <h2 id="modalTitle" class="rm-title">${esc(rental.name)}</h2>
            ${heroSubtitle ? `<p class="rm-address">${icon("pin", { size: 16 })}${esc(heroSubtitle)}</p>` : ""}
          </div>
        </div>

        <div class="rm-body">
          ${renderPrices(rental)}

          ${bikes.length > 0 ? `
            <section class="rm-section">
              <div class="rm-section-head">
                <h3 class="rm-section-title">Парк техники · ${bikes.length}</h3>
              </div>
              ${fleetInfo}
              <ul class="rm-fleet-grid">
                ${bikes.map((b, bIdx) => {
                  const sp = b.spec || {};
                  const photoUrl = b.photo || resolveBikePhoto(b.name);
                  const isCover = Boolean(photoUrl && /(hengjian-z300|voge-300-rally)/i.test(photoUrl));
                  const mediaCls = photoUrl ? (isCover ? "rm-bike-media is-cover" : "rm-bike-media is-photo") : "rm-bike-number";
                  const powerWeight = [sp.power, sp.weight].filter(Boolean).join(" · ") || "—";
                  return `
                    <li class="rm-bike-card"><details><summary>
                      <div class="${mediaCls}">
                        ${photoUrl
                          ? `<img class="rm-bike-photo" src="${esc(photoUrl)}" alt="${esc(b.name)}" loading="lazy" decoding="async" data-lightbox-src="${esc(photoUrl)}" data-lightbox-caption="${esc(b.name)}" data-fallback-bike-rental="${esc(rental.id)}" data-fallback-bike-idx="${bIdx}">`
                          : `<span aria-hidden="true">${String(bIdx+1).padStart(2,"0")}</span>`}
                      </div>
                      <span class="rm-model">
                        <strong>${esc(b.name)}</strong>
                        <small>${esc([sp.cls, sp.size, b.isNew && "Новинка"].filter(Boolean).join(" · "))}</small>
                      </span>
                      ${icon("chevron-right", { size: 18 })}
                      </summary>
                      <div class="rm-bike-body">
                        ${!rental.liveTariffs && b.price ? `<span>${esc(b.price)}</span>` : ""}
                        <div class="rm-bike-specs-grid">
                          ${[["Двигатель", sp.engine], ["Мощность / вес", powerWeight === "—" ? "" : powerWeight], ["Подвеска", sp.suspension], ["Колёса", sp.wheels], ["Рост", sp.height], ["Размер", sp.size]]
                            .filter(([,value]) => value).map(([label,value]) => `<div class="rm-bike-spec"><span>${label}</span><strong>${esc(value)}</strong></div>`).join("")}
                        </div>
                        <small>Наличие и цену на выбранную дату уточни у клуба.</small>
                      </div>
                    </details></li>`;
                }).join("")}
              </ul>
            </section>` : fleet.length > 0 ? `
            <section class="rm-section">
              <h3 class="rm-section-title">Парк техники и условия</h3>
              ${fleetInfo || `<ul class="fleet-list">
                ${fleet.map((item) => `<li class="fleet-item">${esc(item)}</li>`).join("")}
              </ul>`}
            </section>` : ""}

          <div class="rm-more">
          <details name="rental-info"><summary>О базе</summary>
          <div class="rm-about">
          <span>#${getRentalNum(rental)} · ${esc(rental.district || rental.name)}</span>
          <div class="rm-pills">${classLabels.map((lbl) => `<span class="rm-pill">${esc(lbl)}</span>`).join("")}
          </div>

          ${rental.freshUpdate && rental.freshUpdate.text ? `
            <div class="rm-note${freshRental(rental) ? " is-fresh" : ""}">
              <span class="rm-note-dot" aria-hidden="true"></span>
              <span><strong>${freshRental(rental) ? "Свежий завоз" : "О базе"}:</strong> ${esc(rental.freshUpdate.text)}</span>
            </div>` : ""}

          <div class="rm-pills">
          <button class="btn rm-action-btn" type="button" data-focus-rental-map="${esc(rental.id)}">На карте</button>
          ${extraLinks.map((s) => `<a class="btn rm-action-btn" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`).join("")}
          </div></div></details>
          <details name="rental-info" id="rentalReviewsSection" class="rm-reviews"${state.pendingScrollSelector === "#rentalReviewsSection" ? " open" : ""}>
            <summary>Отзывы · ${reviewsCount}</summary>
            ${renderStars(rental.rating, reviewsCount)}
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
          </details></div>
        </div>
        </div>

        <div class="rm-footer">
          ${hasCoords
            ? `<a class="btn rm-action-btn" href="https://yandex.ru/maps/?rtext=~${encodeURIComponent(rental.lat)},${encodeURIComponent(rental.lng)}" target="_blank" rel="noopener noreferrer">${icon("pin", { size: 16 })} Маршрут</a>`
            : ""}
          ${primaryLink
            ? `<a class="btn btn-primary rm-cta" href="${esc(primaryLink.url)}" target="_blank" rel="noopener noreferrer">${esc(primaryLink.label)} ↗</a>`
            : ""}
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
