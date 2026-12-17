const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8").replace(/\r\n/g, "\n");
function scope(products = []) {
  const functions = ["shopHttpsUrl", "isGroupedShopVariant", "shopFieldAttempt", "shopFieldIsConfirmed",
    "shopVariantAvailability", "shopSellerLinkLabel", "shopProductHash"];
  const ctx=vm.createContext({URL, DATA:{products}});
  const source=functions.map(name=>{
    const match=app.match(new RegExp("^  function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
    assert.ok(match,name);
    return match[0];
  }).join("\n");
  vm.runInContext("const SHOP_CONFIRM_MAX_AGE = 12 * 60 * 60 * 1000;\n"+source,ctx);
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
