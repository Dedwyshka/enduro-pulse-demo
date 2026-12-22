// Проверяем каждую строку действий, в том числе у переданного по ссылке плана.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
const engine=process.argv[2]||"chromium";
const widths=(process.argv[3]||"320,360,390,430,768,1024,1366,1920,2560").split(",").map(Number);
async function run(){
 const browser=await pw[engine].launch();
 const failures=[];
 console.log(engine,browser.version());
 try{
   for(const width of widths){
     const {page,errors}=await fixture(browser,width);
     page.setDefaultTimeout(12000);
     for(const mode of ["edit","view"]){
       const query="people=3&own=2&main=r21&backup=r1"+(mode==="view"?"&view=1":"");
       await page.goto(origin+"/#/ride?"+query);
       await page.waitForFunction(readonly=>document.querySelectorAll(".ep-r-option .ep-r-actions").length===4 &&
         Boolean(document.querySelector(".ep-r-option select"))!==readonly,mode==="view");
       await page.evaluate(()=>document.fonts.ready);
       const rows=page.locator(".ep-r-option > .ep-r-actions");
       await rows.first().evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
       const shot=(process.env.EP_SHOT_PREFIX||engine+"-")+"ride-actions-"+width+"-"+mode;
       await page.screenshot({path:"output/playwright/"+shot+".png",animations:"disabled"});
       const check=await page.evaluate(()=>{
         const issues=[];
         if(document.documentElement.scrollWidth>innerWidth)issues.push("горизонтальная прокрутка");
         for(const card of document.querySelectorAll(".ep-r-option")){
           const [sources,actions]=card.querySelectorAll(":scope > .ep-r-actions");
           const a=sources.getBoundingClientRect(),b=actions.getBoundingClientRect();
           if(a.bottom>b.top+0.5)issues.push("перекрытие строк "+Math.round(a.bottom-b.top)+" px");
           for(const el of card.querySelectorAll(".ep-r-actions a")){
             const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
             if(y>90&&y<innerHeight-90&&!el.contains(document.elementFromPoint(x,y)))issues.push("Перекрыта ссылка «"+el.innerText+"»");
           }
         }
         return issues;
       });
       await page.evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:"instant"}));
       await page.waitForFunction(()=>!document.querySelector("#backTop").hidden||scrollY<Math.min(500,innerHeight*.7));
       if(width===1366||width===390)await page.screenshot({path:"output/playwright/"+shot+"-footer.png"});
       const blocked=await page.evaluate(()=>{
         const top=document.querySelector("#backTop").getBoundingClientRect();
         const range=document.createRange();
         return Array.from(document.querySelectorAll(".site-footer > span,.site-footer strong,.site-footer a")).some(el=>{
           range.selectNodeContents(el);
           return Array.from(range.getClientRects()).some(r=>r.left<top.right&&r.right>top.left&&r.bottom>top.top&&r.top<top.bottom);
         });
       });
       if(blocked)check.push("Кнопка возврата закрывает подвал");
       if(check.length)failures.push({shot,check});
     }
     assert.deepEqual(errors,[]);
     console.log(width,"редактор и просмотр");
     await page.close();
   }
   assert.deepEqual(failures,[]);
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
