// Синтетический провайдер и реальный код обработки входа, никакой внешней сети.
const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const {fixture:database,localApi}=await import("../tests/fixture.mjs");
 const {env,db}=database({TELEGRAM_CLIENT_ID:"123",TELEGRAM_CLIENT_SECRET:crypto.randomUUID()}),api=localApi(env);
 const key=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",key.publicKey);
 const encode=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 const original=globalThis.fetch;
 globalThis.fetch=async(url,params)=>{
   if(url==="https://oauth.telegram.org/.well-known/jwks.json")return Response.json({keys:[{...jwk,kid:"local"}]});
   assert.equal(url,"https://oauth.telegram.org/token");assert.ok(params.body.get("code_verifier"));
   const now=Math.floor(Date.now()/1000);
   const payload=encode({alg:"RS256",kid:"local"})+"."+encode({iss:"https://oauth.telegram.org",aud:"123",sub:"synthetic",iat:now,exp:now+60});
   const signature=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key.privateKey,Buffer.from(payload));
   return Response.json({id_token:payload+"."+Buffer.from(signature).toString("base64url")});
 };
 try{
 let nick;
 for(const [width,mode] of [[390,"cancel"],[390,"first"],[1366,"repeat"]]){
   let token="";
   const {page,errors}=await fixture(browser,width,{api:async(action,request)=>{
     const {status,next,...body}=await api(action,request.postDataJSON(),token);if(next)token=next;
     return new Response(JSON.stringify(body),{status});
   }});
   page.on("pageerror",err=>console.error(err.message));
   await page.route("https://oauth.telegram.org/**",route=>{
     const u=new URL(route.request().url());
     assert.equal(u.searchParams.get("code_challenge_method"),"S256");
     const callback=origin+"/?state="+encodeURIComponent(u.searchParams.get("state"))+(mode==="cancel"?"&error=access_denied":"&code=test-only");
     return route.fulfill({contentType:"text/html; charset=utf-8",body:'<!doctype html><meta charset=utf-8><a id=return href="'+callback+'">Вернуться</a>'});
   });
   await page.goto(origin+"/#/forum");
   await page.getByText(/Тем пока нет/).waitFor();
   if(await page.locator("#authOpenBtn").count()===0){
     console.log(width,mode,"SKIP (режим единого профиля владельца без экрана входа)");
     assert.deepEqual(errors,[]);await page.close();continue;
   }
   await page.click("#authOpenBtn");await page.click('[data-telegram=login]');
   await page.locator("#return").click();
   await page.waitForURL(origin+"/#/forum");
   if(mode==="cancel"){
     await page.getByText("Вход через Telegram отменён.").waitFor();
     assert.equal(db.prepare("SELECT count(*) n FROM riders").get().n,0);
   }else{
     if(mode==="first")await page.click("dialog.club-dialog button");
     await page.locator("#profileBtn").waitFor();
     const current=await page.locator("#topbarNick").textContent();
     if(!nick)nick=current;else assert.equal(current,nick);
     assert.equal(db.prepare("SELECT count(*) n FROM riders").get().n,1);
   }
   assert.deepEqual(errors,[]);await page.close();console.log(width,mode,"OK");
 }
 }finally{globalThis.fetch=original;await browser.close();db.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
