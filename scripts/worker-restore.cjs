// Изолированная репетиция перехода со старого Worker и восстановления на workerd.
// Никаких учётных данных проекта. Постоянные файлы существуют только внутри нового каталога ОС.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const crypto=require("node:crypto"),assert=require("node:assert/strict"),{DatabaseSync}=require("node:sqlite");
if(!process.env.EP_LAB)throw Error("Задайте EP_LAB с установленными miniflare и esbuild");
const lab=path.resolve(process.env.EP_LAB,"node_modules");
const {Miniflare,Response:MFResponse}=require(path.join(lab,"miniflare"));
const esbuild=require(path.join(lab,"esbuild"));
const root=fs.mkdtempSync(path.join(os.tmpdir(),"ep-worker-"));
const storage=path.join(root,"active");
const ownerPass=crypto.randomUUID();
const bindings={ADMIN_USERNAME:"TestOwner",ADMIN_EMAIL:"owner@example.test",ADMIN_SESSION_SECRET:crypto.randomUUID(),
 ADMIN_PASSWORD_SHA256:crypto.createHash("sha256").update(ownerPass).digest("hex"),RIDER_PEPPER:crypto.randomUUID()};
const hostname="https://worker.local.test";
const day=fs.readFileSync("cloudflare/admin.wrangler.toml","utf8").match(/compatibility_date = "([\d-]+)"/)[1];
const git=(...args)=>cp.execFileSync("git",args,{maxBuffer:10_000_000});
const head=git("rev-parse","--verify","--end-of-options",(process.argv[2]||"HEAD")+"^{commit}").toString().trim();
const build=dir=>{
 cp.execFileSync(process.execPath,["cloudflare/build-admin.mjs"],{cwd:dir,stdio:"inherit"});
 return esbuild.buildSync({entryPoints:[path.join(dir,"cloudflare/admin-entry.mjs")],bundle:true,format:"esm",target:"es2022",write:false}).outputFiles[0].text;
};
function previous(){
 const dir=path.join(root,"previous");
 fs.mkdirSync(path.join(dir,"cloudflare"),{recursive:true});
 const manifest=git("show",head+":cloudflare/build-admin.mjs").toString();
 const files=JSON.parse(manifest.match(/const paths=(\[.*?\]);/)[1]);
 const modules=git("ls-tree","-r","--name-only","-z",head,"--","cloudflare/").toString()
   .split("\0").filter(file=>file.endsWith(".mjs")&&!file.endsWith(".test.mjs"));
 const client=git("ls-tree","-r","--name-only","-z",head,"--","assets/app/").toString()
   .split("\0").filter(file=>file.endsWith(".js"));
 const styles=git("ls-tree","-r","--name-only","-z",head,"--","assets/styles/").toString()
   .split("\0").filter(file=>file.endsWith(".css"));
 const riders=git("ls-tree","-r","--name-only","-z",head,"--","assets/").toString()
   .split("\0").filter(file=>/^assets\/riders-[\w-]+\.js$/.test(file));
 const indexHtml=git("show",head+":index.html").toString();
 const linked=[...indexHtml.matchAll(/(?:src|href)="\.\/([^"?]+\.(?:css|js))/g)].map(m=>m[1]);
 for(const file of new Set([...files,...modules,...client,...styles,...riders,...linked])){
   assert.ok(/^[\w./-]+$/.test(file)&&!file.includes(".."));
   fs.mkdirSync(path.dirname(path.join(dir,file)),{recursive:true});
   fs.writeFileSync(path.join(dir,file),git("show",head+":"+file));
 }
 return build(dir);
}
function options(source,folder){
 const exports={},env=Object.fromEntries(Object.entries(bindings).map(([k,value])=>[k,{type:"text",value}]));
 for(const [key,exportName] of [["RIDERS","Riders"],["COVER_HISTORY","CoverHistory"]]){
   exports[exportName]={type:"durable-object",storage:"sqlite"};
   env[key]={type:"durable-object",worker:"ep-test",exportName};
 }
 return {host:"127.0.0.1",port:0,logRequests:false,cf:false,enableDevRegistry:false,telemetry:{enabled:false},
   resourcePersistencePath:folder,workers:[{
    config:{name:"ep-test",compatibilityDate:day,manifest:{mainModule:"index.mjs",modulesRoot:root,modules:{"index.mjs":{type:"esm",contents:source}}},env,exports},
    dev:{rootPath:root,outboundService:{type:"fetcher",handler:()=>new MFResponse("Нет сети",{status:503})}}
   }]};
}
function transport(mf){
 async function request(url,body,cookie="",expected=200,origin=hostname){
   const form=body instanceof URLSearchParams;
   const headers={origin,cookie,"content-type":form?"application/x-www-form-urlencoded":"application/json"};
   const response=await mf.dispatchFetch(hostname+url,{method:body?"POST":"GET",headers,
    body:body?(form?body.toString():JSON.stringify(body)):undefined,redirect:"manual"});
   const type=response.headers.get("content-type")||"";
   const value=type.includes("json")?await response.json():await response.text();
   assert.equal(response.status,expected,url+" · статус "+response.status+" вместо "+expected);
   return {value,cookie:(response.headers.get("set-cookie")||"").split(";")[0]};
 }
 const api=(action,...rest)=>request("/api/riders/"+action,...rest);
 const owner=async()=>(await request("/login",new URLSearchParams({username:bindings.ADMIN_USERNAME,password:ownerPass}),"",303)).cookie;
 return {request,api,owner};
}
async function phase(name,source,folder,fn){
 const mf=new Miniflare(options(source,folder));
 try{await mf.ready;await fn(transport(mf));console.log(name,"OK")}finally{await mf.dispose()}
}
function inventory(folder){
 const result={};
 const sqlite=fs.readdirSync(folder,{recursive:true}).filter(p=>p.endsWith(".sqlite"));
 for(const p of sqlite){
  const db=new DatabaseSync(path.join(folder,p),{readOnly:true});
  try{
   assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
   for(const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()){
     if(!/^[a-z][a-z_]+$/.test(name)||name.startsWith("sqlite_"))continue;
     result[name]=(result[name]||0)+db.prepare("SELECT count(*) n FROM "+name).get().n;
   }
   if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='riders'").get()){
     for(const sql of ["SELECT COUNT(*) n FROM sessions s LEFT JOIN riders r ON r.id=s.uid WHERE r.id IS NULL",
      "SELECT COUNT(*) n FROM entries e LEFT JOIN entries p ON p.id=e.target WHERE e.kind='reply' AND p.id IS NULL",
      "SELECT COUNT(*) n FROM hidden h LEFT JOIN entries e ON e.id=h.entry WHERE e.id IS NULL",
      "SELECT COUNT(*) n FROM joins j LEFT JOIN riders r ON r.nick=j.author WHERE r.id IS NULL"])assert.equal(db.prepare(sql).get().n,0);
   }
  }finally{db.close()}
 }
 assert.equal(result.riders,2);
 assert.equal(result.cover_history,1);
 return result;
}
async function run(){
 console.log("Базовый SHA",head,"совместимость",day);
 const before=previous(),after=build(process.cwd());
 const nick="RiderTest",peer="RiderPeer",password=crypto.randomUUID();
 let session,other,ownerCookie,post,report;
 const batch={id:crypto.randomUUID(),recordedAt:Date.now(),entries:[{title:"Материал",source:"Локальный источник",reason:"Проверка"}]};
 await phase("Исходная сборка",before,storage,async({request,api,owner})=>{
   ownerCookie=await owner();assert.ok(ownerCookie);
   session=(await api("register",{nick,password})).cookie;
   other=(await api("register",{nick:peer,password:crypto.randomUUID()})).cookie;
   assert.ok(session&&other);
   post=(await api("publish",{as:nick,kind:"post",text:"Старая тема",operation:crypto.randomUUID()},session)).value.id;
   const reply=await api("publish",{as:peer,kind:"reply",target:post,text:"Ответ",operation:crypto.randomUUID()},other);
   report=(await api("publish",{as:nick,kind:"report",target:"freply:"+post+":"+reply.value.id,text:"Тестовая жалоба"},session)).value.id;
   await api("join",{as:nick,target:"event",join:true},session);
   await request("/api/admin/cover-history",batch,ownerCookie);
 });
 const baseline=inventory(storage);
 await phase("Миграция и модерация",after,storage,async({request,api})=>{
   const user=await api("load",{},session);
   assert.equal(user.value.me.nick,nick);
   assert.ok(user.value.entries.find(row=>row.id===post));
   assert.ok(user.value.entries.some(row=>row.kind==="reply"));
   await api("editor",{mode:"history"},session,403);
   await api("load",{},session,403,"https://other.invalid");
   assert.match((await request("/reports",null,ownerCookie)).value,/Тестовая жалоба/);
   await request("/reports",new URLSearchParams({id:report,decision:"hide",reason:"Тест"}),ownerCookie,303);
   await api("editor",{kind:"rentals",target:"r1",field:"name",value:"Тестовый прокат",mode:"save",version:0},ownerCookie);
   await request("/api/admin/cover-history",batch,ownerCookie);
   await api("visibility",{as:nick,public:true,awards:false},session);
   const payload={as:peer,kind:"reply",target:post,text:"После миграции",operation:crypto.randomUUID()};
   const first=await api("publish",payload,other);
   assert.equal((await api("publish",payload,other)).value.id,first.value.id);
 });
 const migrated=inventory(storage);
 assert.equal(migrated.entries,baseline.entries+1);
 assert.equal(migrated.hidden,1);
 assert.equal(migrated.corrections,1);
 const backup=path.join(root,"copy"),restore=path.join(root,"restored");
 fs.cpSync(storage,backup,{recursive:true});
 fs.cpSync(backup,restore,{recursive:true});
 assert.deepEqual(inventory(restore),migrated);
 console.log("Целостность и связи. Таблиц",Object.keys(migrated).length,"было",Object.keys(baseline).length);
 await phase("Восстановление",after,restore,async({request,api})=>{
   const {value}=await api("load",{},session);
   assert.equal(value.me.nick,nick);
   assert.equal(value.entries.length,2);
   assert.equal(value.entries.filter(r=>r.target===post&&r.text==="После миграции").length,1);
   assert.equal(value.corrections.find(r=>r.target==="r1").value,"Тестовый прокат");
   assert.ok(value.visibility.some(r=>r.nick===nick&&!r.awards));
   const history=(await request("/api/admin/cover-history",null,ownerCookie)).value;
   assert.equal(history.batches.length,1);assert.equal(history.batches[0].id,batch.id);
   await api("login",{nick,password});
   await api("logoutAll",{as:nick},session);
   assert.ok(!(await api("load",{},session)).value.me);
   assert.equal((await api("load",{},other)).value.me.nick,peer);
 });
 const rollback=path.join(root,"rollback");
 fs.cpSync(backup,rollback,{recursive:true});
 await phase("Обратный переход на отдельной копии",before,rollback,async({request,api})=>{
   const {value}=await api("load",{},session);
   assert.equal(value.me.nick,nick);
   assert.ok(value.entries.find(row=>row.id===post));
   assert.ok(value.entries.some(row=>row.target===post&&row.text==="После миграции"));
   assert.ok(!value.entries.some(row=>row.text==="Ответ"));
   assert.equal((await request("/api/admin/cover-history",null,ownerCookie)).value.batches.length,1);
 });
 assert.deepEqual(inventory(storage),migrated);
 assert.deepEqual(inventory(backup),migrated);
 console.log("Снимок и исходные объекты не изменились");
}
run().catch(e=>{console.error(e.message.slice(0,480),e.stack?.split("\n").filter(x=>x.includes("worker-restore.cjs")).slice(0,2));process.exitCode=1})
 .finally(()=>{if(path.dirname(root)===os.tmpdir()&&path.basename(root).startsWith("ep-worker-"))fs.rmSync(root,{recursive:true,force:true,maxRetries:3})});
