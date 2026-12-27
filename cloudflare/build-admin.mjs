import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
const paths=["index.html","assets/diagnostics.js","assets/market.js","assets/admin-store.js","assets/editor.js","assets/forum.js","assets/deployment.js","styles.css","app.js","data.js","assets/rental-view.js","assets/riders.js","assets/profile-crop.js","assets/ride-planner-home.js","assets/ride-planner-home.css","assets/ride-planner-calc.js","assets/ride-planner.js","assets/ride-planner.css","assets/bike-parts.js","assets/shop-catalog.js","assets/shop-verified-details.js","assets/vendor/leaflet.js","assets/vendor/leaflet.css"];
const index=readFileSync(new URL("../index.html",import.meta.url),"utf8");
for(const [,file] of index.matchAll(/href="\.\/(assets\/styles\/[\w-]+\.css)(?:\?[^"]*)?"/g)) paths.push(file);
for(const [,file] of index.matchAll(/src="\.\/(assets\/app\/[\w-]+\.js)(?:\?[^"]*)?"/g)) paths.push(file);
for(const [,file] of index.matchAll(/src="\.\/(assets\/riders-[\w-]+\.js)(?:\?[^"]*)?"/g)) paths.push(file);
for(const [,file] of index.matchAll(/src="\.\/(assets\/admin\/[\w-]+\.js)(?:\?[^"]*)?"/g)) paths.push(file);
const files=Object.fromEntries([...new Set(paths)].map(path=>["/"+path,readFileSync(new URL("../"+path,import.meta.url),"utf8")]));
// При прямом входе в магазин берём тот же обновляемый JSON с Pages, что и при переходе из меню.
files["/index.html"]=index.replace(/data-catalog="[^"]+"/, 'data-catalog="./assets/shop-catalog.json"');
for(const [,path] of files["/index.html"].matchAll(/(?:src|href)="\.\/([^"?]+\.(?:css|js))/g)){
  if(!files["/"+path])throw Error("В сборке нет "+path);
}
const content=JSON.stringify(files);
const version=createHash("sha256").update(content).digest("hex").slice(0,16);
const outUrl=new URL("./admin-ui.generated.mjs",import.meta.url);
const output="export const version="+JSON.stringify(version)+";\nexport default "+content+";\n";
if(process.argv.includes("--check")){
  const current=existsSync(outUrl)?readFileSync(outUrl,"utf8"):"";
  if(current!==output)throw Error("cloudflare/admin-ui.generated.mjs устарел, запустите node cloudflare/build-admin.mjs");
  console.log("Проверка интерфейса владельца OK",version);
}else{
  writeFileSync(outUrl,output);
  console.log("Сборка интерфейса владельца",version);
}
