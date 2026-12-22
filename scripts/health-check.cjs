const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   let ok=false;
   const {page,errors}=await fixture(browser,width,{api:()=>ok?{entries:[],ratings:[],joins:[]}:new Response("{}",{status:503})});
   const read=()=>page.evaluate(()=>window.EnduroDiagnostics.read());
   await page.goto(origin+"/#/forum");
   await page.locator("[data-retry-forum]").waitFor();
   assert.ok((await read()).counts.api_error>0);
   ok=true;await page.click("[data-retry-forum]");
   await page.getByText(/Тем пока нет/).waitFor();
   await page.evaluate(()=>{
     window.dispatchEvent(new ErrorEvent("error",{message:"private-text"}));
     const d=EnduroDiagnostics;
     d.count("private-text");d.feed("private-text",null);
     d.feed("live-races.json",{lastSuccessAt:"2020-01-01",items:[]});
     d.feed("live-news.json",null);
   });
   const first=await read();
   assert.equal(first.counts.ui_error,1);
   assert.equal(first.feeds["live-races.json"].status,"stale");
   assert.equal(first.feeds["live-news.json"].status,"failed");
   await page.goto(origin+"/#/search?q=private-text-999999");
   await page.waitForFunction(()=>EnduroDiagnostics.read().counts.search_empty===1);
   await page.goto(origin+"/#/home");
   await page.locator(".ride-home-picker button").first().click();
   await page.locator("[data-save-plan]").click();
   await page.goto(origin+"/#/shops");
   await page.locator("[data-shop-card] h3").first().click();
   await page.locator(".shop-main-cta,.shop-offer-card a").first().evaluate(el=>{el.addEventListener("click",e=>e.preventDefault(),{once:true});el.click()});
   const snapshot=await read();
   assert.doesNotMatch(JSON.stringify(snapshot),/private-text|http|#/);
   for(const event of ["seller_open","ride_find","ride_save","search_empty"])assert.equal(snapshot.counts[event],1,event);
   assert.deepEqual(errors,[]);await page.close();console.log(width,"OK");
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
