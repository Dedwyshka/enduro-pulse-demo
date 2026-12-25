const {fixture,origin}=require("./visual.cjs"),fs=require("node:fs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const {fixture:database,localApi}=await import("../tests/fixture.mjs");
 const engine=process.argv[2]||"chromium";
 const browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
  for(const width of [390,1366]){
    const {env,db}=database(),call=localApi(env);
    const {page,errors}=await fixture(browser,width,{api:async(action,request)=>{
      const {status,...body}=await call(action,request.postDataJSON(),"",{admin:true});
      return new Response(JSON.stringify(body),{status});
    }});
    page.setDefaultTimeout(14000);
    page.on("pageerror",err=>console.error(err.stack));
    page.on("dialog",dialog=>dialog.accept());
    await page.route("**/*",route=>route.request().isNavigationRequest()?route.fulfill({contentType:"text/html",body:fs.readFileSync("index.html","utf8").replace("<head>",'<head><meta name="enduro-admin" content="1">')}):route.fallback());
    await page.goto(origin+"/#/rentals");
    const support=page.locator("footer #projectSupport");
    assert.equal(await support.isVisible(),false);
    const button=page.locator("#siteEditor");
    const d=page.locator(".edit-catalog");
    await page.waitForLoadState("networkidle");
    await button.click();
    await d.waitFor();
    assert.equal(await d.count(),1);

    const old=await page.evaluate(()=>window.ENDURO_DATA.rentals.find(r=>r.id==="r1").name);
    await d.locator("[data-drawer-kind]").selectOption("rentals");
    await d.locator("[data-picker-select]").selectOption("r1");
    await d.locator("[data-drawer-entity-form] [name=name]").fill("Проверка проката");
    await d.locator("[data-drawer-entity-form] button[type=submit]").click();
    await page.waitForFunction(()=>window.ENDURO_DATA.rentals.find(r=>r.id==="r1").name==="Проверка проката");
    await d.locator("details summary").click();
    await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage4-"+width+"-editor.png"});
    await d.locator("[data-undo-change]").first().click();
    await page.waitForFunction(prev=>window.ENDURO_DATA.rentals.find(r=>r.id==="r1").name===prev,old);

    await d.locator("[data-drawer-kind]").selectOption("support");
    await d.locator("[data-drawer-entity-form] [name=url]").fill("https://example.test/help");
    await d.locator("[data-drawer-entity-form] button[type=submit]").click();
    await d.locator("[data-close]").click();
    await support.waitFor();
    assert.equal(await support.locator("a").getAttribute("href"),"https://example.test/help");
    await page.reload();
    await support.waitFor();
    await support.scrollIntoViewIfNeeded();
    await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage4-"+width+"-footer.png"});

    await button.click();
    await d.waitFor();
    await d.locator("[data-drawer-kind]").selectOption("support");
    await d.locator("[data-drawer-entity-form] [name=url]").fill("");
    await d.locator("[data-drawer-entity-form] button[type=submit]").click();
    await d.locator("[data-close]").click();
    await support.waitFor({state:"hidden"});
    assert.equal(await support.locator("a").count(),0);
    assert.deepEqual(errors,[]);
    console.log("EP-52 editor drawer OK",width);
    await page.close();db.close();
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
