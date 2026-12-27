const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
function setup(nick) {
  const values = new Map(), calls = [];
  const storage = { getItem:k=>values.get(k), setItem:(k,v)=>values.set(k,v), removeItem:k=>values.delete(k) };
  const ctx=vm.createContext({
    EnduroModules:{}, EnduroDeployment:{api:"https://admin.example",matches:()=>true},
    URL,URLSearchParams,crypto,TextEncoder,AbortSignal,clearTimeout,setTimeout:()=>0,
    location:{href:"https://site.example/#/profile",hostname:"site.example",replace(url){calls.push(String(url))}},
    document:{querySelector:()=>null},window:{},localStorage:storage,sessionStorage:storage,history:{replaceState(){}},
    fetch:async(url,options)=>{
      calls.push({url:String(url),options});
      return Response.json({account:{nick},token:"ep-test",expiresAt:Date.now()+60000});
    }
  });
  vm.runInContext(fs.readFileSync("assets/app/admin.js","utf8"),ctx);
  const admin=ctx.EnduroModules.admin({DATA:{users:{}},state:{},syncFromHash(){},showToast(){},
    loadAccounts:()=>[],saveAccounts(){},getUserProfile:()=>({}),saveSession(){},renderActiveView(){}});
  return {admin,calls,values,ctx};
}

test("Подтверждение устройства использует только профиль Dedwyshka и не сохраняет пароль",async()=>{
  for(const nick of ["Dedwyshka","Other"]){
    const {admin,calls,values}=setup(nick);
    const ok=await admin.verifyOwnerDevice("test-only-password","");
    assert.equal(ok,nick==="Dedwyshka");
    assert.equal(calls[0].url,"https://admin.example/api/admin/session?remember=1");
    assert.equal(calls[0].options.body.get("username"),"Dedwyshka");
    assert.equal(admin.newsAdminToken,nick==="Dedwyshka"?"ep-test":"");
    assert.ok(!JSON.stringify([...values]).includes("test-only-password"));
  }
});
test("Действующая сессия Worker связывается с профилем один раз и без пароля",async()=>{
  const {admin,ctx,calls,values}=setup("Dedwyshka");
  ctx.location.href="https://site.example/?connect-admin=1#/admin";
  assert.equal(await admin.connectAdminBrowser(),true);
  assert.match(calls[0],/^https:\/\/admin\.example\/connect-site\?challenge=[a-f0-9]{64}$/);
  ctx.location.href="https://site.example/#admin-connect=test-code";
  assert.equal(await admin.connectAdminBrowser(),false);
  assert.equal(calls[1].options.body.get("code"),"test-code");
  assert.equal(admin.newsAdminToken,"ep-test");
  assert.equal(values.has("enduro-pulse-admin-connect"),false);
  await admin.connectAdminBrowser();
  assert.equal(calls.length,2);
});
