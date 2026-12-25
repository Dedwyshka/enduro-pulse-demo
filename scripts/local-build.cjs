// Сборка без сети из рабочей копии. При наличии каталога снимков используются только известные публичные файлы.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const out=path.resolve('output/public');
// Предыдущая сборка может содержать черновики или уже снятые карточки.
if(fs.existsSync(out)){
 const previous=fs.mkdtempSync(path.join(path.dirname(out),"previous-"));
 try{
   fs.renameSync(out,path.join(previous,"public"));
   fs.rmSync(previous,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }catch(err){
   fs.rmSync(previous,{recursive:true,force:true});
   if(err?.code!=="EPERM"&&err?.code!=="EBUSY")throw err;
   for(const entry of fs.readdirSync(out)){
     fs.rmSync(path.join(out,entry),{recursive:true,force:true,maxRetries:5,retryDelay:100});
   }
 }
}
fs.mkdirSync(out,{recursive:true});
for(const p of ["index.html","styles.css","app.js","data.js","assets"])fs.cpSync(p,path.join(out,p),{recursive:true});
if(process.argv[2])for(const p of ["shop-catalog.js","live-news.json","live-races.json","live-rentals.json","locals-data.json"]){
 const src=path.join(process.argv[2],p);
 if(fs.existsSync(src))fs.copyFileSync(src,path.join(out,"assets",p));
}
cp.execFileSync(process.execPath,["scripts/public-pages.cjs",out],{stdio:"inherit"});
