// Изолированная репетиция сборки из локальных исходников и уже полученного снимка Pages.
const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process"),os=require("node:os"),crypto=require("node:crypto"),assert=require("node:assert/strict");
const folder=fs.mkdtempSync(path.join(os.tmpdir(),"ep-clean-")),snap=path.resolve(process.argv[2]||"output/current");
const git=(...args)=>cp.execFileSync("git",args,{encoding:"utf8"});
const files=git("ls-files","-z","--cached","--others","--exclude-standard").split("\0").filter(Boolean);
const digest=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const run=(file,...args)=>cp.execFileSync(process.execPath,[file,...args],{cwd:folder,stdio:"inherit",env:{...process.env,EP_DOCS_PREVIEW:"0"}});
console.log("Копия",folder);
try{
 for(const file of files){
  if(!/^(?:assets\/|scripts\/|tests\/|cloudflare\/|\.github\/|docs\/site-info\.json$|(?:app|data)\.js$|index\.html$|styles\.css$)/.test(file))continue;
  if(/(^|\/)(\.wrangler|\.env|\.dev\.vars|node_modules|__pycache__)(\/|$)/.test(file)||!fs.existsSync(file))continue;
  const target=path.join(folder,file);
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(file,target);
 }
 run("cloudflare/build-admin.mjs");run("scripts/local-build.cjs",snap);
 const root=path.join(folder,"output/public");
 assert.ok(!fs.existsSync(path.join(root,"info")));
 run("scripts/pages-check.cjs");
 const check=path.join(folder,"rollback");
 fs.mkdirSync(check);
 const sha=git("rev-parse","HEAD").trim();
 for(const name of ["app.js","index.html","styles.css","data.js"]){
  const original=cp.execFileSync("git",["show",sha+":"+name],{maxBuffer:8000000});
  const target=path.join(check,name);
  fs.copyFileSync(path.join(root,name),target);
  fs.writeFileSync(target,original);
  assert.equal(digest(fs.readFileSync(target)),digest(original));
 }
 console.log("Статика восстановлена в отдельной папке, SHA",sha);
 run("--test","tests/restore.test.mjs");
}finally{
 fs.rmSync(folder,{recursive:true,force:true});
}
