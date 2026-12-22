// Изолированный профиль. Снимок для проверки взят из ресурсов сайта.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const {fixture:database,localApi}=await import("../tests/fixture.mjs");
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {env}=database(),call=localApi(env),nick="PhotoRider";
   const user=await call("register",{nick,password:crypto.randomUUID()});
   const {page,errors}=await fixture(browser,width,{api:(action,req)=>call(action,req.postDataJSON(),user.next)});
   page.setDefaultTimeout(12000);
   const item=q=>page.locator(q).first();
   await page.goto(origin+"/#/profile/"+nick);
   await item(".rider-edit").click();
   await item('[data-settings-tab="appearance"]').click();
   const stage=item("[data-frame-stage]"),zoom=item("[data-frame-field=zoom]");
   const image=item("[data-frame-target=avatar] > img[data-profile-photo]");
   const upload=async()=>{
     await item("#setAvatarFile").setInputFiles("assets/thumbs/r1.webp");
     await page.waitForFunction(()=>document.querySelector("[data-frame-stage]")?.offsetWidth || document.querySelector("#toast:not(.hidden)")?.textContent);
     if(!await stage.isVisible())throw Error(await item("#toast").innerText()+" / "+errors.join(", "));
     await stage.waitFor();
     await page.waitForFunction(()=>document.querySelector("[data-frame-stage] img")?.naturalWidth>0);
     await stage.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
   };
   await upload();
   assert.doesNotMatch(await item('meta[name=viewport]').getAttribute("content"),/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1\b/i);
   assert.equal(await zoom.inputValue(),"100");
   await zoom.press("ArrowRight");
   assert.equal(await zoom.inputValue(),"101");
   await zoom.press("Home");
   await stage.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
   const box=await stage.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
   assert.ok(x>0 && x<width && y>0 && y<page.viewportSize().height);
   if(engine==="chromium" && width===390){
     const cdp=await page.context().newCDPSession(page);
     await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:2});
     const send=(type,d)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:d?[{id:1,x:x-d,y},{id:2,x:x+d,y}]:[]});
     await send("touchStart",20);
     await send("touchMove",40);
     await page.waitForFunction(()=>Number(document.querySelector("[data-frame-field=zoom]").value)>180);
     await send("touchCancel");
     await page.waitForFunction(()=>!document.querySelector("[data-frame-stage]").classList.contains("is-framing"));
     assert.equal(await page.evaluate(()=>window.visualViewport.scale),1);
     await cdp.detach();
     console.log("Локальная эмуляция жеста двумя пальцами и прерывания пройдена");
   } else await zoom.press("End");
   const before=await image.getAttribute("style");
   await page.mouse.move(x,y);
   await page.mouse.down();
   await page.mouse.move(x+18,y+12,{steps:4});
   await page.mouse.up();
   assert.notEqual(await image.getAttribute("style"),before);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"crop-"+width+".png"});
   await zoom.focus();
   await page.keyboard.press("Escape");
   await stage.waitFor({state:"hidden"});
   assert.equal(await image.count(),0);
   await upload();
   await zoom.press("End");
   await item("[data-frame-done]").click();
   const accepted=await image.getAttribute("style");
   await item("[data-photo-pencil=avatar]").click();
   await zoom.press("Home");
   await item("[data-frame-cancel]").click();
   assert.equal(await image.getAttribute("style"),accepted);
   assert.deepEqual(errors,[]);
   console.log(width,"загрузка, клавиатура, перенос, Escape, повтор и отмена OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
