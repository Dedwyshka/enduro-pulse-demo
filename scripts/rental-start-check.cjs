// Снимок прокатов со сборки. Запрос введён до получения приложения.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [320,390,768,1366]){
   const {page,errors}=await fixture(browser,width,{root:"output/public"});
   page.setDefaultTimeout(12000);
   const item=q=>page.locator(q).first();
   const shot=async label=>page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"rent-start-"+width+"-"+label+".png"});
   // Эмулируем отдельно загрузку и запуск приложения. Firefox ожидает
   // завершения defer перед fonts.ready, поэтому не удерживаем запрос во время снимка.
   let src;
   await page.route("**/app.js*",route=>{
     src=route.request().url();
     return route.fulfill({body:"",contentType:"text/javascript"});
   },{times:1});
   await page.goto(origin+"/#/rentals");
   assert.ok(src?.startsWith(origin+"/app.js"));
   const early=item("[data-rental-intro] #rentalSearch");
   await early.fill("Дмитровка");
   await page.waitForFunction(()=>document.querySelector("[data-rental-intro] img")?.naturalWidth>0);
   console.log(width,"поле доступно до загрузки приложения");
   await page.waitForFunction(()=>document.fonts.status==="loaded");
   const original=await page.locator("[data-rental-intro] .rental-avatar").elementHandle();
   const before=await early.boundingBox();
   assert.equal(await page.locator("[data-rental-intro] .rental-price").count(),0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   console.log(width,"снимок до загрузки");
   await shot("pending");
   assert.equal(await early.count(),1);
   await page.addScriptTag({url:src});
   await item('[data-rental-card="r1"]').waitFor();
   if(width<=768)assert.ok(await original.evaluate(el=>el.isConnected && el===document.querySelector("[data-rental-card=r1] .rental-avatar")),"Фото создано заново");
   await page.waitForLoadState("networkidle");
   assert.equal(await page.locator("[data-rental-intro]").count(),0);
   const query=item("#rentalSearch");
   assert.equal(await query.inputValue(),"Дмитровка");
   assert.equal(await query.evaluate(el=>document.activeElement===el),true);
   assert.equal(await query.evaluate(el=>el.selectionStart),9);
   const after=await query.boundingBox();
   console.log(width,"сдвиг",Math.round(after.x-before.x),Math.round(after.y-before.y));
   assert.ok(Math.abs(after.y-before.y)<=8 && Math.abs(after.x-before.x)<=8);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   await shot("ready");
   await query.fill("ниоднойбазы");
   await page.getByText("Подходящих прокатов не найдено",{exact:true}).waitFor();
   await query.fill("");
   await item('[data-rental-card="r1"]').waitFor();
   await page.goto(origin+"/#/rentals/r1");
   await item("#rentalReviewsSection").waitFor();
   assert.equal(await page.locator("[data-rental-intro]").count(),0);
   assert.deepEqual(errors,[]);
   console.log(width,"поиск, фокус, фото, пустая выдача и прямая ссылка OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
