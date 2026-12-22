// Срез по предложениям. Код загруженного каталога не выполняется.
const fs=require("node:fs");
require("../assets/market.js");
const {shopVariantAvailability,shopFieldAttempt,parseCatalog,shopHealth}=globalThis.EnduroMarket;

function fieldReason(offer,field,grouped,confirmed,now) {
 if(confirmed)return "";
 if([404,410].includes(offer.pageError))return "Страница недоступна (HTTP "+offer.pageError+")";
 if(grouped)return "Несколько размеров";
 const checked=Date.parse(offer[field+"CheckedAt"]);
 if(checked>now)return "Дата в будущем";
 if(shopFieldAttempt(offer,field)>checked)return "Последняя попытка без подтверждения";
 if(field==="price"&&!(Number.isFinite(offer.price)&&offer.price>0))return "Нет цены";
 if(field==="stock"&&typeof offer.inStock!=="boolean")return "Нет данных о наличии";
 if(!Number.isFinite(checked))return "Нет даты подтверждения";
 return "Прошло более 12 ч";
}

function missingCsv(result){
 const cell=value=>{
   let text=String(value??"").replace(/[\r\n\t]+/g," ");
   if(/^\s*[=+@-]/.test(text))text="'"+text;
   return '"'+text.replaceAll('"','""')+'"';
 };
 const header=["Срез UTC","Магазин","Модель","Вариант","Цена","Наличие","Последнее подтверждение цены",
   "Последнее подтверждение наличия","Попытка цены","Попытка наличия","Ссылка","ID"];
 const rows=result.missing.map(r=>[result.at,r.store,r.name,r.variant,r.priceReason||"Подтверждена",r.stockReason||"Подтверждено",
   r.priceCheckedAt,r.stockCheckedAt,r.priceAttemptedAt,r.stockAttemptedAt,r.url,r.id]);
 return "\uFEFF"+[header,...rows].map(row=>row.map(cell).join(";")).join("\r\n")+"\r\n";
}
function report(source,now=Date.now()){
 const catalog=parseCatalog(source);
 const {products}=catalog;
 const sellers=new Map(),missing=[];
 const counts=()=>({total:0,price:0,stock:0,both:0,grouped:0});
 const all=counts();
 for(const product of products)for(const variant of product.variants){
  const row=shopVariantAvailability(variant,now);
  for(const {offer,stock,priceConfirmed,url} of row.offers){
   if(!sellers.has(offer.store))sellers.set(offer.store,counts());
   const confirmed=stock!==null&&priceConfirmed;
   for(const c of [all,sellers.get(offer.store)]){
    c.total++;
    if(priceConfirmed)c.price++;
    if(stock!==null)c.stock++;
    if(confirmed)c.both++;
    if(row.grouped)c.grouped++;
   }
   if(!confirmed)missing.push({id:product.id,name:product.name,variant:variant.label,store:offer.store,url,
    reason:row.grouped?"Несколько размеров":priceConfirmed?"Нет свежего наличия":stock!==null?"Нет свежей цены":"Нет обоих подтверждений",
    priceReason:fieldReason(offer,"price",row.grouped,priceConfirmed,now),
    stockReason:fieldReason(offer,"stock",row.grouped,stock!==null,now),
    priceAttemptedAt:offer.priceAttemptedAt??offer.lastAttemptedAt??null,
    stockAttemptedAt:offer.stockAttemptedAt??offer.lastAttemptedAt??null,
    priceCheckedAt:offer.priceCheckedAt??null,stockCheckedAt:offer.stockCheckedAt??null,lastAttemptedAt:offer.lastAttemptedAt??null});
  }
 }
 if(!all.total)throw Error("Пустой каталог");
 const {target}=shopHealth(catalog,now);
 return {at:new Date(now).toISOString(),all,target,gap:Math.max(0,target-all.both),sellers:Object.fromEntries(sellers),missing};
}
function summary(r){
 const row=(name,c)=>"| "+[name,c.total,c.price,c.stock,c.both,c.total-c.both,c.grouped].join(" | ")+" |";
 return [r.at+" · 12 ч · "+r.all.both+"/"+r.all.total+" ("+(100*r.all.both/r.all.total).toFixed(2).replace(".",",")+"%). До 95% недостаёт "+r.gap+".",
  "", "| Магазин | Всего | Цена | Наличие | Оба | Пропуски | Из них группы размеров |","|---|---:|---:|---:|---:|---:|---:|",
  ...Object.entries(r.sellers).sort(([,a],[,b])=>b.total-b.both-(a.total-a.both)).map(([k,c])=>row(k.replaceAll("|","/"),c)),
  row("Итого",r.all)].join("\n");
}
module.exports={report,summary,missingCsv};
if(require.main===module){
 const args=process.argv.slice(2),[file,time]=args.filter(a=>!a.startsWith("--"));
 const r=report(fs.readFileSync(file||"assets/shop-catalog.js","utf8"),time?Date.parse(time):Date.now());
 if(args.includes("--csv"))process.stdout.write(missingCsv(r));
 else console.log(args.includes("--json")?JSON.stringify(r,null,2):summary(r));
}
