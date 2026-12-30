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

module.exports = {
  escHtml,
  safeJsonLd,
  resolveSiteBase,
  safeHttpsUrl,
  toAbsoluteImage,
  formatRub,
  buildRatingLd,
  buildSeoHead,
  buildBreadcrumbLd,
  renderBreadcrumbsHtml,
  resolveMediaImage,
};
