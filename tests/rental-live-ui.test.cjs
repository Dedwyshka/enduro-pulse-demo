const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8").replace(/\r\n/g, "\n");
const app = require("./helpers/modules.cjs")("ui", "rentals", "events", "calendar", "news-text");
const now = Date.parse("2026-12-17T10:00:00Z");
function setup() {
  const env = { EnduroModules: {} };
  vm.runInNewContext(read("assets/app/format.js"),env);
  const cache = new Map();
  const c = vm.createContext({
    ...env.EnduroModules.format(),
    window: {localStorage: {getItem: k => cache.get(k), setItem: (k,v) => cache.set(k,v)}},
    document: {querySelector: () => ({content: "local.json"})},
    state: {
      searchQuery: "", rentalsFilter: {district:"all",bikeClass:"all",maxBudget:"all"},
      eventsFilter: {type:"all",level:"all"}, favorites:{events:[]}, openEventReviewsIds:[]
    },
    Date: class extends Date {static now(){return now;}}, URL,
    uiIcon: () => "", getEntityImages: ev => ev.images || [], renderEntityCarousel: () => ""
  });
  vm.runInContext(read("data.js") + "\nconst DATA = window.ENDURO_DATA;",c);
  const section = (start,end) => app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
  vm.runInContext([
    section("  function esc(", "  function showToast("),
    section("  function detectRentalLinkType(", "  function getRentalNum("),
    section("  function eventCalendar(", "  viewRoot.addEventListener(\"toggle\", e =>"),
    section("  const publishedRacesFeed =", "  function hydrateCachedRacesAndLocals("),
    app.match(/^  function feedUrl\([^\n]*\n[\s\S]*?^  }$/m)[0]
  ].join("\n"), c);
  c.data = c.window.ENDURO_DATA;
  c.find = id => c.data.rentals.find(r => r.id === id);
  return c;
}

const tariff = {id:"group-90",label:"Групповой заезд",durationMinutes:90,weekdayPrice:6500,weekendPrice:7500,bikeClass:null};
const row = {
  id:"r4", status:"ok", sourceUrl:"https://pitbike24.ru/prokat-pitbaykov-domodedovo",
  checkedAt:new Date(now - 3600000).toISOString(), tariffs:[tariff]
};
const feed = (...items) => ({schemaVersion:1,items});

test("Прайс точного филиала не меняет цены моделей и не выдаёт групповой тариф за хард-эндуро", () => {
  const c = setup(), r = c.find("r4"), old = r.minPrice;
  c.applyRentalFeed(feed(row));
  assert.equal(c.rentalPrice(r),6500);
  assert.equal(r.minPrice,old);
  assert.equal(c.rentalPrice(r,"hard_enduro"),null);
  assert.equal(c.getRentalLinks(r)[0].url,row.sourceUrl);
  const html = c.renderRentalTariffs(r).replace(/\u00a0/g," ");
  assert.match(html,/90 мин.+будни 6 500 ₽.+выходные 7 500 ₽/);
  assert.match(html,/Свободные места и стоимость.+уточните у клуба/);
  c.state.rentalsFilter.maxBudget = "7000";
  assert.ok(c.getFilteredRentals().includes(r));
  c.state.rentalsFilter.bikeClass = "hard_enduro";
  assert.ok(!c.getFilteredRentals().includes(r));
});

test("Подтверждённый питбайк виден в фильтре класса, не подменяет полноразмерный эндуро", () => {
  const c = setup(), r = c.find("r1");
  c.applyRentalFeed(feed({...row,id:"r1",sourceUrl:"https://endurotrailhouse.ru/",
    tariffs:[{...tariff,bikeClass:"Питбайк",weekdayPrice:7000,weekendPrice:7000}]}));
  c.state.rentalsFilter.bikeClass = "pitbike";
  assert.ok(c.getFilteredRentals().includes(r));
  assert.ok(c.rentalClassLabels(r).includes("Питбайк"));
  assert.equal(c.rentalPrice(r),7000);
  assert.equal(c.rentalPrice(r,"soft_enduro"),null);
  assert.equal(c.freshRental(r),false);
});

test("Отказ, битый прайс и подмена филиала сохраняют архив с исходной датой, но не активную цену", () => {
  for (const bad of [null,feed({...row,sourceUrl:"https://pitbike24.ru/prokat-pitbaykov-enduro-istra"}),
    feed({...row,tariffs:[{...tariff,weekdayPrice:-1}]}), feed({...row,status:"stale"}),
    feed({...row,checkedAt:new Date(now+1000).toISOString()})]) {
    const c = setup(), r = c.find("r4");
    c.applyRentalFeed(feed(row));
    c.applyRentalFeed(bad);
    assert.equal(c.rentalPrice(r),null);
    assert.equal(r.liveTariffs.checkedAt,row.checkedAt);
    assert.match(c.renderRentalTariffs(r),/Архив цен/);
    delete r.liveTariffs;
    c.hydrateRentalFeed();
    assert.equal(c.rentalPrice(r),null);
    assert.equal(r.liveTariffs.sourceUrl,row.sourceUrl);
  }
  const c = setup();
  assert.equal(c.currentRentalRate(row,Date.parse(row.checkedAt)+86400000),true);
  assert.equal(c.currentRentalRate(row,Date.parse(row.checkedAt)+86400001),false);
  c.applyRentalFeed(feed({...row,checkedAt:new Date(now-86400001).toISOString()}));
  assert.equal(c.rentalPrice(c.find("r4")),null);
});

test("Все новые сообщества проходят проверку платформы, повторы VK и опасные ссылки не проходят", () => {
  const c = setup(), additions = JSON.parse(read("assets/locals-extra.json"));
  for (const entry of additions) assert.equal(c.mapLocalDirectoryToChannel(entry)?.kind,entry.kind,entry.url);
  const tg = {platform:"telegram",kind:"chat"};
  for (const url of ["https://t.me.evil.invalid/test","javascript:alert(1)","https://spoof@t.me/x","https://vk.com/x"]) {
    assert.equal(c.mapLocalDirectoryToChannel({...tg,url}),null);
  }
  const directory = [...JSON.parse(read("assets/locals-data.json")).directory,...additions,
    {platform:"vk",url:"https://vk.ru/enduromoscow"}];
  c.applyLiveRacesAndLocals(null,{directory});
  const urls = c.data.channels.map(ch => c.normalizeChannelUrl(ch.url));
  assert.equal(urls.length,new Set(urls).size);
  assert.ok(additions.every(a => urls.includes(c.normalizeChannelUrl(a.url))));
  c.state.directoryKind = "chat";
  const html = c.renderEventsView();
  assert.match(html,/aria-pressed="true" data-directory-kind="chat"/);
  assert.match(html,/data-kind="channel" hidden/);
  assert.match(html,/data-kind="chat" >/);
});

test("Подмосковье попадает в один регион, частичный сбой без данных не очищает календарь", () => {
  const c = setup();
  assert.equal(c.eventRegion({type:"Турнир РФ",isMskMo:true,city:"Электросталь"}),"Москва и МО");
  c.applyLiveRacesAndLocals({items:[{id:"sample",title:"Зимний прохват",startDate:"2027-01-02",isMskMo:true,stale:true}]},null);
  const ev = c.data.events.find(x => x.id==="sample");
  assert.equal(ev.type,"Прохват МО");
  assert.equal(ev.stale,true);
  assert.equal(ev.level,"unknown");
  c.applyLiveRacesAndLocals({items:[],collectionStatus:"partial"},null);
  assert.ok(c.data.events.includes(ev));
  assert.match(c.state.raceStatus,/не все источники/);
});

test("Демонстрационные прохват и тренировка не возвращаются при загрузке живого календаря", () => {
  const c = setup();
  assert.ok(c.data.events.some(ev => ev.type === "Турнир Мир"));
  assert.ok(!c.data.events.some(ev => ["e9","e10"].includes(ev.id)));
  c.applyLiveRacesAndLocals({items:[
    {id:"local-ride",title:"Реальный прохват",startDate:"2027-01-03",isMskMo:true,url:"https://organizer.example/ride"}
  ]},null);
  assert.ok(c.data.events.some(ev => ev.id === "local-ride"));
  assert.ok(!c.data.events.some(ev => ["e9","e10"].includes(ev.id)));
});

test("Настоящий анонс без афиши остаётся компактной карточкой с датой и источником", () => {
  const c = setup();
  c.state.eventDay = "2027-01-03";
  c.state.expandedEventId = "local-ride";
  const race = {id:"local-ride",title:"Реальный прохват",startDate:"2027-01-03",endDate:"2027-01-04",
    isMskMo:true,sourceLabel:"Организатор",url:"https://organizer.example/ride"};
  c.applyLiveRacesAndLocals({items:[race]},null);
  const eventHtml = () => c.renderEventsView().match(/<article[^>]+data-event-id="local-ride"[\s\S]*?<\/article>/)[0];
  const compact = eventHtml();
  assert.doesNotMatch(compact,/event-cover/);
  assert.match(compact,/Реальный прохват/);
  assert.match(compact,/datetime="2027-01-03">3 января/);
  assert.match(compact,/datetime="2027-01-04">4 января/);
  assert.match(compact,/href="https:\/\/organizer.example\/ride"/);
  c.applyLiveRacesAndLocals({items:[{...race,poster:"https://organizer.example/poster.jpg"}]},null);
  assert.match(eventHtml(),/event-cover has-photo/);
});

test("В пустой день нет карточек, есть переход к следующему анонсу и сообществам", () => {
  const c = setup();
  c.state.eventDay = "2030-01-03";
  c.applyLiveRacesAndLocals({items:[{id:"next-ride",title:"Зимний прохват",startDate:"2030-01-04",isMskMo:true}]},null);
  const html = c.renderEventsView();
  assert.match(html,/На эту дату опубликованных заездов нет/);
  assert.match(html,/data-day="2030-01-04">К дате с событиями/);
  assert.match(html,/data-open-event-directory>Найти компанию/);
  assert.doesNotMatch(html,/class="event-card/);
});

test("Прокаты не превращают отсутствующий будний тариф в ноль и отделяют залог",()=>{
  const c=setup();
  const light={...row,id:"r3",sourceUrl:"https://pitbikegarage.ru/drive/moto-tury/591-moto-tur.html",
    tariffs:[{...tariff,label:"Лайт",weekdayPrice:null,weekendPrice:7000,weekendOnly:true}]};
  const daily={...row,id:"r15",sourceUrl:"https://motoproject18.ru/arenda.html",
    tariffs:[{...tariff,label:"CFMOTO",durationMinutes:1440,bikeClass:"Турэндуро",weekdayPrice:11000,weekendPrice:11000,deposit:20000}]};
  c.applyRentalFeed(feed(light,daily));
  assert.equal(c.rentalPrice(c.find("r3")),7000);
  assert.match(c.renderRentalTariffs(c.find("r3")),/выходн/);
  assert.doesNotMatch(c.renderRentalTariffs(c.find("r3")),/будни 0/);
  assert.equal(c.rentalPrice(c.find("r15"),"adv_tour"),11000);
  assert.match(c.renderRentalTariffs(c.find("r15")),/залог.*20.000/i);
  assert.equal(c.rentalPrice(c.find("r24")),null);
  assert.match(c.formatRentalMinPrice(c.find("r24")),/летн/i);
});

test("Прокаты: старый ответ не откатывает цены, фильтр учитывает дату, парк привязан к филиалу",()=>{
 const c=setup(),r=c.find("r4");
 const models=["BSE Z1 Enduro","BSE Z3 Enduro","BSE Z5 Enduro","BSE Z7 Enduro"];
 c.applyRentalFeed(feed({...row,models}));
 assert.equal(r.bikes.length,4);
 c.applyRentalFeed(feed({...row,checkedAt:new Date(now-7200000).toISOString()}));
 assert.equal(c.rentalPrice(r),6500);
 c.state.rentalsFilter.onlyFresh=true;
 assert.deepEqual(Array.from(c.getFilteredRentals(),r=>r.id),["r4"]);
 c.applyRentalFeed(feed({...row,status:"stale",models:["Bogus"]}));
 assert.equal(c.getFilteredRentals().length,0);
 assert.ok(!r.bikes.some(b=>b.name==="Bogus"));
});

test("Основной прайс не удаляет питбайки и электротехнику с других страниц",()=>{
  const c=setup(),r=c.find("r13");
  const models=r.bikes.filter(b=>!b.separatePage).map(b=>b.name);
  c.applyRentalFeed(feed({...row,id:"r13",sourceUrl:"https://prokatenduro.ru/",models}));
  assert.equal(r.bikes.length,15);
  assert.ok(r.bikes.some(b=>b.name==="Sur-Ron Ultra Bee"));
  assert.ok(r.bikes.some(b=>b.name==="KAYO Mini TS70"));
});

test("Фото техники привязано к филиалу и названию, включая новые модели",()=>{
 const c=setup(), r=c.find("r4"), name="BRZ New 300";
 const photo="./assets/rentals/fleet/r4-0123456789abcdef.webp";
 const models=[...r.bikes.map(b=>b.name),name];
 const snapshot=feed({...row,models});
 snapshot.fleetPhotos={r4:{[name.toLowerCase()]:photo}};
 c.applyRentalFeed(snapshot);
 assert.equal(r.bikes.at(-1).photo,photo);
 for(const path of [photo.replace("r4-","r3-"),"https://invalid.example/1.png","../photo.jpg"]){
   snapshot.fleetPhotos.r4[name.toLowerCase()]=path;
   c.applyRentalFeed(snapshot);
   assert.equal(r.bikes.at(-1).photo,photo);
 }
});

test("Фото парка доступны локально без рисованных заглушек",()=>{
 const c=setup();
 for(const r of c.data.rentals){
   assert.ok(fs.existsSync(path.join(__dirname,"..",r.photo)));
   for(const b of r.bikes.filter(b=>b.photo)){
     assert.ok(b.photo.startsWith("./assets/rentals/fleet/"+r.id+"-"));
     assert.ok(fs.existsSync(path.join(__dirname,"..",b.photo)));
   }
 }
 assert.ok(c.find("r3").bikes.find(b=>b.name==="BRZ X7").photo);
 for (const f of ["art","rentals","dialogs-rental","gallery-events"]) assert.ok(!read("assets/app/"+f+".js").includes("renderBikePreviewSvg"));
});

test("Галерея клуба не выдаётся за фотографию конкретной модели",()=>{
 const c=setup();
 for(const [id,count] of Object.entries({r7:8,r9:10,r18:3,r22:6})){
   assert.equal(c.find(id).bikes.filter(b=>b.photo).length,count);
 }
 for(const id of ["r1","r11","r27"]){
   const r=c.find(id);
   assert.ok(r.bikes.every(b=>!b.photo && b.exampleKey && fs.existsSync(path.join(__dirname,"..",b.examplePhoto))));
 }
});

test("У каждой позиции есть фото проката или подписанный каталожный снимок",()=>{
 const c=setup();
 for(const r of c.data.rentals)for(const b of r.bikes){
   if(b.photo)continue;
   assert.match(b.catalogPhoto,/^\.\/assets\/bikes\//);
   assert.ok(fs.existsSync(path.join(__dirname,"..",b.catalogPhoto)),b.name);
   assert.match(b.catalogLabel,/^(Фото из каталога|Пример · .+)/);
 }
 assert.ok(c.find("r7").bikes.find(b=>b.name==="Avantis A7").photo);
});
