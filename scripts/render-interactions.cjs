// Проверяем отложенные данные в закрытых контролах и фоновые обновления списков.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width);
   page.setDefaultTimeout(15000);
   const item=q=>page.locator(q).first();
   const shot=async label=>page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"render-"+width+"-"+label+".png"});
   const requested=[];
   page.on("request",r=>{if(/thumbs\/r1\.(webp|avif)/.test(r.url()))requested.push(r.url().split("/").pop())});
   await page.route("**/thumbs/r2.avif",route=>route.fulfill({status:404,body:""}));
   let release;
   const pending=new Promise(resolve=>{release=resolve});
   await page.route("**/live-rentals.json*",async route=>{
     await pending;
     const row=structuredClone(require("../assets/live-rentals.json").items.find(r=>r.id==="r1"));
     row.checkedAt=new Date().toISOString();
     row.status="ok";
     row.tariffs=[{...row.tariffs[0],weekdayPrice:8321,weekendPrice:8321}];
     await route.fulfill({json:{schemaVersion:1,items:[row]}});
   });
   await page.goto(origin+"/#/rentals",{waitUntil:"domcontentloaded"});
   await item("[data-rental-card]").waitFor();
   // WebKit откладывает вторую фотографию до попадания карточки в экран.
   await page.waitForFunction(()=>document.querySelector("[data-rental-card=r1] img.rental-avatar")?.naturalWidth>0);
   await page.evaluate(()=>document.fonts.ready.then(()=>true));
   await item("[data-rental-card=r2]").evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
   await page.waitForFunction(()=>["r1","r2"].every(id=>{
     const image=document.querySelector('[data-rental-card="'+id+'"] img.rental-avatar');
     return image?.complete&&image.naturalWidth>0;
   }));
   const [,ext]=(await item("[data-rental-card=r1] img.rental-avatar").evaluate(el=>el.currentSrc)).match(/\.(avif|webp)$/);
   assert.deepEqual(requested,["r1."+ext],"Фото первого экрана передаётся один раз");
   assert.match(await item("[data-rental-card=r2] img.rental-avatar").evaluate(el=>el.currentSrc),/r2\.webp$/);
   if(width<600&&!await item("#rentalSearch").isVisible())await item("[data-toggle-rental-filters]").click();
   await item("#rentalSearch").fill("Дмитровка");
   await item("#rentalSearch").evaluate(el=>el.setSelectionRange(3,3));
   const first=item("[data-rental-card=r1]");
   await first.evaluate(el=>el.dataset.keepMe="yes");
   release();
   await page.waitForFunction(()=>document.querySelector("[data-rental-card=r1] .rental-price")?.textContent.replace(/\s/g,"").includes("8321"));
   assert.deepEqual(await item("#rentalSearch").evaluate(el=>[document.activeElement===el,el.value,el.selectionStart]),[true,"Дмитровка",3]);
   if(width<600)assert.equal(await first.getAttribute("data-keep-me"),"yes");
   assert.equal(await first.locator(".rental-tariffs").count(),1);
   await shot("rental");
   await page.goto(origin+"/#/shops");
   const cards=page.locator("[data-shop-card]");
   await cards.first().waitFor();
   await page.locator(".shop-category-blocks:not([aria-busy])").waitFor();
   const count=await cards.count();
   assert.ok(count>100);
   const garage=page.locator("details").filter({has:page.locator("#clubModels")});
   assert.equal(await garage.locator("option").count(),0);
   await garage.locator("summary").click();
   await page.waitForFunction(()=>document.querySelectorAll("#clubModels option").length>800);
   const input=garage.locator("input[name=model]");
   await input.fill(await garage.locator("option").first().getAttribute("value"));
   await page.keyboard.press("Tab");
   const year=garage.locator("input[name=year]");
   assert.equal(await year.evaluate(el=>document.activeElement===el),true);
   await year.fill("2022");
   assert.ok(await item("#clubBike").evaluate(form=>form.checkValidity()));
   await garage.locator("summary").click();
   await cards.last().scrollIntoViewIfNeeded();
   const last=await cards.last().getAttribute("data-shop-card");
   await cards.last().locator("button[data-select-product]").focus();
   await page.waitForFunction(()=>{const r=document.activeElement.getBoundingClientRect();return r.top>=0&&r.top<innerHeight});
   await shot("last");
   await page.keyboard.press("Enter");
   await page.waitForURL("**/shops/item/"+last+"*");
   await page.goBack();
   await cards.first().waitFor();
   assert.equal(await cards.count(),count);
   if(await item("[data-shop-toggle-filters]").isVisible())await item("[data-shop-toggle-filters]").click();
   const wrap=page.locator(".cselect-wrap").filter({has:page.locator("select[name=brand]")});
   const trigger=wrap.locator(".cselect-trigger");
   const opts=wrap.locator("[role=option]");
   assert.equal(await opts.count(),0);
   await trigger.press("ArrowDown");
   assert.ok(await opts.count()>5);
   await page.keyboard.press("End");
   assert.equal(await opts.last().evaluate(el=>el===document.activeElement),true);
   await page.keyboard.press("Home");
   assert.equal(await opts.first().evaluate(el=>el===document.activeElement),true);
   await page.keyboard.press("Escape");
   assert.equal(await trigger.getAttribute("aria-expanded"),"false");
   assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
   await trigger.press("Enter");
   await page.keyboard.press("ArrowDown");
   await page.keyboard.press("ArrowDown");
   const brand=await opts.nth(1).getAttribute("data-cselect-value");
   await page.keyboard.press("Enter");
   assert.equal(await wrap.locator("select").inputValue(),brand);
   assert.ok((await trigger.getAttribute("aria-label")).includes(brand));
   await item("[data-shop-filter-form] button[type=submit]").click();
   await page.waitForFunction(n=>document.querySelectorAll("[data-shop-card]").length<n,count);
   assert.ok(await cards.count()>0);
   assert.deepEqual(errors,[]);
   console.log(width,count,"товаров, гараж, переход, клавиатура и тарифы OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
