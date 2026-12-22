const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const {fixture:database,localApi}=await import("../tests/fixture.mjs");
 const engine=process.argv[2]||"chromium";
 const browser=await pw[engine].launch();
 console.log(engine,browser.version());
 const {env,db}=database(),call=localApi(env);
 const sessions=[],attempts=[];
 async function profile(width,nick){
   const {next}=await call("register",{nick,password:crypto.randomUUID()});
   let offline=false;
   const item=await fixture(browser,width,{api:async(action,request)=>{
     if(offline)return new Response("{}",{status:503});
     const {status,...body}=await call(action,request.postDataJSON(),next);
     if(action==="publish"&&request.postDataJSON().kind==="post"){
       attempts.push(request.postDataJSON().operation);
       // Сервер принял запись, но ответ до клиента не дошёл.
       if(attempts.length===1&&status===200)return new Response("",{status:503});
     }
     return new Response(JSON.stringify(body),{status});
   }});
   item.page.setDefaultNavigationTimeout(20000);
   sessions.push(item);
   item.page.on("pageerror",err=>console.error(err.stack));
   return {page:item.page,connection:ok=>{offline=!ok}};
 }
 try{
  const {page:a,connection}=await profile(390,"PilotOne"),{page:b}=await profile(1366,"PilotTwo");
  await a.goto(origin+"/#/forum");
  await a.getByText(/Тем пока нет/).waitFor();
  await a.fill("#forumPostText","Синтетическая тема");
  await a.locator("#forumComposerForm [type=submit]").click();
  await a.getByText(/Результат неизвестен/).waitFor();
  assert.equal(await a.inputValue("#forumPostText"),"Синтетическая тема");
  await a.locator("#forumComposerForm [type=submit]").click();
  await a.locator(".forum-post").waitFor();
  assert.ok(attempts[0]);
  assert.deepEqual(attempts,[attempts[0],attempts[0]]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM entries WHERE kind='post'").get().n,1);
  const id=await a.locator(".forum-post").getAttribute("data-forum-id");
  await a.locator("[data-toggle-forum-thread]").click();
  await a.fill(".forum-reply-input","Не теряй черновик");
  await b.goto(origin+"/#/forum/"+id);
  await b.locator("[data-sticker=flag]").click();
  await b.fill(".forum-reply-input","Сообщение один");
  await b.locator(".forum-reply-form [type=submit]").click();
  await a.locator(".forum-chat").getByText("Сообщение один",{exact:true}).waitFor({timeout:15500});
  assert.equal(await a.inputValue(".forum-reply-input"),"Не теряй черновик");
  assert.equal(await a.locator(".forum-chat .forum-sticker").count(),1);
  connection(false);
  await a.evaluate(()=>window.dispatchEvent(new Event("online")));
  await a.locator("[data-retry-forum]").waitFor();
  await b.fill(".forum-reply-input","Сообщение два");
  await b.locator(".forum-reply-form [type=submit]").click();
  await b.getByText("Сообщение два",{exact:true}).waitFor();
  connection(true);
  await a.evaluate(()=>window.dispatchEvent(new Event("online")));
  await a.locator(".forum-chat").getByText("Сообщение два",{exact:true}).waitFor();
  assert.equal(await a.locator(".forum-chat .comment-box").count(),2);
  assert.equal(await a.inputValue(".forum-reply-input"),"Не теряй черновик");
  await a.locator("#notifToggle").click();
  assert.equal(await a.locator(".notif-item.is-unread").count(),2);
  await a.locator("#markAllRead").click();
  await a.locator("#notifToggle").click();
  for(const [w,page] of [[390,a],[1366,b]]){
    await page.locator(".forum-thread").scrollIntoViewIfNeeded();
    await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage4-"+w+"-chat.png"});
    await page.reload();await page.locator(".forum-post").waitFor();
  }
  await a.locator("#notifToggle").click();
  assert.equal(await a.locator(".notif-item").count(),2);
  assert.equal(await a.locator(".notif-item.is-unread").count(),0);
  assert.equal(await b.locator(".forum-chat .comment-box").count(),2);
  await b.locator('[data-report-key="forum:'+id+'"]').click();
  await b.fill("#reportDetails","Синтетическая жалоба");
  await b.locator("#reportForm [type=submit]").click();
  await b.locator("#reportForm").waitFor({state:"detached"});
  const mod=(action,data)=>call(action,data,"",{moderator:true});
  const {reports}=await mod("reports",{});
  assert.equal(reports.length,1);assert.equal(reports[0].context.id,id);
  const target=reports[0].id;
  assert.equal((await mod("resolve",{target,decision:"hide",reason:"Проверка"})).status,200);
  await b.reload();await b.getByText(/Тем пока нет/).waitFor();
  assert.equal((await mod("resolve",{target,decision:"restore",reason:"Проверка"})).status,200);
  await b.reload();await b.locator(".forum-post").waitFor();
  assert.equal(await b.locator(".forum-chat .comment-box").count(),2);
  console.log("EP-16 OK");
 }finally{await browser.close();db.close()}
 for(const item of sessions)assert.deepEqual(item.errors,[]);
}
run().catch(e=>{console.error(e);process.exitCode=1});
