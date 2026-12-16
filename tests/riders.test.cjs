const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function club(garage,session) {
  const scope=vm.createContext({window:{},document:{addEventListener(){}}});
  for(const name of ["bike-parts.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
  return scope.window.createRiderClub({state:{garage,session,favorites:{events:[]},wishlist:[],seen:{}},saveUserData(){},renderNotifications(){},esc:String,DATA:{forumPosts:[],news:[],events:[]}});
}
test("Артикул, модель и годы сверяются одновременно",()=>{
  const filter={name:"Фильтр HF655",brand:"HIFLO"};
  const model="KTM 250 EXC-F";
  const api=club([{model,year:2010}]);
  assert.ok(api.fit(filter).confirmed);
  assert.ok(!api.fit({...filter,brand:"NIBBI"}).confirmed);
  assert.ok(!club([{model,year:2022}]).fit(filter).confirmed);
  assert.ok(!club([{model:"KTM",year:2010}]).fit(filter).confirmed);
  assert.ok(!api.fit({...filter,name:"Фильтр HF655C"}).confirmed);
});
test("Точка от организатора приоритетнее ориентира, неизвестные города без выдуманных точек",()=>{
  const api=club([]);
  const exact={city:"Уфа",coords:{lat:54.76,lng:55.87}};
  assert.equal(api.locateEvent(exact),exact);
  assert.equal(api.locateEvent({city:"УФА"}).place,"Уфа");
  assert.equal(api.locateEvent({city:"Не указан"}),null);
  assert.equal(api.locateEvent({id:"e10"}).place,"Брёхово");
});

test("В шапке профиля только достижения без рейтинга и баллов",()=>{
  const nick="Райдер";
  const api=club([],{nick});
  api.apply({entries:[
    {kind:"post",author:nick,id:"first"},
    {kind:"post",author:"Второй",id:"other"},
    {kind:"reply",author:nick,target:"other",id:"reply"}
  ],joins:[{event:"e2",count:3,mine:true}],reputation:[{recipient:nick,total:1}]});
  const badges=api.achievements({nick},true);
  assert.match(badges,/awards-compact/);
  assert.match(api.achievements({nick},false),/awards-compact/);
  assert.match(api.achievements({nick,awardStyle:"patch"},true),/awards-patch/);
  assert.equal(api.awardStyle({awardStyle:"compact"}),"compact");
  assert.doesNotMatch(badges,/место|балл|рейтинг|award-score/i);
  assert.match(badges,/Автор/);
  assert.match(badges,/На старте/);
  assert.match(api.joinButton({id:"e2"}),/Снять отметку · 3/);
  assert.doesNotMatch(api.achievements({nick:"Другой"},false),/На старте/);
  api.resetSession();
  assert.match(api.joinButton({id:"e2"}),/Участвую · 3/);
  assert.match(badges,/Признание/);
  assert.doesNotMatch(badges,/Наставник/);
  assert.match(api.achievements({nick,awardStyle:"progress"},true),/1 \/ 3/);
  assert.match(api.respectButton(nick),/Полезный автор/);
  assert.doesNotMatch(api.achievements({nick},false),/data-profile-tab/);
});

test("Карта заездов без определения расстояний",()=>{
  const api=club([]);
  const html=api.mapPanel([{city:"Уфа",title:"Заезд"}]);
  assert.match(html,/1 из 1/);
  assert.doesNotMatch(html,/clubRadius|data-locate|От Москвы|Расстояние/);
});
test("Появление и скидка срабатывают только при переходе",()=>{
 const scope=vm.createContext({window:{},document:{addEventListener(){}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets/riders.js"),"utf8"),scope);
 const now=new Date().toISOString();
 const offer={inStock:true,price:100,oldPrice:150,priceCheckedAt:now,stockCheckedAt:now,lastAttemptedAt:now};
 const state={session:{nick:"Demo"},wishlist:["discount","instock","below"].map(mode=>({mode,id:mode,productId:"p",variantLabel:"42",targetPrice:90})),notifications:[],channelsConfig:{site:true},seen:{}};
 const api=scope.window.createRiderClub({state,DATA:{events:[],products:[{id:"p",variants:[{label:"42",offers:[offer]}]}]},saveUserData(){},renderNotifications(){}});
 api.evaluate();offer.price=110;api.evaluate();assert.equal(state.notifications.length,0);
 offer.price=85;
 offer.stockCheckedAt="2020-01-01";api.evaluate();
 assert.equal(state.notifications.length,0);
 assert.equal(state.seen["price:below"].price,110);
 offer.stockCheckedAt=now;api.evaluate();assert.equal(state.notifications.length,2);
 offer.inStock=false;api.evaluate();offer.inStock=true;offer.price=105;api.evaluate();assert.equal(state.notifications.length,3);
 assert.match(state.notifications[0].id,/instock/);
});
test("Повторная отрисовка не перебирает 2000 постов",()=>{
 const scope=vm.createContext({window:{},document:{addEventListener(){}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets/riders.js"),"utf8"),scope);
 const DATA={forumPosts:[]};
 const api=scope.window.createRiderClub({state:{},DATA});
 api.apply({entries:Array.from({length:2000},(_,i)=>({id:"id"+i,created:2000-i,kind:"post",author:"Demo"}))});
 assert.equal(DATA.forumPosts.length,2000);
 let count=0;
 for(const p of DATA.forumPosts){
   const id=p.id;Object.defineProperty(p,"id",{get(){count++;return id}});
 }
 api.merge();
 assert.equal(count,0);
});

test("Из 85 новых ответов остаются 80 самых свежих",()=>{
 const scope=vm.createContext({window:{},document:{addEventListener(){}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets/riders.js"),"utf8"),scope);
 const state={session:{nick:"Demo"},wishlist:[],notifications:[],channelsConfig:{site:true},seen:{}};
 const api=scope.window.createRiderClub({state,DATA:{events:[],forumPosts:[],news:[]},saveUserData(){},renderNotifications(){}});
 api.apply({entries:Array.from({length:85},(_,i)=>({id:"r"+i,created:85-i,kind:"reply",author:"A",replyTo:"Demo",text:"Ответ",target:"p"}))});
 assert.equal(state.notifications.length,80);
 assert.equal(state.notifications[0].id,"r0");
 assert.equal(state.notifications.at(-1).id,"r79");
});

test("Открытая вкладка удаляет скрытую тему и принимает её после возврата",()=>{
 const scope=vm.createContext({window:{},document:{addEventListener(){}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets/riders.js"),"utf8"),scope);
 const DATA={forumPosts:[],news:[],events:[]};
 const api=scope.window.createRiderClub({state:{},DATA});
 const entries=[{id:"p",kind:"post",created:1,author:"Demo"},{id:"r",kind:"reply",target:"p",created:2,author:"Demo"}];
 api.apply({entries});
 assert.equal(DATA.forumPosts[0].replies.length,1);
 assert.ok(api.apply({entries:[],hiddenIds:["p"]}));
 assert.equal(DATA.forumPosts.length,0);
 api.apply({entries,hiddenIds:[]});
 assert.equal(DATA.forumPosts[0].replies.length,1);
});
