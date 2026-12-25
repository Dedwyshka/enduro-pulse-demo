// Снимки передаются как JSON и текст, без исполнения загруженного JavaScript.
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const dir=process.argv[2]||"output/feeds",now=process.argv[3]&&process.argv[3]!=='now'?Date.parse(process.argv[3]):Date.now();
const file=name=>fs.readFileSync(path.join(dir,name),"utf8");
const ctx=vm.createContext({window:{},document:{addEventListener(){}},URL});
for(const p of ["data.js","assets/riders.js"])vm.runInContext(fs.readFileSync(p,"utf8"),ctx);
const data=ctx.window.ENDURO_DATA;
const catalog=JSON.parse(file("shop-catalog.js").trim().replace(/^window.ENDURO_SHOP_CATALOG\s*=\s*/,"").replace(/;$/,""));
vm.runInContext(fs.readFileSync("assets/market.js","utf8"),ctx);
Object.assign(ctx,ctx.EnduroMarket);
const rows=catalog.products.flatMap(p=>p.variants.flatMap(v=>ctx.shopVariantAvailability(v,now).offers));
const news=JSON.parse(file("live-news.json")).items;
const rates=JSON.parse(file("live-rentals.json"));
const local=JSON.parse(fs.readFileSync("output/tariffs.json"));
const links=JSON.parse(fs.readFileSync("output/links.json"));
const events=JSON.parse(file("live-races.json")).items;
const active=events.filter(e=>e.registrationStatus!=="finished");
const club=ctx.window.createRiderClub({DATA:data,state:{}});
const mapped=active.map(e=>club.locateEvent(e)).filter(Boolean);
const fresh=feed=>feed.items.filter(x=>x.status==="ok"&&now-Date.parse(x.checkedAt)>=0&&now-Date.parse(x.checkedAt)<=86400000);
const percent=(n,d)=>d?(100*n/d).toFixed(1).replace(".",",")+"%":"0,0%";
const both=rows.filter(o=>o.stock!==null&&o.priceConfirmed).length;
const lines=["# Контроль источников","",new Date(now).toISOString()+" · снимки Pages и отдельный локальный сбор. Снимки не публиковались.","",
 "## Магазины","",ctx.shopCoverage(catalog.products,now)+". Доля "+percent(both,rows.length)+". Цель 95%. Групповые размеры входят в знаменатель. Свежая цена без свежего статуса не засчитывается.","",
 "| Продавец | Всего | Оба поля за 12 ч |","|---|---:|---:|"];
for(const seller of [...new Set(rows.map(o=>o.offer.store))].sort()){
 const group=rows.filter(o=>o.offer.store===seller);
 lines.push("| "+seller+" | "+group.length+" | "+group.filter(o=>o.stock!==null&&o.priceConfirmed).length+" |");
}
lines.push("","## Ленты","",
 "Новости — "+news.length+" записей, уникальных ID "+new Set(news.map(n=>n.id)).size+", с первоисточником "+news.filter(n=>n.sources?.some(x=>/^https?:/.test(x.url))).length+".",
 "События — "+events.length+" строк внешней ленты, после исключения завершённых по статусу "+active.length+", с координатами или ориентиром "+mapped.length+", из них приблизительно "+mapped.filter(x=>x.place).length+". До добавления локальных карточек, отбора региона и месяца. Совпадающие координаты объединяются.",
 "","## Прокаты","",
 "В пределах суток на Pages "+fresh(rates).length+" из "+data.rentals.length+", при отдельном локальном сборе "+fresh(local).length+" из "+data.rentals.length+". Проверялись точные тарифы, а не наличие мест. HTTP 200 сам по себе не подтверждает услугу. Для всех баз отдельно уточнить адрес старта, контакты, залог, возраст, сезон и допуск собственной техники. Отсутствие сведений о доплате не означает бесплатность.","",
 "| База | Ответ | Прайс и открытые вопросы |","|---|---|---|");
for(const r of data.rentals){
 const [url,status]=links[r.id]||[r.website||"",0],row=fresh(local).find(x=>x.id===r.id);
 const tariffText=t=>t.label+" "+t.durationMinutes+" мин "+(t.weekendOnly?t.weekendPrice+" ₽ (вых.)":t.weekdayPrice+"/"+t.weekendPrice+" ₽");
 lines.push("| ["+r.name+"]("+(row?.sourceUrl||url)+") | "+(status===200?(/vk.com/.test(url)?"Страница без данных":"200"):"Ошибка сети")+" | "+(row&&row.tariffs?.length?row.tariffs.map(tariffText).join(", ")+". "+row.note+(row.tariffs[0]?.fridayWeekend?" С пятницы второй тариф.":""):"Ручная сверка услуги, цены, длительности, экипировки и инструктора")+" |");
}
fs.writeFileSync(process.argv[4]||"docs/EP-DATA.md",lines.join("\n")+"\n");
console.log(lines[6],lines.find(l=>l.startsWith("События")));
