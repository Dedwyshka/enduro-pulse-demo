import test from "node:test";
import assert from "node:assert/strict";
import {fixture,localApi} from "./fixture.mjs";
import {handleAdminRequest} from "../cloudflare/admin.mjs";

test("EP-05 две сессии, истечение, выход со всех устройств и удаление тестовой записи",async()=>{
  const {db,env}=fixture(),api=localApi(env),nick="RiderTest",password=crypto.randomUUID();
  const a=await api("register",{nick,password}),b=await api("login",{nick,password});
  assert.equal((await api("load",{},a.next)).me.nick,nick);
  assert.equal((await api("load",{},b.next)).me.nick,nick);
  db.exec("UPDATE sessions SET expires=0");
  assert.equal((await api("publish",{as:nick,kind:"post",text:"test"},a.next)).status,401);
  const c=await api("login",{nick,password}),d=await api("login",{nick,password});
  assert.equal((await api("logoutAll",{as:nick},d.next)).status,200);
  assert.equal((await api("load",{},c.next)).me,undefined);
  assert.equal((await api("load",{},d.next)).me,undefined);
  db.prepare("DELETE FROM riders WHERE nick=?").run(nick);
  assert.equal((await api("login",{nick,password})).status,401);
});
test("U09 Telegram отмена, неверная подпись, повтор, отдельная привязка и запрет дубля",async t=>{
  const {db,env}=fixture({TELEGRAM_CLIENT_ID:"123",TELEGRAM_CLIENT_SECRET:crypto.randomUUID()}),api=localApi(env);
  const keys=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
  const jwk=await crypto.subtle.exportKey("jwk",keys.publicKey);
  const encode=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
  let sub="100",invalid=false;
  t.mock.method(globalThis,"fetch",async(url,params)=>{
    if(url.endsWith("jwks.json"))return Response.json({keys:[{...jwk,kid:"test"}]});
    assert.equal(url,"https://oauth.telegram.org/token");
    assert.ok(params.body.get("code_verifier"));
    const now=Math.floor(Date.now()/1000);
    const msg=encode({alg:"RS256",kid:"test"})+"."+encode({iss:"https://oauth.telegram.org",aud:"123",sub,iat:now,exp:now+60});
    const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",keys.privateKey,Buffer.from(msg));
    return Response.json({id_token:msg+"."+(invalid?"AAAA":Buffer.from(sig).toString("base64url"))});
  });
  const start=async(token,as)=>api("telegramBegin",{link:!!token,as},token);
  const finish=async(auth,token,code="ok")=>api("telegramFinish",{state:auth.state,proof:auth.proof,code},token);
  const aborted=await start();
  assert.equal((await finish(aborted,null,"")).status,401);
  assert.equal((await finish(aborted)).status,401);
  invalid=true;assert.equal((await finish(await start())).status,401);invalid=false;
  const a=await finish(await start()),b=await finish(await start());
  assert.ok(a.next);assert.equal(a.nick,b.nick);
  const nick="RiderLocal",local=await api("register",{nick,password:crypto.randomUUID()});
  assert.equal((await finish(await start(local.next,nick),local.next)).status,409);
  sub="101";
  assert.ok((await finish(await start(local.next,nick),local.next)).linked);
  assert.equal((await finish(await start())).nick,nick);
  assert.equal(db.prepare("SELECT count(*) n FROM riders").get().n,2);
});
test("EP-04 чужой адрес не получает API даже с полями роли",async()=>{
  const {env}=fixture();
  const res=await handleAdminRequest(new Request("https://unit.test/api/riders/load",{method:"POST",
    headers:{origin:"https://other.invalid","content-type":"application/json"},body:'{"admin":true}'}),env);
  assert.equal(res.status,403);
});

test("U25 повтор операции, пауза между темами и независимый ответ",async()=>{
  const {env,db}=fixture({FORUM_POST_PAUSE_SECONDS:"90"}),api=localApi(env),as="TestPilot";
  const {next}=await api("register",{nick:as,password:crypto.randomUUID()});
  const data={kind:"post",as,operation:"1",text:"Тема"};
  const first=await api("publish",data,next);
  assert.equal((await api("publish",data,next)).id,first.id);
  const retry=await api("publish",{...data,operation:"2"},next);
  assert.equal(retry.status,429);assert.ok(retry.retryAfter>=89);
  assert.equal((await api("publish",{...data,operation:"3",kind:"reply",target:first.id},next)).status,200);
  assert.equal(db.prepare("SELECT count(*) n FROM entries WHERE kind='post'").get().n,1);
});
