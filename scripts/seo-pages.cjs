"use strict";
const fs = require("node:fs");
const path = require("node:path");

const escHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#39;");

function safeJsonLd(value) {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function resolveSiteBase(fallbackSite) {
  const raw = String(process.env.SITE_URL || "").trim();
  if (raw) {
    let parsed;
    try { parsed = new URL(raw); } catch { throw new Error("Некорректный SITE_URL: " + raw); }
    if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error("SITE_URL должен быть чистым HTTP(S)-адресом без логина, query и hash: " + raw);
    }
    const site = parsed.origin + parsed.pathname.replace(/\/+$/, "");
    return { site, base: site + "/" };
  }
  const clean = String(fallbackSite || "https://dedwyshka.github.io/enduro-pulse-demo").replace(/\/+$/, "");
  return { site: clean, base: clean + "/" };
}

function safeHttpsUrl(raw) {
  if (!raw || typeof raw !== "string") return "";
  try {
    const u = new URL(raw.trim());
    if (u.protocol === "https:" && !u.username && !u.password) return u.href;
  } catch {}
  return "";
}

function toAbsoluteImage(base, rawImage) {
  const fallback = base + "assets/profile/banner-forest.webp";
  if (!rawImage || typeof rawImage !== "string") return fallback;
  const trimmed = rawImage.trim();
  if (/^https:\/\//i.test(trimmed)) return safeHttpsUrl(trimmed) || fallback;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) return fallback;
  return base + trimmed.replace(/^\.?\//, "");
}

function formatRub(amount) {
  const num = Number(amount);
  return Number.isFinite(num) && num > 0 ? Math.round(num).toLocaleString("ru-RU").replace(/\u00a0/g, " ") + " ₽" : "";
}

function buildRatingLd(item) {
  if (!(Number(item?.reviewsCount) > 0 && Number(item?.rating) > 0)) return undefined;
  return {
    "@type": "AggregateRating",
    ratingValue: Number(item.rating),
    reviewCount: Number(item.reviewsCount),
    bestRating: 5,
    worstRating: 1,
  };
}

function buildSeoHead({
  base, slug, title, desc, image, ogType = "website",
  jsonLd = null, pageStylesHref, faviconTag, themeColorTag, referrerTag, noindex = false,
}) {
  const fullTitle = title === "ENDURO.PULSE" ? title : `${title} · ENDURO.PULSE`;
  const canonicalUrl = base + slug;
  const ogImage = toAbsoluteImage(base, image);
  const metaBlock = noindex
    ? '<meta name="robots" content="noindex">'
    : `<link rel="canonical" href="${escHtml(canonicalUrl)}">`
      + '<meta property="og:site_name" content="ENDURO.PULSE"><meta property="og:locale" content="ru_RU">'
      + `<meta property="og:url" content="${escHtml(canonicalUrl)}"><meta property="og:type" content="${escHtml(ogType)}">`
      + `<meta property="og:title" content="${escHtml(fullTitle)}"><meta property="og:description" content="${escHtml(desc)}">`
      + `<meta property="og:image" content="${escHtml(ogImage)}"><meta property="og:image:alt" content="${escHtml(title)}">`
      + '<meta name="twitter:card" content="summary_large_image">'
      + `<meta name="twitter:title" content="${escHtml(fullTitle)}"><meta name="twitter:description" content="${escHtml(desc)}">`
      + `<meta name="twitter:image" content="${escHtml(ogImage)}">`;
  const ldBlock = !noindex && jsonLd ? `<script type="application/ld+json">${safeJsonLd(jsonLd)}</script>` : "";
  return '<!doctype html><html lang="ru" data-theme="dark"><head>'
    + '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + themeColorTag + referrerTag + faviconTag
    + `<title>${escHtml(fullTitle)}</title><meta name="description" content="${escHtml(desc)}">`
    + metaBlock + `<link rel="stylesheet" href="${escHtml(pageStylesHref)}">` + ldBlock + "</head>";
}

function buildBreadcrumbLd(base, crumbs) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map(([name, rel], idx) => ({
      "@type": "ListItem", position: idx + 1, name, item: base + rel,
    })),
  };
}

function renderBreadcrumbsHtml(base, crumbs) {
  const items = crumbs.map(([name, rel], idx) => (
    idx === crumbs.length - 1
      ? `<span aria-current="page">${escHtml(name)}</span>`
      : `<a href="${escHtml(base + rel)}">${escHtml(name)}</a>`
  )).join(" / ");
  return `<nav class="seo-breadcrumbs" aria-label="Хлебные крошки">${items}</nav>`;
}

function resolveMediaImage(out, candidates) {
  for (const raw of candidates) {
    if (!raw || typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^https:\/\//i.test(trimmed)) {
      const url = safeHttpsUrl(trimmed);
      if (url) return url;
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) continue;
    const clean = trimmed.replace(/^\.?\//, "");
    if (fs.existsSync(path.join(out, clean))) return clean;
  }
  return null;
}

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

function renderShopSeo(product, { base, out }) {
  const slug = `shops/${product.id}/`;
  const spaHref = `../../#/shops/item/${encodeURIComponent(product.id)}`;
  const name = product.name || "Товар каталога";
  const allOffers = [];
  const seenOffer = new Set();
  for (const variant of product.variants || []) {
    for (const offer of variant?.offers || []) {
      const store = String(offer?.store || "Магазин").trim();
      const url = safeHttpsUrl(offer?.url);
      const price = Number.isFinite(Number(offer?.price)) && Number(offer.price) > 0 ? Math.round(Number(offer.price)) : null;
      const key = `${store}|${variant?.label || ""}|${url}|${price ?? ""}`;
      if (seenOffer.has(key)) continue;
      seenOffer.add(key);
      allOffers.push({ store, variant: String(variant?.label || "Стандарт").trim(), price, inStock: offer?.inStock, url });
    }
  }
  allOffers.sort((a, b) => {
    const sa = a.inStock === true ? 0 : a.inStock === false ? 2 : 1;
    const sb = b.inStock === true ? 0 : b.inStock === false ? 2 : 1;
    return sa !== sb ? sa - sb : (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER);
  });

  const priced = allOffers.filter((o) => o.price !== null);
  const lowPrice = priced.length ? Math.min(...priced.map((o) => o.price)) : null;
  const highPrice = priced.length ? Math.max(...priced.map((o) => o.price)) : null;
  const availability = allOffers.some((o) => o.inStock === true) ? "https://schema.org/InStock" : "https://schema.org/OutOfStock";
  const variantImgs = (product.variants || []).flatMap((v) => [v?.image, ...(Array.isArray(v?.images) ? v.images : [])]);
  const image = resolveMediaImage(out, [...(Array.isArray(product.images) ? product.images : []), ...variantImgs]);
  const stockHint = allOffers.some((o) => o.inStock === true) ? "в наличии" : "";
  const desc = [
    product.brand, product.categoryLabel,
    lowPrice ? `от ${formatRub(lowPrice)}` : "",
    priced.length > 1 ? `сравнение ${priced.length} предложений` : (allOffers[0]?.store || ""),
    stockHint,
  ].filter(Boolean).join(" · ") || "Сравнение цен на мотоэкипировку и запчасти в магазинах РФ.";

  const offerLds = priced.slice(0, 20).map((o) => ({
    "@type": "Offer",
    price: o.price,
    priceCurrency: "RUB",
    availability: o.inStock === true ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    seller: { "@type": "Organization", name: o.store },
    ...(o.url ? { url: o.url } : {}),
  }));
  const ratingLd = buildRatingLd(product);
  const entityLd = {
    "@type": "Product",
    name,
    sku: product.id,
    description: product.details?.description || desc,
    url: base + slug,
    image: toAbsoluteImage(base, image),
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand } } : {}),
    ...(product.categoryLabel ? { category: product.categoryLabel } : {}),
    ...(offerLds.length > 1
      ? { offers: { "@type": "AggregateOffer", priceCurrency: "RUB", lowPrice, highPrice, offerCount: offerLds.length, availability, offers: offerLds } }
      : offerLds.length === 1 ? { offers: offerLds[0] } : {}),
    ...(ratingLd ? { aggregateRating: ratingLd } : {}),
  };

  const crumbs = [["Главная", ""], ["Магазины", "shops/"], [name, slug]];
  const jsonLd = { "@context": "https://schema.org", "@graph": [entityLd, buildBreadcrumbLd(base, crumbs)] };
  const offerRows = allOffers.slice(0, 30).map((o) => {
    const stockText = o.inStock === true ? "В наличии" : o.inStock === false ? "Нет в наличии" : "Уточнять";
    const linkCell = o.url ? `<a rel="noopener noreferrer" href="${escHtml(o.url)}">В магазин</a>` : "—";
    return `<tr><td>${escHtml(o.store)}</td><td>${escHtml(o.variant)}</td><td>${escHtml(formatRub(o.price) || "По запросу")}</td><td>${escHtml(stockText)}</td><td>${linkCell}</td></tr>`;
  }).join("");
  const specs = Array.isArray(product.details?.specifications) && product.details.specifications.length
    ? `<section><h2>Характеристики</h2><ul>${product.details.specifications.map((s) => `<li><strong>${escHtml(s.label)}:</strong> ${escHtml(s.value)}</li>`).join("")}</ul></section>`
    : "";

  const body = renderBreadcrumbsHtml(base, crumbs)
    + `<p><a class="btn btn-primary" data-interactive href="${escHtml(spaHref)}">Открыть карточку на сайте</a></p>`
    + (image ? `<p><img alt="${escHtml(name)}" src="${escHtml(toAbsoluteImage(base, image))}" loading="lazy"></p>` : "")
    + (product.details?.description ? `<section><h2>Описание</h2><p>${escHtml(product.details.description)}</p></section>` : "")
    + (offerRows ? `<section><h2>Сравнение цен в магазинах</h2><table><thead><tr><th>Магазин</th><th>Вариант</th><th>Цена</th><th>Наличие</th><th>Ссылка</th></tr></thead><tbody>${offerRows}</tbody></table></section>` : "")
    + specs + `<p><a href="${escHtml(base)}shops/">Все товары каталога</a></p>`;

  return { slug, title: name, desc, image, ogType: "product", jsonLd, body };
}

function renderNewsSeo(item, { base, out }) {
  const slug = `news/${item.id}/`;
  const spaHref = `../../#/news/${encodeURIComponent(item.id)}`;
  const title = item.title || "Новость эндуро";
  const image = resolveMediaImage(out, [item.image, ...(Array.isArray(item.images) ? item.images : [])]);
  const leadRaw = (Array.isArray(item.summary) && item.summary.find((s) => typeof s === "string" && s.trim()))
    || (Array.isArray(item.fullText) && item.fullText.find((s) => typeof s === "string" && s.trim())) || "";
  const lead = leadRaw.trim().length > 160 ? leadRaw.trim().slice(0, 157).trimEnd() + "…" : leadRaw.trim();
  const desc = [lead, item.categoryLabel, item.publishedIso?.slice(0, 10), item.sources?.[0]?.name]
    .filter(Boolean).join(" · ") || "Новости эндуро и турэндуро.";
  const sourceUrl = safeHttpsUrl(item.sources?.[0]?.url);
  const crumbs = [["Главная", ""], ["Новости", "news/"], [title, slug]];
  const entityLd = {
    "@type": "NewsArticle", headline: title, description: desc, url: base + slug,
    image: toAbsoluteImage(base, image), ...(item.publishedIso ? { datePublished: item.publishedIso } : {}),
  };
  const jsonLd = { "@context": "https://schema.org", "@graph": [entityLd, buildBreadcrumbLd(base, crumbs)] };
  const summaryHtml = Array.isArray(item.summary) && item.summary.length
    ? `<ul>${item.summary.map((s) => `<li>${escHtml(s)}</li>`).join("")}</ul>` : "";
  const body = renderBreadcrumbsHtml(base, crumbs)
    + `<p><a class="btn btn-primary" data-interactive href="${escHtml(spaHref)}">Открыть новость на сайте</a></p>`
    + (image ? `<p><img alt="${escHtml(title)}" src="${escHtml(toAbsoluteImage(base, image))}" loading="lazy"></p>` : "")
    + summaryHtml
    + (sourceUrl ? `<p><a rel="noopener noreferrer" href="${escHtml(sourceUrl)}">Источник · ${escHtml(new URL(sourceUrl).hostname)}</a></p>` : "")
    + `<p><a href="${escHtml(base)}news/">Все новости</a></p>`;
  return { slug, title, desc, image, ogType: "article", jsonLd, body };
}

module.exports = {
  escHtml, safeJsonLd, resolveSiteBase, buildSeoHead, buildBreadcrumbLd,
  renderBreadcrumbsHtml, renderRentalSeo, renderEventSeo, renderShopSeo, renderNewsSeo,
};
