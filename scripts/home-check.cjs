// Подбор доступен сразу, в том числе при медленном старте основной программы.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width);
   page.setDefaultTimeout(11000);
   let release;
   const pending=new Promise(resolve=>{release=resolve});
   await page.route("**/app.js*",async route=>{await pending;await route.fallback()});
   const navigating=page.goto(origin+"/#/home",{waitUntil:"load"});
   const form=page.locator(".ride-home-picker"),budget=form.locator("[name=budget]");
   await form.waitFor();
   await form.locator("[type=submit]").click();
   await form.locator("[name=level]").selectOption("beginner");
   await form.locator("[name=region]").selectOption("north");
   await budget.fill("7500");
   await budget.focus();
   await form.evaluate(el=>window.testInitialForm=el);
   release();
   await navigating;
   await page.locator("[data-area-picker]").waitFor();
   await page.waitForLoadState("networkidle");
   assert.deepEqual(await form.evaluate(el=>[window.testInitialForm===el,document.activeElement===el.elements.budget,
     el.elements.budget.value,el.elements.region.value,el.elements.level.value]),[true,true,"7500","north","beginner"]);
   await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"home-"+width+"-ready.png"});
   await form.locator("[type=submit]").click();
   await form.locator("[name=duration]").waitFor({state:"attached"});
   await form.locator("[data-back]").click();
   assert.equal(await budget.inputValue(),"7500");
   await form.locator("[type=submit]").click();
   await form.locator("[type=submit]").click();
   await page.waitForURL("**/ride?*");
   const q=new URLSearchParams(new URL(page.url()).hash.split("?")[1]);
   assert.deepEqual([q.get("level"),q.get("region"),q.get("budget")],["beginner","north","7500"]);
   await page.reload();
   await page.locator(".ep-ride").waitFor();
   assert.match(await page.locator("#viewRoot").innerText(),/уточн|подтверд/i);
   await page.goto(origin+"/#/home");
   await form.waitFor();
   assert.equal(await form.count(),1);
   assert.deepEqual(errors,[]);
   console.log(width,"ранний подбор, фокус, фильтры, повторное открытие OK");
   await page.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
