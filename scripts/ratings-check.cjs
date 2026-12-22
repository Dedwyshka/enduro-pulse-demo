// Изолированная база Worker с двумя авторами и модератором. В браузере только гостевое чтение.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const {fixture:database,localApi}=await import("../tests/fixture.mjs");
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {env,db}=database(),call=localApi(env);
   const riders=await Promise.all(["TestAlpha","TestBeta"].map(nick=>call("register",{nick,password:crypto.randomUUID()})));
   const product="shop-76f9e7f508a71c18";
   const reviews=[];
   const publish=(user,data)=>call("publish",{as:user.nick,...data},user.next);
   for(const [kind,target] of [["products",product],["rentals","r1"]]){
     for(const [i,user] of riders.entries()){
       const input={kind,target,rating:i===0?3:5,text:"Тест "+user.nick,operation:crypto.randomUUID()};
       const saved=await publish(user,input);
       assert.equal(saved.status,200);
       assert.equal((await publish(user,input)).id,saved.id);
       if(i===0){
         const edited=await call("editReview",{as:user.nick,target:saved.id,rating:4,text:"Исправлено"},user.next);
         assert.equal(edited.status,200);
         reviews.push({kind,target,id:saved.id});
       }
     }
   }
   const {page,errors}=await fixture(browser,width,{api:async action=>{
     if(action==="load")return call("load");
   }});
   page.setDefaultTimeout(11000);
   const item=q=>page.locator(q).first();
   const shot=async label=>page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"ratings-"+width+"-"+label+".png"});
   const rating=async(q,expected)=>{
     await item(q).waitFor();
     await page.waitForFunction(([q,value])=>document.querySelector(q)?.textContent.includes(value),[q,expected],{timeout:4000})
       .catch(async()=>assert.fail(q+" ожидалось "+expected+", получено "+(await item(q).textContent()).trim().slice(0,200)));
   };
   for(const [i,label] of ["4,5 · 2 отзыва","5 · 1 отзыв"].entries()){
     if(i){
       for(const {kind,target,id} of reviews){
         const report=await publish(riders[1],{kind:"report",target:["review",kind,target,id].join(":"),text:"Проверка скрытия"});
         const decision=await call("resolve",{target:report.id,reason:"Тест",decision:"hide"},"",{moderator:true});
         assert.equal(decision.status,200);
       }
       await page.reload();
     }
     await page.goto(origin+"/#/rentals");
     await rating("[data-rental-card=r1] .rental-meta",label);
     await rating("[data-rental-card=r2] .rental-meta","Пока нет оценок");
     await page.fill("#globalSearch","Дмитровка");
     await rating("#globalSearchDropdown [data-open-rental=r1] .search-dd-meta",label);
     await item("#globalSearchDropdown [data-open-rental=r1]").click();
     await rating("#modalBody .star-rating",label);
     await shot(i?"rental-hidden":"rental");
     await page.goBack();
     await page.waitForURL("**/search?*");
     await rating("#viewRoot [data-open-rental=r1]",label);
     await page.goto(origin+"/#/rentals");
     if(width<600)await item("[data-rentals-mobile=list]").click();
     await item("#rentalSearch").fill("Дмитровка");
     if(width<600)await item("[data-rentals-mobile=map]").click();
     await item(".ymap-div-icon[title*='Enduro Trail House']").click();
     await rating(".ymap-popup",label);
     await page.goto(origin+"/#/shops");
     await rating("[data-shop-card='"+product+"']",label);
     await page.fill("#globalSearch","GAERNE GX-J");
     await rating("#globalSearchDropdown [data-open-shop-product='"+product+"'] .search-dd-meta",label);
     await shot(i?"search-hidden":"search");
     await item("#globalSearchDropdown [data-open-shop-product='"+product+"']").click();
     await rating(".shop-product-hero .star-rating",label);
     await shot(i?"product-hidden":"product");
     if(i)assert.equal(await page.getByText("Исправлено",{exact:true}).count(),0);
   }
   assert.deepEqual(errors,[]);
   await page.close();
   db.close();
   console.log(width,"список, поиск, карта, карточки и скрытие OK");
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
