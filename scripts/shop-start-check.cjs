// Проверка ранней сводки и поискового запроса на собранном сайте с задержкой и ошибкой загрузки.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width,{root:"output/public"});
   page.setDefaultTimeout(15000);
   const item=q=>page.locator(q).first();
   const shot=async label=>page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"shop-start-"+width+"-"+label+".png"});
   let release,requests=0;
   const pending=new Promise(resolve=>{release=resolve});
   await page.route("**/shop-catalog.js*",async route=>{
     requests++;
     await pending;
     if(requests===2)return route.fulfill({status:503,body:"",contentType:"text/javascript"});
     return route.fallback();
   });
   await page.goto(origin+"/#/shops",{waitUntil:"commit"});
   const query=item("[data-early-search] input");
   await query.fill("GAERNE GX-J");
   await query.press("Enter");
   const coverage=await item("[data-shop-intro] .section-sub").innerText();
   assert.match(coverage,/За 12 часов из \d+ предложений/);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   await page.evaluate(()=>document.fonts.ready);
   const before=await query.boundingBox();
   await shot("pending");
   release();
   await item(".shop-category-blocks:not([aria-busy])").waitFor();
   assert.equal(requests,1);
   const text=await item("#viewRoot .section-head .section-sub").innerText();
   assert.ok(text.startsWith(coverage),text+" / "+coverage);
   const search=item("[data-shop-search-form] input");
   const after=await search.boundingBox();
   console.log(width,"сдвиг строки",Math.round(after.x-before.x),Math.round(after.y-before.y));
   assert.ok(Math.abs(after.y-before.y)<=8 && Math.abs(after.x-before.x)<=8);
   assert.equal(await search.inputValue(),"GAERNE GX-J");
   assert.equal(await search.evaluate(el=>document.activeElement===el),true);
   const names=await page.locator("[data-shop-card] h3").allTextContents();
   assert.ok(names.length&&names.every(name=>/gaerne gx-j/i.test(name)),names.slice(0,4).join());
   await shot("done");
   // Не обрываем фоновые запросы новостей перезагрузкой во время проверки каталога.
   await page.waitForLoadState("networkidle");
   await page.reload();
   await item("[data-retry-catalog]").waitFor();
   const health=()=>page.evaluate(()=>EnduroDiagnostics.read().feeds["shop-catalog.js"]);
   assert.equal((await health()).status,"failed");
   await item("[data-retry-catalog]").click();
   await item("[data-shop-card]").waitFor();
   assert.equal(requests,3);
   const report=await health();
   assert.ok(report.total>0&&report.both<=report.total);
   assert.equal(report.windowHours,12);
   assert.doesNotMatch(JSON.stringify(report),/https|GAERNE|private/);
   const id="shop-76f9e7f508a71c18";
   await page.goto(origin+"/#/shops/item/"+id);
   let finish;
   const pendingDetail=new Promise(resolve=>{finish=resolve});
   await page.route("**/shop-catalog.js*",async route=>{await pendingDetail;await route.fallback()},{times:1});
   await page.waitForLoadState("networkidle");
   await page.reload({waitUntil:"commit"});
   const intro=item("[data-shop-intro] .section-sub");
   await intro.waitFor();
   const original=await intro.elementHandle();
   assert.equal(await page.locator("[data-early-search]").count(),0);
   assert.match(await item(".shop-loading-state").innerText(),/карточку/);
   finish();
   await item("#shopDetailPanel").waitFor();
   assert.ok(await original.evaluate(el=>el===document.querySelector("#viewRoot .section-head .section-sub")));
   assert.match(await item(".shop-info-title").innerText(),/GAERNE GX-J/);
   const thumb=item("[data-shop-gallery]");
   await thumb.scrollIntoViewIfNeeded();
   await page.waitForFunction(()=>document.querySelector("[data-shop-gallery]")?.textContent.includes("Нет фото"));
   assert.match(await thumb.getAttribute("aria-label"),/Нет фото.*GAERNE.*фото 1/);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   assert.ok(await thumb.evaluate(el=>el.clientWidth>=el.scrollWidth && el.clientHeight>=el.scrollHeight),"Обрезан текст миниатюры");
   await shot("detail");
   await page.goto(origin+"/#/home");
   await item(".ride-home-picker").waitFor();
   await page.waitForLoadState("networkidle");
   assert.equal(await page.locator("[data-shop-card]").count(),0);
   assert.deepEqual(errors,[]);
   console.log(width,"запрос во время загрузки, сводка, сбой, повтор и выход OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
