const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict"),fs=require("node:fs");
async function run(){
 const engine=process.argv[2]||"chromium";
 const browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width,{api:()=>({me:{nick:"QAViewer"},entries:[]})});
   page.on("pageerror",err=>console.error(err.message));
   const shot=part=>page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage3-"+width+"-"+part+".png",animations:"disabled"});
   const goto=route=>page.goto(origin+"/#/"+route);
   const item=selector=>page.locator(selector).first();
   const rates=[process.env.EP_RATES,"output/current/live-rentals.json","output/tariffs.json"].find(f=>f&&fs.existsSync(f));
   if(rates)await page.route("**/assets/live-rentals.json*",route=>route.fulfill({path:rates}));
   await goto("home");
   await item(".ride-home-level").click();
   await item(".ride-home-picker button").click();
   await item(".ep-r-option").waitFor();
   await page.reload();
   assert.equal(await item("#ep-r-level").inputValue(),"beginner");
   await goto("ride?people=3&own=2&main=r1&single=1&budget=5000");
   await item(".ep-r-estimate summary").click();
   await page.fill("[data-quote=rent]","7000");await page.fill("[data-quote=own]","1000");
   assert.match(await item("[data-breakdown]").innerText(),/9.000.*3.000.*превышен/);
   await item("[data-save-plan]").click();
   const shared=await item("[data-plans] a").getAttribute("href");
   assert.doesNotMatch(shared,/QAViewer/);
   const guest=await fixture(browser,width);
   await guest.page.goto(origin+"/"+shared);
   await guest.page.locator("[data-breakdown]").waitFor();
   assert.match(await guest.page.locator("[data-breakdown]").innerText(),/9.000.*3.000/);
   assert.equal(await guest.page.locator(".ep-ride input,.ep-ride select,[data-save-plan]").count(),0);
   await guest.page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage3-"+width+"-ride.png"});
   await guest.page.close();
   await page.fill("#globalSearch","дМИТРОВКА");
   const searchPrice=await item("#globalSearchDropdown [data-open-rental=r1] .search-dd-meta").innerText();
   await item("#globalSearchDropdown [data-open-rental=r1]").click();
   await item("#modalBody").getByText(/Enduro Trail House/).first().waitFor();
   const modalPrice=await item("#modalBody .price-num").innerText();
   assert.ok(searchPrice.replace(/\s/g,"").includes(modalPrice.replace(/\s/g,"")),searchPrice+" / "+modalPrice);
   await page.goBack();
   await page.waitForFunction(()=>location.hash.startsWith("#/search?") &&
     document.querySelector("#globalSearch").value===new URLSearchParams(location.hash.split("?")[1]).get("q"));
   await item("#viewRoot [data-open-rental=r1]").waitFor();
   assert.equal(await item("#globalSearch").inputValue(),"дМИТРОВКА");
   if(process.env.EP_RATES){
     const rows=JSON.parse(fs.readFileSync(rates,"utf8")).items;
     for(const [id,query] of [["r7","Crossmania"],["r20","Fox Drive"]]){
       const row=rows.find(x=>x.id===id);
       await page.fill("#globalSearch",query);
       const result=item("#globalSearchDropdown [data-open-rental="+id+"]");
       const expecting=String(row.tariffs[0].weekdayPrice);
       assert.ok((await result.innerText()).replace(/\s/g,"").includes(expecting));
       await result.click();
       await page.locator("#modalBody .price-num").first().waitFor();
       assert.ok((await page.locator("#modalBody").innerText()).replace(/\s/g,"").includes(expecting));
       await shot(id);
       await page.goBack();
   await page.waitForFunction(()=>location.hash.startsWith("#/search?") &&
     document.querySelector("#globalSearch").value===new URLSearchParams(location.hash.split("?")[1]).get("q"));
       await item("#viewRoot [data-open-rental="+id+"]").waitFor();
     }
   }
   await goto("events");
   await item(".race-sources").waitFor();
   const links=await page.locator(".race-sources a").evaluateAll(a=>a.map(x=>x.href));
   assert.ok(links.length&&links.length===new Set(links).size);
   assert.ok(links.includes("https://www.redbullerzbergrodeo.com/"));
   assert.ok(links.includes("https://www.fim-moto.com/en/calendars"));
   assert.ok(links.every(url=>url.startsWith("https://")&&!url.includes("ots2023.ots.at")));
   await item("[data-month]").click();
   await item(".club-panel summary").click();
   await item("#clubMap").waitFor();
   await shot("events");
   await goto("news");await item("[data-toggle-news-expand]").click();
   assert.equal(await page.locator('[data-report-key^="news:"]').count(),0);
   await goto("shops");
   const bell=item("[data-open-alert-menu]");
   await bell.scrollIntoViewIfNeeded();
   await bell.click();await item("#wishlistPopoverRoot form").waitFor();
   const y=await page.evaluate(()=>scrollY);
   await page.mouse.move(8,80);await page.mouse.wheel(0,500);await page.waitForTimeout(150);
   assert.equal(await page.evaluate(()=>scrollY),y);
   await shot("wish");await page.keyboard.press("Escape");
   assert.equal(await page.evaluate(()=>scrollY),y);
   await item("[data-shop-card] h3").click();
   await item(".shop-offer-card").waitFor();
   const sellers=await page.locator(".shop-main-cta,.shop-offer-card a").evaluateAll(a=>a.map(x=>x.href));
   assert.ok(sellers.length&&sellers.length===new Set(sellers).size);
   await shot("shop");
   assert.deepEqual(errors,[]);
   console.log(width,"EP-10…15 OK",links.length,"источников");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
