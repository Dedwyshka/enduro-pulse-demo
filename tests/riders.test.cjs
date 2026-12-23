const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function club(garage,session) {
  const scope=vm.createContext({window:{},document:{addEventListener(){}}});
  for(const name of ["market.js","bike-parts.js","riders-garage.js","riders-map.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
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
 for(const name of ["market.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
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
 for(const name of ["market.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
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
 for(const name of ["market.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
 const state={session:{nick:"Demo"},wishlist:[],notifications:[],channelsConfig:{site:true},seen:{}};
 const api=scope.window.createRiderClub({state,DATA:{events:[],forumPosts:[],news:[]},saveUserData(){},renderNotifications(){}});
 api.apply({entries:Array.from({length:85},(_,i)=>({id:"r"+i,created:85-i,kind:"reply",author:"A",replyTo:"Demo",text:"Ответ",target:"p"}))});
 assert.equal(state.notifications.length,80);
 assert.equal(state.notifications[0].id,"r0");
 assert.equal(state.notifications.at(-1).id,"r79");
});

test("Открытая вкладка удаляет скрытую тему и принимает её после возврата",()=>{
 const scope=vm.createContext({window:{},document:{addEventListener(){}}});
 for(const name of ["market.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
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

test("Свежий склад без цены создаёт одно оповещение с одним ID в двух вкладках",()=>{
  const scope=vm.createContext({window:{},document:{addEventListener(){}}});
  for(const name of ["market.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
  const ts=new Date().toISOString();
  const offer={inStock:true,price:200,stockCheckedAt:ts,lastAttemptedAt:ts,priceCheckedAt:"2020-01-01"};
  const state=()=>({session:{nick:"Demo"},wishlist:[
    {mode:"instock",id:"w1",productId:"p",variantLabel:"42"},
    {mode:"below",id:"w2",productId:"p",variantLabel:"42",targetPrice:300}
  ],notifications:[],channelsConfig:{site:true},seen:{"price:w1":{available:false},"price:w2":{price:400,available:false}}});
  const a=state(),b=state();
  for(const s of [a,b]){
    const api=scope.window.createRiderClub({state:s,DATA:{events:[],products:[{id:"p",name:"Тест",variants:[{label:"42",offers:[offer]}]}]},saveUserData(){},renderNotifications(){}});
    api.evaluate();
    assert.equal(s.notifications.length,1);
    assert.equal(s.notifications[0].meta,"42 · В наличии");
    api.evaluate();
    assert.equal(s.notifications.length,1);
  }
  assert.equal(a.notifications[0].id,b.notifications[0].id);
});

test("P1-05: архив, повторный запрос и перезагрузка сохраняют 80 свежих ответов",()=>{
  const state={session:{nick:"Demo"},wishlist:[],notifications:[],channelsConfig:{site:true},seen:{}};
  const client=state=>{
    const scope=vm.createContext({window:{},document:{addEventListener(){}}});
    for(const name of ["market.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
    return scope.window.createRiderClub({state,DATA:{events:[],forumPosts:[],news:[]},saveUserData(){},renderNotifications(){}});
  };
  const page=(start,count)=>Array.from({length:count},(_,i)=>({id:"r"+(start+i),created:1000-start-i,kind:"reply",author:"A",replyTo:"Demo",text:"Ответ",target:"p"}));
  const recent=page(0,85), archive=page(85,80);
  const api=client(state);
  api.apply({entries:recent,nextCursor:"r84"});
  state.notifications[1].unread=false;
  const before=JSON.stringify(state.notifications);
  api.apply({entries:archive},true);
  api.evaluate();
  assert.equal(state.notifications[0].id,"r0");
  assert.equal(JSON.stringify(state.notifications),before);
  api.apply({entries:[...recent,recent[0]]});
  assert.equal(JSON.stringify(state.notifications),before);
  const saved=structuredClone(state), restart=client(saved);
  restart.apply({entries:recent});
  restart.apply({entries:archive},true);
  assert.equal(JSON.stringify(saved.notifications),before);
  restart.apply({entries:[...recent,{...recent[0],id:"new",created:2000}]});
  assert.equal(saved.notifications.length,80);
  assert.equal(saved.notifications[0].id,"new");
  assert.equal(saved.notifications.at(-1).id,"r78");
});

test("P1-05: серверное время определяет порядок ответов даже при перемешанной выдаче",()=>{
  const scope=vm.createContext({window:{},document:{addEventListener(){}}});
  for(const name of ["market.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
  const state={session:{nick:"Demo"},wishlist:[],notifications:[],channelsConfig:{site:true},seen:{}};
  const api=scope.window.createRiderClub({state,DATA:{events:[],forumPosts:[],news:[]},saveUserData(){},renderNotifications(){}});
  api.apply({entries:[1,3,2,2].map(n=>({id:"r"+n,created:n,kind:"reply",author:"A",replyTo:"Demo",text:"Ответ",target:"p"}))});
  assert.deepEqual(state.notifications.map(x=>x.id),["r3","r2","r1"]);
});

test("Карта месячного списка отличает отсутствие координат от отсутствия событий",()=>{
 const api=club([]);
 const missing={title:"Без адреса",coords:{lat:96,lng:37}};
 const noCoordsHtml=api.mapPanel([missing]);
 assert.match(noCoordsHtml,/0 из 1/);
 assert.match(noCoordsHtml,/Без координат: 1 — организатор не указал точку/);
 assert.match(api.mapPanel([]),/0 из 0/);
 const mixed=api.mapPanel([missing,{city:"Уфа"},{coords:{lat:55,lng:37}}]);
 assert.match(mixed,/2 из 3/);
 assert.match(mixed,/Без координат: 1/);
 assert.match(mixed,/Район события · 1/);
});
