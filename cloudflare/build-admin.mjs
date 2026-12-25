import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
const paths=["index.html","assets/diagnostics.js","assets/market.js","assets/admin-store.js","assets/editor.js","assets/forum.js","assets/deployment.js","styles.css","app.js","data.js","assets/rental-view.js","assets/riders.js","assets/profile-crop.js","assets/ride-planner-home.js","assets/ride-planner-home.css","assets/ride-planner.js","assets/ride-planner.css","assets/bike-parts.js","assets/shop-catalog.js","assets/shop-verified-details.js","assets/vendor/leaflet.js","assets/vendor/leaflet.css"];
const index=readFileSync(new URL("../index.html",import.meta.url),"utf8");
for(const [,file] of index.matchAll(/href="\.\/(assets\/styles\/[\w-]+\.css)\?/g)) paths.push(file);
for(const [,file] of index.matchAll(/src="\.\/(assets\/app\/[\w-]+\.js)\?/g)) paths.push(file);
for(const [,file] of index.matchAll(/src="\.\/(assets\/riders-[\w-]+\.js)\?/g)) paths.push(file);
for(const [,file] of index.matchAll(/src="\.\/(assets\/admin\/[\w-]+\.js)\?/g)) paths.push(file);
const files=Object.fromEntries(paths.map(path=>["/"+path,readFileSync(new URL("../"+path,import.meta.url),"utf8")]));
for(const [,path] of files["/index.html"].matchAll(/(?:src|href)="\.\/([^"?]+\.(?:css|js))/g)){
  if(!files["/"+path])throw Error("В сборке нет "+path);
}
const content=JSON.stringify(files);
const version=createHash("sha256").update(content).digest("hex").slice(0,16);
writeFileSync(new URL("./admin-ui.generated.mjs",import.meta.url),"export const version="+JSON.stringify(version)+";\nexport default "+content+";\n");
console.log("Сборка интерфейса владельца",version);
