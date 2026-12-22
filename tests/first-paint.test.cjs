const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const app=fs.readFileSync(require.resolve("../app.js"),"utf8");
const bootstrap=app.slice(0,app.indexOf("(function () {"));
function setup({hidden=false,early=true,selector="[data-rental-intro]"}={}){
 const timers=new Map(),frames=[];
 let calls=0;
 vm.runInNewContext(bootstrap+"(start);",{
   start:()=>calls++,
   document:{hidden,querySelector:q=>early&&q===selector},
   requestAnimationFrame:cb=>frames.push(cb),
   setTimeout:(cb,t)=>{timers.set(t,cb);return t},
   clearTimeout:t=>timers.delete(t)
 });
 return {timers,frames,calls:()=>calls};
}
test("EP-22. Обычная страница и скрытая вкладка не ждут кадра",()=>{
 for(const ctx of [setup({hidden:true}),setup({early:false})]){
   assert.equal(ctx.calls(),1);
   assert.equal(ctx.frames.length,0);
   assert.equal(ctx.timers.size,0);
 }
});
test("EP-22. Ранний поиск сохраняется до кадра, приложение стартует ровно один раз",()=>{
 const a=setup(),limit=a.timers.get(150);
 assert.equal(a.calls(),0);
 a.frames[0]();
 a.timers.get(0)();
 assert.equal(a.calls(),1);
 assert.ok(!a.timers.has(150));
 limit();
 assert.equal(a.calls(),1);
 const b=setup();
 b.timers.get(150)();
 b.frames[0]();
 b.timers.get(0)();
 assert.equal(b.calls(),1);
});

const page=fs.readFileSync(require.resolve("../index.html"),"utf8");
const preloader=page.match(/<script>([\s\S]*?document\.head\.appendChild\(preload\)[\s\S]*?)<\/script>/)[1];
function loadPreview(route,supportsDecode=true,avif=true){
 const links=[],decoded=[];
 class PreviewImage {}
 if(supportsDecode)PreviewImage.prototype.decode=function(){
   decoded.push(this.chosen || this.src);
   return Promise.reject(new Error("AVIF недоступен"));
 };
 vm.runInNewContext(preloader,{
   location:{hash:"#/"+route,protocol:"file:"},
   document:{documentElement:{dataset:{parts:"parts.js"}},createElement:tag=>tag==="picture"?{
     append(source,img){if(avif && source.type==="image/avif")img.chosen=source.srcset;}
   }:{},head:{appendChild:link=>links.push(link)}},
   Image:PreviewImage
 });
 return {links,decoded};
}
test("EP-22. Декодирование использует тот же URL, отказ AVIF не ломает запуск",async()=>{
 const {links,decoded}=loadPreview("rentals");
 assert.equal(links.length,1);
 assert.equal(links[0].href,"./assets/thumbs/r1.avif");
 assert.deepEqual(decoded,[links[0].href]);
 assert.deepEqual(loadPreview("rentals",true,false).decoded,["./assets/thumbs/r1.webp"]);
 assert.equal(loadPreview("rentals",false).decoded.length,0);
 await new Promise(resolve=>setImmediate(resolve));
});
test("EP-22. Фотография первой базы не загружается в других разделах",()=>{
 for(const route of ["shops","shops/item/shop-1","home","events","forum"]){
   const {links,decoded}=loadPreview(route);
   assert.equal(decoded.length,0);
   assert.ok(links.every(link=>!link.href.includes("r1.avif")));
 }
});

test("EP-22. Магазин с ранней разметкой стартует один раз после первого кадра",()=>{
 const a=setup({selector:"[data-shop-intro]"}), limit=a.timers.get(150);
 assert.equal(a.calls(),0);
 a.frames[0]();
 a.timers.get(0)();
 assert.equal(a.calls(),1);
 limit();
 assert.equal(a.calls(),1);
});
