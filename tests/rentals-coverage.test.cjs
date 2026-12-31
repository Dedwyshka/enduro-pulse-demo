const test=require("node:test"), assert=require("node:assert/strict");
const fs=require("fs"), vm=require("vm");
const read=f=>fs.readFileSync(f,"utf8");
const ctx=vm.createContext({window:{},EnduroModules:{}});
vm.runInContext(read("data.js"),ctx);
vm.runInContext(read("assets/app/home.js"),ctx);
const rentals=ctx.window.ENDURO_DATA.rentals;
test("Главная: фото, подпись, цена и выбранная база совпадают для всех ID",()=>{
 const state={};
 const home=ctx.EnduroModules.home({DATA:{rentals,events:[],forumPosts:[]},catalogStore:{shopCatalogProducts:[]},state,viewRoot:{addEventListener(){}},esc:String,uiIcon:()=>"",moscowDay:()=>"",getEntityImages:()=>[],getSortedNews:()=>[],newsSource:{},forumNotice:()=>"",formatRentalMinPrice:r=>"price-"+r.id});
 for(const r of [...rentals,{...rentals[0],missing:true}]){
   state.featuredRentalId=r.missing?"gone":r.id;
   const html=home.renderHomeView();
   assert.equal((html.match(/data-cover-location=/g)||[]).length,rentals.length);
   assert.ok(html.includes('aria-pressed="true" data-cover-location="'+r.id+'"'));
   assert.ok(html.includes('data-open-rental="'+r.id+'"')&&html.includes("price-"+r.id));
   assert.ok(html.includes('class="location-image is-current" data-location-image="'+r.id+'"'));
   assert.ok(fs.existsSync(r.photo));
   assert.ok(html.includes('data-location-image="'+r.id+'" src="'+r.photo+'"'));
   assert.ok(html.includes('data-nav-jump="rentals"') && html.includes('data-nav-jump="events"'));
   assert.ok(!html.includes('<select id="base"'));
 }
});
test("Календарь не вставляет карту прокатов или событий",()=>{
 assert.equal(read("assets/app/events.js").includes("club.mapPanel("),false);
});
test("Парк: отдельная карточка на каждую модель, источники и статусы",()=>{
 for(const r of rentals){
   assert.ok(r.fleetSource?.startsWith("https://"),r.id);
   assert.equal(r.bikes.length,new Set(r.bikes.map(b=>b.name)).size);
   assert.ok(r.bikes.every(b=>!b.name.includes(" / ") && !b.name.includes("₽")));
 }
 assert.ok(rentals.find(r=>r.id==="r19").bikes.length>=10);
 assert.ok(rentals.find(r=>r.id==="r2").bikes.some(b=>b.name==="KEWS K16 NB300"));
 assert.equal(rentals.find(r=>r.id==="r26").bikes.length,0);
});

test("Прокаты переключаются раз в 15 минут, ручной выбор сбрасывает таймер",async()=>{
 const listeners={}, addEventListener=(name,fn)=>listeners[name]=fn;
 const document={addEventListener,body:{classList:{contains:()=>false}}};
 const state={activeTab:"home",featuredRentalId:"r2"};
 let timer,steps=0;
 const sandbox={EnduroModules:{},window:{addEventListener},document,
   setTimeout(fn,ms){assert.equal(ms,900000);return timer=fn},
   clearTimeout(id){if(timer===id)timer=null}};
 vm.runInNewContext(read("assets/app/interaction.js"),sandbox);
 sandbox.EnduroModules.interaction({state,viewRoot:{addEventListener,querySelector(selector){
   assert.equal(selector,'[data-location-step="1"]');return {click(){steps++}};
 }}});
 const first=timer;
 await listeners.click({target:{closest:s=>s==="[data-cover-location]"?{dataset:{coverLocation:"r2"}}:null}});
 assert.notEqual(timer,first);
 timer();timer();assert.equal(steps,2);
 state.modal={type:"rental"};timer();assert.equal(steps,2);
 document.hidden=true;listeners.visibilitychange();assert.equal(timer,null);
 document.hidden=false;listeners.visibilitychange();state.modal=null;timer();assert.equal(steps,3);
});
