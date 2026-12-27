const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const read=name=>fs.readFileSync(require.resolve("../"+name),"utf8");
const ctx={window:{}};
vm.runInNewContext(read("assets/shop-catalog.js"),ctx);
const products=ctx.window.ENDURO_SHOP_CATALOG.products;
const code = require("./helpers/modules.cjs")("art", "shop", "interaction", "dialogs");
test("GX-J показывает оранжевые боты и таблицу без синей пары",()=>{
 const p=products.find(x=>x.id==="shop-76f9e7f508a71c18");
 assert.match(p.images[0],/xxkm60svhovg/);
 assert.ok(p.excludedImages.some(u=>u.includes("8tne4hpilm")));
 assert.deepEqual(p.variants[0].images,p.images);
});
test("Вариант использует свою галерею, пустая привязка не подменяется чужим фото",()=>{
 const start=code.indexOf("function variantPhotos(");
 assert.ok(start>=0);
 vm.runInNewContext(code.slice(start,code.indexOf("function renderProductPhotoHtml",start)),ctx);
 const p={images:["red","green"]};
 assert.deepEqual([...ctx.variantPhotos(p,{images:["green"]})],["green"]);
 assert.equal(ctx.variantPhotos(p,{images:[]}).length,0);
 assert.deepEqual([...ctx.variantPhotos(p,{})],p.images);
 for(const product of products)for(const variant of product.variants){
  for(const src of variant.images||[])assert.ok(product.images.includes(src)&&!product.excludedImages?.includes(src),product.name);
 }
});
test("Подсказка проката подходит для сенсорного экрана",()=>{
 assert.ok(!code.includes("наведите на байк")&&code.includes("rm-bike-specs-grid"));
});
