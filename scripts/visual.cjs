// Запуск из корня. Все запросы перехватываются до выхода в сеть.
const pw=require("playwright"), fs=require("node:fs"), path=require("node:path");
const assert=require("node:assert/strict");
const origin="http://127.0.0.1:8080";
const output="output/playwright";
async function fixture(browser,width,options={}){
  const page=await browser.newPage({viewport:{width,height:width<768?844:900},locale:"ru-RU",serviceWorkers:"block",reducedMotion:"reduce"});
  const errors=[];
  page.on("pageerror",e=>errors.push(String(e)));
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    // WebKit передаёт локальные фотографии blob: в перехватчик запросов.
    if(url.protocol==="blob:" && url.origin===origin)return route.continue();
    if(url.pathname.startsWith("/api/riders/")){
      const result=await options.api?.(url.pathname.split("/").pop(),route.request())??{entries:[],ratings:[],joins:[]};
      return result instanceof Response?route.fulfill({status:result.status,body:await result.text(),contentType:"application/json",headers:{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Credentials":"true"}}):route.fulfill({json:result,headers:{"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Credentials":"true"}});
    }
    // Для резервной ленты моделируем читаемый HTTP 403 без выхода в сеть.
    if(url.origin==="https://api.rss2json.com")return route.fulfill({status:403,json:{},headers:{"Access-Control-Allow-Origin":origin}});
    if(url.origin!==origin)return route.fulfill({status:403,json:{}});
    const file=path.resolve(options.root||".",decodeURIComponent(url.pathname.slice(1))||"index.html");
    if(!file.startsWith(path.resolve(options.root||".")+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,json:{}});
    return route.fulfill({path:file});
  });
  page.setDefaultTimeout(5000);
  return {page,errors};
}
async function run(){
  const [label="local",engine="chromium",routes="home,forum",widths="390,1366"]=process.argv.slice(2);
  fs.mkdirSync(output,{recursive:true});
  const browser=await pw[engine].launch();
  console.log(engine,browser.version());
  try{
    for(const width of widths.split(",").map(Number)){
      const {page,errors}=await fixture(browser,width);
      for(const route of routes.split(",")){
        await page.goto(origin+"/#/"+route);
        await page.waitForTimeout(550);
        const info=await page.evaluate(()=>[document.documentElement.scrollWidth,document.querySelector("#viewRoot")?.innerText.slice(0,115),document.querySelectorAll(".forum-post").length]);
        console.log(width,route,...info);
        await page.screenshot({path:output+"/"+[label,engine,width,route.replaceAll("/","_")].join("-")+".png",animations:"disabled"});
        if(info[0]>width||!info[1])process.exitCode=1;
      }
      await page.close();
      assert.deepEqual(errors,[]);
    }
  }finally{await browser.close()}
}
module.exports={fixture,origin};
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1});
