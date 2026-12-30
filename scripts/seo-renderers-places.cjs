"use strict";
const {
  escHtml,
  safeHttpsUrl,
  toAbsoluteImage,
  formatRub,
  buildRatingLd,
  buildBreadcrumbLd,
  renderBreadcrumbsHtml,
  resolveMediaImage,
} = require("./seo-helpers.cjs");

function renderRentalSeo(rental, liveEntry, { base, out }) {
  const slug = `rentals/${rental.id}/`;
  const spaHref = `../../#/rentals/${encodeURIComponent(rental.id)}`;
  const tariffs = Array.isArray(liveEntry?.tariffs) ? liveEntry.tariffs : [];
  const prices = [];
  for (const t of tariffs) {
    for (const p of [t?.weekdayPrice, t?.weekendPrice]) {
      if (Number.isFinite(Number(p)) && Number(p) > 0) prices.push(Number(p));
    }
  }
  if (!prices.length && Number.isFinite(Number(rental.minPrice)) && Number(rental.minPrice) > 0) {
    prices.push(Number(rental.minPrice));
  }
  const minPrice = prices.length ? Math.min(...prices) : null;
  const maxPrice = prices.length ? Math.max(...prices) : null;
  const priceRange = minPrice
    ? (maxPrice && maxPrice > minPrice ? `${formatRub(minPrice)} – ${formatRub(maxPrice)}` : `от ${formatRub(minPrice)}`)
    : "";

  const image = resolveMediaImage(out, [rental.photo, `assets/thumbs/${rental.id}.webp`]);
  const desc = [
    rental.address || rental.district,
    ...(Array.isArray(rental.classLabels) ? rental.classLabels : []),
    priceRange ? `тарифы ${priceRange}` : "",
    rental.hasGear ? "экипировка" : "",
    rental.hasGuide ? "инструктор" : "",
  ].filter(Boolean).join(" · ") || "Эндуро-прокат в Москве и Московской области на ENDURO.PULSE.";

  const sameAs = [rental.website, rental.vk, rental.telegram].map(safeHttpsUrl).filter(Boolean);
  const ratingLd = buildRatingLd(rental);
  const entityLd = {
    "@type": "SportsActivityLocation",
    name: rental.name,
    description: desc,
    url: base + slug,
    image: toAbsoluteImage(base, image),
    address: {
      "@type": "PostalAddress",
      streetAddress: rental.address || rental.district || "Московская область",
      addressRegion: "Московская область",
      addressCountry: "RU",
    },
    ...(Number.isFinite(Number(rental.lat)) && Number.isFinite(Number(rental.lng))
      ? { geo: { "@type": "GeoCoordinates", latitude: Number(rental.lat), longitude: Number(rental.lng) } } : {}),
    ...(priceRange ? { priceRange } : {}),
    ...(sameAs.length ? { sameAs } : {}),
    ...(ratingLd ? { aggregateRating: ratingLd } : {}),
  };

  const crumbs = [["Главная", ""], ["Прокаты", "rentals/"], [rental.name, slug]];
  const jsonLd = { "@context": "https://schema.org", "@graph": [entityLd, buildBreadcrumbLd(base, crumbs)] };

  const facts = [
    rental.district ? `<li><strong>Направление:</strong> ${escHtml(rental.district)}</li>` : "",
    rental.address ? `<li><strong>Адрес:</strong> ${escHtml(rental.address)}</li>` : "",
    rental.classLabels?.length ? `<li><strong>Классы:</strong> ${escHtml(rental.classLabels.join(", "))}</li>` : "",
    priceRange ? `<li><strong>Стоимость:</strong> ${escHtml(priceRange)}</li>` : "",
    `<li><strong>Экипировка:</strong> ${rental.hasGear ? "есть в прокате" : "уточняйте у клуба"} · <strong>Инструктор:</strong> ${rental.hasGuide ? "есть" : "уточняйте"}</li>`,
  ].filter(Boolean).join("");

  const tariffRows = tariffs.map((t) => {
    const mins = Number(t.durationMinutes);
    const dur = Number.isFinite(mins) && mins > 0 ? (mins >= 1440 ? `${Math.round(mins / 1440)} сут` : `${mins} мин`) : "—";
    return `<tr><td>${escHtml(t.label || "Заезд")}</td><td>${escHtml(dur)}</td><td>${escHtml(formatRub(t.weekdayPrice) || "—")}</td><td>${escHtml(formatRub(t.weekendPrice) || "—")}</td></tr>`;
  }).join("");

  const bikesHtml = Array.isArray(rental.bikes) && rental.bikes.length
    ? `<section><h2>Техника в парке</h2><ul>${rental.bikes.map((b) => `<li><strong>${escHtml(b.name)}</strong>${b.price ? ` — ${escHtml(b.price)}` : ""}${b.spec?.engine ? ` (${escHtml(b.spec.engine)})` : ""}</li>`).join("")}</ul></section>`
    : "";
  const contactsHtml = sameAs.length
    ? `<section><h2>Контакты и ссылки</h2><ul>${sameAs.map((href) => `<li><a rel="noopener noreferrer" href="${escHtml(href)}">${escHtml(new URL(href).hostname)}</a></li>`).join("")}</ul></section>`
    : "";

  const body = renderBreadcrumbsHtml(base, crumbs)
    + `<p><a class="btn btn-primary" data-interactive href="${escHtml(spaHref)}">Открыть карточку на сайте</a></p>`
    + (image ? `<p><img alt="${escHtml(rental.name)}" src="${escHtml(toAbsoluteImage(base, image))}" loading="lazy"></p>` : "")
    + `<section><h2>О прокате</h2><ul>${facts}</ul>${liveEntry?.note ? `<p>${escHtml(liveEntry.note)}</p>` : ""}</section>`
    + (tariffRows ? `<section><h2>Актуальные тарифы</h2><table><thead><tr><th>Тариф</th><th>Длительность</th><th>Будни</th><th>Выходные</th></tr></thead><tbody>${tariffRows}</tbody></table></section>` : "")
    + bikesHtml + contactsHtml + `<p><a href="${escHtml(base)}rentals/">Все прокаты МО</a></p>`;

  return { slug, title: rental.name, desc, image, ogType: "place", jsonLd, body };
}

function renderEventSeo(ev, { base, out }) {
  const slug = `events/${ev.id}/`;
  const spaHref = `../../#/events/${encodeURIComponent(ev.id)}`;
  const title = ev.title || ev.name || "Эндуро-событие";
  const locationName = ev.locationText || ev.location || [ev.city, ev.region].filter(Boolean).join(", ") || "Россия";
  const image = resolveMediaImage(out, [ev.poster, ev.image]);
  const desc = [ev.startDate, locationName, ev.discipline || ev.type, ev.levelLabel, ev.feeText, ev.registrationLabel]
    .filter(Boolean).join(" · ") || "Календарь эндуро-гонок и прохватов ENDURO.PULSE.";

  const statusMap = { cancelled: "https://schema.org/EventCancelled", postponed: "https://schema.org/EventPostponed" };
  const sourceUrl = safeHttpsUrl(ev.url);
  const entityLd = {
    "@type": "SportsEvent",
    name: title,
    description: ev.details?.description || ev.summary || desc,
    url: base + slug,
    image: toAbsoluteImage(base, image),
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    eventStatus: statusMap[ev.registrationStatus] || "https://schema.org/EventScheduled",
    location: {
      "@type": "Place",
      name: locationName,
      address: { "@type": "PostalAddress", addressLocality: ev.city || locationName, addressCountry: "RU" },
      ...(Number.isFinite(Number(ev.coords?.lat)) && Number.isFinite(Number(ev.coords?.lng))
        ? { geo: { "@type": "GeoCoordinates", latitude: Number(ev.coords.lat), longitude: Number(ev.coords.lng) } } : {}),
    },
    ...(ev.startDate ? { startDate: ev.startDate } : {}),
    ...(ev.endDate ? { endDate: ev.endDate } : {}),
    ...(ev.sourceName || ev.sourceLabel || sourceUrl ? {
      organizer: {
        "@type": "Organization",
        name: ev.sourceName || ev.sourceLabel || new URL(sourceUrl).hostname,
        ...(sourceUrl ? { url: sourceUrl } : {}),
      },
    } : {}),
  };

  const crumbs = [["Главная", ""], ["Прохваты и турниры", "events/"], [title, slug]];
  const jsonLd = { "@context": "https://schema.org", "@graph": [entityLd, buildBreadcrumbLd(base, crumbs)] };
  const details = ev.details || {};
  const metaList = [
    ev.startDate ? `<li><strong>Дата:</strong> ${escHtml(ev.endDate && ev.endDate !== ev.startDate ? `${ev.startDate} — ${ev.endDate}` : ev.startDate)}</li>` : "",
    `<li><strong>Локация:</strong> ${escHtml(locationName)}</li>`,
    (ev.discipline || ev.type) ? `<li><strong>Формат:</strong> ${escHtml(ev.discipline || ev.type)}${ev.levelLabel ? ` · ${escHtml(ev.levelLabel)}` : ""}</li>` : "",
    ev.registrationLabel ? `<li><strong>Регистрация:</strong> ${escHtml(ev.registrationLabel)}</li>` : "",
    ev.feeText ? `<li><strong>Взнос:</strong> ${escHtml(ev.feeText)}</li>` : "",
    Array.isArray(ev.classes) && ev.classes.length ? `<li><strong>Классы:</strong> ${escHtml(ev.classes.join(", "))}</li>` : "",
  ].filter(Boolean).join("");
  const detailBlocks = [
    details.description || ev.summary ? `<p>${escHtml(details.description || ev.summary)}</p>` : "",
    details.route ? `<p><strong>Маршрут:</strong> ${escHtml(details.route)}</p>` : "",
    details.schedule ? `<p><strong>Расписание:</strong> ${escHtml(details.schedule)}</p>` : "",
    details.requirements ? `<p><strong>Требования:</strong> ${escHtml(details.requirements)}</p>` : "",
    details.cost ? `<p><strong>Стоимость:</strong> ${escHtml(details.cost)}</p>` : "",
    details.meetingPoint ? `<p><strong>Точка сбора:</strong> ${escHtml(details.meetingPoint)}</p>` : "",
  ].filter(Boolean).join("");

  const body = renderBreadcrumbsHtml(base, crumbs)
    + `<p><a class="btn btn-primary" data-interactive href="${escHtml(spaHref)}">Открыть карточку на сайте</a></p>`
    + (image ? `<p><img alt="${escHtml(title)}" src="${escHtml(toAbsoluteImage(base, image))}" loading="lazy"></p>` : "")
    + `<section><h2>Детали события</h2><ul>${metaList}</ul>${detailBlocks}</section>`
    + (sourceUrl ? `<p><a rel="noopener noreferrer" href="${escHtml(sourceUrl)}">Источник · ${escHtml(new URL(sourceUrl).hostname)}</a></p>` : "")
    + `<p><a href="${escHtml(base)}events/">Все прохваты и турниры</a></p>`;

  return { slug, title, desc, image, ogType: "article", jsonLd, body };
}

module.exports = { renderRentalSeo, renderEventSeo };
