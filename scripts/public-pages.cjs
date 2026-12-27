// Сборка статических SEO-карточек, бандлов, PWA-файлов и sitemap.xml из публичных данных.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const { CSS_MODULES, rebaseModuleCssForRoot } = require("./css-manifest.cjs");
const {
  escHtml: e,
  resolveSiteBase,
  buildSeoHead,
  renderRentalSeo,
  renderEventSeo,
  renderShopSeo,
  renderNewsSeo,
} = require("./seo-pages.cjs");

const repoRoot = path.resolve(__dirname, "..");
const explicitOut = Boolean(process.argv[2]);
const out = path.resolve(process.argv[2] || path.join(repoRoot, "public"));
if (out === process.cwd() || out === repoRoot) {
  throw Error("Нужна отдельная сборка (не в корень репозитория)");
}

// Если запустили `node scripts/public-pages.cjs` напрямую без аргумента — собираем свежий каталог public/.
if (!explicitOut) {
  if (fs.existsSync(out)) fs.rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  fs.mkdirSync(out, { recursive: true });
  for (const item of ["index.html", "styles.css", "app.js", "data.js", "assets"]) {
    const src = path.join(repoRoot, item);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(out, item), { recursive: true });
  }
} else if (!fs.existsSync(path.join(out, "index.html"))) {
  throw Error("Нужна отдельная сборка с index.html");
}

// Копируем опциональные PWA-файлы из корня проекта.
for (const optional of ["manifest.webmanifest", "sw.js", "assets/icons"]) {
  const src = path.join(repoRoot, optional);
  const dst = path.join(out, optional);
  if (fs.existsSync(src) && !fs.existsSync(dst)) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
  }
}

const read = (p) => fs.readFileSync(path.join(out, p), "utf8");
const write = (p, s) => {
  const file = path.join(out, p);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, s);
};

const ctx = vm.createContext({ window: {}, URL });
for (const p of ["assets/deployment.js", "data.js"]) vm.runInContext(read(p), ctx);
const { base } = resolveSiteBase(ctx.EnduroDeployment.site);
const data = ctx.window.ENDURO_DATA;

const readFeed = (name) => {
  const file = path.join(out, "assets", `${name}.json`);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, "utf8")).items; } catch { return null; }
};

require("../assets/market.js");
const catalogJsSource = read("assets/shop-catalog.js");
// После обновления фидов исходный JSON может отставать от JS в каталоге публикации.
const parsedCatalog = globalThis.EnduroMarket.parseCatalog(catalogJsSource);
write("assets/shop-catalog.json", JSON.stringify(parsedCatalog) + "\n");
const { products, monitor } = parsedCatalog;

const races = readFeed("live-races");
const newsFeed = readFeed("live-news");
const liveRentals = readFeed("live-rentals") || [];
const liveRentalsById = new Map(liveRentals.map((item) => [item.id, item]));

// Объединяем все события из data.js + гонки из live-races.json без дублей ID.
const mergedEvents = [];
const seenEventIds = new Set();
for (const ev of [...(Array.isArray(races) ? races : []), ...(Array.isArray(data.events) ? data.events : [])]) {
  if (!ev?.id || seenEventIds.has(ev.id)) continue;
  seenEventIds.add(ev.id);
  mergedEvents.push(ev);
}

const groups = {
  rentals: ["Прокаты", data.rentals || []],
  events: ["Прохваты и турниры", mergedEvents],
  news: ["Новости", newsFeed?.length ? newsFeed : (data.news || [])],
  shops: ["Магазины", products || []],
};

const urls = new Set([base]);
const rawIndex = read("index.html");
const faviconTag = (rawIndex.match(/<link\s+rel="icon"[^>]*>/) || [])[0] || "";
const themeColorTag = (rawIndex.match(/<meta\s+name="theme-color"[^>]*>/) || [])[0] || '<meta name="theme-color" content="#0d1016">';
const referrerTag = '<meta name="referrer" content="strict-origin-when-cross-origin">';

// Объединяем CSS-модули в строгом порядке каскада и хэшируем бандл.
const cssParts = [];
let cssSlot = false;
const withCss = rawIndex.replace(/<link rel="stylesheet" href="\.\/(assets\/styles\/[\w-]+\.css)(?:\?[^"]*)?">/g, (_, file) => {
  cssParts.push(read(file).replace(/\r\n/g, "\n"));
  if (!cssSlot) { cssSlot = true; return "<!--EP_CSS_BUNDLE-->"; }
  return "";
});
let styled = withCss;
let cssHash = "";
if (cssParts.length) {
  if (cssParts.length !== CSS_MODULES.length) {
    throw Error(`Не все CSS-модули попали в бандл: ${cssParts.length} != ${CSS_MODULES.length}`);
  }
  const combinedCss = rebaseModuleCssForRoot(cssParts.join(""));
  cssHash = crypto.createHash("sha256").update(combinedCss, "utf8").digest("hex").slice(0, 16);
  write("styles.css", combinedCss);
  styled = withCss.replace("<!--EP_CSS_BUNDLE-->", `<link rel="stylesheet" href="./styles.css?v=${cssHash}">`);
  fs.rmSync(path.join(out, "assets", "styles"), { recursive: true, force: true });
}
const pageStylesHref = base + "styles.css" + (cssHash ? "?v=" + cssHash : "");

const link = (p, t) => `<a href="${e(base + p)}">${e(t)}</a>`;
const menu = Object.entries(groups).map(([k, [title]]) => link(k + "/", title)).join(" · ");
const includeInfo = process.env.EP_DOCS_PREVIEW !== "0";
let info = "";
let infoPages = null;
if (includeInfo) {
  const infoPath = fs.existsSync("docs/site-info.json")
    ? "docs/site-info.json"
    : path.join(repoRoot, "docs/site-info.json");
  infoPages = JSON.parse(fs.readFileSync(infoPath, "utf8").replace(/^\uFEFF/, ""));
  info = '<nav aria-label="Информация">'
    + Object.entries(infoPages).map(([k, [name]]) => link("info/" + k + "/", name)).join(" · ")
    + "</nav>";
}

function writeSeoPage({ slug, title, desc, body, image = null, ogType = "website", jsonLd = null, noindex = false }) {
  if (!noindex) urls.add(base + slug);
  const head = buildSeoHead({
    base, slug, title, desc, image, ogType, jsonLd,
    pageStylesHref, faviconTag, themeColorTag, referrerTag, noindex,
  });
  const footer = `<footer class="site-footer"><strong>ENDURO.PULSE</strong><span>Москва, МО и Россия · Эндуро и турэндуро</span><nav aria-label="Каталог страниц">${menu}</nav>${info}</footer>`;
  const html = `${head}<body><main class="container public-page"><a class="brand" href="${e(base)}">ENDURO.PULSE</a><h1>${e(title)}</h1><p>${e(desc)}</p>${body}</main>${footer}</body></html>`;
  write(noindex ? "404.html" : slug + "index.html", html);
}

const seoCounts = { rentals: 0, events: 0, shops: 0, news: 0, info: 0 };
const renderers = {
  rentals: (item) => renderRentalSeo(item, liveRentalsById.get(item.id), { base, out }),
  events: (item) => renderEventSeo(item, { base, out }),
  shops: (item) => renderShopSeo(item, { base, out }),
  news: (item) => renderNewsSeo(item, { base, out }),
};

for (const [kind, [section, items]] of Object.entries(groups)) {
  const listing = [];
  const seen = new Set();
  for (const item of items) {
    if (!item?.id || !/^[a-zA-Z0-9_-]{1,140}$/.test(item.id) || seen.has(item.id)) continue;
    const name = item.name || item.title;
    if (!name) continue;
    seen.add(item.id);
    const rendered = renderers[kind](item);
    writeSeoPage(rendered);
    seoCounts[kind] += 1;
    listing.push(`<li>${link(rendered.slug, rendered.title)}</li>`);
  }
  writeSeoPage({
    slug: kind + "/",
    title: section,
    desc: `Карточки раздела «${section}» ENDURO.PULSE (${listing.length})`,
    body: `<nav>${menu}</nav><ul>${listing.join("")}</ul>`,
  });
}

writeSeoPage({
  slug: "",
  title: "Страница не найдена",
  desc: "Проверь адрес или выбери раздел сайта.",
  body: `<nav>${menu}</nav>`,
  noindex: true,
});

if (infoPages) {
  for (const [key, [name, summary, ...rest]] of Object.entries(infoPages)) {
    writeSeoPage({
      slug: "info/" + key + "/",
      title: name,
      desc: summary,
      body: rest.map((t) => `<p>${e(t)}</p>`).join(""),
    });
    seoCounts.info += 1;
  }
}

// Сводка каталога для мгновенного отображения витрины на главной SPA.
const summary = { models: products.length, groups: globalThis.EnduroMarket.shopSummary(products) };
if (Number.isFinite(Date.parse(monitor?.checkedAt))) {
  summary.monitor = { checkedAt: new Date(monitor.checkedAt).toISOString() };
  for (const key of ["total", "prices", "stocks", "skipped"]) {
    if (key === "skipped" && monitor[key] == null) continue;
    if (!Number.isSafeInteger(monitor[key]) || monitor[key] < 0) throw Error("Некорректная сводка каталога");
    summary.monitor[key] = monitor[key];
  }
}
const version = crypto.createHash("sha256").update(catalogJsSource).digest("hex").slice(0, 16);
const summaryTag = `<script id="shopSummary" type="application/json">${JSON.stringify(summary)}</script>`;
const market = read("assets/market.js");
if (/<\/script/i.test(market)) throw Error("Проверь встраивание модуля каталога");

require("../assets/rental-view.js");
function rentalIntro(items) {
  const first = items[0];
  if (!first?.photo || !/^\.\/assets\/rentals\/r\d+\.\w+$/.test(first.photo)) return "";
  const uiIcon = (name) => `<svg class="ui-icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const { renderRentalHeader, renderRentalAvatarHtml } = globalThis.EnduroRentalView({ esc: e, uiIcon });
  const caption = "Загружаем тарифы. Можно искать по названию, адресу или модели мотоцикла. Свободные места уточните у клуба.";
  const header = renderRentalHeader(items.length, caption, "", "list", false, 0, true);
  return '<template id="initialRentals"><div data-rental-intro>' + header
    + '<div class="rentals-toolbar" id="rentalFilters"><span>Загружаем фильтры…</span></div>'
    + '<div id="rentalResults" class="rentals-split" aria-busy="true"><div class="rentals-list">'
    + '<article class="rental-card">' + renderRentalAvatarHtml(first, false)
    + '<div class="rental-info"><div class="rental-title"><h2>' + e(first.name) + '</h2></div>'
    + '<div class="rental-loc">' + uiIcon("pin") + " " + e([first.district, first.address].filter(Boolean).join(" · ")) + '</div>'
    + '<a href="#/rentals/' + encodeURIComponent(first.id) + '">Подробнее</a></div></article></div></div></div></template>'
    + '<script>if(/^#\\/rentals\\/?(?:\\?|$)/.test(location.hash))document.getElementById("viewRoot").replaceChildren(document.getElementById("initialRentals").content.cloneNode(true))</script>';
}

// Склеиваем JS-модули riders, admin и app с сохранением порядка загрузки.
const riderParts = [];
const riderFiles = [];
const withRiders = styled.replace(/<script defer src="\.\/(assets\/riders-[\w-]+\.js)(?:\?[^"]*)?"><\/script>/g, (_, file) => {
  riderFiles.push(file);
  riderParts.push(read(file));
  return "";
});
let ridersStyled = withRiders;
let ridersHash = "";
if (riderParts.length) {
  const ridersBundle = [...riderParts, read("assets/riders.js")].join("\n;\n");
  ridersHash = crypto.createHash("sha256").update(ridersBundle).digest("hex").slice(0, 16);
  write("assets/riders.js", ridersBundle);
  ridersStyled = withRiders.replace(/src="\.\/assets\/riders\.js(?:\?[^"]*)?"/, `src="./assets/riders.js?v=${ridersHash}"`);
  for (const file of riderFiles) fs.rmSync(path.join(out, file), { force: true });
}

const adminParts = [];
const withAdmin = ridersStyled.replace(/<script defer src="\.\/(assets\/admin\/[\w-]+\.js|assets\/admin-store\.js)(?:\?[^"]*)?"><\/script>/g, (_, file) => {
  adminParts.push(read(file));
  return "";
});
let adminStyled = withAdmin;
let adminHash = "";
if (adminParts.length) {
  const adminBundle = [...adminParts, read("assets/editor.js")].join("\n;\n");
  adminHash = crypto.createHash("sha256").update(adminBundle).digest("hex").slice(0, 16);
  write("assets/editor.js", adminBundle);
  adminStyled = withAdmin.replace(/src="\.\/assets\/editor\.js(?:\?[^"]*)?"/, `src="./assets/editor.js?v=${adminHash}"`);
  fs.rmSync(path.join(out, "assets", "admin"), { recursive: true, force: true });
  fs.rmSync(path.join(out, "assets", "admin-store.js"), { force: true });
}

const scripts = [];
const template = adminStyled.replace(/<script defer src="\.\/(assets\/app\/[\w-]+\.js)(?:\?[^"]*)?"><\/script>/g, (_, file) => {
  scripts.push(read(file));
  return "";
});
let entry = template;
let appHash = "";
if (scripts.length) {
  const bundle = [...scripts, read("app.js")].join("\n;\n");
  appHash = crypto.createHash("sha256").update(bundle).digest("hex").slice(0, 16);
  write("app.js", bundle);
  entry = template.replace(/src="\.\/app\.js(?:\?[^"]*)?"/, `src="./app.js?v=${appHash}"`);
  fs.rmSync(path.join(out, "assets", "app"), { recursive: true, force: true });
}

const homeOgImage = base + "assets/profile/banner-forest.webp";
const homeDesc = "Прокаты, экипировка и события эндуро";
const homeMeta = `<link rel="canonical" href="${e(base)}"><meta property="og:site_name" content="ENDURO.PULSE"><meta property="og:locale" content="ru_RU"><meta property="og:url" content="${e(base)}"><meta property="og:type" content="website"><meta property="og:title" content="ENDURO.PULSE"><meta property="og:description" content="${e(homeDesc)}"><meta property="og:image" content="${e(homeOgImage)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="ENDURO.PULSE"><meta name="twitter:description" content="${e(homeDesc)}"><meta name="twitter:image" content="${e(homeOgImage)}">`;
const home = entry
  .replace(/<script defer src="\.\/assets\/market\.js(?:\?[^"]*)?"><\/script>/, "")
  .replace("</main>", () => `</main><script>${market}</script>${rentalIntro(data.rentals || [])}`)
  .replace(/data-catalog="[^"]+"/, `data-catalog="./assets/shop-catalog.js?v=${version}"`)
  .replace("</head>", `${summaryTag}${homeMeta}</head>`)
  .replace(/<nav class="footer-info-nav" aria-label="Информация">[\s\S]*?<\/nav>\s*/, "")
  .replace("</footer>", `<nav aria-label="Каталог страниц">${menu}</nav>${info}</footer>`);
write("index.html", home);
fs.rmSync(path.join(out, "assets", "market.js"), { force: true });

// Подставляем хэш текущей сборки в public/sw.js для авто-сброса кэша при деплое.
const swOutPath = path.join(out, "sw.js");
if (fs.existsSync(swOutPath)) {
  const buildHash = crypto.createHash("sha256")
    .update(home, "utf8")
    .update("\0")
    .update(cssHash || read("styles.css"), "utf8")
    .update("\0")
    .update(appHash || read("app.js"), "utf8")
    .update("\0")
    .update(ridersHash, "utf8")
    .update("\0")
    .update(adminHash, "utf8")
    .update("\0")
    .update(read("data.js"), "utf8")
    .digest("hex")
    .slice(0, 12);
  const rawSw = read("sw.js");
  const swVersionRe = /\bconst\s+CACHE_VERSION\s*=\s*["'][^"']+["'];/;
  if (!swVersionRe.test(rawSw)) {
    throw Error("Не найден CACHE_VERSION в sw.js для подстановки хэша сборки");
  }
  write("sw.js", rawSw.replace(swVersionRe, `const CACHE_VERSION = "v-${buildHash}";`));
}

write("robots.txt", `User-agent: *\nAllow: /\nSitemap: ${base}sitemap.xml\n`);
write(
  "sitemap.xml",
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + [...urls].map((u) => `<url><loc>${e(u)}</loc></url>`).join("\n")
    + "\n</urlset>\n",
);
console.log(
  `Карта сайта ${urls.size} адресов (rentals=${seoCounts.rentals}, events=${seoCounts.events}, shops=${seoCounts.shops}, news=${seoCounts.news}, info=${seoCounts.info})`,
);
