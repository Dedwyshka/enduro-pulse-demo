const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict");
async function run(){
 const {fixture:database}=await import("../tests/fixture.mjs");
 const {handleAdminRequest}=await import("../cloudflare/admin.mjs");
 const engine=process.argv[2]||"chromium";
 const browser=await pw[engine].launch();
 console.log(engine,browser.version());
 const {env,db}=database();
 const sessions=[];
 async function profile(width){
   let cookie="";
   const item=await fixture(browser,width,{api:async(action,request)=>{
     const response=await handleAdminRequest(new Request("https://unit.test/api/riders/"+action,{
       method:"POST",headers:{origin:globalThis.EnduroDeployment.siteOrigin,"content-type":"application/json",cookie},body:request.postData()
     }),env);
     if(response.headers.has("set-cookie"))cookie=response.headers.get("set-cookie").split(";")[0];
     return response;
   }});
   item.page.setDefaultTimeout(15000);
   sessions.push(item);
   item.page.on("pageerror",err=>console.error(err.message));
   return item.page;
 }
 try{
  const a=await profile(390),b=await profile(1366);
  const nick="RiderLocal",password=crypto.randomUUID();
  await a.goto(origin+"/#/forum");
  await a.locator("#authOpenBtn").click();
  await a.locator('[data-auth-tab="register"]').click();
  assert.equal(await a.locator("#regAvatarFile").count(),0);
  await a.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage2-1-register.png"});
  await a.fill("#regNick",nick);await a.fill("#regPassword",password);await a.fill("#regPasswordConfirm",password);
  assert.equal(await a.locator("#regLegalConsent").isChecked(),false);
  await a.locator("#authRegisterForm [type=submit]").click();
  await a.locator("#regConsentError:not(.hidden)").waitFor();
  assert.equal(await a.locator("#regLegalConsent").getAttribute("aria-invalid"),"true");
  assert.equal(await a.locator("dialog.club-dialog").count(),0);
  await a.locator("#regLegalConsent").check();
  await a.locator("#regConsentError.hidden").waitFor({state:"attached"});
  await a.locator("#authRegisterForm [type=submit]").click();
  await a.locator("dialog.club-dialog button").click();
  const star='[data-fav-rental="r1"]';
  await a.goto(origin+"/#/rentals");
  await a.locator(star).first().click();await a.reload();
  await a.locator(star+'[aria-pressed=true]').first().waitFor();
  await a.goto(origin+"/#/forum");
  await a.fill("#forumPostText","Синтетическая тема");
  await a.locator("#forumComposerForm [type=submit]").click();
  await a.locator(".forum-post").waitFor();
  await a.goto(origin+"/#/profile/"+nick);
  await a.locator(".rider-edit").click();
  await a.fill("#setBike","KTM 250 EXC-F 2010");
  await a.locator('[data-settings-tab="appearance"]').click();
  await a.locator('[data-set-banner-draft="gfx:topo"]').click();
  await a.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage2-2-preview.png"});
  await a.locator('[data-set-banner-draft="blank"]').click();
  await a.locator('[data-settings-tab="privacy"]').click();
  await a.locator('label[for="privAwards"]').click();
  await a.locator("#accountSettingsForm [type=submit]").click();
  await a.locator("#accountSettingsForm").waitFor({state:"detached"});
  await a.reload();
  await a.getByText("KTM 250 EXC-F 2010",{exact:false}).first().waitFor();
  assert.equal(await a.locator(".profile-banner svg.banner-gfx-svg").count(),0);
  // U41. Проверяем передачу из профиля без создания записи в гараже.
  await a.goto(origin+"/#/shops");
  await a.getByText("Мой гараж",{exact:true}).first().click();
  await a.getByText("Из профиля · KTM 250 EXC-F 2010",{exact:true}).waitFor();
  assert.equal(await a.locator("[data-bike-remove]").count(),0);
  await a.locator('[data-fit="verified"]').click();
  const fit=a.locator(".fit-good").first();
  await fit.waitFor();
  // WebKit откладывает отрисовку текста карточки за экраном (content-visibility).
  await a.waitForFunction(()=>{
    const label=document.querySelector(".fit-good");
    if(!label)return false;
    const rect=label.getBoundingClientRect();
    if(rect.top<0||rect.bottom>innerHeight){
      label.scrollIntoView({block:"center",behavior:"instant"});
      return false;
    }
    return label.innerText.trim().length>0;
  });
  assert.match(await fit.innerText(),/KTM 250 EXC-F.*2010/);
  await a.waitForFunction(()=>{
    const card=document.querySelector(".fit-good")?.closest("[data-shop-card]");
    return card && (card.innerText.includes("Фото недоступно") || card.querySelector("img")?.naturalWidth>0);
  });
  await a.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage2-4-bike.png"});
  await b.goto(origin+"/#/shops");
  await b.locator("[data-shop-card]").first().waitFor();
  assert.equal(await b.locator('[data-fit="verified"],.fit-good').count(),0);
  await b.goto(origin+"/#/profile/"+nick);
  await b.locator(".rider-page").waitFor();
  assert.equal(await b.locator(".achievements").count(),0);
  assert.equal(await b.getByText("KTM 250 EXC-F 2010").count(),0);
  await b.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage2-3-visitor.png"});
  await b.goto(origin+"/#/forum");
  assert.equal(await b.locator(".achievements").count(),0);
  await b.locator("#authOpenBtn").click();
  await b.fill("#loginIdentifier",nick);await b.fill("#loginPassword",password);
  await b.locator("#authLoginForm [type=submit]").click();
  await b.locator("#authLoginForm").waitFor({state:"detached"});
  await b.goto(origin+"/#/rentals");
  await b.locator(star+'[aria-pressed=true]').first().waitFor();
  await b.goto(origin+"/#/profile/"+nick);
  await b.locator(".rider-edit").click();
  await b.locator("[data-logout-all]").click();
  await b.locator("#authOpenBtn").waitFor();
  await a.reload();await a.locator("#authOpenBtn").waitFor();
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n,0);
  console.log("EP-05 EP-08 OK");
 }catch(err){
   for(const {page} of sessions)console.error(page.url(),await page.locator("#toast").textContent().catch(()=>""),await page.locator("form:visible").evaluateAll(els=>els.map(e=>e.id)));
   throw err;
 }finally{await browser.close();db.close()}
 for(const item of sessions)assert.deepEqual(item.errors,[]);
}
run().catch(e=>{console.error(e);process.exitCode=1});
