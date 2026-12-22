const {fixture,origin}=require("./visual.cjs"),fs=require("node:fs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const {fixture:database,localApi}=await import("../tests/fixture.mjs");
 const engine=process.argv[2]||"chromium";
 const browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
  for(const width of [390,1366]){
    const {env,db}=database(),call=localApi(env);
    const rider=await call("register",{nick:"EditorCheck",password:crypto.randomUUID()});
    const post=()=>call("publish",{kind:"post",text:"Тест редактора",as:rider.nick,operation:"editor-check"},rider.next);
    let failMode="history";
    const {page,errors}=await fixture(browser,width,{api:async(action,request)=>{
      if(action==="editor"&&failMode&&request.postDataJSON().mode===failMode){
        failMode="";
        return new Response("{}",{status:503});
      }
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
    const val=d.locator("[name=value]");
    const save=async()=>{
      await d.locator("button[type=submit]").click();
      await d.locator("[data-apply]").click();
      await d.getByText("Изменения сохранены.").waitFor();
    };
    await page.waitForLoadState("networkidle");
    let release,requests=0;
    const pending=new Promise(resolve=>{release=resolve});
    await page.route("**/shop-catalog.js*",async route=>{
      requests++;
      await pending;
      return route.fallback();
    });
    const requested=page.waitForRequest("**/shop-catalog.js*");
    await button.click();
    await requested;
    try{
      assert.equal(await button.getAttribute("aria-busy"),"true");
      assert.ok(await button.isDisabled());
      await button.evaluate(el=>el.click());
    }finally{release()}
    await d.waitFor();
    assert.equal(requests,1);
    assert.equal(await d.count(),1);
    assert.ok(await button.isEnabled());
    assert.equal(await button.getAttribute("aria-busy"),null);
    const retry=d.locator("[data-history-retry]");
    await retry.waitFor({timeout:4000});
    await retry.click();
    await retry.waitFor({state:"hidden"});
    const old=await page.evaluate(()=>window.ENDURO_DATA.rentals.find(r=>r.id==="r1").name);
    await d.locator("[name=target]").fill("r1");
    failMode="preview";
    await val.fill("Проверка проката");
    await d.locator("button[type=submit]").click();
    await d.getByText("Предпросмотр недоступен. Повтори попытку.").waitFor();
    assert.equal(await d.locator("[data-apply]").isVisible(),false);
    assert.equal(await val.inputValue(),"Проверка проката");
    assert.doesNotMatch(await page.locator("#toast").innerText(),/Не удалось сохранить/);
    await save();
    assert.equal(await page.evaluate(()=>window.ENDURO_DATA.rentals.find(r=>r.id==="r1").name),"Проверка проката");
    await d.locator("summary").click();
    await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage4-"+width+"-editor.png"});
    await d.getByText("Откатить").click();
    await page.waitForFunction(old=>window.ENDURO_DATA.rentals.find(r=>r.id==="r1").name===old,old);
    await d.locator("[name=kind]").selectOption("users");
    await d.locator("[name=target]").fill(rider.nick);
    await save();
    assert.equal((await post()).status,403);
    const line=d.locator("[data-history] p").filter({hasText:rider.nick}).first();
    await line.getByText("Откатить").click();
    await d.locator("[data-history] p").filter({hasText:rider.nick}).nth(1).waitFor();
    assert.equal((await post()).status,200);
    await d.locator("[name=kind]").selectOption("support");
    await val.fill("https://example.test/help");await save();
    await d.locator("[data-close]").click();
    await support.waitFor();
    assert.equal(await support.locator("a").getAttribute("href"),"https://example.test/help");
    await page.reload();await support.waitFor();await support.scrollIntoViewIfNeeded();
    await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage4-"+width+"-footer.png"});
    await button.click();
    await d.locator("[name=kind]").selectOption("support");
    await d.locator("[name=hide]").check();await save();
    await d.locator("[data-close]").click();
    await support.waitFor({state:"hidden"});
    assert.equal(await support.locator("a").count(),0);
    assert.deepEqual((await call("load")).corrections,[]);
    assert.deepEqual(errors,[]);
    console.log("EP-17 U29 OK",width);
    await page.close();db.close();
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
