const {fixture,origin}=require("./visual.cjs"),pw=require("playwright"),assert=require("node:assert/strict"),fs=require("node:fs");
require("../assets/market.js");
const catalog=EnduroMarket.parseCatalog(fs.readFileSync("assets/shop-catalog.js","utf8"));
const {products}=catalog;
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version());
 try{
  for(const width of [390,1366]){
   const {page,errors}=await fixture(browser,width);
   page.setDefaultTimeout(15000);
   const p=products.find(p=>p.variants.length===1&&p.variants[0].offers[0]?.availableSizes?.length);
   assert.ok(p,"Для проверки нужен снимок с подтверждёнными размерами");
   const v=p.variants[0],o=v.offers[0];
   const scripts=[];
   page.on("request",r=>{if(new URL(r.url()).pathname.endsWith("/shop-catalog.js"))scripts.push(r.url())});
   await page.goto(origin+"/#/shops");
   const coverage=EnduroMarket.catalogCaption(catalog);
   await page.getByText(coverage,{exact:true}).waitFor();
   assert.equal(scripts.length,1,JSON.stringify(scripts));
   console.log(width,coverage);
   await page.goto(origin+"/#/shops/item/"+p.id);
   await page.locator(".shop-product-hero").waitFor();
   const hint=page.getByText("Размеры в наличии у продавца — "+o.availableSizes.join(", "),{exact:true});
   if(EnduroMarket.shopVariantAvailability(v).stock===true)await hint.waitFor();
   else assert.equal(await hint.count(),0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stock-"+width+"-sizes.png"});
   const orders=products.filter(product=>product.variants.length===1&&product.variants[0].offers.length===1&&product.variants[0].offers[0].backorder);
   const examples=new Set([orders.find(product=>product.variants[0].offers[0].store!=="Avantis"),orders.find(product=>product.variants[0].offers[0].store==="Avantis")]);
   for(const back of examples){
     if(!back)continue;
     await page.goto(origin+"/#/shops/item/"+back.id);
     await page.getByRole("heading",{name:back.name,exact:true}).first().waitFor();
     const quote=EnduroMarket.shopVariantAvailability(back.variants[0]);
     const status=EnduroMarket.shopStockLabel(quote.stock,quote.offers);
     if(quote.stock!==null)assert.equal(status,"Нет в наличии · под заказ");
     await page.locator(".shop-product-hero").getByText(status,{exact:true}).first().waitFor();
     const main=page.locator(".shop-main-cta");
     if(quote.stock===null&&!quote.offers[0].pageMissing){
       assert.equal(await main.count(),1);
       assert.match(await main.innerText(),/Проверить у продавца/i);
       assert.equal(await main.evaluate(el=>el.classList.contains("btn-primary")),false);
     }else assert.equal(await main.count(),0);
     const seller=page.locator(".shop-main-cta,.shop-offer-card a");
     assert.equal(await seller.count(),1);
     assert.equal(await seller.getAttribute("href"),quote.offers[0].url);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
     if(width===390)await page.locator(".shop-offer-card").scrollIntoViewIfNeeded();
     const suffix=quote.offers[0].offer.store==="Avantis"?"-avantis.png":"-order.png";
     await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stock-"+width+suffix});
   }
   const mixed=products.find(product=>product.id==="shop-6598f2f0be11b6ef");
   if(mixed&&mixed.variants.length===1&&mixed.variants[0].offers.length===1){
     const offer=mixed.variants[0].offers[0];
     if(Date.parse(offer.lastAttemptedAt)>Date.parse(offer.priceCheckedAt)){
       await page.goto(origin+"/#/shops/item/"+mixed.id);
     await page.getByRole("heading",{name:mixed.name,exact:true}).first().waitFor();
       await page.locator(".shop-best-price-val").filter({hasText:"Цена не подтверждена"}).waitFor();
       assert.equal(await page.locator(".shop-offer-price strong").count(),0);
       if(offer.variantPriceRange&&EnduroMarket.shopVariantAvailability(mixed.variants[0]).stock===true){
         const text=(await page.locator("#shopQuoteStatus").innerText()).replace(/\s/g,"");
         const [low,high]=offer.variantPriceRange;
         assert.ok(text.includes("Ценывариантов—от"+low+"₽до"+high+"₽"),text);
         assert.equal(await page.locator(".shop-main-cta.btn-primary").count(),0);
       }
       await page.locator("#shopQuoteStatus").scrollIntoViewIfNeeded();
       await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stock-"+width+"-mixed.png"});
     }
   }
   const boots=products.find(product=>product.id==="shop-06a1721051d50644");
   if(boots&&boots.variants.length===1&&EnduroMarket.isGroupedShopVariant(boots.variants[0])){
     const offer=boots.variants[0].offers[0];
     await page.goto(origin+"/#/shops/item/"+boots.id);
     await page.getByRole("heading",{name:boots.name,exact:true}).first().waitFor();
     await page.locator(".shop-variant-chip").waitFor();
     const label=await page.locator(".shop-quote-variant").innerText();
     if(offer.availableSizes?.length&&EnduroMarket.shopFieldIsConfirmed(offer,"stock",Date.now())){
       assert.equal(label,"На выбор у продавца — "+offer.availableSizes.join(", "));
       assert.equal(await page.locator("#shopQuoteStatus .pill").innerText(),"Наличие по размерам уточнить");
       assert.equal(await page.locator(".shop-offer-card .pill").innerText(),"Наличие по размерам уточнить");
     }else assert.equal(label,"Размеры уточнить у продавца");
     assert.equal(await page.locator(".shop-main-cta.btn-primary").count(),0);
     await page.locator("#shopQuoteStatus").scrollIntoViewIfNeeded();
     await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stock-"+width+"-boots.png"});
   }
   for(const id of ["shop-1d69483c34e5c060","shop-2519b71d30a3738d","shop-c202312a4eec31a7","shop-e68d7b82f676da3f"]){
     const product=products.find(item=>item.id===id);
     if(!product||!EnduroMarket.isGroupedShopVariant(product.variants[0]))continue;
     const variant=product.variants[0],offer=variant.offers[0];
     await page.goto(origin+"/#/shops/item/"+id);
     await page.getByRole("heading",{name:product.name,exact:true}).first().waitFor();
     const fresh=EnduroMarket.shopFieldIsConfirmed(offer,"stock",Date.now());
     const caption=offer.store==="Мотолюберцы"?"По описанию — "+variant.label:
       fresh&&offer.inStock&&offer.availableSizes?.length?"На выбор у продавца — "+offer.availableSizes.join(", "):"Размеры уточнить у продавца";
     assert.equal(await page.locator(".shop-quote-variant").innerText(),caption);
     if(fresh&&offer.inStock===false)assert.equal(await page.locator("#shopQuoteStatus .pill").innerText(),"Модели нет в наличии");
     assert.equal(await page.locator(".shop-main-cta.btn-primary").count(),0);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
     await page.locator("#shopQuoteStatus").scrollIntoViewIfNeeded();
     await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stock-"+width+"-"+id+".png"});
   }
   assert.deepEqual(errors,[]);
   await page.close();
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
