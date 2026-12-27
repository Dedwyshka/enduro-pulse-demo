import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import "./build-admin.mjs";

test("Отдельная админка обслуживает локальный комплект только после входа",async()=>{
 const worker=(await import("./admin-entry.mjs")).default;
 const password=crypto.randomUUID();
 const env={ADMIN_USERNAME:"Owner",ADMIN_EMAIL:"owner@example.test",ADMIN_PASSWORD_SHA256:createHash("sha256").update(password).digest("hex"),ADMIN_SESSION_SECRET:crypto.randomUUID()};
 const request=(path,options={})=>worker.fetch(new Request("https://unit.test"+path,options),env);
 assert.equal((await request("/app.js")).status,401);
 const login=await request("/login",{method:"POST",headers:{origin:"https://unit.test"},body:new URLSearchParams({username:"Owner",password})});
 const headers={cookie:login.headers.get("set-cookie").split(";")[0]};
 const html=await (await request("/",{headers})).text();
 assert.match(html,/name="enduro-admin"/);
 const catalog=html.match(/data-catalog="([^"]+)"/)?.[1];
 assert.equal(catalog,"./assets/shop-catalog.json","При прямом входе нужен тот же JSON, что и при переходе из меню");
 assert.equal((await request(catalog.slice(1))).status,401);
 const originalFetch=globalThis.fetch;
 try {
   globalThis.fetch=async url=>{
     assert.equal(String(url),"https://dedwyshka.github.io/enduro-pulse-demo/assets/shop-catalog.json");
     return Response.json({products:[{id:"current"}]});
   };
   const response=await request(catalog.slice(1),{headers});
   assert.equal(response.status,200);
   assert.deepEqual(await response.json(),{products:[{id:"current"}]});
 } finally { globalThis.fetch=originalFetch; }
 for(const path of ["app.js","assets/riders.js","assets/profile-crop.js","assets/ride-planner-home.js","assets/ride-planner-home.css","assets/ride-planner.js","assets/ride-planner.css","assets/shop-catalog.js","assets/shop-verified-details.js","assets/bike-parts.js","styles.css"]){
   const res=await request("/"+path,{headers});
   assert.equal(res.status,200,path);
   assert.equal(await res.text(),readFileSync(new URL("../"+path,import.meta.url),"utf8"));
 }
 const linkedAssets=[...html.matchAll(/(?:src|href)="\.\/([^"?]+\.(?:css|js))/g)].map(m=>m[1]);
 assert.ok(linkedAssets.length>60,"В админском index.html должны быть все CSS/JS-модули");
 for(const path of new Set(linkedAssets)){
   assert.equal((await request("/"+path)).status,401,"Без входа ресурс закрыт: "+path);
   const res=await request("/"+path,{headers});
   assert.equal(res.status,200,"Ресурс из index.html доступен в админке: "+path);
   assert.match(res.headers.get("content-type")||"",path.endsWith(".css")?/text\/css/:/text\/javascript/,path);
   assert.ok(res.headers.get("x-enduro-version"),"Версия сборки в заголовке: "+path);
   assert.equal(await res.text(),readFileSync(new URL("../"+path,import.meta.url),"utf8"),path);
 }
 assert.equal((await request("/assets/missing.js",{headers})).status,404);
});
