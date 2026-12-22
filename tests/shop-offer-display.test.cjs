const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8").replace(/\r\n/g, "\n");
function scope(products = []) {
  const functions = ["shopProductHash"];
  const ctx=vm.createContext({URL, DATA:{products}});
  const source=functions.map(name=>{
    const match=app.match(new RegExp("^  function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
    assert.ok(match,name);
    return match[0];
  }).join("\n");
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets/market.js"),"utf8"),ctx);
  Object.assign(ctx,ctx.EnduroMarket);
  vm.runInContext(source,ctx);
  return ctx;
}
const stamped = "2026-12-17T06:00:00Z";
const check = Date.parse("2026-12-17T11:00:00Z");
const base = {label:"42",offers:[{url:"https://shop.example/u",price:1000,store:"A",inStock:true,
  priceCheckedAt:stamped,stockCheckedAt:stamped,lastAttemptedAt:stamped}]};

test("Старое наличие не равно отсутствию; возраст цены и склада считается независимо",()=>{
  const api=scope();
  const offer={...base.offers[0],stockAttemptedAt:"2026-12-17T07:00:00Z",priceAttemptedAt:stamped};
  const state=api.shopVariantAvailability({...base,offers:[offer]},check);
  assert.equal(state.stock,null);
  assert.equal(state.selected.priceConfirmed,true);
  assert.equal(state.lowest,null);
  assert.equal(api.shopVariantAvailability(base,Date.parse("2026-12-17T18:01:00Z")).stock,null);
  assert.equal(api.shopVariantAvailability({...base,offers:[{...offer,stockAttemptedAt:stamped,inStock:false}]},check).stock,false);
});

test("Групповой размер не получает заимствованную цену или склад",()=>{
  const api=scope();
  assert.equal(api.shopVariantAvailability({...base,label:"Размеры 42, 43"},check).lowest,null);
  assert.equal(api.shopVariantAvailability({...base,label:"Размеры 42, 43"},check).stock,null);
  assert.equal(api.shopVariantAvailability({...base,label:"S/M"},check).lowest,1000);
  assert.equal(api.shopVariantAvailability({...base,label:"43,5"},check).lowest,1000);
});

test("Адрес сохраняет конкретный вариант; ссылка общего SKU не обещает размер",()=>{
  const old={id:"old",variants:[base,{...base,label:"43"}]};
  const feed={id:"feed",variants:[{...base,sku:"SKU-42"}]};
  const api=scope([old,feed]);
  assert.equal(api.shopProductHash("old",1),"#/shops/item/old?variant=43");
  assert.equal(api.shopProductHash("feed",0),"#/shops/item/feed?sku=SKU-42");
  assert.equal(api.shopSellerLinkLabel(old,base,"https://shop.example/u",true),"В магазин · выбрать размер");
  assert.equal(api.shopSellerLinkLabel(old,base,"https://shop.example/u",false),"Проверить у продавца");
});

test("Поиск и каталог исключают старые и групповые цены при выборе варианта",()=>{
  const api=scope();
  const stale={label:"43",offers:[{...base.offers[0],price:100,lastAttemptedAt:"2026-12-17T06:01:00Z"}]};
  const grouped={...base,label:"Размеры 42, 43"};
  const product={variants:[stale,grouped,base]};
  assert.equal(api.summarizeShopProduct(product,"",check).price,1000);
  assert.equal(api.summarizeShopProduct(product,"",check).variant.label,"42");
  assert.equal(api.summarizeShopProduct(product,"43",check).price,null);
  assert.equal(api.summarizeShopProduct(product,"",check+13*3600000).price,null);
  assert.doesNotMatch(app,/\bo\.inStock\s*&&\s*Number\.isFinite\(o\.price\)/);
});

test("Предложение под заказ не участвует в выборе минимальной цены и истекает через 12 ч",()=>{
  const api=scope();
  const offer={...base.offers[0],backorder:true,inStock:false};
  const item={variants:[{...base,offers:[offer]}]};
  const result=api.summarizeShopProduct(item,"",check);
  assert.equal(result.price,null);
  assert.equal(api.shopStockLabel(result.stock,result.offers),"Нет в наличии · под заказ");
  const expired=api.summarizeShopProduct(item,"",check+13*3600000);
  assert.equal(api.shopStockLabel(expired.stock,expired.offers),"Данные устарели");
});

test("Предварительная сводка совпадает с полной во всём окне, включая границы и сбои",()=>{
  const api=scope();
  const variants=[base,{...base,label:"42, 43"},{label:"L",offers:[{...base.offers[0],stockAttemptedAt:"2026-12-17T06:01:00Z"},
    {...base.offers[0],price:0},{...base.offers[0],inStock:false},{...base.offers[0],inStock:null},
    {...base.offers[0],stockCheckedAt:"2026-12-17T07:00:00Z"},{}]}];
  const products=[{variants}];
  const stats=JSON.parse(JSON.stringify(api.shopSummary(products)));
  for(const ms of [-1,0,1,3599999,3600000,43200000,43200001,46800000,46800001]){
    const now=Date.parse(stamped)+ms;
    assert.equal(api.summaryCaption(stats,now),api.shopCoverage(products,now));
  }
  assert.doesNotMatch(JSON.stringify(stats),/https|RUB|store|price|stock|42, 43/);
});

test("Загрузка каталога принимает снимок и отклоняет код или пустой ответ",()=>{
  const api=scope();
  const source=fs.readFileSync(path.join(__dirname,"../assets/shop-catalog.js"),"utf8");
  assert.ok(api.parseCatalog(source).products.length>0);
  assert.throws(()=>api.parseCatalog(source+"alert(1);"));
  assert.throws(()=>api.parseCatalog("window.ENDURO_SHOP_CATALOG = {products:[]};"));
  assert.throws(()=>api.parseCatalog('{"products":[]}'));
  assert.throws(()=>api.parseCatalog("Страница временно недоступна"));
});
