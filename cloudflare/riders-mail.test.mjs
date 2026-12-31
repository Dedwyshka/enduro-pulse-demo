import test from "node:test";
import assert from "node:assert/strict";
import { fixture, localApi } from "../tests/fixture.mjs";

function setup(t) {
  const {db,env}=fixture({ strictMail:true, RESEND_API_KEY:"mock", MAIL_FROM:"Enduro <demo@example.test>" });
  const api=localApi(env);
  let letter;
  t.mock.method(globalThis,"fetch",async (url, init)=>{
    assert.equal(url,"https://api.resend.com/emails");
    assert.equal(init.headers.Authorization,"Bearer mock");
    letter=JSON.parse(init.body);
    return Response.json({id:"mock-id"});
  });
  async function send(email,purpose="register") {
    const result=await api("sendCode",{email,purpose});
    assert.equal(result.sent,true);
    assert.equal(letter.to[0],email.toLowerCase());
    assert.equal(result.code,undefined);
    return letter.text.match(/\d{6}/)[0];
  }
  return {db,env,api,send};
}
const email="Pilot@example.test", nick="Rider22", password=crypto.randomUUID();

test("Почта — подтверждение, вход, сброс, отзыв сессий и повторное использование",async t=>{
  const {db,api,send}=setup(t);
  assert.equal((await api("register",{nick,password,email})).status,401);
  const code=await send(email);
  assert.equal((await api("resetPassword",{email,code,password})).status,401);
  const reg=await api("register",{nick,password,email,code});
  assert.equal(reg.status,200);
  assert.equal(reg.recovery,undefined);
  assert.equal(db.prepare("SELECT count(*) n FROM mail_codes").get().n,0);
  assert.equal((await api("register",{nick:"Rider23",password,email,code})).status,401);
  const login=await api("login",{nick:email.toUpperCase(),password});
  assert.equal(login.nick,nick);
  const changed={email,code:await send(email,"resetPassword"),password:crypto.randomUUID()};
  assert.equal((await api("resetPassword",changed)).changed,true);
  assert.equal((await api("resetPassword",changed)).status,401);
  for(const token of [reg.next,login.next]) assert.equal((await api("load",{},token)).me,undefined);
  assert.equal((await api("login",{nick,password})).status,401);
  assert.equal((await api("login",{nick,password:changed.password})).nick,nick);
});
test("Старый аккаунт — привязка требует пароль, замена привязанной почты запрещена",async t=>{
  const {db,api,send}=setup(t);
  assert.equal((await api("register",{nick,password})).status,200);
  assert.equal(db.prepare("SELECT count(*) n FROM rider_emails").get().n,0);
  assert.equal((await api("login",{nick,password})).nick,nick);
  const bind=(address,pass)=>send(address,"bindEmail").then(code=>api("bindEmail",{nick,password:pass,email:address,code}));
  assert.equal((await bind(email,crypto.randomUUID())).status,401);
  assert.equal((await bind(email,password)).linked,true);
  assert.equal((await bind("other@example.test",password)).status,400);
  assert.equal((await api("login",{nick:email,password})).nick,nick);
});
test("Почта — срок действия, лимит попыток, отказ провайдера",async t=>{
  const {api,db,send,env}=setup(t);
  let code=await send(email);
  db.exec("UPDATE mail_codes SET expires=0");
  assert.equal((await api("register",{nick,password,email,code})).status,401);
  code=await send(email);
  for(let i=0;i<5;i++) assert.equal((await api("register",{nick,password,email,code:code==="000000"?"111111":"000000"})).status,401);
  assert.equal((await api("register",{nick,password,email,code})).status,401);
  globalThis.fetch.mock.mockImplementation(async()=>Response.json({error:true},{status:403}));
  assert.equal((await api("sendCode",{email,purpose:"register"})).status,503);
  assert.equal(db.prepare("SELECT count(*) n FROM mail_codes").get().n,0);
  delete env.RESEND_API_KEY;
  assert.equal((await api("sendCode",{email,purpose:"register"})).status,503);
});

