import {test} from "node:test";
import {strict as assert} from "node:assert";
import {DatabaseSync} from "node:sqlite";
import {Riders} from "./community.mjs";
import {handleAdminRequest} from "./admin.mjs";

export function fixture() {
  const db=new DatabaseSync(":memory:");
  const storage={
    sql:{exec(sql,...args){if(sql.startsWith("CREATE")){db.exec(sql);return [];}return db.prepare(sql).all(...args);}},
    transactionSync(fn){db.exec("BEGIN");try{fn();db.exec("COMMIT");}catch(err){db.exec("ROLLBACK");throw err;}}
  };
  const env={ADMIN_USERNAME:"Owner",ADMIN_EMAIL:"owner@example.test",ADMIN_PASSWORD_SHA256:"0".repeat(64),ADMIN_SESSION_SECRET:crypto.randomUUID()};
  const riders=new Riders({storage},env);
  env.RIDERS={getByName:()=>({fetch:(url,opts)=>riders.fetch(new Request(url,opts))})};
  return {db,env};
}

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
  assert.equal((await call("load")).body.reports.length,0);
  const payload={nick,password:crypto.randomUUID(),code:a.body.recovery};
  const b=await call("recover",payload);
  assert.equal(b.status,200);assert.notEqual(b.body.recovery,payload.code);
  assert.equal((await call("recover",payload)).status,401);
  assert.equal((await call("load",{},a.cookie)).body.me,undefined);
  assert.equal((await call("login",{nick,password:payload.password})).status,200);
  await call("logout",{},b.cookie);
  assert.equal((await call("load",{},b.cookie)).body.me,undefined);
});
