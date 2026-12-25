const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium";
 const browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
  for(const width of [320,390,1366]){
    const {page,errors}=await fixture(browser,width);
    page.on("pageerror",err=>console.error(err.stack));
    const key=k=>page.keyboard.press(k);
    const focus=()=>page.evaluate(()=>document.activeElement.id);
    // Задерживаем первый снимок до ввода. Резервный RSS запрашивается после его обработки.
    let releaseFeed;
    const pending = new Promise(resolve=>{ releaseFeed=resolve; });
    await page.route("**/live-news.json*",async route=>{
      await pending;
      await route.fulfill({json:{items:[]}});
    });
    await page.goto(origin+"/#/home");
    for(let i=0;i<20&&await focus()!=="globalSearch";i++)await key("Tab");
    assert.equal(await focus(),"globalSearch");
    await page.keyboard.insertText("Дмитровка");
    await page.locator("#globalSearchDropdown [data-open-rental=r1]").waitFor();
    const processed=page.waitForRequest("https://api.rss2json.com/**",{timeout:10000});
    releaseFeed();
    await processed;
    assert.ok(await page.locator("#globalSearchDropdown [data-open-rental=r1]").isVisible(),
      "Поздняя загрузка новостей закрыла поиск");
    assert.equal(await focus(),"globalSearch");
    await key("ArrowDown");
    await page.locator('[aria-selected=true][data-open-rental=r1]').waitFor();
    await key("Enter");await page.locator("#modalOverlay").waitFor();
    assert.equal(await focus(),"modalClose");
    await key("Shift+Tab");
    assert.equal(await page.evaluate(()=>document.querySelector("#modalOverlay").contains(document.activeElement)),true);
    await key("Escape");
    await page.locator(".search-feed-row[data-open-rental=r1]:focus").waitFor();
    assert.equal(await page.inputValue("#globalSearch"),"Дмитровка");
    await page.goto(origin+"/#/shops");
    await page.locator("[data-shop-card]").first().waitFor();
    await page.waitForFunction(()=>document.documentElement.scrollHeight>innerHeight+520);
    const top=page.locator("#backTop");
    await key("End");await top.waitFor();
    if(width<600){
      await page.focus("#menuButton");await key("Enter");
      assert.equal(await top.isVisible(),false);
      await key("Escape");assert.equal(await focus(),"menuButton");
      await page.setViewportSize({width:844,height:width});
      await page.locator("#globalSearch").focus();await key("Control+a");
      await page.keyboard.insertText("Дмитровка");
      await page.locator("#globalSearchDropdown").waitFor();
      await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage5-"+width+"-landscape.png"});
      await key("Escape");
      await page.setViewportSize({width,height:385});
      await page.locator("#globalSearch").focus();await key("Control+a");
      await page.keyboard.insertText("Дмитровка");
      await page.locator("#globalSearchDropdown [data-open-rental=r1]").click();
      await page.locator("#modalOverlay").waitFor();
      await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage5-"+width+"-short.png"});
      assert.ok(await page.evaluate(()=>{
        const a=document.getElementById("modalClose").getBoundingClientRect();
        return a.top>=0&&a.bottom<=innerHeight;
      }));
      await key("Escape");
      await page.setViewportSize({width,height:844});
      await page.goto(origin+"/#/shops");
      await page.locator("[data-shop-card]").first().waitFor();
    }
    await page.evaluate(()=>window.scrollTo(0,800));
    await top.waitFor();
    await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage5-"+width+"-top.png"});
    await top.focus();await key("Enter");await top.waitFor({state:"hidden"});
    assert.equal(await page.evaluate(()=>scrollY),0);
    assert.equal(await page.evaluate(()=>document.activeElement.classList.contains("brand")),true);
    assert.deepEqual(errors,[]);
    console.log("EP-20 U42 EP-21 OK",width);
    await page.close();
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
