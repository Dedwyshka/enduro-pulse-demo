// Проверка макета и доступности. Дополнительно можно указать EP_LAB с установленным axe-core.
const {fixture,origin}=require("./visual.cjs"),fs=require("node:fs"),path=require("node:path"),pw=require("playwright");
const [label="layout",engine="chromium",mode="all"]=process.argv.slice(2);
const root="output/playwright/"+label;
const widths=mode==="quick"?[320,1366]:[320,360,390,430,768,1024,1366,1920,2560];
const records=[];
const axe=process.env.EP_LAB?path.join(process.env.EP_LAB,"node_modules/axe-core/axe.min.js"):null;
async function run(){
 const browser=await pw[engine].launch();
 fs.mkdirSync(root,{recursive:true});
 console.log(engine,browser.version());
 async function check(width,theme){
  const {page,errors}=await fixture(browser,width,{api:()=>({me:{nick:"QAViewer"},entries:[]})});
  await page.addInitScript(theme=>localStorage.setItem("enduro_pulse_theme",theme),theme);
  await page.goto(origin+"/#/home");
  await page.locator("#profileBtn:visible").waitFor();
  const key=theme+"-"+width+"-";
  const audit=axe&&[320,1366].includes(width);
  if(audit)await page.addScriptTag({path:axe});
  async function checkView(name){
   await page.waitForTimeout(120);
   const report=await page.evaluate(()=>{
     const bad=[], clipped=[];
     for(const el of document.querySelectorAll("body *:not(svg *)")){
       if(!el.getClientRects().length||el.closest(".skip-link, .icon-library, .leaflet-map-pane, .leaflet-control-container, .leaflet-marker-pane, .leaflet-tile-container, .leaflet-zoom-animated"))continue;
       const box=el.getBoundingClientRect();
       if(box.width===0||box.height===0)continue;
       const id=(el.tagName+"#"+el.id+"."+String(el.className).slice(0,40));
       if(box.x< -1||box.right>innerWidth+1){
         let parent=el.parentElement;
         while(parent&&getComputedStyle(parent).overflowX==="visible")parent=parent.parentElement;
         if(!parent||parent===document.documentElement||parent===document.body)bad.push(id+":"+Math.round(box.x)+"/"+Math.round(box.right));
       }
       if(el.matches("button, a, label, h1, h2, h3")&&el.scrollWidth>el.clientWidth+3&&el.clientWidth>0&&getComputedStyle(el).overflowX==="visible")clipped.push(id+" "+el.textContent.trim().slice(0,35));
     }
     return {width:document.documentElement.scrollWidth,bad:[...new Set(bad)].slice(0,10),clipped:[...new Set(clipped)].slice(0,8),head:document.querySelector("#viewRoot")?.innerText.slice(0,26)};
   });
   const row={theme,viewport:width,name,...report};
   if(report.width>width||!report.head||report.bad.length||report.clipped.length)console.log(key+name,JSON.stringify(report));
   if(report.width>width||!report.head)process.exitCode=1;
   await page.screenshot({path:root+"/"+key+name+".png",animations:"disabled"});
   if(audit){
     const result=await page.evaluate(async()=> (await window.axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa"]},resultTypes:["violations"]})).violations.map(v=>({id:v.id,impact:v.impact,count:v.nodes.length,nodes:v.nodes.slice(0,15).map(n=>({target:n.target,why:n.failureSummary,html:n.html.slice(0,120)}))})));
     row.issues=result;
   }
   records.push(row);
  }
  try{
   await checkView("home");
   if(await page.isVisible("#menuButton")){
     await page.click("#menuButton");await checkView("menu");await page.keyboard.press("Escape");
   }
   await page.fill("#globalSearch","Дмитровка");await page.locator("#globalSearchDropdown [data-open-rental=r1]").waitFor();
   await checkView("search");
   await page.click("#globalSearchDropdown [data-open-rental=r1]");
   await page.locator("#modalOverlay").waitFor();await checkView("rental");await page.keyboard.press("Escape");
   await page.waitForURL(/#\/search/);await page.fill("#globalSearch","");await page.keyboard.press("Escape");
   for(const name of ["rentals","events","shops","ride","forum","news","profile/QAViewer"]){
     await page.goto(origin+"/#/"+name);await page.waitForTimeout(110);
     if(name==="shops")await page.locator("[data-shop-card]").first().waitFor();
     if(name==="events")await page.locator(".club-panel summary").first().click();
     if(name==="profile/QAViewer")await page.locator(".rider-edit").waitFor();
     await page.evaluate(()=>window.scrollTo(0,0));await checkView(name.split("/")[0]);
   }
   await page.locator(".rider-edit").click();await checkView("settings");
   if(errors.length){console.error(key,errors);process.exitCode=1}
  }finally{await page.close()}
 }
 const jobs=widths.flatMap(w=>["dark","light"].map(theme=>[w,theme]));
 try{
   await Promise.all(Array.from({length:3},async()=>{while(jobs.length){
     const args=jobs.shift();try{await check(...args)}catch(e){console.error(args,e.message);process.exitCode=1}
   }}));
 }finally{
   fs.writeFileSync(root+"/report.json",JSON.stringify(records,null,2));
   console.log(records.length,"снимков",records.filter(r=>r.width>r.viewport).length,"выходов страницы за экран");
   await browser.close();
 }
}
run().catch(e=>{console.error(e);process.exitCode=1});
