import {createHash} from "node:crypto";
import {test} from "node:test";
import {strict as assert} from "node:assert";
import {DatabaseSync} from "node:sqlite";
import {Riders} from "./community.mjs";
import {CoverHistory,handleAdminRequest} from "./admin.mjs";

import {fixture,localApi} from "../tests/fixture.mjs";
export {fixture};
test("Регистрация, изоляция, публикация, жалоба и одноразовое восстановление",async()=>{
  const {db,env}=fixture();
  const call=async(action,data={},cookie="")=>{
    const response=await handleAdminRequest(new Request("https://unit.test/api/riders/"+action,{method:"POST",
      headers:{origin:"https://dedwyshka.github.io","content-type":"application/json",cookie},body:JSON.stringify(data)}),env);
    return {status:response.status,body:await response.json(),cookie:response.headers.get("set-cookie")?.split(";")[0]};
  };
  const nick="Rider_77",password=crypto.randomUUID();
  const a=await call("register",{nick,password});
  assert.equal(a.status,200);assert.ok(a.cookie);assert.ok(a.body.recovery);assert.ok(!a.body.next);
  assert.notEqual(db.prepare("SELECT pw FROM riders").get().pw,password);
  assert.equal((await call("load",{},a.cookie)).body.me.nick,nick);
  assert.equal((await call("publish",{kind:"post",text:"hello",as:nick})).status,401);
  assert.equal((await call("publish",{kind:"post",text:"hello",as:nick},a.cookie)).status,200);
  assert.equal((await call("publish",{kind:"report",target:"test",text:"private",as:nick},a.cookie)).status,200);
  assert.equal((await call("load")).body.entries.length,1);
  assert.ok(!("reports" in (await call("load")).body));
  assert.equal((await call("reports",{moderator:true},a.cookie)).status,403);
  const adminReq=(path,options={})=>handleAdminRequest(new Request("https://unit.test"+path,options),env);
  assert.ok(!(await (await adminReq("/reports")).text()).includes("private"));
  env.ADMIN_PASSWORD_SHA256=createHash("sha256").update(password).digest("hex");
  const owner=await adminReq("/login",{method:"POST",headers:{origin:"https://unit.test"},body:new URLSearchParams({username:"Owner",password})});
  const cookie=owner.headers.get("set-cookie").split(";")[0];
  const reports=async()=>{
    const page=await adminReq("/reports",{headers:{cookie}});
    assert.equal(page.headers.get("referrer-policy"),"same-origin");
    return page.text();
  };
  const html=await reports();
  assert.ok(html.includes("private"));
  const id=html.match(/name="id" value="([^"]+)"/)[1];
  assert.equal((await adminReq("/reports",{method:"POST",headers:{cookie,origin:"https://unit.test"},body:new URLSearchParams({id,decision:"dismiss",reason:"Материал не найден"})})).status,303);
  assert.ok(!(await reports()).includes("private"));
  assert.equal((await call("load")).body.entries.length,1);
  const payload={nick,password:crypto.randomUUID(),code:a.body.recovery};
  const b=await call("recover",payload);
  assert.equal(b.status,200);assert.notEqual(b.body.recovery,payload.code);
  assert.equal((await call("recover",payload)).status,401);
  assert.equal((await call("load",{},a.cookie)).body.me,undefined);
  assert.equal((await call("login",{nick,password:payload.password})).status,200);
  await call("logout",{},b.cookie);
  assert.equal((await call("load",{},b.cookie)).body.me,undefined);
});

test("SEC-01 гость видит только числа, участник видит свою отметку",async()=>{
 const {env,db}=fixture();
 db.exec("INSERT INTO joins VALUES ('a','Demo'),('a','Other'),('b','Other')");
 const api=async(action,data={},cookie="")=>handleAdminRequest(new Request("https://unit.test/api/riders/"+action,{method:"POST",
 headers:{origin:"https://dedwyshka.github.io","content-type":"application/json",cookie},body:JSON.stringify(data)}),env);
 const guest=await (await api("load")).json();
 assert.deepEqual(guest.joins,[{event:"a",count:2},{event:"b",count:1}]);
 const login=await api("register",{nick:"Demo",password:crypto.randomUUID()});
 const own=await (await api("load",{},login.headers.get("set-cookie").split(";")[0])).json();
 assert.deepEqual(own.joins,[{event:"a",count:2,mine:true},{event:"b",count:1,mine:false}]);
 assert.doesNotMatch(JSON.stringify(own),/Other/);
});
test("SEC-05 перевыпуск резервного кода требует текущий пароль и заменяет старый код",async()=>{
 const {env}=fixture();const action=async(action,data,token)=>env.RIDERS.getByName("community").fetch("https://unit.test",{method:"POST",body:JSON.stringify({action,data,token})});
 const password=crypto.randomUUID(),nick="Demo";
 const {next,recovery}=await (await action("register",{nick,password})).json();
 assert.equal((await action("renewRecovery",{as:nick,password:"invalid"},next)).status,401);
 const renewed=await (await action("renewRecovery",{as:nick,password},next)).json();
 assert.ok(renewed.recovery&&renewed.recovery!==recovery);
 assert.equal((await action("recover",{nick,password,code:recovery})).status,401);
 assert.equal((await action("recover",{nick,password,code:renewed.recovery})).status,200);
});
test("SEC-03 завершённая сессия отдельной админки отозвана на сервере", async()=>{
 const {env}=fixture();const password=crypto.randomUUID();env.ADMIN_PASSWORD_SHA256=createHash("sha256").update(password).digest("hex");
 const post=(path,cookie="")=>handleAdminRequest(new Request("https://unit.test/"+path,{method:"POST",headers:{origin:"https://unit.test",cookie},body:new URLSearchParams({username:"Owner",password})}),env);
 const cookie=(await post("login")).headers.get("set-cookie").split(";")[0];
 await post("logout",cookie);
 const result=await handleAdminRequest(new Request("https://unit.test/reports",{headers:{cookie}}),env);
 assert.doesNotMatch(await result.text(),/Закрыть жалобу|<h1>Жалобы/);
 for(let i=0;i<12;i++)await post("login");
 assert.equal((await post("login")).status,429);
});

test("SEC-03 настроенный второй фактор обязателен на обоих входах и одноразовый",async t=>{
  const {env}=fixture();
  t.mock.method(Date,"now",()=>1234567890000);
  env.ADMIN_TOTP_BASE32="GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const password=crypto.randomUUID();
  env.ADMIN_PASSWORD_SHA256=createHash("sha256").update(password).digest("hex");
  const sign=(otp,site=false)=>handleAdminRequest(new Request("https://unit.test"+(site?"/api/admin/session":"/login"),{
    method:"POST",headers:{origin:site?"https://dedwyshka.github.io":"https://unit.test"},
    body:new URLSearchParams({username:"Owner",password,otp})
  }),env);
  assert.equal((await sign("")).status,401);
  assert.equal((await sign("",true)).status,401);
  assert.equal((await sign("005924",true)).status,200);
  assert.equal((await sign("005924")).status,401);
});
test("SOC-01–04 оценка без текста, повтор операции, контекст и страницы",async()=>{
 const {env,db}=fixture(),nick="Demo";
 const api=async(action,data={},token,moderator=false)=>env.RIDERS.getByName("community").fetch("https://unit.test",{method:"POST",body:JSON.stringify({action,data,token,moderator})});
 const {next}=await (await api("register",{nick,password:crypto.randomUUID()})).json();
 const review={as:nick,kind:"rentals",target:"r1",rating:4,text:"",operation:crypto.randomUUID()};
 const first=await (await api("publish",review,next)).json();
 assert.ok(first.id);assert.equal((await (await api("publish",review,next)).json()).id,first.id);
 assert.equal((await api("publish",{...review,text:"other"},next)).status,409);
 await api("publish",{as:nick,kind:"report",text:"причина",target:"review:rentals:r1:"+first.id},next);
 await api("publish",{...review,text:"новый",operation:crypto.randomUUID()},next);
 const row=(await (await api("reports",{},null,true)).json()).reports[0];
 assert.equal(row.context.id,first.id);assert.equal(row.context.rating,4);
 db.exec("INSERT INTO entries VALUES ('parent','post','','Demo','{}',1)");
 const put=db.prepare("INSERT INTO entries VALUES (?, 'post','','Demo','{}',?)");
 for(let i=0;i<2001;i++)put.run("p"+i,2+i);
 db.exec("INSERT INTO entries VALUES ('child','reply','parent','Demo','{}',2100)");
 const page=await (await api("load")).json();
 assert.equal(page.ratings[0].total,2);
 assert.ok(page.entries.some(x=>x.id==="parent"));assert.ok(page.nextCursor);
 const older=await (await api("load",{cursor:page.nextCursor})).json();
 assert.ok(older.entries.some(x=>x.id==="p0"));assert.ok(!older.entries.some(x=>x.id==="child"));
});
test("Клуб загружается независимо от настроек входа владельца",async()=>{
 const {env}=fixture();
 delete env.ADMIN_PASSWORD_SHA256;
 const res=await handleAdminRequest(new Request("https://unit.test/api/riders/load",{method:"POST",headers:{origin:"https://dedwyshka.github.io","content-type":"application/json"},body:"{}"}),env);
 assert.equal(res.status,200);assert.deepEqual((await res.json()).entries,[]);
 assert.equal((await handleAdminRequest(new Request("https://unit.test/"),env)).status,503);
});

test("Единый вход владельца, одноразовый переход к жалобам и общий выход",async()=>{
  const {env,db}=fixture();
  try {
    const history=new CoverHistory({storage:{sql:{exec(sql,...params){
      const rows=db.prepare(sql).all(...params);
      return {toArray:()=>rows};
    }}}});
    env.COVER_HISTORY={getByName:()=>history};
    const password=crypto.randomUUID();
    env.ADMIN_PASSWORD_SHA256=createHash("sha256").update(password).digest("hex");
    const origin="https://dedwyshka.github.io";
    const call=(path,headers={},data)=>handleAdminRequest(new Request("https://unit.test"+path,{
      method:data?"POST":"GET",headers:{origin,...headers},body:data&&new URLSearchParams(data)
    }),env);
    const login=await call("/api/admin/session",{},{username:"Owner",password});
    const {token,ticket}=await login.json();
    const authorization="Bearer "+token;
    const redeem=(code,headers={})=>call("/admin-handoff",headers,{code});
    assert.equal((await redeem(ticket,{origin:"https://another.test"})).status,403);
    assert.equal((await redeem(token)).status,401);
    assert.equal((await redeem(ticket.replace(".site.",".reports."))).status,401);
    const linked=await redeem(ticket);
    assert.equal(linked.status,303);
    assert.equal(linked.headers.get("location"),origin+"/enduro-pulse-demo/#/news");
    assert.match(linked.headers.get("set-cookie"),/HttpOnly; Secure; SameSite=Lax/);
    assert.equal((await redeem(ticket)).status,401);
    const reports=async response=>(await call("/reports",{cookie:response.headers.get("set-cookie").split(";")[0]})).text();
    assert.match(await reports(linked),/Последние решения/);
    const path="/api/admin/session?handoff=reports";
    assert.equal((await call(path)).status,401);
    const issue=async()=>(await (await call(path,{authorization})).json()).ticket;
    const opened=await redeem(await issue());
    assert.equal(opened.headers.get("location"),"/reports");
    const reportsHtml=await reports(opened);
    assert.match(reportsHtml,/Последние решения/);
    assert.match(reportsHtml,/href="https:\/\/dedwyshka\.github\.io\/enduro-pulse-demo\/#\/home">← Вернуться на сайт<\/a>/);
    assert.match(reportsHtml,/href="https:\/\/dedwyshka\.github\.io\/enduro-pulse-demo\/#\/admin\/reports">Открыть в панели управления<\/a>/);
    const reportsCookie=opened.headers.get("set-cookie").split(";")[0];
    const dedicatedHydrate=await handleAdminRequest(new Request("https://unit.test/api/admin/session",{headers:{cookie:reportsCookie}}),env);
    assert.equal(dedicatedHydrate.status,200);
    assert.equal((await dedicatedHydrate.json()).dedicated,true);
    const pending=await issue();
    assert.equal((await call("/api/admin/browser-session/logout",{authorization},{})).status,204);
    assert.equal((await redeem(pending)).status,401);
    const closed = await call("/reports",{cookie:reportsCookie});
    assert.equal(closed.status,303);
    assert.equal(closed.headers.get("location"),origin+"/enduro-pulse-demo/#/admin/reports");
    assert.equal((await handleAdminRequest(new Request("https://unit.test/api/admin/session",{headers:{cookie:reportsCookie}}),env)).status,401);
    assert.equal((await call(path,{authorization})).status,401);
  } finally {db.close();}
});

test("Выход из отдельной админки отзывает и cookie, и связанный токен /api/admin/session",async()=>{
  const {env,db}=fixture();
  try {
    const password=crypto.randomUUID();
    env.ADMIN_PASSWORD_SHA256=createHash("sha256").update(password).digest("hex");
    const signed=await handleAdminRequest(new Request("https://unit.test/api/admin/session",{
      method:"POST",headers:{origin:"https://unit.test"},body:new URLSearchParams({username:"Owner",password}),
    }),env);
    assert.equal(signed.status,200);
    const cookie=signed.headers.get("set-cookie").split(";")[0];
    const {token}=await signed.json();
    assert.equal((await handleAdminRequest(new Request("https://unit.test/api/admin/session",{headers:{cookie}}),env)).status,200);
    assert.equal((await handleAdminRequest(new Request("https://unit.test/api/admin/session",{headers:{origin:"https://dedwyshka.github.io",authorization:"Bearer "+token}}),env)).status,200);
    const out=await handleAdminRequest(new Request("https://unit.test/logout",{method:"POST",headers:{origin:"https://unit.test",cookie}}),env);
    assert.equal(out.status,303);
    assert.equal((await handleAdminRequest(new Request("https://unit.test/api/admin/session",{headers:{cookie}}),env)).status,401);
    assert.equal((await handleAdminRequest(new Request("https://unit.test/api/admin/session",{headers:{origin:"https://dedwyshka.github.io",authorization:"Bearer "+token}}),env)).status,401);
  } finally {db.close();}
});

test("Выход владельца завершает связанные сессии сайта",async()=>{
 const {env,db}=fixture();
 try{
   const password=crypto.randomUUID();
   env.ADMIN_PASSWORD_SHA256=createHash("sha256").update(password).digest("hex");
   const api=(path,headers={},method="GET",body)=>handleAdminRequest(new Request("https://unit.test/api/admin/"+path,{
     method,headers:{Origin:"https://dedwyshka.github.io",...headers},body
   }),env);
   const login=await api("session?remember=1",{},"POST",new URLSearchParams({username:"Owner",password}));
   const cookie=login.headers.get("set-cookie").split(";")[0];
   const authorization="Bearer "+(await login.json()).token;
   assert.equal((await api("session",{authorization})).status,200);
   assert.equal((await api("browser-session/logout",{cookie,authorization},"POST")).status,204);
   assert.equal((await api("session",{authorization})).status,401);
   assert.equal((await api("browser-session",{cookie})).status,401);
 }finally{db.close();}
});

test("Модерация скрывает тему с ответами, возврат восстанавливает, отказ сохраняет",async()=>{
 const {env,db}=fixture();
 try{
   const api=async(action,data={},moderator=false)=>env.RIDERS.getByName("community").fetch("https://unit.test",{method:"POST",body:JSON.stringify({action,data,moderator})});
   db.exec("INSERT INTO entries VALUES ('p','post','','A','{}',1),('r','reply','p','B','{}',2),('a','report','forum:p','B','{}',3),('b','report','forum:p','C','{}',4)");
   const decision=(target,decision,reason="Причина")=>api("resolve",{target,decision,reason},true);
   assert.equal((await api("resolve",{target:"a",decision:"hide"})).status,403);
   for(const action of ["hide","dismiss","restore"])
     assert.equal((await decision("a",action,"  ")).status,400);
   assert.equal((await api("resolve",{target:"a",reason:"Нет действия"},true)).status,400);
   assert.equal((await decision("a","hide")).status,200);
   const guest=await (await api("load")).json();
   assert.deepEqual(guest.entries,[]);
   assert.deepEqual(guest.hiddenIds,["p"]);
   assert.equal((await decision("b","dismiss")).status,200);
   assert.equal((await decision("a","restore")).status,200);
   assert.equal((await (await api("load")).json()).entries.length,2);
   const log=await (await api("reports",{},true)).json();
   assert.deepEqual(log.decisions.map(x=>x.decision),["restore","dismiss","hide"]);
   assert.equal(log.reports.length,0);
 }finally{db.close();}
});

test("Новостные лайки считают аккаунты, а не повторы",async()=>{
  const {env}=fixture();
  const call=async(action,data={},cookie="")=>{
    const response=await handleAdminRequest(new Request("https://unit.test/api/riders/"+action,{
      method:"POST",headers:{origin:"https://dedwyshka.github.io","content-type":"application/json",cookie},body:JSON.stringify(data)
    }),env);
    return {status:response.status,body:await response.json(),cookie:response.headers.get("set-cookie")?.split(";")[0]};
  };
  const article="live_enduro_example";
  const article2="live_other_example";
  const a=await call("register",{nick:"NewsReaderA",password:crypto.randomUUID()});
  const b=await call("register",{nick:"NewsReaderB",password:crypto.randomUUID()});
  assert.equal(a.status,200);assert.equal(b.status,200);
  assert.equal((await call("newsLike",{article,active:true})).status,401);
  assert.equal((await call("newsLike",{article,active:"yes"},a.cookie)).status,400);
  assert.equal((await call("newsLike",{article,active:true},a.cookie)).body.stat.likes,1);
  assert.equal((await call("newsLike",{article,active:true},a.cookie)).body.stat.likes,1);
  assert.equal((await call("newsLike",{article,active:true},b.cookie)).body.stat.likes,2);
  assert.equal((await call("newsLike",{article,active:false},b.cookie)).body.stat.likes,1);
  const own=(await call("newsStats",{articles:[article,article2,article]},a.cookie)).body.stats;
  assert.deepEqual(own,[{article,likes:1,liked:true},{article:article2,likes:0,liked:false}]);
  assert.deepEqual((await call("newsStats",{articles:[article]})).body.stats,[{article,likes:1,liked:false}]);
});

test("P1-04: подтверждение отзыва работает без cookie и не даёт прав владельца",async()=>{
  const {env,db}=fixture();
  try {
    const password=crypto.randomUUID();
    env.ADMIN_PASSWORD_SHA256=createHash("sha256").update(password).digest("hex");
    const api=(path,headers={},data)=>handleAdminRequest(new Request("https://unit.test/api/admin/"+path,{
      method:data?"POST":"GET",headers:{origin:"https://dedwyshka.github.io",...headers},body:data&&new URLSearchParams(data)
    }),env);
    const login=await api("session?remember=1",{},{username:"Owner",password});
    const cookie=login.headers.get("set-cookie").split(";")[0];
    const {token,logoutProof}=await login.json();
    assert.ok(logoutProof);
    assert.equal((await api("session",{authorization:"Bearer "+logoutProof})).status,401);
    const restored=await (await api("browser-session",{cookie})).json();
    assert.ok(restored.logoutProof);
    const logout=proof=>api("browser-session/logout",{},{logoutProof:proof});
    assert.equal((await logout(token)).status,400);
    assert.equal((await api("browser-session",{cookie})).status,200);
    for(const proof of [restored.logoutProof,logoutProof]){
      const done=await logout(proof);
      assert.equal((await done.json()).revoked,true);
    }
    assert.equal((await api("session",{authorization:"Bearer "+token})).status,401);
    assert.equal((await api("browser-session",{cookie})).status,401);
  } finally {db.close();}
});

test("EP-02 автор редактирует свой отзыв, повтор операции и скрытие не удваивают оценку",async()=>{
  const {env,db}=fixture();
  const api=async(action,data={},token)=>env.RIDERS.getByName("community").fetch("https://riders/",{method:"POST",body:JSON.stringify({action,data,token,ip:"test"})});
  const register=async nick=>(await (await api("register",{nick,password:crypto.randomUUID()})).json()).next;
  const a=await register("PilotA"),b=await register("PilotB");
  const input={as:"PilotA",kind:"rentals",target:"r1",text:"Хорошо",rating:4,operation:"op1"};
  const row=await (await api("publish",input,a)).json();
  assert.equal((await (await api("publish",input,a)).json()).repeated,true);
  await api("publish",{...input,as:"PilotB",rating:5},b);
  const ratings=async()=>(await (await api("load")).json()).ratings[0];
  assert.deepEqual(await ratings(),{kind:"rentals",target:"r1",points:9,total:2});
  const edit={target:row.id,rating:3,text:"Обновлено"};
  assert.equal((await api("editReview",{...edit,as:"PilotB"},b)).status,403);
  assert.equal((await api("editReview",{...edit,as:"PilotA"},a)).status,200);
  assert.equal((await ratings()).points,8);
  db.prepare("INSERT INTO hidden VALUES(?,?)").run(row.id,"test");
  assert.deepEqual(await ratings(),{kind:"rentals",target:"r1",points:5,total:1});
});
