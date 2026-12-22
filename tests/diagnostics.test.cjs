const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
function fixture(){
  let now=Date.parse("2026-12-22T00:00:00Z");
  const ctx=vm.createContext({window:{addEventListener(){}},document:{addEventListener(){}},
    structuredClone,Date:{now:()=>now,parse:Date.parse}});
  vm.runInContext(fs.readFileSync("assets/diagnostics.js","utf8"),ctx);
  return {d:ctx.window.EnduroDiagnostics,advance:ms=>{now+=ms},stamp:()=>new Date(now).toISOString()};
}
test("EP-26 возраст лент в открытой вкладке меняется без новых запросов",()=>{

  for(const [id,hours] of [["live-news.json",1],["live-races.json",2],["live-rentals.json",24],["locals-data.json",24]]){
    const {d,advance,stamp}=fixture();
    const row={lastSuccessAt:stamp(),items:[{}],directory:[{}]};
    d.feed(id,row);
    advance(hours*3600000);
    assert.equal(d.read().feeds[id].status,"ok");
    advance(1);
    assert.equal(d.read().feeds[id].status,"stale");
    assert.equal(d.read().feeds[id].ageMinutes,hours*60);
    assert.equal(d.read().counts.feed_error,undefined);
    d.feed(id,{...row,checkedAt:stamp()});
    assert.equal(d.read().feeds[id].status,"stale");
    d.feed(id,{...row,lastSuccessAt:stamp()});
    assert.equal(d.read().feeds[id].status,"ok");
    assert.equal(d.read().counts.feed_error,1);
  }
});
