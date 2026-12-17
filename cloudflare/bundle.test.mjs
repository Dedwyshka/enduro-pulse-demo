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
 for(const path of ["app.js","assets/riders.js","assets/profile-crop.js","assets/ride-planner-home.js","assets/ride-planner-home.css","assets/ride-planner.js","assets/ride-planner.css","assets/shop-catalog.js","assets/shop-verified-details.js","assets/bike-parts.js","styles.css"]){
   const res=await request("/"+path,{headers});
   assert.equal(await res.text(),readFileSync(new URL("../"+path,import.meta.url),"utf8"));
 }
 assert.equal((await request("/assets/missing.js",{headers})).status,404);
});
