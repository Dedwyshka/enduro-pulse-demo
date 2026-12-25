const fs=require("node:fs"),path=require("node:path");
const tags=process.argv.slice(2);
if(!tags.length){console.error("Укажите метки прогона, например: node scripts/perf-report.cjs before after");process.exit(1);}
const lines=["# EP-22 · Мобильная проверка","",
"Локальный HTTP 127.0.0.1, Chromium 151.0.7922.34 без окна, Lighthouse 13.9.0, стандартная мобильная симуляция, gzip для текста, пустой API клуба, внешняя сеть заблокирована. Одинаковая конфигурация до и после. Снимки в output/*-lh.json. Отсутствие внешних фотографий и тайлов влияет на результаты. Данных реальных посетителей для p75 LCP, INP и CLS нет.","",
"Команды — установить в отдельном каталоге EP_LAB lighthouse@13.9.0 и axe-core@4.14.1, задать NODE_PATH для Playwright и sharp, выполнить node scripts/perf.cjs после выбора версии кода с меткой прогона и путём к сборке, например node scripts/perf.cjs detail20 output/public. Задать EP_PERF_ROUTES=product,home,rentals,shops для дополнительного замера прямой ссылки на карточку с проверкой названия модели. Для сравнения использовать node scripts/perf-report.cjs before after. TBT отражает суммарную блокировку основного потока в лаборатории. Прочерк означает, что измерения не сохранились.","",
"| Версия | Раздел | Скорость, 3 запуска | Медиана | Доступность | SEO | LCP, с | TBT, мс | CLS | Передано, КБ |","|---|---|---|---:|---:|---:|---:|---:|---:|---:|"];
for(const tag of tags){
 const rows=JSON.parse(fs.readFileSync("output/"+tag+"-lh.json"));
 const routes=["home","rentals","shops"];
 if(rows.some(x=>x.route==="product"))routes.push("product");
 for(const route of routes){
   const series=rows.filter(x=>x.route===route);
   if(series.length!==3)throw Error("Неполная серия "+route+" ("+series.length+")");
   const expected=route==="product"?new URL(series[0].url).hash:"#/"+route;
   if(route==="product"&&!expected.startsWith("#/shops/item/"))throw Error("Не открылась карточка");
   if(series.some(x=>!x.url.endsWith(expected)))throw Error("Неполная серия "+route);
   const med=k=>series.map(x=>x[k]).sort((a,b)=>a-b)[1];
   lines.push("| "+[tag,route,series.map(x=>x.performance).join(", "),med("performance"),med("accessibility"),med("seo"),(med("lcp")/1000).toFixed(2),series.every(x=>Number.isFinite(x.tbt))?med("tbt"):"—",med("cls").toFixed(3),Math.round(med("bytes")/1024)].join(" | ")+" |");
 }
}
lines.push("","Цели по медиане — скорость не ниже 90, доступность и SEO не ниже 95. Показатели стенда не характеризуют реальную сеть и устройства. Время интерактивного отклика проверять отдельно после согласования полевой диагностики.");
const file="docs/EP-PERF.md";
fs.mkdirSync(path.dirname(file),{recursive:true});
const notes=fs.existsSync(file)?fs.readFileSync(file,"utf8").match(/\n## [\s\S]+$/)?.[0]:"";
fs.writeFileSync(file,lines.join("\n")+"\n"+(notes||""));
console.log(lines.slice(8,-2).join("\n"));
