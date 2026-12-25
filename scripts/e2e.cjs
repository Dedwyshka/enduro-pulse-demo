const fs=require("node:fs"),cp=require("node:child_process");
const engines=process.argv.slice(2);
const scenarios=(process.env.EP_SCENARIOS||"acceptance,home-check,ratings-check,club-check,crop-check,awards-check,catalog-check,wishlist-check,map-unavailable,filters-check,shop-stock-check,shop-start-check,rental-start-check,rental-rates-check,ride-layout-check,ride-refresh-check,list-batches-check,render-interactions,keyboard-check,health-check,editor-check,chat-check,pages-check").split(",");
fs.mkdirSync("output/playwright",{recursive:true});
// Сохраняем отдельные журналы повторов. HEAD сам по себе не отражает локальные правки.
const crypto=require("node:crypto");
const runDir=fs.mkdtempSync("output/e2e-"+new Date().toISOString().replace(/[:.]/g,"-")+"-");
const hash=crypto.createHash("sha256");
const files=["app.js","index.html","styles.css","data.js"];
for(const dir of ["assets","assets/app","assets/admin","assets/styles","cloudflare","cloudflare/lib","scripts","output/public","output/public/assets"]){
  if(!fs.existsSync(dir))continue;
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(entry.isFile()&&/^[^.].*\.(?:js|cjs|mjs|css|html|json|xml)$/.test(entry.name))files.push(dir+"/"+entry.name);
  }
}
for(const file of files.sort()){
  hash.update(file+"\0").update(crypto.createHash("sha256").update(fs.readFileSync(file)).digest());
}
const build=hash.digest("hex");
const revision=cp.spawnSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).stdout?.trim()||null;
const report={build,revision,platform:process.platform,node:process.version,checks:[]};
console.log("Локальная сборка",build.slice(0,16),runDir);
function group(engine){
 for(const name of scenarios){
   const label=engine+"-"+name;
   const start=Date.now();
   const result=cp.spawnSync(process.execPath,["scripts/"+name+".cjs",engine],{encoding:"utf8",timeout:95000,env:{...process.env,EP_SHOT_PREFIX:"e2e-"+engine+"-"}});
   const log=result.stdout+result.stderr+(result.error?.message||"");
   fs.writeFileSync("output/"+label+".log",log);
   const attempt=1+report.checks.filter(row=>row.engine===engine&&row.scenario===name).length;
   const logfile=label+(attempt===1?"":"-"+attempt)+".log";
   fs.writeFileSync(runDir+"/"+logfile,log);
   const version=log.match(/^(?:chromium|firefox|webkit) (\d+(?:\.\d+)+)/m)?.[1]||null;
   report.checks.push({engine,version,scenario:name,startedAt:new Date(start).toISOString(),
     durationMs:Date.now()-start,passed:result.status===0,exit:result.status,error:result.error?.code||null,
     log:logfile,command:"node scripts/"+name+".cjs "+engine});
   fs.writeFileSync(runDir+"/report.json",JSON.stringify(report,null,2)+"\n");
   console.log(label,result.status===0?"OK":"FAIL",Math.round((Date.now()-start)/1000));
   if(result.status!==0)process.exitCode=1;
 }
}
for(const engine of engines.length?engines:["chromium","firefox","webkit"])group(engine);
