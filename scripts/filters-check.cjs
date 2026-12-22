const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict"),fs=require("node:fs");
require("../assets/market.js");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width);
   let maps=0;
   page.on("request",r=>{if(new URL(r.url()).pathname.endsWith("/leaflet.js"))maps++});
   const item=q=>page.locator(q).first();
   await page.route("**/shop-catalog.js*",route=>{
    const catalog=globalThis.EnduroMarket.parseCatalog(fs.readFileSync("assets/shop-catalog.js","utf8"));
    const p=catalog.products[0],now=new Date().toISOString();
    const offer=(store,price,inStock)=>({store,price,inStock,url:"https://example.test/"+store,stockCheckedAt:now,priceCheckedAt:now,lastAttemptedAt:now});
    p.variants=[{label:"42",sku:"ep42",offers:[offer("A",1200,true),offer("B",900,true)]},{label:"43",sku:"ep43",offers:[offer("C",800,false)]}];
    p.variants.push({label:"44",sku:"ep44",offers:[{...offer("D",120,true),pageError:404}]});
    p.variants.push({label:"45",sku:"ep45",offers:[{...offer("E",130,true),pageError:410},offer("F",920,true)]});
    return route.fulfill({contentType:"text/javascript",body:"window.ENDURO_SHOP_CATALOG = "+JSON.stringify(catalog)+";"});
   });
   await page.goto(origin+"/#/rentals",{waitUntil:"domcontentloaded",timeout:15000});
   await item("[data-rental-card]").waitFor();
   const verifyPins=async()=>{
     await item(".ymap-pin").waitFor();
     assert.deepEqual(await page.locator(".ymap-div-icon").evaluateAll(nodes=>nodes.filter(el=>
       !el.getAttribute("aria-label")?.toLowerCase().includes(el.textContent.trim().toLowerCase())
     ).map(el=>el.title)),[]);
   };
   if(width>=600)await verifyPins();
   if(width<600){
     assert.equal(maps,0,"Скрытая карта не должна загружать Leaflet");
     await page.click("[data-rentals-mobile=map]");await verifyPins();
     await page.click("[data-rentals-mobile=list]");await item("[data-rental-card]").waitFor();
     await page.click("[data-toggle-rental-filters]");
   }
   const filter=async q=>{
     const select=item(q);
     const custom=page.locator(".cselect-wrap").filter({has:page.locator(q)}).first();
     if(await custom.count()){
       await custom.locator(".cselect-trigger").click();
       await custom.locator("[role=option]").nth(1).click();
     }else await select.selectOption({index:1});
     assert.notEqual(await item(q).inputValue(),"all");
   };
   await filter("#rentalDistrict");
   await page.goto(origin+"/#/events");
   await item("[data-month]").click();await filter("[data-calendar-filter=region]");
   await item(".club-panel summary").click();
   await page.locator("#clubMap.leaflet-container,#clubMap.is-map-message").waitFor();
   if(await item("#clubMap").evaluate(el=>el.classList.contains("is-map-message"))){
     assert.match(await item("#clubMap").innerText(),/Нет точек/);
     await page.goto(origin+"/#/events/e8");
   }
   await page.locator("#clubMap.leaflet-container").waitFor();
   assert.equal(maps,1,"Календарь использует загруженный модуль");
   await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"filters-"+width+"-map.png"});
   await page.goto(origin+"/#/shops");
   await item("[data-shop-card]").waitFor();
   if(await item("[data-shop-toggle-filters]").isVisible())await item("[data-shop-toggle-filters]").click();
   await item("[data-shop-cat=equip]").click();
   await page.goto(origin+"/#/shops/item/shop-76f9e7f508a71c18?sku=ep42");
   await item(".shop-main-cta").waitFor();
   assert.equal(await item(".shop-main-cta").getAttribute("href"),"https://example.test/B");
   assert.equal(await page.locator(".shop-offer-card a").count(),1);
   assert.equal(await item(".shop-offer-card a").getAttribute("href"),"https://example.test/A");
   await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"filters-"+width+"-seller.png"});
   await page.locator("[data-select-variant='1']").click();
   await page.locator(".shop-offer-card a[href='https://example.test/C']").waitFor();
   assert.equal(await page.locator(".shop-main-cta").count(),0);
   await page.locator("[data-select-variant='2']").click();
   await page.getByText(/HTTP 404/).waitFor();
   assert.match(await item(".shop-offer-store").innerText(),/не удалось перепроверить/i);
   assert.equal(await page.locator(".shop-main-cta").count(),0);
   assert.equal(await page.locator(".shop-offer-card a").getAttribute("href"),"https://example.test/D");
   assert.match(await item(".shop-offer-card a").innerText(),/Проверить ссылку/i);
   assert.match(await item(".shop-offer-card .shop-offer-price").innerText(),/не подтверждена/i);
   await item(".shop-offer-card").scrollIntoViewIfNeeded();
   await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"filters-"+width+"-gone.png"});
   await page.locator("[data-select-variant='3']").click({timeout:15000});
   await page.getByText(/HTTP 410/).waitFor();
   assert.equal(await item(".shop-main-cta").getAttribute("href"),"https://example.test/F");
   assert.equal(await page.locator(".shop-offer-card a").getAttribute("href"),"https://example.test/E");
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   assert.deepEqual(errors,[]);await page.close();console.log(width,"OK");
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
