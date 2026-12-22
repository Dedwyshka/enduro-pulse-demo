// Проверяем отдельно отказ библиотеки, отказ тайлов и месяц без меток.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width);
   page.setDefaultTimeout(13000);
   const item=q=>page.locator(q).first();
   const shot=async label=>page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"map-"+width+"-"+label+".png"});
   let requests=0;
   await page.route("**/leaflet.js*",route=>{
     requests++;
     if(requests===1)return route.fulfill({status:503,body:"",contentType:"text/javascript"});
     return route.fallback();
   });
   await page.goto(origin+"/#/events/e8");
   const summary=item(".club-panel summary");
   await page.waitForFunction(()=>document.querySelector(".race-month .race-switch h2")?.innerText.includes("2027"));
   await summary.click();
   const map=item("#clubMap"),address=item("#clubPlaces [data-lk-open-event=e8]");
   const route=item('#clubPlaces a[href*="rtext="]');
   await page.waitForFunction(()=>document.querySelector("#clubMap")?.textContent.includes("Карта недоступна"));
   assert.match(await address.innerText(),/Sea to Sky/);
   assert.match(await route.getAttribute("href"),/^https:\/\/yandex\.ru\/maps\/\?rtext=~36\.59778,30\.56056$/);
   await map.scrollIntoViewIfNeeded();
   await shot("offline");
   await summary.click();
   await map.waitFor({state:"hidden"});
   await summary.click();
   await item("#clubMap.leaflet-container").waitFor();
   await item("[data-tile-error]").waitFor();
   assert.equal(await page.locator("#clubPlaces [data-lk-open-event=e8]").count(),1);
   await route.scrollIntoViewIfNeeded();
   await shot("tiles");
   await item('[data-month="2027-11"]').click();
   await item("#clubMap.is-map-message").waitFor();
   assert.match(await map.innerText(),/Нет точек/);
   assert.equal(await page.locator("#clubPlaces a").count(),0);
   assert.equal(requests,2);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   assert.deepEqual(errors,[]);
   console.log(width,"отказ модуля, адрес, повтор, отказ тайлов и пустой месяц OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
