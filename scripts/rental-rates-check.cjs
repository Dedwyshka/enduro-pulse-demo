// Проверка той же услуги во всех представлениях. Только локальный проверенный снимок.
const {fixture,origin}=require("./visual.cjs");
const pw=require("playwright"),assert=require("node:assert/strict"),fs=require("node:fs");
const snapshot=JSON.parse(fs.readFileSync("assets/live-rentals.json","utf8"));
const freshNow=new Date().toISOString();
const rows=process.env.EP_RATES_RAW==="1"
  ? snapshot.items
  : snapshot.items.map(r=>r.status==="ok"?{...r,checkedAt:freshNow}:r);
const available=id=>rows.find(r=>r.id===id && r.status==="ok").tariffs;
const cheapest=id=>available(id).toSorted((a,b)=>a.weekendPrice-b.weekendPrice)[0];
const compact=t=>t.replace(/\s/g,"");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width);
   if(process.env.EP_RATES_RAW!=="1"){
     await page.route("**/assets/live-rentals.json*",route=>route.fulfill({
       json:{...snapshot,attemptedAt:freshNow,lastSuccessAt:freshNow,checkedAt:freshNow,items:rows}
     }));
   }
   page.setDefaultTimeout(14000);
   const shot=async label=>page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"rates-"+width+"-"+label+".png"});
   const item=q=>page.locator(q).first();
   const go=async route=>{
     await page.goto(origin+"/#/"+route);
     await page.waitForFunction(r=>location.hash.startsWith("#/"+r),route.split("?")[0]);
   };
   const text=async q=>{
     const el=item(q);
     // В WebKit scrollIntoViewIfNeeded может пропустить потомка ещё не отрисованной карточки.
     await el.evaluate(x=>x.scrollIntoView({behavior:"instant",block:"center"}));
     await page.waitForFunction(selector=>{
       const node=document.querySelector(selector),rect=node?.getBoundingClientRect();
       return rect && rect.bottom>0 && rect.top<innerHeight && node.innerText.trim().length>0;
     },q);
     return compact(await el.innerText());
   };
   await go("rentals");
   await item("[data-rental-card=r16] .rental-tariffs").waitFor({state:"attached"});
   const count=rows.filter(r=>r.status==="ok"&&Date.now()-Date.parse(r.checkedAt)<=86400000).length;
   assert.ok(count>=20,"Проверь дату реального снимка");
   assert.ok((await text(".catalog-check")).includes(count+"из27"));
   for(const id of ["r3","r9","r14","r15","r16","r17","r18","r21","r23"]){
     const row=rows.find(r=>r.id===id);
     const low=Math.min(...row.tariffs.flatMap(t=>[t.weekdayPrice,t.weekendPrice]).filter(x=>x>0));
     assert.equal(await text("[data-rental-card="+id+"] .rental-price"),"от"+low+"₽");
   }
   await page.fill("#rentalSearch","ENDUROQUADRO50");
   await item("[data-rental-card=r24]").scrollIntoViewIfNeeded();
   assert.match(await text("[data-rental-card=r24]"),/летнийсезон/i);
   await shot("season");
   await page.fill("#rentalSearch","Тучково");
   assert.equal(await text("[data-rental-card=r27] .rental-price"),"Ориентирот4500₽");
   await item("[data-rental-card=r27] [data-open-rental]").click();
   assert.match(await text("#modalBody .price-num"),/Апрель2025.*4500₽.*6000₽/);
   assert.equal(await page.locator('#modalBody a[href="https://t.me/ridetourenduro/11"]').count(),1);
   assert.equal(await page.locator('#modalBody a[href="https://t.me/ridetourenduro/17"]').count(),1);
   assert.equal(await page.locator("#modalBody .rental-tariffs").count(),0);
   assert.doesNotMatch(await text("#modalBody .rental-tags"),/Экипвключён/);
   await shot("archive");
   await page.keyboard.press("Escape");
   await item("#rentalSearch").waitFor();
   await page.fill("#rentalSearch","МотоБайкЛэнд");
   await item("[data-rental-card=r14]").waitFor();
   assert.match(await text("[data-rental-card=r14] .rental-tariffs"),/Falcon125/);
   await shot("filtered");
   await page.fill("#globalSearch","Adventure Rent");
   const result=item("#globalSearchDropdown [data-open-rental=r16]");
   assert.ok(compact(await result.innerText()).includes(cheapest("r16").weekendPrice+"₽"));
   await result.click();
   await item("#modalBody .rental-tariffs").waitFor();
   assert.equal(await text("#modalBody .price-num"),"от"+cheapest("r16").weekendPrice+"₽");
   assert.match(await text("#modalBody .rental-tariffs"),/600км.*30₽\/км.*задаток30%/);
   await shot("range");
   await page.keyboard.press("Escape");
   await page.waitForFunction(()=>location.hash.startsWith("#/search?") &&
      document.querySelector("#globalSearch")?.value==="Adventure Rent");
   await item("#viewRoot [data-open-rental=r16]").waitFor();
   await go("ride?type=tour&duration=1440&main=r15&people=2&own=0&budget=12000&single=1");
   await page.locator(".ep-r-picked h2").filter({hasText:"Project 18"}).waitFor();
   assert.ok((await text(".ep-r-picked dl")).toLowerCase().includes("залог"+cheapest("r15").deposit+"₽"));
   assert.equal(await text(".ep-r-picked [data-quote-total]"),(2*cheapest("r15").weekendPrice)+"₽");
   await item(".ep-r-picked").scrollIntoViewIfNeeded();
   await shot("deposit");
   await go("ride?type=enduro&duration=120&main=r17&people=2&own=0&guide=1&single=1");
   await page.locator(".ep-r-picked h2").filter({hasText:"Петрово-Дальнее"}).waitFor();
   assert.equal(await text(".ep-r-picked [data-quote-total]"),(2*cheapest("r17").weekendPrice)+"₽");
   assert.equal(await item(".ep-r-picked .source-link").getAttribute("href"),"https://xn--80ahskgaggcxd1j.xn--80adxhks/");
   await shot("training");
   await go("ride?day=2030-01-06&type=enduro&main=r21&duration=120&single=1");
   await page.locator(".ep-r-picked h2").filter({hasText:"ЭндуроЛидер"}).waitFor();
   const beginner=rows.find(r=>r.id==="r21").tariffs.find(t=>t.id==="beginner-120");
   assert.equal(await text(".ep-r-picked [data-quote-total]"),beginner.weekendPrice+"₽");
   await shot("minimum");
   await go("ride?day=2030-01-06&main=r3&duration=120&single=1");
   await page.locator(".ep-r-picked h2").filter({hasText:"Питбайк Гараж"}).waitFor();
   assert.equal(await text(".ep-r-picked [data-quote-total]"),cheapest("r3").weekendPrice+"₽");
   await go("ride?day=2030-01-07&main=r3&duration=120&single=1");
   await page.waitForFunction(()=>!document.querySelector(".ep-r-picked h2")?.innerText.includes("Питбайк Гараж"));
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   assert.deepEqual(errors,[]);
   console.log(width,"минимумы, сезон, поиск, залог, выходной и будни OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
