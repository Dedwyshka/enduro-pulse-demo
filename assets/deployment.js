// Публичные параметры одной сборки. Секреты и служебные ключи сюда не помещать.
(() => {
  function deployment(site,api){
    const base=new URL(site),worker=new URL(api);
    for(const url of [base,worker]){
      if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash)throw Error("Некорректный адрес проекта");
    }
    if(worker.pathname!=="/")throw Error("Для API укажи только origin");
    const path=base.pathname.replace(/\/+$/,"")+"/";
    return Object.freeze({site:base.origin+path.slice(0,-1),siteOrigin:base.origin,path,api:worker.origin,
      matches(href){
        const url=new URL(href);
        return url.origin===base.origin && (url.pathname===path.slice(0,-1)||url.pathname.startsWith(path));
      }});
  }
  globalThis.EnduroDeployment=deployment("https://dedwyshka.github.io/enduro-pulse-demo","https://enduro-pulse-admin.enduro-pulse-ops-95eb.workers.dev");
  if(typeof module!=="undefined")module.exports=deployment;
})();
