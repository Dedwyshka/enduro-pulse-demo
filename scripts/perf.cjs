const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),pw=require('playwright'),z=require('node:zlib');
const label=process.argv[2]||"before",results=[];
const base=path.resolve(process.argv[3]||".");
const routes=(process.env.EP_PERF_ROUTES||"home,rentals,shops").split(",");
if(routes.some(r=>!["home","rentals","shops","product"].includes(r)))throw Error("Неизвестный раздел");
let product;
if(routes.includes("product")){
 require("../assets/market.js");
 const catalog=globalThis.EnduroMarket.parseCatalog(fs.readFileSync(path.join(base,"assets/shop-catalog.js"),"utf8"));
 product=catalog.products.find(item=>item.id && item.images?.length && item.variants?.some(v=>v.offers?.length));
 if(!product)throw Error("Нет товара с фото и предложением");
}
const server=http.createServer((req,res)=>{
 let file=decodeURIComponent(new URL(req.url,"http://localhost").pathname.slice(1))||"index.html";
 if(file.startsWith("api/")){res.setHeader("Content-Type","application/json");return res.end('{"entries":[],"ratings":[],"joins":[]}')}
 if(!/^(assets\/|index.html$|app.js$|styles.css$|data.js$)/.test(file)||file.includes("..")||file.includes("\\")){res.statusCode=404;return res.end()}
 const resolved=path.resolve(base,file);
 if(!resolved.startsWith(base+path.sep)||!fs.statSync(resolved,{throwIfNoEntry:false})?.isFile()){res.statusCode=404;return res.end()}
 let data=fs.readFileSync(resolved);
 if(file==="assets/deployment.js")data=Buffer.from(data+'\nglobalThis.EnduroDeployment={...EnduroDeployment,api:location.origin};');
 const type={js:"application/javascript",css:"text/css",html:"text/html",json:"application/json",jpg:"image/jpeg",png:"image/png",webp:"image/webp",avif:"image/avif",woff2:"font/woff2",svg:"image/svg+xml"}[file.split(".").pop()];
 res.setHeader("Content-Type",type||"application/octet-stream");
 if(/javascript|text|json/.test(type)){data=z.gzipSync(data);res.setHeader("Content-Encoding","gzip")}
 res.end(data)
});
(async()=>{
 if(!process.env.EP_LAB)throw Error("Задайте EP_LAB с установленным lighthouse");
 const debugPort=Number(process.env.EP_DEBUG_PORT)||19481;
 fs.mkdirSync("output",{recursive:true});
 const {default:lh}=await import(require("node:url").pathToFileURL(path.join(process.env.EP_LAB,"node_modules/lighthouse/core/index.js")));
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const browser=await pw.chromium.launch({args:["--remote-debugging-port="+debugPort,"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1","--proxy-server=http://127.0.0.1:9","--proxy-bypass-list=127.0.0.1"]});
 try{
 for(let i=1;i<=3;i++)for(const route of routes){
 const url="http://127.0.0.1:"+server.address().port+"/#/"+(route==="product"?"shops/item/"+encodeURIComponent(product.id):route);
 if(route==="product" && i===1){
  const page=await browser.newPage({viewport:{width:390,height:844}});
  try{
   await page.goto(url);
   await page.locator("#shopDetailPanel .shop-product-hero").waitFor();
   if((await page.locator(".shop-breadcrumb-current").innerText()).trim()!==product.name)throw Error("Открылась другая модель");
  }finally{await page.close()}
 }
 const {lhr:r}=await lh(url,{port:debugPort,onlyCategories:["performance","accessibility","seo"],logLevel:"error",maxWaitForLoad:20000});
 if(r.runtimeError)throw Error(r.runtimeError.message);
 if(r.finalDisplayedUrl!==url)throw Error("Маршрут изменился при замере "+url);

 const row={route,i,root:process.argv[3]||".",tbt:Math.round(r.audits["total-blocking-time"].numericValue),url:r.finalDisplayedUrl,...Object.fromEntries(Object.entries(r.categories).map(([k,v])=>[k,Math.round(v.score*100)])),lcp:Math.round(r.audits["largest-contentful-paint"].numericValue),cls:r.audits["cumulative-layout-shift"].numericValue,bytes:r.audits["total-byte-weight"].numericValue,failed:Object.values(r.audits).filter(a=>a.score===0).map(a=>a.id)};
 console.log(JSON.stringify(row));results.push(row);
 fs.writeFileSync("output/"+label+"-lh.json",JSON.stringify(results,null,2));
 if(i===1)fs.writeFileSync("output/"+label+"-"+route+".json",JSON.stringify(r))
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>server.close());
