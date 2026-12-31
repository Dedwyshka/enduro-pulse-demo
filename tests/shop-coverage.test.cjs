const {report}=require("../scripts/shop-coverage.cjs");
const assert=require("node:assert/strict"),test=require("node:test");
test("EP-11. Группы, просроченные и неудачные проверки остаются в знаменателе",()=>{
 const now=Date.parse("2026-12-19T07:00:00Z");
 const iso=delta=>new Date(now+delta).toISOString();
 const entry=(patch={},label="S")=>({label,offers:[{store:"A",inStock:false,price:10,priceCheckedAt:iso(-43200000),stockCheckedAt:iso(0),...patch}]});
 const src=JSON.stringify({products:[{variants:[entry(),entry({},"S, M"),entry({lastAttemptedAt:iso(-1)}),entry({priceCheckedAt:iso(-43200001)}),entry({stockCheckedAt:iso(1)})]}]});
 const result=report(src,now);
 assert.deepEqual(result.all,{total:5,both:1,grouped:1,price:2,stock:3});
 assert.equal(result.gap,4);
 assert.equal(result.missing.length,4);
 assert.throws(()=>report('{"products":[]}'));
});

test("EP-11/26. Доля учитывает время, флаги, полный знаменатель и попытки после успеха",()=>{
 const now=Date.parse("2026-12-20T13:00:00Z");
 const iso=ms=>new Date(now+ms).toISOString();
 const entry=(patch={},label="XL")=>({label,offers:[{store:"=1+2",url:"https://shop.example/123",price:1250,inStock:false,
   priceCheckedAt:iso(-60000),stockCheckedAt:iso(-60000),...patch}]});
 const variants=[entry(),entry({stockAttemptedAt:iso(-1000)}),entry({priceCheckedAt:iso(-43200001)}),
   entry({price:null,inStock:null}),entry({},"42, 43"),entry({stockCheckedAt:iso(1000)})];
 const payload={products:[{id:"id",name:"Тест;товар",variants}],monitor:{checkedAt:iso(-900),total:4,prices:2,stocks:1,skipped:2,issues:{private:["secret"]}}};
 const result=report(JSON.stringify(payload),now);
 const {shopHealth,withMonitor}=globalThis.EnduroMarket;
 const h=shopHealth(payload,now);
 assert.deepEqual([h.total,h.prices,h.stocks,h.both,h.target,h.gap,h.status,h.skipped],[6,3,2,1,6,5,"partial",2]);
 assert.doesNotMatch(JSON.stringify(h),/private|secret|example|Тест/);
 assert.equal(shopHealth(payload,now+86400000).status,"stale");
 assert.equal(shopHealth({products:[{variants:[...Array(19).fill(entry()),entry({},"M, L")]}]},now).status,"ok");
 assert.equal(shopHealth({products:[{variants:[]}]},now).status,"failed");
 assert.match(withMonitor("Сводка",payload.monitor),/Сводка.*МСК.*цены подтверждены у 2.*наличие у 1/i);
 assert.doesNotMatch(withMonitor("Сводка",payload.monitor),/пропущено|в очереди/i);
 assert.match(result.missing[0].stockReason,/попытк/i);
 assert.match(result.missing[1].priceReason,/12 ч/);
 assert.match(result.missing[2].priceReason,/нет цены/i);
 assert.match(result.missing[3].stockReason,/размер/i);
 assert.match(result.missing[4].stockReason,/будущ/i);
 const csv=require("../scripts/shop-coverage.cjs").missingCsv(result);
 assert.equal(csv.charCodeAt(0),0xfeff);
 assert.equal(csv.trim().split(/\r?\n/).length,6);
 assert.ok(csv.includes('"Тест;товар"')&&csv.includes("\"'=1+2\""));
});

test("EP-11. HTTP 404 и 410 не дают ложную минимальную цену и не исключаются из отчёта",()=>{
 const now=Date.parse("2026-12-21T16:59:00Z");
 const offer=(store,price,pageError)=>({store,url:"https://example.test/"+store,price,inStock:true,
   priceCheckedAt:new Date(now).toISOString(),stockCheckedAt:new Date(now).toISOString(),pageError});
 const variant={label:"43",offers:[offer("A",300,404),offer("B",200,410),offer("C",450)]};
 const source=JSON.stringify({products:[{variants:[variant]}]});
 const result=report(source,now);
 assert.deepEqual(result.all,{total:3,both:1,grouped:0,price:1,stock:1});
 assert.match(result.missing[0].priceReason,/404/);
 assert.equal(globalThis.EnduroMarket.shopFieldIsConfirmed(variant.offers[0],"stock",now),false);
 assert.match(result.missing[1].stockReason,/410/);
 const status=globalThis.EnduroMarket.shopVariantAvailability(variant,now);
 assert.equal(status.selected.offer.store,"C");
 assert.equal(status.lowest,450);
});

test("EP-11. Классификация причин пропусков: robots, antibot, size_group, variant_price_range",()=>{
 const {summary}=require("../scripts/shop-coverage.cjs");
 const now=Date.parse("2026-12-23T15:00:00Z");
 const fresh=new Date(now-60000).toISOString();
 const old=new Date(now-24*3600*1000).toISOString();
 const payload={
  monitor:{
   checkedAt:fresh,
   diagnostics:{
    "robots.example":{codes:["blocked_by_robots"],reasons:["Путь исключён правилами магазина"]},
    "bot.example":{codes:["blocked_by_antibot"],reasons:["Страница проверки браузера"]},
   },
  },
  products:[{id:"p1",name:"Товар",variants:[
   {label:"42",offers:[{store:"RobotsShop",url:"https://robots.example/p",price:100,inStock:true,priceCheckedAt:old,stockCheckedAt:old,lastAttemptedAt:old}]},
   {label:"43",offers:[{store:"BotShop",url:"https://bot.example/p",price:100,inStock:true,priceCheckedAt:old,stockCheckedAt:old,lastAttemptedAt:old}]},
   {label:"41, 42",offers:[{store:"GroupShop",url:"https://group.example/p",price:100,inStock:true,priceCheckedAt:fresh,stockCheckedAt:fresh,lastAttemptedAt:fresh}]},
   {label:"Как на странице магазина",offers:[{store:"RangeShop",url:"https://range.example/p",price:100,inStock:true,priceCheckedAt:old,stockCheckedAt:fresh,lastAttemptedAt:fresh,variantPriceRange:[100,200]}]},
  ]}],
 };
 const result=report(JSON.stringify(payload),now);
 assert.deepEqual(result.byReason,{blocked_by_robots:1,blocked_by_antibot:1,unsupported_size_group:1,variant_price_range:1});
 const text=summary(result);
 assert.match(text,/blocked_by_robots:1/);
 assert.match(text,/blocked_by_antibot:1/);
 assert.match(text,/unsupported_size_group:1/);
 assert.match(text,/variant_price_range:1/);
});
