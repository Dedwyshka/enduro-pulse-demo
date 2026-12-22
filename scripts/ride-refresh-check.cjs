// Холодный вход в подбор. Синтетический ответ удерживаем до начала редактирования.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
const engine=process.argv[2]||"chromium";
const cacheKey="enduro-pulse-rental-tariffs-v1";
async function run(){
 const browser=await pw[engine].launch();
 const issues=[];
 console.log(engine,browser.version());
 try{
   for(const width of [390,1366]){
     for(const mode of ["initial","quote","form","focus","shared","community"]){
       let release;
       const pending=new Promise(resolve=>{release=resolve});
       const {page,errors}=await fixture(browser,width,{api:async action=>{
         if(action==="load"&&mode==="community"){
           await pending;
           return {me:{nick:"LateProfile"},entries:[],ratings:[],joins:[]};
         }
         return {entries:[],ratings:[],joins:[]};
       }});
       page.setDefaultTimeout(12000);
       const manual=mode==="quote"||mode==="community";
       const deal=JSON.parse(require("node:fs").readFileSync("assets/live-rentals.json","utf8")).items.find(x=>x.id==="r21");
       deal.checkedAt=new Date().toISOString();
       deal.status="ok";
       deal.tariffs=[{...deal.tariffs[0],weekdayPrice:7730,weekendPrice:7730}];
       await page.route("**/assets/live-rentals.json*",async route=>{
         if(mode!=="community")await pending;
         return route.fulfill({json:{schemaVersion:1,items:[deal]}});
       });
       const query=mode==="shared"?"&view=1&mainrent=6550":mode==="initial"?"&duration=120&type=enduro":"";
       await page.goto(origin+"/#/ride?people=1&own=0&main=r21&single=1"+query,{waitUntil:"domcontentloaded"});
       const summary=page.locator(".ep-r-picked .ep-r-estimate summary");
       const amount=page.locator(".ep-r-picked [data-quote-total]");
       const budget=page.locator(".ep-ride input[name=budget]");
       await page.locator(".ep-ride").waitFor();
       if(mode==="community")await page.waitForFunction(k=>localStorage.getItem(k)?.includes("7730"),cacheKey);
       if(manual){
         await summary.click();
         await page.locator(".ep-r-picked input[data-quote=rent]").fill("6910");
         await summary.click();
         await page.locator("#ep-r-title").click();
       }else if(mode==="form"){
         await budget.fill("8110");
         await page.locator("#ep-r-title").click();
       }else if(mode==="focus"){
         await budget.focus();
       }
       release();
       await page.waitForFunction(k=>localStorage.getItem(k)?.includes("7730"),cacheKey);
       if(mode==="community")await page.waitForFunction(()=>document.body.innerText.includes("LateProfile"));
       if(mode==="focus"&&!await budget.evaluate(el=>document.activeElement===el))issues.push([width,mode,"потерян фокус"]);
       if(mode==="form"&&await budget.inputValue()!=="8110")issues.push([width,mode,"потерян бюджет"]);
       const expected={initial:"7730₽",shared:"6550₽",quote:"6910₽",community:"6910₽"}[mode];
       if(expected){
         const got=await amount.count()?(await amount.innerText()).replace(/\s/g,""):"нет расчёта";
         if(got!==expected)issues.push([width,mode,expected,got]);
       }
       if(mode==="shared"&&!/7\s?730/.test(await page.locator(".ep-r-picked dl").innerText()))issues.push([width,mode,"не обновился тариф клуба"]);
       if(manual){
         await page.locator("[data-save-plan]").click();
         if(mode==="community"&&!await page.evaluate(()=>localStorage.getItem('ep-saved-rides-v1:"LateProfile"')?.includes("mainrent=6910")))issues.push([width,mode,"профиль и сохранённый расчёт"]);
         if(!(await page.locator("[data-plans] a").getAttribute("href")).includes("mainrent=6910"))issues.push([width,mode,"запись с подменённой суммой"]);
       }
       assert.deepEqual(errors,[]);
       await page.close();
     }
     console.log(width,"холодный вход, ручной расчёт, условия, фокус и ссылка");
   }
   assert.deepEqual(issues,[]);
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
