"use strict";
globalThis.EnduroModules.catalog = function createCatalog({
    DATA, loadAsset, fetchShopCatalogJson, state, globalSearchInput, globalSearchDropdown, showToast, syncFromHash,
    renderLkPanel, renderGlobalSearchDropdown, renderActiveView, club
  }) {
  let verifiedCatalog=null,shopCatalogProducts=[];
  let catalogLoading=null,catalogFailed=false;
  const SHOP_PAGE_SIZE=24;
  function installCatalog(catalog){
    if(!Array.isArray(catalog?.products)||!catalog.products.length)throw Error("Пустой каталог");
    const ids=new Set(catalog.products.map(p=>p.id));
    const archived=DATA.products.filter(p=>!ids.has(p.id)).map(p=>({
      ...p,archived:true,reviews:Array.isArray(p.reviews)?p.reviews:[],variants:(p.variants||[]).map(v=>({...v,offers:[]}))
    }));
    const brands=new Map();
    for(const p of catalog.products){
      if(!Array.isArray(p.variants))p.variants=[];
      if(!Array.isArray(p.reviews))p.reviews=[];
      if(!p.brand)continue;
      const key=p.brand.trim().toLowerCase();
      if(!brands.has(key))brands.set(key,p.brand.trim());
      p.brand=brands.get(key);
    }
    shopCatalogProducts=catalog.products;
    DATA.products=shopCatalogProducts.concat(archived);
    verifiedCatalog=catalog;
  }
  if (window.ENDURO_SHOP_CATALOG?.products?.length) {
    installCatalog(window.ENDURO_SHOP_CATALOG);
    state.shopsFilter.productId = DATA.products[0].id;
  }

  function buildFetchOpts(timeout = 15000) {
    const opts = { mode: "same-origin" };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      opts.signal = AbortSignal.timeout(timeout);
    }
    return opts;
  }

  function parseShopText(rawText) {
    const trimmed = String(rawText || "").trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed?.products) && parsed.products.length) return parsed;
      } catch {}
    }
    return window.EnduroMarket.parseCatalog(rawText);
  }

  async function tryFetchCatalogJson(jsonUrl) {
    if (!jsonUrl) return null;
    if (typeof fetchShopCatalogJson === "function") {
      return fetchShopCatalogJson(jsonUrl, 15000);
    }
    if (typeof fetch !== "function") return null;
    try {
      const response = await fetch(jsonUrl, buildFetchOpts(15000));
      if (!response?.ok) return null;
      const data = await response.json();
      return Array.isArray(data?.products) && data.products.length ? data : null;
    } catch {
      return null;
    }
  }

  async function loadCatalogViaScript(src) {
    await loadAsset(src);
    return window.ENDURO_SHOP_CATALOG;
  }

  async function readShopCatalog() {
    const ds = document.documentElement.dataset || {};
    const src = ds.catalog || "./assets/shop-catalog.js";
    if (location.protocol === "file:") {
      return loadCatalogViaScript(src);
    }

    const hasEarly = Object.prototype.hasOwnProperty.call(window, "EnduroInitialCatalog") && window.EnduroInitialCatalog !== undefined;
    const early = window.EnduroInitialCatalog;
    delete window.EnduroInitialCatalog;

    if (hasEarly) {
      let response = null;
      if (early) {
        try { response = await early; } catch { response = null; }
      }
      if (response) {
        if (!response.ok) throw Error("Каталог недоступен");
        const catalog = parseShopText(await response.text());
        window.ENDURO_SHOP_CATALOG = catalog;
        return catalog;
      }
      const fallbackRes = await fetch(src, buildFetchOpts(15000));
      if (!fallbackRes?.ok) {
        if (/\.js(?:[?#]|$)/i.test(src)) return loadCatalogViaScript(src);
        throw Error("Каталог недоступен");
      }
      const catalog = parseShopText(await fallbackRes.text());
      window.ENDURO_SHOP_CATALOG = catalog;
      return catalog;
    }

    const jsonSrc = ds.catalogJson || (/\.js(?:[?#]|$)/i.test(src) ? src.replace(/\.js(?=[?#]|$)/i, ".json") : "./assets/shop-catalog.json");
    const fastCatalog = await tryFetchCatalogJson(jsonSrc);
    if (fastCatalog) {
      window.ENDURO_SHOP_CATALOG = fastCatalog;
      return fastCatalog;
    }

    try {
      const response = await fetch(src, buildFetchOpts(15000));
      if (response?.ok) {
        const catalog = parseShopText(await response.text());
        window.ENDURO_SHOP_CATALOG = catalog;
        return catalog;
      }
    } catch {}

    if (/\.js(?:[?#]|$)/i.test(src)) {
      const fromScript = await loadCatalogViaScript(src);
      if (Array.isArray(fromScript?.products) && fromScript.products.length) return fromScript;
    }
    throw Error("Каталог недоступен");
  }
  function ensureCatalog(){
    if(verifiedCatalog||catalogLoading||catalogFailed)return;
    const parts=loadAsset(document.documentElement.dataset.parts).catch(()=>null);
    catalogLoading=Promise.all([parts,readShopCatalog()])
      .then(([,catalog])=>{
        installCatalog(catalog);
        window.ENDURO_SHOP_CATALOG=catalog;
      })
      .catch(()=>{catalogFailed=true;window.EnduroDiagnostics?.catalogError?.();})
      .then(()=>{
        catalogLoading=null;
        if(!catalogFailed){club.merge();club.evaluate();}
        if(state.activeTab==="shops"&&!catalogFailed&&location.hash.startsWith("#/shops/item/"))syncFromHash();
        else if(["home","shops","profile","search"].includes(state.activeTab))renderActiveView();
        if(state.lkOpen)renderLkPanel();
        if(globalSearchDropdown&&!globalSearchDropdown.classList.contains("hidden")&&globalSearchInput)renderGlobalSearchDropdown(globalSearchInput.value);
        if(catalogFailed&&state.activeTab!=="shops")showToast("Каталог пока недоступен. Остальные разделы работают.");
      });
  }

  return {
    get verifiedCatalog() { return verifiedCatalog; },
    get shopCatalogProducts() { return shopCatalogProducts; },
    get catalogLoading() { return catalogLoading; }, get catalogFailed() { return catalogFailed; },
    set catalogFailed(value) { catalogFailed = value; }, SHOP_PAGE_SIZE, ensureCatalog
  };
};
