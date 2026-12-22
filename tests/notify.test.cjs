const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
function context(){
 const ctx=vm.createContext({window:{},document:{addEventListener(){}}});
 vm.runInContext(fs.readFileSync("assets/riders.js","utf8"),ctx);
 const state={session:{nick:"Райдер"},notifications:[],seen:{},channelsConfig:{site:true},wishlist:[],favorites:{events:["e"]}};
 const ev={id:"e",title:"Старт",startDate:"2099-12-25",registrationStatus:"open",registrationLabel:"Открыто"};
 const DATA={events:[ev],forumPosts:[],news:[]},packets=[];
 const api=ctx.window.createRiderClub({state,DATA,saveUserData(){},renderNotifications(){},testTransport:m=>packets.push(m)});
 return {state,ev,api,packets};
}
test("EP-18 упоминание кириллицей, исключения, отписка и один пакет",()=>{
 const {state,api,packets}=context();
 const post={kind:"post",author:"Второй",text:"Зовём @райдер!",id:"p",created:1};
 api.apply({entries:[post]});
 assert.equal(state.notifications[0]?.targetId,"p");
 const comment={kind:"reply",author:"Второй",text:"@Райдер",target:"p",id:"r",created:2,replyTo:"Райдер"};
 api.apply({entries:[post,comment,{...post,id:"email",text:"user@райдер.рф @райдер123"},{...post,id:"own",author:"Райдер"}]});
 api.evaluate();
 assert.equal(state.notifications.length,2);
 assert.equal(packets.length,2);
 assert.deepEqual(Object.keys(packets[0]).sort(),["id","nav"]);
 state.channelsConfig.site=false;
 api.apply({entries:[{...post,id:"p2"}]});
 state.channelsConfig.site=true;
 api.evaluate();
 assert.equal(state.notifications.length,2);
 assert.equal(packets.length,2);
 api.apply({entries:[],hiddenIds:["p"]});
 assert.equal(state.notifications.length,0);
});
test("EP-18 дата и статус одним событием, устаревшие данные и снятие подписки",()=>{
 const {state,ev,api,packets}=context();
 api.evaluate();
 Object.assign(ev,{registrationStatus:"closed",registrationLabel:"Закрыто",stale:true});
 api.evaluate();assert.equal(state.notifications.length,0);
 ev.stale=false;
 api.evaluate();api.evaluate();
 assert.equal(state.notifications.length,1);
 assert.match(state.notifications[0].meta,/Закрыто/);
 ev.startDate="2099-12-30";ev.registrationStatus="open";ev.registrationLabel="Открыто";
 api.evaluate();assert.equal(state.notifications.length,2);
 assert.match(state.notifications[0].meta,/Открыто/);
 state.favorites.events=[];
 ev.startDate="2099-12-31";
 api.evaluate();
 state.favorites.events=["e"];
 api.evaluate();
 assert.equal(packets.length,2);
});
