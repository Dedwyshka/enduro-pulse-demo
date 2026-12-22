const test=require("node:test");
const assert=require("node:assert/strict");
const vm=require("node:vm"),fs=require("node:fs");
function setup(){
  const ctx=vm.createContext({window:{},document:{addEventListener(){}}});
  for(const name of ["data.js","assets/riders.js"]) vm.runInContext(fs.readFileSync(require.resolve("../"+name),"utf8"),ctx);
  const DATA=ctx.window.ENDURO_DATA;
  DATA.forumPosts.push({id:"local",author:"Димон_300",text:"Сохранено",replies:[]});
  const api=ctx.window.createRiderClub({DATA,state:{}});
  return {api,DATA};
}
test("EP-01 смешанная лента сохраняет локальную и серверную темы и ответ с тем же ником",()=>{
  for(let i=0;i<2;i++){
    const {api,DATA}=setup();
    const entries=[{kind:"reply",author:"Димон_300",id:"r",target:"p",created:123456},{kind:"post",author:"Димон_300",id:"p"}];
    api.apply({entries});api.apply({entries});
    assert.deepEqual(Array.from(DATA.forumPosts,p=>p.id).sort(),["local","p"]);
    const p=DATA.forumPosts.find(p=>p.id==="p");
    assert.equal(p.replies.length,1);
    assert.doesNotMatch(p.time,/Invalid|назад/);
    assert.match(p.replies[0].time,/1970/);
  }
});

test("EP-02 нет подставных оценок, повтор и скрытие не искажают среднее",()=>{
  const {api,DATA}=setup();
  for(const kind of ["products","events","rentals"])for(const entity of DATA[kind]){
    assert.equal(entity.reviews.length,0);assert.equal(entity.reviewsCount,0);
  }
  const r=DATA.rentals[0], row={kind:"rentals",target:r.id};
  const entries=[{...row,id:"a",rating:4},{...row,id:"b",rating:5}];
  for(let i=0;i<2;i++)api.apply({entries,ratings:[{...row,points:9,total:2}]});
  assert.deepEqual([r.rating,r.reviewsCount,r.reviews.length],[4.5,2,2]);
  api.apply({entries:entries.slice(1),hiddenIds:["a"],ratings:[{...row,points:5,total:1}]});
  assert.deepEqual([r.rating,r.reviewsCount,r.reviews.length],[5,1,1]);
  api.apply({entries:[],hiddenIds:["b"],ratings:[]});
  assert.equal(r.reviewsCount,0);
});

test("EP-04 адреса, путь Pages и собственный домен",()=>{
  const deployment=require("../assets/deployment.js");
  for(const site of ["https://example.test","https://example.test/project/"]){
    const cfg=deployment(site,"https://api.example.test");
    assert.ok(cfg.matches(cfg.site+"/#/forum"));
    assert.ok(!cfg.matches("https://example.test.invalid/project/"));
    if(cfg.path!=="/")assert.ok(!cfg.matches("https://example.test/project2/"));
  }
  assert.throws(()=>deployment("http://example.test","https://api.example.test"));
});
