// Мобильная загрузка без сети. Считаем замены раздела, кадры и узлы в браузере.
const {fixture,origin}=require("./visual.cjs");
const pw=require("playwright"), fs=require("node:fs"), assert=require("node:assert/strict");
async function run(){
 const browser=await pw.chromium.launch();
 const report=[];
 try{
 for(const route of ["shops","rentals","home"]){
  const {page,errors}=await fixture(browser,390,{root:process.argv[3]||".",api:async action=>{
   if(action==="load")await new Promise(r=>setTimeout(r,200));
   return {entries:[],ratings:[],joins:[]};
  }});
  await page.addInitScript(()=>{
   const frames=[],paints=[];
   const setter=Object.getOwnPropertyDescriptor(Element.prototype,"innerHTML");
   Object.defineProperty(Element.prototype,"innerHTML",{...setter,set(value){
    if(this.id!=="viewRoot"&&this.id!=="homeFeed")return setter.set.call(this,value);
    const start=performance.now();
    setter.set.call(this,value);
    frames.push({region:this.id,start:Math.round(start),duration:Math.round(performance.now()-start),
     chars:value.length,source:new Error().stack.split("\n").slice(2,5).map(x=>x.trim().split(" (")[0].replace(/^at /,"")).join(" / ")});
   }});
   new PerformanceObserver(e=>{for(const r of e.getEntries())paints.push([r.element?.tagName,r.element?.className,Math.round(r.startTime),r.size,r.element?.innerText?.slice(0,95)])}).observe({type:"largest-contentful-paint",buffered:true});
   window.report={frames,paints};
  });
  const calls=[];
  page.on("request",r=>calls.push(r.url()));
  await page.goto(origin+"/#/"+route);
  if(route==="shops")await page.locator("[data-shop-card]").first().waitFor();
  await page.waitForLoadState("networkidle");
  const info=await page.evaluate(()=>{
   const size=q=>document.querySelectorAll(q).length;
   return {...window.report,nodes:size("*"),buttons:size("button"),selects:size(".cselect-menu *"),options:size("option"),
    products:size("[data-shop-card]"),cards:size("[data-shop-card] *"),rentals:size(".rental-card"),rentalsNodes:size(".rental-card *"),
    photos:size("img"),title:document.querySelector("h1")?.textContent};
  });
  const imageRequests=calls.filter(url=>/\.(avif|webp|jpg|jpeg|png)(\?|$)/i.test(url)).length;
  console.log(route,JSON.stringify(info),imageRequests);
  report.push({route,...info,imageRequests});
  assert.deepEqual(errors,[]);
  await page.close();
 }
 }finally{await browser.close()}
 fs.mkdirSync("output",{recursive:true});
 fs.writeFileSync("output/"+(process.argv[2]||"render")+"-render.json",JSON.stringify(report,null,2));
}
run().catch(e=>{console.error(e);process.exitCode=1});
