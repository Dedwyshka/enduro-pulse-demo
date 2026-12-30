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

module.exports = { renderShopSeo, renderNewsSeo };
