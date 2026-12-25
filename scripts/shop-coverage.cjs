// Срез по предложениям. Код загруженного каталога не выполняется.
const fs=require("node:fs");
require("../assets/market.js");
const {shopVariantAvailability,shopFieldAttempt,parseCatalog,shopHealth}=globalThis.EnduroMarket;

function hostOf(url){
 try{return new URL(url).hostname.replace(/^www\./,"");}catch{return "";}
}

function hostDiagnosticCodes(monitor,url){
 const host=hostOf(url);
 if(!host||!monitor)return [];
 const diag=monitor.diagnostics?.[host];
 if(diag&&Array.isArray(diag.codes)&&diag.codes.length)return diag.codes;
 const issues=monitor.issues?.[host];
 if(!Array.isArray(issues)||!issues.length)return [];
 const codes=new Set();
 for(const reason of issues){
  if(reason.includes("исключён правилами"))codes.add("blocked_by_robots");
  else if(reason.includes("проверки браузера")||/HTTP (?:401|403|429)\b/.test(reason))codes.add("blocked_by_antibot");
  else if(reason.includes("Правила")||reason.includes("правила магазина"))codes.add("rules_unavailable");
  else if(reason.includes("Timeout"))codes.add("timeout");
  else if(reason.includes("предел времени"))codes.add("store_time_limit");
  else codes.add("source_error");
 }
 return [...codes];
}

function classifyMissing(offer,grouped,priceConfirmed,stockConfirmed,monitor,url,now){
 if([404,410].includes(offer.pageError))return "page_not_found";
 if(grouped)return "unsupported_size_group";
 const codes=hostDiagnosticCodes(monitor,url);
 const attempted=shopFieldAttempt(offer,"price");
 const freshAttempt=Number.isFinite(attempted)&&now-attempted>=0&&now-attempted<=12*3600*1000;
 if(!freshAttempt){
  if(codes.includes("blocked_by_robots"))return "blocked_by_robots";
  if(codes.includes("blocked_by_antibot"))return "blocked_by_antibot";
  if(codes.includes("rules_unavailable"))return "rules_unavailable";
  if(codes.includes("timeout"))return "timeout";
  if(codes.includes("store_time_limit"))return "store_time_limit";
  if(codes.includes("source_error"))return "source_error";
  return "stale";
 }
 if(!priceConfirmed&&stockConfirmed&&Array.isArray(offer.variantPriceRange)&&offer.variantPriceRange.length===2){
  return "variant_price_range";
 }
 if(codes.includes("blocked_by_antibot")&&!priceConfirmed&&!stockConfirmed)return "blocked_by_antibot";
 if(codes.includes("timeout")&&!priceConfirmed&&!stockConfirmed)return "timeout";
 return "seller_data_incomplete";
}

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
 const header=["Срез UTC","Магазин","Модель","Вариант","Код причины","Цена","Наличие","Последнее подтверждение цены",
   "Последнее подтверждение наличия","Попытка цены","Попытка наличия","Ссылка","ID"];
 const rows=result.missing.map(r=>[result.at,r.store,r.name,r.variant,r.reasonCode,r.priceReason||"Подтверждена",r.stockReason||"Подтверждено",
   r.priceCheckedAt,r.stockCheckedAt,r.priceAttemptedAt,r.stockAttemptedAt,r.url,r.id]);
 return "\uFEFF"+[header,...rows].map(row=>row.map(cell).join(";")).join("\r\n")+"\r\n";
}
function report(source,now=Date.now()){
 const catalog=parseCatalog(source);
 const {products,monitor}=catalog;
 const sellers=new Map(),missing=[],byReason={};
 const counts=(withReasons=false)=>withReasons?{total:0,price:0,stock:0,both:0,grouped:0,reasons:{}}:{total:0,price:0,stock:0,both:0,grouped:0};
 const all=counts(false);
 for(const product of products)for(const variant of product.variants){
  const row=shopVariantAvailability(variant,now);
  for(const {offer,stock,priceConfirmed,url} of row.offers){
   if(!sellers.has(offer.store))sellers.set(offer.store,counts(true));
   const confirmed=stock!==null&&priceConfirmed;
   for(const c of [all,sellers.get(offer.store)]){
    c.total++;
    if(priceConfirmed)c.price++;
    if(stock!==null)c.stock++;
    if(confirmed)c.both++;
    if(row.grouped)c.grouped++;
   }
   if(!confirmed){
    const reasonCode=classifyMissing(offer,row.grouped,priceConfirmed,stock!==null,monitor,url,now);
    byReason[reasonCode]=(byReason[reasonCode]||0)+1;
    const sc=sellers.get(offer.store);
    sc.reasons[reasonCode]=(sc.reasons[reasonCode]||0)+1;
    missing.push({id:product.id,name:product.name,variant:variant.label,store:offer.store,url,
     reasonCode,
     reason:row.grouped?"Несколько размеров":priceConfirmed?"Нет свежего наличия":stock!==null?"Нет свежей цены":"Нет обоих подтверждений",
     priceReason:fieldReason(offer,"price",row.grouped,priceConfirmed,now),
     stockReason:fieldReason(offer,"stock",row.grouped,stock!==null,now),
     priceAttemptedAt:offer.priceAttemptedAt??offer.lastAttemptedAt??null,
     stockAttemptedAt:offer.stockAttemptedAt??offer.lastAttemptedAt??null,
     priceCheckedAt:offer.priceCheckedAt??null,stockCheckedAt:offer.stockCheckedAt??null,lastAttemptedAt:offer.lastAttemptedAt??null});
   }
  }
 }
 if(!all.total)throw Error("Пустой каталог");
 const {target}=shopHealth(catalog,now);
 return {at:new Date(now).toISOString(),all,target,gap:Math.max(0,target-all.both),byReason,sellers:Object.fromEntries(sellers),missing};
}
function formatReasons(reasons){
 const entries=Object.entries(reasons||{}).sort((a,b)=>b[1]-a[1]);
 return entries.length?entries.map(([code,n])=>code+":"+n).join(", "):"—";
}
function summary(r){
 const row=(name,c,diag)=>"| "+[name,c.total,c.price,c.stock,c.both,c.total-c.both,c.grouped,diag].join(" | ")+" |";
 const lines=[r.at+" · 12 ч · "+r.all.both+"/"+r.all.total+" ("+(100*r.all.both/r.all.total).toFixed(2).replace(".",",")+"%). До 95% недостаёт "+r.gap+".",
  "", "| Магазин | Всего | Цена | Наличие | Оба | Пропуски | Из них группы размеров | Причины пропусков |","|---|---:|---:|---:|---:|---:|---:|---|",
  ...Object.entries(r.sellers).sort(([,a],[,b])=>b.total-b.both-(a.total-a.both)).map(([k,c])=>row(k.replaceAll("|","/"),c,formatReasons(c.reasons))),
  row("Итого",r.all,formatReasons(r.byReason))];
 return lines.join("\n");
}
module.exports={report,summary,missingCsv,classifyMissing};
if(require.main===module){
 const args=process.argv.slice(2),[file,time]=args.filter(a=>!a.startsWith("--"));
 const parsedTime=time?Date.parse(time):Date.now();
 if(!Number.isFinite(parsedTime))throw Error("Некорректная дата среза: "+time);
 const r=report(fs.readFileSync(file||"assets/shop-catalog.js","utf8"),parsedTime);
 if(args.includes("--csv"))process.stdout.write(missingCsv(r));
 else console.log(args.includes("--json")?JSON.stringify(r,null,2):summary(r));
}
