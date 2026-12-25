// Ручная проверка готовой статики или разрешённый GET только публичных файлов Pages.
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
require("../assets/deployment.js");
require("../assets/market.js");
const root=process.argv[2]||"output/public",ctx=vm.createContext({window:{addEventListener(){}},document:{addEventListener(){}},structuredClone});
vm.runInContext(fs.readFileSync("assets/diagnostics.js","utf8"),ctx);
const diagnostics=ctx.window.EnduroDiagnostics;
async function read(p){
 if(root!=="--live")return fs.readFileSync(path.join(root,p),"utf8");
 const res=await fetch(globalThis.EnduroDeployment.site+"/"+p,{signal:AbortSignal.timeout(12000),redirect:"error"});
 if(!res.ok)throw Error();
 return res.text();
}
(async()=>{
 const result={},errors={},checkedAt=new Date().toISOString();
 for(const p of ["index.html","app.js","styles.css","sitemap.xml","assets/shop-catalog.js","assets/live-news.json","assets/live-races.json","assets/live-rentals.json","assets/locals-data.json"]){
   try{
     const s=await read(p);
     if(!s.trim()||p==="index.html"&&!s.includes("viewRoot")||p==="sitemap.xml"&&!s.includes("<urlset")||/\.(js|css)$/.test(p)&&s.trim().startsWith("<"))throw Error("invalid content");
     if(p.endsWith(".json"))diagnostics.feed(p,JSON.parse(s));
     if(p==="assets/shop-catalog.js"){
       ctx.window.EnduroMarket=globalThis.EnduroMarket;
       ctx.window.ENDURO_SHOP_CATALOG=globalThis.EnduroMarket.parseCatalog(s);
     }
     result[p]="ok";
   }catch(err){
     result[p]="failed";
     errors[p]=err?.message||"failed";
     if(p==="assets/shop-catalog.js")diagnostics.catalogError();
     if(p.endsWith(".json"))diagnostics.feed(p,null);
     process.exitCode=1;
   }
 }
 const {feeds}=diagnostics.read();
 console.log(JSON.stringify({checkedAt,files:result,errors,feeds},null,2));
 if(Object.values(feeds).some(f=>f.status!=="ok"))process.exitCode=1;
})();
