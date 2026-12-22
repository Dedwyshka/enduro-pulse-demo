const {fixture,origin}=require("./visual.cjs");
const assert=require("node:assert/strict"),pw=require("playwright");
async function run(){
 const engine=process.argv[2]||"chromium";
 const browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   let mode="error";
   const entries=[{id:"p",kind:"post",author:"Димон_300",text:"Реальная тема",created:Date.now(),tag:"#ремонт"},
    {id:"r",kind:"reply",author:"Второй",text:"Первый ответ",created:Date.now(),target:"p"}];
   const {page,errors}=await fixture(browser,width,{api:()=>mode==="error"?new Response("{}",{status:503}):{entries:mode==="empty"?[]:entries}});
   await page.addInitScript(()=>{
     window.geoAttempts=0;
     Object.defineProperty(navigator,"geolocation",{configurable:true,value:{
       getCurrentPosition(ok,deny){
         window.geoAttempts++;
         if(window.geoAttempts===1)deny({code:1});
         else if(window.holdGeo)window.answerGeo=()=>ok({coords:{latitude:55.75,longitude:37.62}});
         else ok({coords:{latitude:55.75071234,longitude:37.62074321}});
       }
     }});
   });
   await page.goto(origin+"/#/forum");
   await page.locator("[data-retry-forum]").waitFor();
   mode="empty";await page.locator("[data-retry-forum]").click();
   await page.getByText(/Тем пока нет/).waitFor();
   mode="real";await page.goto(origin+"/#/forum/p");await page.reload();
   await page.getByText("Первый ответ",{exact:false}).first().waitFor();
   assert.equal(await page.locator(".forum-post").count(),1);
   await page.goto(origin+"/#/home");
   await page.locator("[data-area-picker]").click();
   const geo=page.getByRole("button",{name:"Определить по геопозиции"});
   assert.equal(await page.evaluate(()=>window.geoAttempts),0);
   await geo.click();
   await page.getByText("Не удалось определить регион.",{exact:false}).waitFor();
   await page.locator(".area-picker input").fill("башкор");
   await page.locator(".area-options button").first().click();
   await page.reload();
   await page.locator("[data-area-picker]").filter({hasText:"Башкортостан"}).waitFor();
   await page.getByText("По России",{exact:true}).first().waitFor();
   await page.locator("[data-area-picker]").click();
   await geo.click();
   await page.evaluate(()=>window.holdGeo=true);
   await geo.click();
   await page.locator(".area-picker input").fill("башкор");
   await page.evaluate(()=>{window.answerGeo();window.holdGeo=false});
   assert.equal(await page.locator(".area-picker [role=status] button").count(),0);
   await page.locator(".area-picker input").fill("");
   await geo.click();
   const suggestion=page.locator(".area-picker [role=status] button");
   await suggestion.waitFor();
   const chosen=await suggestion.innerText();
   assert.match(await page.evaluate(()=>localStorage.getItem("ep-event-area")),/Башкортостан/);
   await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"region-"+width+"-confirm.png"});
   await suggestion.click();
   assert.equal(await page.evaluate(()=>localStorage.getItem("ep-event-area")),chosen);
   assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage,location.href])),/55\.75071234|37\.62074321/);
   await page.reload();
   await page.locator("[data-area-picker]").filter({hasText:chosen}).waitFor();
   assert.deepEqual(errors,[]);
   console.log(width,"EP-01 EP-03 OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
