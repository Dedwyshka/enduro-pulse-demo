// Проверяем отсутствие карты при открытии календаря и смене месяца.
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
   await item(".race-month").waitFor();
   assert.equal(await page.locator("#clubMap,#clubPlaces").count(),0);
   await item("[data-month]").click();
   await item(".race-month").waitFor();
   assert.equal(await page.locator("#clubMap,#clubPlaces").count(),0);
   assert.equal(requests,0);
   await shot("calendar");
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   assert.deepEqual(errors,[]);
   console.log(width,"календарь без загрузки карты OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
