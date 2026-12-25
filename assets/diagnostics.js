// Счётчики живут во вкладке; сетевая отправка выключена по умолчанию и включается только явным HTTPS-endpoint.
(()=>{
  const counts=Object.create(null),feeds=Object.create(null),recentErrors=[];
  const allow=new Set(["ui_error","api_error","feed_error","search_empty","seller_open","ride_find","ride_save"]);
  const sentSignatures=new Map();
  let sentTotal=0;
  function resolveEndpoint(){
    const cfg=window.EnduroTelemetryConfig;
    if(cfg&&cfg.enabled===false)return "";
    let raw=typeof cfg==="string"?cfg:cfg?.endpoint;
    if(!raw&&typeof document?.querySelector==="function"){
      raw=document.querySelector('meta[name="enduro-telemetry"]')?.content||"";
    }
    raw=String(raw||"").trim();
    if(!raw||typeof URL!=="function")return "";
    try{
      const url=new URL(raw);
      return url.protocol==="https:"&&!url.username&&!url.password?url.href:"";
    }catch{return "";}
  }
  function sanitizeDetail(detail){
    if(!detail||typeof detail!=="object")return {};
    const out={};
    if(detail.message)out.message=String(detail.message).slice(0,240);
    if(detail.source)out.source=String(detail.source).split(/[?#]/)[0].slice(0,200);
    if(Number.isFinite(detail.line))out.line=detail.line;
    if(Number.isFinite(detail.col))out.col=detail.col;
    if(detail.action)out.action=String(detail.action).slice(0,64);
    if(Number.isFinite(detail.status))out.status=detail.status;
    return out;
  }
  function reportError(kind,detail){
    const now=Date.now();
    const clean=sanitizeDetail(detail);
    recentErrors.push({kind,ts:now,...clean});
    if(recentErrors.length>20)recentErrors.shift();
    const endpoint=resolveEndpoint();
    if(!endpoint||sentTotal>=10)return;
    const sig=kind+":"+(clean.message||clean.action||"");
    if((sentSignatures.get(sig)||0)>now-5000)return;
    sentSignatures.set(sig,now);
    sentTotal+=1;
    const route=typeof location==="object"&&location?.hash?String(location.hash).split("?")[0].slice(0,80):"";
    const body=JSON.stringify({kind,ts:now,route,detail:clean,counts:{...counts}});
    try{
      if(typeof navigator!=="undefined"&&typeof navigator.sendBeacon==="function"){
        const payload=typeof Blob==="function"?new Blob([body],{type:"application/json"}):body;
        if(navigator.sendBeacon(endpoint,payload))return;
      }
      if(typeof fetch==="function"){
        fetch(endpoint,{method:"POST",mode:"cors",credentials:"omit",keepalive:true,
          headers:{"Content-Type":"application/json"},body}).catch(()=>{});
      }
    }catch{}
  }
  function count(key,detail){
    if(!allow.has(key))return;
    counts[key]=(counts[key]||0)+1;
    if(key==="api_error")reportError("api_error",detail);
  }
  function describe(entry,now){
    const age=now-entry.time;
    const status=entry.failed?"failed":
      !Number.isFinite(age)||age<-300000||age>entry.limit?"stale":entry.partial?"partial":"ok";
    return {status,ageMinutes:Number.isFinite(age)?Math.max(0,Math.floor(age/60000)):null};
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
  function exportSnapshot(){
    const base=read();
    return {
      generatedAt:new Date(Date.now()).toISOString(),
      telemetryEnabled:Boolean(resolveEndpoint()),
      counts:base.counts,
      feeds:base.feeds,
      recentErrors:recentErrors.map(entry=>({...entry}))
    };
  }
  window.EnduroDiagnostics=Object.freeze({count,feed,catalogError,read,exportSnapshot});
  window.addEventListener("error",ev=>{
    count("ui_error");
    reportError("error",{message:ev?.message||ev?.error?.message||"Script error",source:ev?.filename,line:ev?.lineno,col:ev?.colno});
  });
  window.addEventListener("unhandledrejection",ev=>{
    count("ui_error");
    const reason=ev?.reason;
    reportError("unhandledrejection",{message:reason?.message||String(reason||"Unhandled rejection")});
  });
  document.addEventListener("click",event=>{if(event.target.closest?.(".shop-main-cta,.shop-offer-card a"))count("seller_open")},true);
  document.addEventListener("submit",event=>{if(event.target.matches(".ride-home-picker,.ep-ride form"))count("ride_find")},true);
})();
