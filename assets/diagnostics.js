// Счётчики живут только во вкладке, без текстов, идентификаторов и сетевой отправки.
(()=>{
  const counts=Object.create(null),feeds=Object.create(null);
  const allow=new Set(["ui_error","api_error","feed_error","search_empty","seller_open","ride_find","ride_save"]);
  function count(key){if(allow.has(key))counts[key]=(counts[key]||0)+1}
  function describe(entry,now){
    const age=now-entry.time;
    const status=entry.failed?"failed":
      !Number.isFinite(age)||age<0||age>entry.limit?"stale":entry.partial?"partial":"ok";
    return {status,ageMinutes:Number.isFinite(age)?Math.floor(age/60000):null};
  }
  function feed(url,payload){
    const id=String(url).split("?")[0].split("/").pop();
    if(!["live-news.json","live-races.json","live-rentals.json","locals-data.json"].includes(id))return;
    const time=Date.parse(payload?.lastSuccessAt||payload?.checkedAt);
    const limit=id==="live-news.json"?3600000:id==="live-races.json"?7200000:86400000;
    const rows=id==="locals-data.json"?payload?.directory:payload?.items;
    const failed=!payload||payload.collectionFailed||payload.collectionStatus==="failed"||!Array.isArray(rows);
    feeds[id]={time,limit,failed:Boolean(failed),partial:Boolean(payload?.partial||payload?.collectionStatus==="partial")};
    if(describe(feeds[id],Date.now()).status!=="ok")count("feed_error");
  }
  function catalogError(){
    count("feed_error");
    feeds["shop-catalog.js"]={status:"failed"};
  }
  function read(){
    const now=Date.now();
    const result={counts:{...counts},feeds:{}};
    for(const [id,entry] of Object.entries(feeds)){
      result.feeds[id]=id==="shop-catalog.js"?{...entry}:describe(entry,now);
    }
    // Срок давности истекает и в открытой вкладке. Считаем только при запросе сводки.
    if(window.ENDURO_SHOP_CATALOG && window.EnduroMarket){
      try{result.feeds["shop-catalog.js"]=window.EnduroMarket.shopHealth(window.ENDURO_SHOP_CATALOG);}
      catch{result.feeds["shop-catalog.js"]={status:"failed"};}
    }
    return result;
  }
  window.EnduroDiagnostics=Object.freeze({count,feed,catalogError,read});
  window.addEventListener("error",()=>count("ui_error"));
  window.addEventListener("unhandledrejection",()=>count("ui_error"));
  document.addEventListener("click",event=>{if(event.target.closest?.(".shop-main-cta,.shop-offer-card a"))count("seller_open")},true);
  document.addEventListener("submit",event=>{if(event.target.matches(".ride-home-picker,.ep-ride form"))count("ride_find")},true);
})();
