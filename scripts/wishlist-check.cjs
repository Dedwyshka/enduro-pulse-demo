// EP-11 U37. Временная учётная запись и перехваченные сетевые запросы.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
  for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width,{api:()=>({me:{nick:"QAViewer"},entries:[]})});
   page.setDefaultTimeout(15000);
   const panel=page.locator("#wishlistPopoverRoot");
   const locked=()=>page.evaluate(()=>document.documentElement.classList.contains("wish-locked"));
   const y=()=>page.evaluate(()=>scrollY);
   await page.goto(origin+"/#/shops");
   const bell=page.locator("[data-open-alert-menu]").first();
   await bell.click();
   await panel.locator("form button[type=submit]").click();
   await page.goto(origin+"/#/shops/wishlist");
   await page.setViewportSize({width,height:280});
   const trigger=page.locator('[data-wl-mode-btn][data-wl-mode=below]').first();
   for(const method of ["escape","close","outside","save"]){
    await trigger.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    const before=await y();
    await trigger.click();
    await panel.waitFor();
    assert.equal(await locked(),true);
    assert.equal(await y(),before);
    await page.mouse.move(2,2);
    await page.mouse.wheel(0,320);
    await page.waitForTimeout(200);
    assert.equal(await y(),before);
    await panel.hover();
    await page.mouse.wheel(0,200);
    await page.waitForFunction(()=>document.querySelector("#wishlistPopoverRoot").scrollTop>0);
    assert.equal(await y(),before);
    if(method==="escape"){
     await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"u37-"+width+"-scroll.png"});
     await page.keyboard.press("Escape");
    }else if(method==="close")await panel.locator("[data-close-alert-menu]").click();
    else if(method==="outside")await page.mouse.click(2,2);
    else{
     await panel.locator("#inlineAlertPrice").fill("4500");
     await panel.locator("button[type=submit]").click();
    }
    await panel.waitFor({state:"hidden"});
    assert.equal(await locked(),false);
    assert.equal(await y(),before);
    console.log(width,method,before,"OK");
   }
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
