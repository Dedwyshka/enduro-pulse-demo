// Единые правила для витрины и оповещений о цене и наличии.
globalThis.EnduroMarket=(()=>{
  // Снимок хранится в старом JS-формате также для автономной версии.
  // В браузере по HTTP читаем данные как JSON без компиляции кода продавцов.
  function parseCatalog(source) {
    const json=source.trim().replace(/^window\.ENDURO_SHOP_CATALOG\s*=\s*/,"").replace(/;$/,"");
    const catalog=JSON.parse(json);
    if (!Array.isArray(catalog?.products) || !catalog.products.length) throw Error("Пустой каталог");
    return catalog;
  }

  function shopHttpsUrl(value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password) return url.href;
    } catch { /* Missing or invalid source. */ }
    return "";
  }

  function isGroupedShopVariant(variant) {
    if (!variant) return false;
    const label = String(variant.label || "").trim();
    if (/^размеры(?:\s|:|$)/i.test(label)) return true;
    const parts = label.split(/,\s+|;\s*/);
    const size = /^(?:\d{1,2}(?:[.,]\d+)?|(?:[2-9]?X{0,3}[SL]|M|Y[SLM]|YXL)(?:[/–-](?:[2-9]?X{0,3}[SL]|M))?)$/i;
    return parts.length > 1 && parts.every((part) => size.test(part.trim()));
  }

  const SHOP_CONFIRM_MAX_AGE = 12 * 60 * 60 * 1000;
  function shopFieldAttempt(offer, field) {
    return Date.parse(offer[field + "AttemptedAt"] || offer.lastAttemptedAt);
  }

  function shopFieldIsConfirmed(offer, field, now) {
    if (missingPage(offer)) return false;
    const checked = Date.parse(offer[field + "CheckedAt"]);
    const attempted = shopFieldAttempt(offer, field);
    const age = now - checked;
    return age >= 0 && age <= SHOP_CONFIRM_MAX_AGE && !(attempted > checked);
  }

  function missingPage(offer) {
    return offer.pageError===404 || offer.pageError===410;
  }

  function offerStatus(offer, grouped, now) {
      const price = Number.isFinite(offer.price) && offer.price > 0 ? offer.price : null;
      const priceConfirmed = !grouped && price !== null && shopFieldIsConfirmed(offer, "price", now);
      const stock = !grouped && typeof offer.inStock === "boolean" &&
        shopFieldIsConfirmed(offer, "stock", now) ? offer.inStock : null;
      return {price,priceConfirmed,stock};
  }

  function shopVariantAvailability(variant, now = Date.now()) {
    const grouped = isGroupedShopVariant(variant);
    const offers = (variant?.offers || []).map(offer => ({
      offer, ...offerStatus(offer, grouped, now), url: shopHttpsUrl(offer.url), pageMissing: missingPage(offer)
    }));
    const comparable = offers.filter((o) => o.stock === true && o.priceConfirmed).sort((a, b) => a.price - b.price);
    const firstLink = (items) => items.find((o) => o.url && !o.pageMissing) || items[0] || null;
    const selected = firstLink(comparable) || firstLink(offers.filter((o) => o.stock === true))
      || firstLink(offers.filter((o) => o.stock === null && o.priceConfirmed))
      || firstLink(offers.filter((o) => o.stock === null)) || firstLink(offers);
    return {
      offers, grouped, selected,
      stock: offers.some((o) => o.stock === true) ? true : offers.length && offers.every((o) => o.stock === false) ? false : null,
      comparableStores: new Set(comparable.map((o) => String(o.offer.store || "").trim().toLowerCase()).filter(Boolean)).size,
      lowest: comparable[0]?.price ?? null
    };
  }

  function shopSellerLinkLabel(product, variant, url, canBuy) {
    if (!canBuy) return "Проверить у продавца";
    const shared = url && (product.variants || []).some((other) => other.label !== variant?.label &&
      (other.offers || []).some((offer) => shopHttpsUrl(offer.url) === url));
    return shared ? "В магазин · выбрать размер" : "В магазин";
  }

  function coverageText(total,prices,stocks,both) {
    return "За 12 часов из "+total+" предложений подтверждены цены у "+prices+", наличие у "+stocks+", оба параметра у "+both;
  }

  // Сводка для HTML содержит только время двух проверок и число совпадений.
  // Исключаем неоднозначные поля до группировки, сохраняя все предложения.
  function shopSummary(products) {
    const groups=new Map();
    for (const product of products || []) for (const variant of product.variants || []) {
      const grouped=isGroupedShopVariant(variant);
      for (const offer of variant.offers||[]) {
        const p=Date.parse(offer.priceCheckedAt),s=Date.parse(offer.stockCheckedAt);
        const price=offerStatus(offer,grouped,p).priceConfirmed ? p : null;
        const stock=offerStatus(offer,grouped,s).stock!==null ? s : null;
        const key=price+"/"+stock;
        if(!groups.has(key))groups.set(key,[price,stock,0]);
        groups.get(key)[2]++;
      }
    }
    return [...groups.values()];
  }

  function summaryCaption(groups,now=Date.now()) {
    let total=0,prices=0,stocks=0,both=0;
    const valid=at=>Number.isFinite(at)&&at<=now&&now-at<=SHOP_CONFIRM_MAX_AGE;
    for(const [p,s,n] of groups){
      total+=n;
      if(valid(p))prices+=n;
      if(valid(s))stocks+=n;
      if(valid(p)&&valid(s))both+=n;
    }
    return coverageText(total,prices,stocks,both);
  }

  function shopCounts(shopCatalogProducts,now){
    let total=0,prices=0,stocks=0,both=0;
    for(const product of shopCatalogProducts || [])for(const variant of product.variants || []){
      const grouped=isGroupedShopVariant(variant);
      for(const offer of variant.offers||[]){
        const {priceConfirmed,stock}=offerStatus(offer,grouped,now);
        total++;
        if(priceConfirmed)prices++;
        if(stock!==null)stocks++;
        if(priceConfirmed&&stock!==null)both++;
      }
    }
    return {total,prices,stocks,both};
  }

  function shopCoverage(products,now=Date.now()) {
    const {total,prices,stocks,both}=shopCounts(products,now);
    return coverageText(total,prices,stocks,both);
  }

  function shopHealth(catalog,now=Date.now()) {
    const counts=shopCounts(catalog.products,now);
    const target=Math.ceil(counts.total*95/100);
    const skipped=catalog.monitor?.skipped;
    const status=!counts.total?"failed":!counts.prices&&!counts.stocks?"stale":
      counts.both<target?"partial":"ok";
    return {...counts,status,target,gap:Math.max(0,target-counts.both),windowHours:SHOP_CONFIRM_MAX_AGE/3600000,
      skipped:Number.isSafeInteger(skipped)&&skipped>=0?skipped:null};
  }

  // A variant label is the seller's recorded size and color together. Never
  // split combined-size offers into individual, supposedly verified sizes.
  function shopStockLabel(stock,offers=[]) {
    if(stock===true)return "В наличии";
    if(stock===false)return offers.some(({offer})=>offer.backorder===true)
      ? "Нет в наличии · под заказ" : "Нет в наличии";
    return offers.some(({offer})=>Number.isFinite(Date.parse(offer.stockCheckedAt)))?"Данные устарели":"Нет данных";

  }

  function summarizeShopProduct(product, label, now = Date.now()) {
    const variants = (product?.variants || []).filter((variant) => !label || variant.label === label);
    const choices = variants.map((variant) => ({variant, ...shopVariantAvailability(variant, now)}));
    const priced = choices.filter((v) => v.lowest !== null).sort((a, b) => a.lowest - b.lowest)[0];
    const offers = choices.flatMap((v) => v.offers);
    return {
      price: priced?.lowest ?? null, offers,
      stock: offers.some((o) => o.stock === true) ? true : offers.length && offers.every((o) => o.stock === false) ? false : null,
      variant: priced?.variant ?? choices.find((v) => v.stock === true)?.variant
        ?? choices.find((v) => v.stock === null && v.offers.length && !v.grouped)?.variant ?? variants[0]
    };
  }

  function catalogCaption(catalog,now=Date.now()) {
    return withMonitor(shopCoverage(catalog.products,now),catalog.monitor);
  }
  function withMonitor(coverage,m) {
    if (!m || !Number.isFinite(Date.parse(m.checkedAt))) return coverage;
    const time=new Intl.DateTimeFormat("ru-RU", {
      dateStyle:"short", timeStyle:"short", timeZone:"Europe/Moscow"
    }).format(new Date(m.checkedAt));
    return coverage+". Последняя попытка "+time+" МСК · Из "+m.total+
      " проверенных предложений цены подтверждены у "+m.prices+", наличие у "+m.stocks+
      (Number.isSafeInteger(m.skipped)&&m.skipped>0?". Пропущено "+m.skipped+" из "+(m.total+m.skipped)+" в очереди":"");
  }

  return Object.freeze({parseCatalog, shopHealth, withMonitor, catalogCaption, shopCoverage, shopSummary, summaryCaption, shopStockLabel, summarizeShopProduct, isGroupedShopVariant, shopFieldAttempt, shopFieldIsConfirmed, shopVariantAvailability, shopHttpsUrl, shopSellerLinkLabel});
})();

// До загрузки полного каталога можно узнать свежесть и ввести поисковый запрос.
if (typeof document!=="undefined" && typeof location!=="undefined" && /^#\/shops(?:\/item\/[^/?]+)?\/?(?:\?|$)/.test(location.hash)) {
  const root=document.querySelector("#viewRoot"),summary=document.querySelector("#shopSummary");
  if (root && summary) {
    let info=null;
    try { info=JSON.parse(summary.textContent); } catch { info=null; }
    if (info) {
    root.innerHTML='<div class="section-head" data-shop-intro><div><h1>Мотомагазины</h1><p class="section-sub"></p></div>'+
      '<span class="shop-loading-count"></span></div>'+
      '<div class="club-panel shop-loading-state" role="status">Загружаем каталог…</div>'+
      '<div class="shop-catalog-layout"><span class="shop-loading-filters">Категории и фильтры</span>'+
      '<div class="shop-catalog-toolbar">'+
      '<form class="shop-catalog-search" role="search" aria-label="Поиск товаров" data-early-search>'+
      '<input name="query" type="search" aria-label="Поиск по каталогу" placeholder="Поиск по каталогу">'+
      '<button class="btn btn-sm" type="submit">Найти</button></form></div></div>';
    root.querySelector(".section-sub").textContent=globalThis.EnduroMarket.withMonitor(globalThis.EnduroMarket.summaryCaption(info.groups),info.monitor);
    root.querySelector(".shop-loading-count").textContent="Моделей в каталоге · "+info.models;
    if (location.hash.startsWith("#/shops/item/")) {
      root.querySelector(".shop-catalog-layout").remove();
      root.querySelector("[role=status]").textContent="Загружаем карточку товара…";
    } else {
      const form=root.querySelector("[data-early-search]");
      form.onsubmit=event=>{
        event.preventDefault();
        form.dataset.submitted="true";
        root.querySelector("[role=status]").textContent="Запрос принят. Загружаем товары…";
      };
    }
    }
  }
}
