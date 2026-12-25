// Сборка статических карточек из подготовленных публичных данных. Не запускает обновление и публикацию.
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const out=path.resolve(process.argv[2]||"public");
if(out===process.cwd()||!fs.existsSync(path.join(out,"index.html")))throw Error("Нужна отдельная сборка");
const read=p=>fs.readFileSync(path.join(out,p),"utf8");
const ctx=vm.createContext({window:{},URL});
for(const p of ["assets/deployment.js","data.js"])vm.runInContext(read(p),ctx);
const base=ctx.EnduroDeployment.site+"/",data=ctx.window.ENDURO_DATA;
const e=s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const write=(p,s)=>{const file=path.join(out,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,s)};
const feed=name=>fs.existsSync(path.join(out,"assets/"+name+".json"))?JSON.parse(read("assets/"+name+".json")).items:null;
const source=read("assets/shop-catalog.js");
require("../assets/market.js");
const {products,monitor}=globalThis.EnduroMarket.parseCatalog(source);
const races=feed("live-races"),news=feed("live-news");
const events=races?[...races.filter(x=>x.registrationStatus!=="finished"),...data.events.filter(x=>["Прохват МО","Тренировка МО","Турнир Мир"].includes(x.type))]:data.events;
const groups={rentals:["Прокаты",data.rentals],events:["Прохваты и турниры",events],news:["Новости",news?.length?news:data.news],shops:["Магазины",products]};
const urls=new Set([base]);
const rawIndex=read("index.html");
const faviconTag=(rawIndex.match(/<link\s+rel="icon"[^>]*>/)||[])[0]||'';
const themeColorTag='<meta name="theme-color" content="#101010">';
const referrerTag='<meta name="referrer" content="strict-origin-when-cross-origin">';
// Полная Content-Security-Policy (CSP) задаётся на уровне сервера (Nginx/Caddy):
// статическая сборка использует встроенные скрипты предзагрузки/каталога и внешние тайлы карт.
// В исходниках модули загружаются обычными script/link, в том числе через file://.
// Для Pages объединяем их в том же порядке и обновляем версию по содержимому.
const {CSS_MODULES,rebaseModuleCssForRoot}=require("./css-manifest.cjs");
const cssParts=[];
let cssSlot=false;
const withCss=rawIndex.replace(/<link rel="stylesheet" href="\.\/(assets\/styles\/[\w-]+\.css)(?:\?[^"]*)?">/g,(_,file)=>{
  cssParts.push(read(file).replace(/\r\n/g,"\n"));
  if(!cssSlot){cssSlot=true;return "<!--EP_CSS_BUNDLE-->";}
  return "";
});
let styled=withCss,cssHash="";
if(cssParts.length){
  if(cssParts.length!==CSS_MODULES.length)throw Error("Не все CSS-модули попали в бандл: "+cssParts.length+" != "+CSS_MODULES.length);
  const combinedCss=rebaseModuleCssForRoot(cssParts.join(""));
  cssHash=require("node:crypto").createHash("sha256").update(combinedCss,"utf8").digest("hex").slice(0,16);
  write("styles.css",combinedCss);
  styled=withCss.replace("<!--EP_CSS_BUNDLE-->",'<link rel="stylesheet" href="./styles.css?v='+cssHash+'">');
  fs.rmSync(path.join(out,"assets","styles"),{recursive:true,force:true});
}
const pageStylesHref=base+"styles.css"+(cssHash?"?v="+cssHash:"");
function meta(slug,title,desc,image){
 const url=base+slug;
 return '<link rel="canonical" href="'+e(url)+'"><meta property="og:url" content="'+e(url)+'"><meta property="og:type" content="website"><meta property="og:title" content="'+e(title)+'"><meta property="og:description" content="'+e(desc)+'"><meta property="og:image" content="'+e(base+(image||"assets/profile/banner-forest.webp"))+'">';
}
const link=(p,t)=>'<a href="'+e(base+p)+'">'+e(t)+'</a>';
const menu=Object.entries(groups).map(([k,[title]])=>link(k+"/",title)).join(" · ");
const includeInfo=process.env.EP_DOCS_PREVIEW!=="0";
let info="",infoPages=null;
if(includeInfo){
 const infoPath=fs.existsSync("docs/site-info.json")?"docs/site-info.json":path.join(__dirname,"..","docs/site-info.json");
 infoPages=JSON.parse(fs.readFileSync(infoPath,"utf8").replace(/^\uFEFF/,""));
 info='<nav aria-label="Информация">'+Object.entries(infoPages).map(([k,[name]])=>link("info/"+k+"/",name)).join(" · ")+"</nav>";
}
function page(slug,title,desc,body,image,noindex=false){
 if(!noindex)urls.add(base+slug);
 const head='<!doctype html><html lang="ru" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+themeColorTag+referrerTag+faviconTag+'<title>'+e(title)+' · ENDURO.PULSE</title><meta name="description" content="'+e(desc)+'">'+(noindex?'<meta name="robots" content="noindex">':meta(slug,title,desc,image))+'<link rel="stylesheet" href="'+pageStylesHref+'"></head>';
 const footer='<footer class="site-footer"><strong>ENDURO.PULSE</strong><span>Москва, МО и Россия · Эндуро и турэндуро</span><nav aria-label="Каталог страниц">'+menu+"</nav>"+info+"</footer>";
 write(noindex?"404.html":slug+"index.html",head+'<body><main class="container public-page"><a class="brand" href="'+base+'">ENDURO.PULSE</a><h1>'+e(title)+'</h1><p>'+e(desc)+'</p>'+body+'</main>'+footer+'</body></html>');
}
for(const [kind,[section,items]] of Object.entries(groups)){
 const listing=[],seen=new Set();
 for(const x of items){
   if(!/^[a-zA-Z0-9_-]{1,140}$/.test(x.id)||!x.id||seen.has(x.id))continue;
   seen.add(x.id);
   const name=x.name||x.title;
   if(!name)continue;
   const slug=kind+"/"+x.id+"/",route="#/"+kind+"/"+(kind==="shops"?"item/":"")+x.id;
   const desc=({
    rentals:[x.address||x.district,...(x.classLabels||[]),"Стоимость и свободные места уточни у организатора."],
    shops:[x.brand,x.categoryLabel,...(x.variants||[]).slice(0,6).map(v=>v.label),"Наличие и цены зависят от варианта."],
    events:[x.startDate,x.locationText||x.location||x.city,x.discipline||x.type,"Проверь дату у организатора."],
    news:[x.categoryLabel,x.publishedIso?.slice(0,10),x.sources?.[0]?.name]
   })[kind].filter(Boolean).join(" · ")||section;
   let source="";
   try{const u=new URL(x.website||x.url||x.sources?.[0]?.url);if(u.protocol==="https:"&&!u.username&&!u.password)source='<p><a rel="noopener noreferrer" href="'+e(u.href)+'">Источник · '+e(u.hostname)+'</a></p>'}catch{}
   const image=kind==="rentals"&&fs.existsSync(path.join(out,"assets/thumbs/"+x.id+".webp"))?"assets/thumbs/"+x.id+".webp":null;
   page(slug,name,desc,'<p><a class="btn btn-primary" data-interactive href="'+e(base+route)+'">Открыть карточку на сайте</a></p>'+(image?'<img alt="" src="'+base+image+'">':"")+source+"<p>"+link(kind+"/",section)+"</p>",image);
   listing.push("<li>"+link(slug,name)+"</li>");
 }
 page(kind+"/",section,"Карточки раздела ENDURO.PULSE",'<nav>'+menu+'</nav><ul>'+listing.join("")+"</ul>");
}
page("","Страница не найдена","Проверь адрес или выбери раздел сайта.",'<nav>'+menu+'</nav>',null,true);
if(infoPages){
 for(const [key,[name,summary,...rest]] of Object.entries(infoPages)){
   page("info/"+key+"/",name,summary,rest.map(t=>"<p>"+e(t)+"</p>").join(""));
 }
}
// Одна версия сводки и каталога на весь снимок Pages, включая повторные обновления лент.
const summary={models:products.length,groups:globalThis.EnduroMarket.shopSummary(products)};
if(Number.isFinite(Date.parse(monitor?.checkedAt))){
 summary.monitor={checkedAt:new Date(monitor.checkedAt).toISOString()};
 for (const key of ["total","prices","stocks","skipped"]) {
   if(key==="skipped"&&monitor[key]==null)continue;
   if(!Number.isSafeInteger(monitor[key])||monitor[key]<0)throw Error("Некорректная сводка каталога");
   summary.monitor[key]=monitor[key];
 }
}
const version=require("node:crypto").createHash("sha256").update(source).digest("hex").slice(0,16);
const summaryTag='<script id="shopSummary" type="application/json">'+JSON.stringify(summary)+'</script>';
const market=read("assets/market.js");
if (/<\/script/i.test(market)) throw Error("Проверь встраивание модуля каталога");
// При прямом открытии прокатов показываем настоящую базу и рабочий поиск.
// Стоимость не попадает в ранний HTML. Время проверки учитывает основной клиент.
require("../assets/rental-view.js");
function rentalIntro(items) {
 const first=items[0];
 if (!first?.photo || !/^\.\/assets\/rentals\/r\d+\.\w+$/.test(first.photo))return "";
 const uiIcon=name=>'<svg class="ui-icon" aria-hidden="true"><use href="#i-'+name+'"/></svg>';
 const {renderRentalHeader,renderRentalAvatarHtml}=globalThis.EnduroRentalView({esc:e,uiIcon});
 const caption="Загружаем тарифы. Можно искать по названию, адресу или модели мотоцикла. Свободные места уточните у клуба.";
 const header=renderRentalHeader(items.length,caption,"","list",false,0,true);
 return '<template id="initialRentals"><div data-rental-intro>'+header+
  '<div class="rentals-toolbar" id="rentalFilters"><span>Загружаем фильтры…</span></div>'+
  '<div id="rentalResults" class="rentals-split" aria-busy="true"><div class="rentals-list">'+
  '<article class="rental-card">'+renderRentalAvatarHtml(first,false)+
  '<div class="rental-info"><div class="rental-title"><h2>'+e(first.name)+'</h2></div>'+
  '<div class="rental-loc">'+uiIcon("pin")+" "+e([first.district,first.address].filter(Boolean).join(" · "))+'</div>'+
  '<a href="#/rentals/'+encodeURIComponent(first.id)+'">Подробнее</a></div></article></div></div></div></template>'+
  '<script>if(/^#\\/rentals\\/?(?:\\?|$)/.test(location.hash))document.getElementById("viewRoot").replaceChildren(document.getElementById("initialRentals").content.cloneNode(true))</script>';
}
const riderParts=[],riderFiles=[];
const withRiders=styled.replace(/<script defer src="\.\/(assets\/riders-[\w-]+\.js)(?:\?[^"]*)?"><\/script>/g,(_,file)=>{
  riderFiles.push(file);
  riderParts.push(read(file));
  return "";
});
let ridersStyled=withRiders;
if(riderParts.length){
  const ridersBundle=[...riderParts,read("assets/riders.js")].join("\n;\n");
  const ridersHash=require("node:crypto").createHash("sha256").update(ridersBundle).digest("hex").slice(0,16);
  write("assets/riders.js",ridersBundle);
  ridersStyled=withRiders.replace(/src="\.\/assets\/riders\.js(?:\?[^"]*)?"/,'src="./assets/riders.js?v='+ridersHash+'"');
  for(const file of riderFiles)fs.rmSync(path.join(out,file),{force:true});
}
const adminParts=[];
const withAdmin=ridersStyled.replace(/<script defer src="\.\/(assets\/admin\/[\w-]+\.js|assets\/admin-store\.js)(?:\?[^"]*)?"><\/script>/g,(_,file)=>{
  adminParts.push(read(file));
  return "";
});
let adminStyled=withAdmin;
if(adminParts.length){
  const adminBundle=[...adminParts,read("assets/editor.js")].join("\n;\n");
  const adminHash=require("node:crypto").createHash("sha256").update(adminBundle).digest("hex").slice(0,16);
  write("assets/editor.js",adminBundle);
  adminStyled=withAdmin.replace(/src="\.\/assets\/editor\.js(?:\?[^"]*)?"/,'src="./assets/editor.js?v='+adminHash+'"');
  fs.rmSync(path.join(out,"assets","admin"),{recursive:true,force:true});
  fs.rmSync(path.join(out,"assets","admin-store.js"),{force:true});
}
const scripts=[];
const template=adminStyled.replace(/<script defer src="\.\/(assets\/app\/[\w-]+\.js)(?:\?[^"]*)?"><\/script>/g,(_,file)=>{
  scripts.push(read(file));
  return "";
});
let entry=template;
if(scripts.length){
  const bundle=[...scripts,read("app.js")].join("\n;\n");
  const hash=require("node:crypto").createHash("sha256").update(bundle).digest("hex").slice(0,16);
  write("app.js",bundle);
  entry=template.replace(/src="\.\/app\.js(?:\?[^"]*)?"/,'src="./app.js?v='+hash+'"');
  fs.rmSync(path.join(out,"assets","app"),{recursive:true,force:true});
}
const home=entry
 .replace(/<script defer src="\.\/assets\/market\.js(?:\?[^"]*)?"><\/script>/,"")
 .replace("</main>",()=>"</main><script>"+market+"</script>"+rentalIntro(data.rentals))
 .replace(/data-catalog="[^"]+"/,'data-catalog="./assets/shop-catalog.js?v='+version+'"')
 .replace("</head>",summaryTag+meta("","ENDURO.PULSE","Прокаты, экипировка и события эндуро")+"</head>")
 .replace(/<nav class="footer-info-nav" aria-label="Информация">[\s\S]*?<\/nav>\s*/,"")
 .replace("</footer>",'<nav aria-label="Каталог страниц">'+menu+"</nav>"+info+"</footer>");
write("index.html",home);
fs.rmSync(path.join(out,"assets","market.js"),{force:true});
write("robots.txt","User-agent: *\nAllow: /\nSitemap: "+base+"sitemap.xml\n");
write("sitemap.xml",'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+[...urls].map(u=>"<url><loc>"+e(u)+"</loc></url>").join("\n")+"\n</urlset>\n");
console.log("Карта сайта",urls.size,"адресов");
