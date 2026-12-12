const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");

function club(garage) {
  const scope=vm.createContext({window:{},document:{addEventListener(){}}});
  for(const name of ["bike-parts.js","riders.js"])vm.runInContext(fs.readFileSync(path.join(__dirname,"../assets",name),"utf8"),scope);
  return scope.window.createRiderClub({state:{garage}});
}
test("Артикул, модель и годы сверяются одновременно",()=>{
  const filter={name:"Фильтр HF655",brand:"HIFLO"};
  const model="KTM 250 EXC-F";
  const api=club([{model,year:2010}]);
  assert.ok(api.fit(filter).confirmed);
  assert.ok(!api.fit({...filter,brand:"NIBBI"}).confirmed);
  assert.ok(!club([{model,year:2022}]).fit(filter).confirmed);
  assert.ok(!club([{model:"KTM",year:2010}]).fit(filter).confirmed);
  assert.ok(!api.fit({...filter,name:"Фильтр HF655C"}).confirmed);
});
test("Точка от организатора приоритетнее ориентира, неизвестные города без выдуманных точек",()=>{
  const api=club([]);
  const exact={city:"Уфа",coords:{lat:54.76,lng:55.87}};
  assert.equal(api.locateEvent(exact),exact);
  assert.equal(api.locateEvent({city:"УФА"}).place,"Уфа");
  assert.equal(api.locateEvent({city:"Не указан"}),null);
  assert.equal(api.locateEvent({id:"e10"}).place,"Брёхово");
});
