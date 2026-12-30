const fs=require("node:fs"),path=require("node:path"),pw=require("playwright"),assert=require("node:assert/strict");
require("../assets/deployment.js");
const root=path.resolve("output/public"),base=globalThis.EnduroDeployment.site+"/";
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
const urls=[...read("sitemap.xml").matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1]);
assert.equal(urls.length,new Set(urls).size);
for(const url of urls){
 assert.ok(url.startsWith(base)&&!/#|^(?:profile|forum|account|reports|admin|ride)\//.test(url.slice(base.length)));
 const html=read(url.slice(base.length)+"index.html");
 assert.ok(html.includes('rel="canonical" href="'+url+'"')&&html.includes('property="og:title"'));
 if(url!==base)assert.equal((html.match(/<h1>/g)||[]).length,1);
 for(const [,link] of html.matchAll(/href="([^"]+)"/g))if(link.startsWith(base)&&link.endsWith("/"))assert.ok(urls.includes(link)||link.startsWith(base+"info/")&&fs.existsSync(path.join(root,link.slice(base.length),"index.html")),link);
}
async function run(){
 const engine=process.argv[2]||"chromium",browser=await pw[engine].launch();
 console.log(engine,browser.version(),urls.length);
 try{for(const width of [390,1366]){
 const page=await browser.newPage({viewport:{width,height:844},reducedMotion:"reduce"}),errors=[];
 page.setDefaultTimeout(7500);
 page.on("pageerror",err=>errors.push(err.message));
 await page.route("**/*",route=>{
   const url=route.request().url();
   const headers={"access-control-allow-origin":new URL(base).origin,"access-control-allow-credentials":"true","access-control-allow-methods":"POST, GET, OPTIONS","access-control-allow-headers":"content-type, authorization"};
   if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
   if(url.includes("/api/riders/"))return route.fulfill({json:{entries:[],ratings:[],joins:[]},headers});
   if(!url.startsWith(base))return route.fulfill({status:403,headers,body:""});
   const p=url.slice(base.length).split(/[?#]/)[0],file=path.resolve(root,p+(p===""||p.endsWith("/")?"index.html":""));
   if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,path:path.join(root,"404.html")});
   return route.fulfill({path:file});
 });
 for(const kind of ["rentals","events","shops","news"]){
   const url=urls.find(u=>u.startsWith(base+kind+"/")&&u!==base+kind+"/");
   assert.equal((await page.goto(url)).status(),200);
   await page.reload();await page.locator("h1").waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   if(kind==="rentals")await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage6-"+width+"-rental.png"});
   const href=await page.locator("[data-interactive]").getAttribute("href");
   assert.ok(href);
   const destination=new URL(href,page.url());
   assert.equal(destination.origin,new URL(base).origin);
   await page.click("[data-interactive]");await page.waitForURL(destination.href);
   await page.waitForLoadState("networkidle");
   await page.reload();
   await page.waitForLoadState("networkidle");
   const id=url.split("/").at(-2);
   const selector={rentals:"#modalBody #modalTitle",events:'[data-event-id="'+id+'"]',shops:".shop-product-hero",news:'[data-news-id="'+id+'"]'}[kind];
   await page.locator(selector).first().waitFor({state:"attached"});
   if(kind==="rentals")assert.match(await page.locator(selector).innerText(),/Дмитровка/);
 }
 if(fs.existsSync(path.join(root,"info/privacy/index.html"))){
   for(const name of Object.keys(JSON.parse(read("../../docs/site-info.json").replace(/^\uFEFF/,"")))){
     await page.goto(base+"info/"+name+"/");
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
     assert.equal(await page.locator("meta[name=robots]").count(),0);
     assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"),base+"info/"+name+"/");
   }
   await page.screenshot({path:"output/playwright/"+(process.env.EP_SHOT_PREFIX||"")+"stage6-"+width+"-choices.png"});
 }
 assert.equal((await page.goto(base+"ep-missing/")).status(),404);
 await page.getByText("Страница не найдена",{exact:true}).waitFor();
 assert.deepEqual(errors,[]);await page.close();console.log(width,"OK");
 }}finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
