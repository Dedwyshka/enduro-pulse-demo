// Смена списка между двумя порциями. Проверяем настоящий собранный HTML на локальном стенде.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
  for(const [route,action,width] of [["rentals","type",390],["rentals","read",768],["shops","read",1366],["shops","fallback",390],["shops","leave",390]]){
    const {page,errors}=await fixture(browser,width,{root:"output/public"});
    page.setDefaultTimeout(15500);
    await page.addInitScript(({route,action})=>{
      if(action==="fallback")Object.defineProperty(window,"requestIdleCallback",{value:undefined});
      const observer=new MutationObserver(()=>{
        const list=document.querySelector((route==="shops"?".shop-category-blocks":".rentals-list")+"[aria-busy]");
        if(!list)return;
        observer.disconnect();
        const selector=route==="shops"?"[data-shop-card]":"[data-rental-card]";
        window.countAtStart=list.querySelectorAll(selector).length;
        if(action==="type"){
          const input=document.querySelector("#rentalSearch");
          input.focus();
          input.value="Петрово-Дальнее";
          input.dispatchEvent(new Event("input",{bubbles:true}));
        }
        if(action==="leave")location.hash="#/home";
      });
      observer.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:["aria-busy"]});
    },{route,action});
    await page.goto(origin+"/#/"+route);
    await page.waitForFunction(()=>window.countAtStart>0);
    const start=await page.evaluate(()=>window.countAtStart);
    if(action==="leave"){
      await page.locator(".ride-home-picker").first().waitFor();
      await page.waitForLoadState("networkidle");
      assert.equal(await page.locator("[data-shop-card]").count(),0);
    }else if(action==="type"){
      await page.waitForLoadState("networkidle");
      assert.deepEqual(await page.locator("[data-rental-card]").evaluateAll(cards=>cards.map(c=>c.dataset.rentalCard)),["r17"]);
      assert.equal(await page.locator("#rentalSearch").inputValue(),"Петрово-Дальнее");
    }else if(route==="rentals"){
      await page.locator(".rentals-list:not([aria-busy])").waitFor();
      const {ids,wanted}=await page.evaluate(()=>({ids:Array.from(document.querySelectorAll("[data-rental-card]"),el=>el.dataset.rentalCard),
        wanted:window.ENDURO_DATA.rentals.map(r=>r.id)}));
      assert.ok(ids.length>start);
      assert.deepEqual(ids,wanted);
    }else{
      await page.locator(".shop-category-blocks:not([aria-busy])").waitFor();
      const {ids,correct}=await page.evaluate(()=>{
        const products=new Map(window.ENDURO_SHOP_CATALOG.products.map(p=>[p.id,p]));
        const cards=Array.from(document.querySelectorAll("[data-shop-card]"));
        return {ids:cards.map(c=>c.dataset.shopCard),correct:cards.every(c=>
          products.get(c.dataset.shopCard)?.category===c.closest("[data-shop-section]").dataset.shopSection)};
      });
      assert.equal(new Set(ids).size,ids.length);
      assert.ok(correct&&ids.length>100&&ids.length>start);
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.deepEqual(errors,[]);
    console.log(width,route,action,"первый вывод",start,"OK");
    await page.close();
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
