// На первой странице нет ни одной публикации автора, за которым наблюдаем.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const {fixture:database,localApi}=await import("../tests/fixture.mjs");
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
 for(const width of [390,1366]){
   const {env,db}=database(),call=localApi(env),nick="ArchiveRider";
   const author=await call("register",{nick,password:crypto.randomUUID()});
   const viewer=await call("register",{nick:"ForumReader",password:crypto.randomUUID()});
   const put=db.prepare("INSERT INTO entries VALUES (?,?,?,?,?,?)");
   const line=(id,kind,target,by,when)=>put.run(id,kind,target,by,JSON.stringify({text:"Запись "+id}),when);
   line("old","post","",nick,1);
   line("parent","post","",viewer.nick,2);
   for(let i=0;i<3;i++)line("advice"+i,"reply","parent",nick,i+3);
   for(let i=0;i<2001;i++)line("more"+i,"reply","parent",viewer.nick,i+10);
   await call("respect",{as:viewer.nick,vote:true,target:nick},viewer.next);
   await call("join",{as:nick,target:"e2",join:true},author.next);
   const {page,errors}=await fixture(browser,width,{api:(action,req)=>call(action,req.postDataJSON(),viewer.next)});
   page.setDefaultTimeout(15000);
   const shot=async label=>page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"awards-"+width+"-"+label+".png"});
   const shown=async expected=>{
     await page.locator(".rider-page").waitFor();
     const titles=await page.locator(".award").allTextContents();
     assert.deepEqual(titles,expected);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   };
   await page.goto(origin+"/#/profile/"+nick);
   await page.locator(".award").first().waitFor();
   const earned=["Автор","Наставник","Признание"];
   await shown(earned);
   await shot("archive");
   await page.locator("[data-older-entries]").click();
   await page.locator("[data-older-entries]").waitFor({state:"detached"});
   await shown(earned);
   await page.getByText("Запись old",{exact:false}).first().waitFor();
   const visibility=async(pub,awards)=>{
     assert.equal((await call("visibility",{as:nick,public:pub,awards},author.next)).status,200);
     await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
   };
   await visibility(true,false);
   await page.locator(".achievements").waitFor({state:"detached"});
   await shown([]);
   await shot("private");
   await visibility(false,true);
   await page.getByText("Пользователь ограничил доступ",{exact:false}).waitFor();
   assert.equal(await page.locator(".award").count(),0);
   await visibility(true,true);
   await page.locator(".award").first().waitFor();
   await shown(earned);
   await page.reload();
   await page.locator(".award").first().waitFor();
   await shown(earned);
   assert.deepEqual(errors,[]);
   console.log(width,"загрузка архива, без повторов и частных отметок, скрытие и возврат OK");
   await page.close();
   db.close();
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
