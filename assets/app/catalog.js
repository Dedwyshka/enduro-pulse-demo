"use strict";
globalThis.EnduroModules.catalog = function createCatalog({
    DATA, loadAsset, state, globalSearchInput, globalSearchDropdown, showToast, syncFromHash,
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

  async function readShopCatalog() {
    const src=document.documentElement.dataset.catalog;
    if (location.protocol==="file:") {
      await loadAsset(src);
      return window.ENDURO_SHOP_CATALOG;
    }
    const early=window.EnduroInitialCatalog;
    delete window.EnduroInitialCatalog;
    let response=null;
    if (early) {
      try { response=await early; } catch { response=null; }
    }
    if (!response) {
      const opts={mode:"same-origin"};
      if (typeof AbortSignal!=="undefined"&&typeof AbortSignal.timeout==="function") {
        opts.signal=AbortSignal.timeout(15000);
      }
      response=await fetch(src,opts);
    }
    if (!response?.ok) throw Error("Каталог недоступен");
    return window.EnduroMarket.parseCatalog(await response.text());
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
