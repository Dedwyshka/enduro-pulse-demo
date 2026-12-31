const {test}=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm");
const fs=require("node:fs");
const code = require("./helpers/modules.cjs")("storage", "actions", "session", "dialogs", "modal-events", "account");
const section=(a,b)=>code.slice(code.indexOf(a),code.indexOf(b,code.indexOf(a)));
function tab(db, catalog=true){
  const messages=[];
  const localStorage={getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,v)};
  const state={session:{nick:"Demo"},favorites:{shops:[],rentals:[],events:[]},wishlist:[],seen:{},likedForumReplyKeys:[],likedReviewKeys:[]};
  const DATA={users:{Demo:{nick:"Demo",email:"private",phone:"private",birthday:"private",avatarUrl:"private",bannerUrl:"private"}},products:catalog?[{id:"sku"}]:[],events:[],rentals:[{id:"r1"},{id:"r2"}],forumPosts:[],news:[]};
  const ctx=vm.createContext({DATA,state,structuredClone,verifiedCatalog:catalog,localStorage,window:{localStorage},
    getCurrentUser:()=>DATA.users.Demo,requireAuth:()=>true,showToast:m=>messages.push(m),messages,
    renderActiveView(){},renderModalContent(){},renderLkPanel(){}});
  vm.runInContext(['const USERDATA_STORAGE_KEY="prefs";',section("function calcPasswordStrength","// Legacy demo"),
    section("function prefKey()", "function getCurrentUser()"),section("function toggleFavorite(","\n  }")+"\n  }","loadUserData()"].join("\n"),ctx);
  return ctx;
}
const key="prefs:user:Demo";
test("SAVE-01 недоступный каталог не удаляет сохранённые позиции",()=>{
 const db=new Map([[key,JSON.stringify({favorites:{shops:["sku"]},wishlist:[{productId:"sku"}]})]]);
 const t=tab(db,false);assert.ok(t.saveUserData());const saved=JSON.parse(db.get(key));
 assert.deepEqual(saved.favorites.shops,["sku"]);assert.equal(saved.wishlist.length,1);
});
test("SAVE-02 старая вкладка не отменяет добавление и удаление",()=>{
 const db=new Map(),a=tab(db),b=tab(db);a.toggleFavorite("rentals","r1");
 b.state.seen.test=1;b.saveUserData();assert.deepEqual(JSON.parse(db.get(key)).favorites.rentals,["r1"]);
 a.toggleFavorite("rentals","r1");b.toggleFavorite("rentals","r2");
 assert.deepEqual(JSON.parse(db.get(key)).favorites.rentals,["r2"]);
 assert.equal(JSON.parse(db.get(key)).seen.test,1);
});
test("SAVE-03 отказ записи отменяет избранное и не показывает успех",()=>{
 const t=tab(new Map());t.localStorage.setItem=()=>{throw Error("quota")};t.toggleFavorite("rentals","r1");
 assert.equal(t.state.favorites.rentals.length,0);assert.match(t.messages.at(-1),/не удал|не сохран/i);
});
test("SAVE-03 лайки отзывов и ответов переживают перезагрузку",()=>{
 const db=new Map(),a=tab(db);a.state.likedForumReplyKeys.push("f");a.state.likedReviewKeys.push("r");a.saveUserData();
 const b=tab(db);assert.equal(b.state.likedForumReplyKeys[0],"f");assert.equal(b.state.likedReviewKeys[0],"r");
});
test("SEC-02 обновление и последующий вход сохраняют локальные контакты и фото без пароля",()=>{
 const profile={nick:"Demo",email:"old@example.org",phone:"+71234567890",birthday:"1999-02-01",avatarUrl:"data:image/png;base64,AAAA",bannerUrl:"data:image/jpeg;base64,BBBB"};
 const db=new Map([[key,JSON.stringify({users:{Demo:{...profile,password:"unused"}}})]]);
 const a=tab(db);assert.equal(a.DATA.users.Demo.phone,profile.phone);a.saveUserData();
 assert.deepEqual(JSON.parse(db.get(key)).users.Demo,profile);
 a.DATA.users.Demo.phone="new";a.saveUserData();
 assert.deepEqual({...tab(db).DATA.users.Demo},{...profile,phone:"new"});
});
test("SEC-04 индикатор учитывает обе границы",()=>{
 const t=tab(new Map());for(const n of [6,11,12,128,129])assert.equal(t.calcPasswordStrength("Ab1!"+"x".repeat(n-4)).score===3,n>=12&&n<=128);
});
test("Новый профиль сохраняет значения по умолчанию при первой записи",()=>{
 const db=new Map(),a=tab(db);a.saveUserData();assert.ok(a.state.favorites);assert.ok(a.state.wishlist);
});
test("SEC-06 поздний ответ не меняет сессию и не закрывает новое окно",async()=>{
 const state={modal:{type:"auth"},session:null};
 let finish,login=false;
 const form={id:"authLoginForm",isConnected:true,classList:{contains:()=>false},querySelector:()=>({disabled:false})};
 const ctx=vm.createContext({state,localStorage:{getItem:()=>null},AbortController,e:{target:form,preventDefault(){}},
  document:{getElementById:()=>({value:"Demo",checked:true})},isLinkedOwnerEmail:async()=>false,
  riderRequest:async action=>action==="load"?{me:{nick:"Demo"}}:new Promise(resolve=>finish=resolve),
  completeLogin(){login=true;},getUserProfile:()=>({}),applyCommunity(){},renderActiveView(){}});
 vm.runInContext(section("const logoutKey=","async function logoutProfile"),ctx);
 vm.runInContext(section("let pendingAuth=","function openModal("),ctx);
 vm.runInContext("const authDialog={get pendingAuth(){return pendingAuth},set pendingAuth(value){pendingAuth=value}}",ctx);
 const pending=vm.runInContext("(async()=>{"+section("const method = {authLoginForm:", "      } finally {")+
 "      } finally {submit.disabled=false;} }})()",ctx);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(typeof finish,"function");
 vm.runInContext("cancelAuth()",ctx);
 form.isConnected=false;
 finish({nick:"Demo"});
 await pending;
 assert.equal(login,false);
});
test("Разные изменения двух вкладок сохраняются без возврата удалённого желания",()=>{
 const db=new Map([[key,JSON.stringify({wishlist:[{id:"w1",productId:"sku"}]})]]);
 const a=tab(db),b=tab(db);
 a.state.wishlist=[];a.saveUserData();
 b.state.wishlist.push({id:"w2",productId:"sku2"});b.saveUserData();
 assert.deepEqual(JSON.parse(db.get(key)).wishlist.map(x=>x.id),["w2"]);
});

test("Выход без сети переживает перезагрузку и повторяется один раз",async()=>{
 const db=new Map();
 function client(online){
   const t=tab(db);
   t.localStorage.removeItem=k=>db.delete(k);
   Object.assign(t,{calls:0,riderRequest:async action=>{
     assert.equal(action,"logout");t.calls++;return online?{}:null;
   },disconnectSiteAdminBrowser(){},expireRider(){t.state.session=null;},saveSession(){}});
   vm.runInContext(section("const logoutKey=","function switchPrefs"),t);
   return t;
 }
 const a=client(false);
 await a.logoutProfile();
 assert.equal(a.state.session,null);
 const b=client(true);
 assert.ok(b.logoutPending());
 await Promise.all([b.finishLogout(),b.finishLogout()]);
 assert.equal(b.calls,1);
 assert.equal(b.logoutPending(),false);
});
test("Изменения профиля обнаруживаются, две подписки на размер объединяются",()=>{
 const db=new Map(),a=tab(db),b=tab(db);
 const version=b.settingsVersion();
 a.DATA.users.Demo.city="Уфа";
 for(const [t,id] of [[a,"first"],[b,"second"]]){
   t.state.wishlist.push({id,productId:"sku",variantLabel:"42"});
   assert.ok(t.saveUserData());
 }
 assert.notEqual(b.settingsVersion(),version);
 assert.equal(JSON.parse(db.get(key)).wishlist.length,1);
});
test("При ошибке записи массовое удаление сохраняет список и историю отмены",()=>{
 const t=tab(new Map());
 vm.runInContext('const pendingBulkUndo=new Map();'+section("function getBulkEntry","function renderBulkChanges")+section("function deleteBulkKeys","bulkUndoButton.addEventListener"),t);
 t.state.favorites.rentals=["r1","r2"];
 t.localStorage.setItem=()=>{throw Error("quota")};
 t.deleteBulkKeys(["fav:rentals:r1","fav:rentals:r2"],"profile",false);
 assert.deepEqual(t.state.favorites.rentals,["r1","r2"]);
 assert.equal(vm.runInContext("pendingBulkUndo.size",t),0);
});

test("P1-04: офлайн-выход владельца переживает перезагрузку и требует подтверждения отзыва",async()=>{
  const db=new Map();
  function client(){
    const t=tab(db);
    t.localStorage.removeItem=k=>db.delete(k);
    Object.assign(t,{adminSession:{newsAdminToken:"private-bearer",newsAdminLogoutProof:"logout.only"},calls:0,
      clearSiteAdminSession(){t.state.session=null;},saveSession(){},
      disconnectSiteAdminBrowser:async(token,proof)=>{
        t.calls++;
        assert.equal(proof,"logout.only");
        return t.online===true;
      }});
    vm.runInContext(section("const logoutKey=","function switchPrefs"),t);
    return t;
  }
  const a=client();
  a.state.session={nick:"Owner",serverOwner:true};
  await a.logoutProfile();
  assert.equal(a.state.session,null);
  assert.match(a.messages.at(-1),/ждёт связи/);
  assert.ok(!JSON.stringify([...db]).includes("private-bearer"));
  const b=client();
  assert.ok(b.logoutPending());
  assert.equal(await b.finishLogout(),false);
  assert.ok(b.logoutPending());
  b.online=true;
  await Promise.all([b.finishLogout(),b.finishLogout()]);
  assert.equal(b.calls,2);
  assert.equal(b.logoutPending(),false);
});
