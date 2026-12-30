const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const planner = require('../assets/ride-planner.js');

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../data.js'), 'utf8'), ctx);
const { rentals } = ctx.window.ENDURO_DATA;
const sample = { id:'ev-1', title:'Тренировка', region:'Московская область', level:'hard',
  levels:['hard','beginner'], coords:{lat:55.87, lng:37.62},
  startDate:'2027-01-02', endDate:'2027-01-04', url:'https://example.test/event' };
const build = (query, items = rentals, events = []) => planner.buildPlan(
  { search:new URLSearchParams(query), rentals:items, events }, '2027-01-01');

test('Прокаты из каталога: на западе есть Тучково, исключены южные базы; цена от не равна итогу', () => {
  const plan = build('region=west&budget=5000&day=2027-02-01&main=r27');
  assert.equal(plan.main.id, 'r27');
  assert.ok(plan.listings.every(o => o.where.includes('Запад')));
  assert.equal(plan.listings.find(o => o.id === 'r2').budgetStatus, 'Бюджет нужно уточнить');
  assert.match(planner.content(plan), /Апрель 2025 года.*от 4 500 ₽/);
  assert.equal(plan.main.rent, null);
  assert.match(planner.content(plan), /data-quote-total>Уточнить/);
  assert.match(planner.content(plan), /не подтверждённые слоты/);
});
test('Ссылка переносит оба варианта, но не посторонние параметры, учётные данные или секрет фрагмента', () => {
  const plan = build('region=west&bike=mixed&main=r27&backup=r2&level=beginner&name=private');
  const url = new URL(planner.shareUrl('https://user:pw@example.test/demo/?id=123#/profile/private',plan));
  assert.equal(url.origin + url.pathname, 'https://example.test/demo/');
  assert.doesNotMatch(url.href, /private|user|pw|123/);
  const reopened = build(url.hash.split('?')[1], [...rentals].reverse());
  assert.equal(reopened.main.id, 'r27');
  assert.equal(reopened.backup.id, 'r2');
  assert.equal(reopened.filters.people, 2);
  assert.equal(planner.shareUrl('file:///index.html', plan), '');
});
test('Не заменять исчезнувший выбор в ссылке и не дублировать варианты', () => {
  const plan = build('main=r2&backup=r999');
  assert.equal(plan.missing, true);
  assert.equal(plan.backup, undefined);
  assert.match(planner.content(plan), /data-share disabled/);
  assert.equal(build('main=r2&backup=r2').backup, undefined);
  assert.equal(build('main=r999&backup=r2').main, undefined);
});
test('Свой байк: даты многодневной тренировки, второй уровень, регион, истёкшие и чужие события', () => {
  const events = [sample, {...sample,id:'far',region:'Краснодарский край'}, {...sample,id:'old', startDate:'2026-10-08',endDate:'2026-10-09'}];
  const q = 'bike=own&day=2027-01-04&level=beginner&region=north&budget=5000';
  const p = build(q, rentals, events);
  assert.equal(p.listings.length,1);
  assert.equal(p.main.id,'ev-1');
  assert.match(planner.content(p), /Источник события/);
  assert.match(planner.content(p), /бюджет указан как ориентир/);
  assert.equal(build(q.replace('north','west'), rentals, events).listings.length,0);
  assert.equal(build(q.replace('01-04','01-05'), rentals, events).listings.length,0);
  assert.match(planner.content(build('bike=own')), /Весь календарь/);
});
test('Цены только из ответа клуба, для второго райдера ввод обязателен; неизвестный минимум не считается бесплатным', () => {
  const p = build('budget=5000', [{id:'r91',name:'Клуб',minPrice:null}]);
  assert.match(planner.content(p),/Уточнить цену/);
  assert.equal(planner.estimate(['7500','']), null);
  assert.equal(planner.estimate(['7500','3000']), 10500);
  assert.equal(planner.estimate(['-7']), null);
});
test('Граница суток Москвы не зависит от устройства, неверная дата не становится другой датой', () => {
  assert.equal(planner.moscowDay(new Date('2026-12-31T21:01:00Z')), '2027-01-01');
  assert.equal(build('day=2027-02-29').filters.day, '');
  assert.equal(build('day=2026-12-31').listings.length, 0);
});
test('Вариант с нестандартной строкой каталога ограничен безопасным переходом и текстом', () => {
  const p = build('region=constructor&day=invalid', [{id:'r99',name:'A < B & C',website:'invalid', photo:'unlisted'}]);
  assert.match(planner.content(p),/A &lt; B &amp; C/);
  assert.equal(planner.contact(p.main).url, '#/rentals/r99');
});

test('Прайс Домодедово различает пятницу и субботу, не выдаёт места за подтверждённые',()=>{
  const now=Date.parse('2026-12-17T13:00:00Z');
  const r={id:'r4',name:'Домодедово',district:'Юг / Каширское ш.',minPrice:7500,
    website:'https://example.test/',liveTariffs:{
      status:'ok',checkedAt:'2026-12-17T12:00:00Z',sourceUrl:'https://example.test/domodedovo',
      tariffs:[{id:'group',label:'Групповой заезд',durationMinutes:90,weekdayPrice:6500,weekendPrice:7500}]}};
  const match=day=>planner.buildPlan({search:new URLSearchParams({day,budget:'7000',region:'south'}),
    rentals:[r,{id:'unknown',name:'Без цены',district:'Юг',minPrice:8500}],now},'2026-12-17');
  const friday=match('2026-12-18');
  assert.equal(friday.main.id,'r4');
  assert.match(friday.main.note,/90 мин.*6\D500\u00a0₽.*Места уточните у клуба/);
  assert.match(friday.main.budgetStatus,/Базовый тариф в бюджете/);
  assert.equal(planner.contact(friday.main).url,'https://example.test/domodedovo');
  const saturday=match('2026-12-19');
  assert.equal(saturday.main.id,'unknown');
  assert.match(saturday.backup.budgetStatus,/выше бюджета/);
  r.liveTariffs.status='stale';
  assert.match(match('2026-12-18').main.budgetStatus,/уточнить/);
});

test('Москва / Юго-Запад остаётся видимой в направлениях проката',()=>{
  const rental={id:'city',name:'База',district:'Москва / Юго-Запад (Калужская)'};
  assert.equal(build('region=west',[rental]).main.id,'city');
  assert.equal(build('region=south',[rental]).main.id,'city');
});

test("U40 цены на троих, лимит по участнику и ссылка без запасного",()=>{
  const plan=build("bike=mixed&people=3&own=2&budget=5000&main=r1&single=1");
  const q=planner.breakdown(plan.filters,7000,1000);
  assert.deepEqual([q.total,q.average,q.over],[9000,3000,true]);
  assert.equal(planner.breakdown(plan.filters,5000,1000).over,false);
  assert.equal(planner.breakdown(plan.filters,5000,null).total,null);
  Object.assign(plan.main,{rent:7000,own:1000});
  const reopened=build(planner.shareUrl("https://example.test/#/ride",plan).split("?")[1]);
  assert.equal(reopened.backup,undefined);
  assert.equal(reopened.readonly,true);
  const html=planner.content(reopened);
  assert.doesNotMatch(html,/<input|<select|data-share|data-save-plan/);
  assert.match(html,/9.000\u00a0₽.*3.000\u00a0₽/);
});
test("U40 пятничный тариф, доплата инструктора один раз, точная длительность",()=>{
  const r={id:"base",name:"Клуб",hasGuide:true,liveTariffs:{checkedAt:"2026-12-17T22:00:00Z",status:"ok",
    tariffs:[{label:"Питбайк",durationMinutes:120,weekdayPrice:3000,weekendPrice:4000,fridayWeekend:true,instructorHourlyPrice:1000}]}};
  const calc=duration=>planner.buildPlan({rentals:[r],now:Date.parse("2026-12-18T08:00:00Z"),search:new URLSearchParams("guide=1&type=pit&day=2026-12-18&duration="+duration)},"2026-12-18");
  assert.equal(calc(120).main.rent,6000);
  assert.equal(calc(180).main,undefined);
});
test("U40 в просмотре сохранились условия, дата и сумма при пропаже плана Б",()=>{
 const html=planner.content(build("view=1&main=r1&backup=gone&mainrent=7200&duration=120&type=enduro&gear=1&guide=1"));
 assert.match(html,/7.200\u00a0₽/);
 assert.match(html,/120 мин/);
 assert.match(html,/Эндуро/);
 assert.doesNotMatch(html,/<select|<input|data-share/);
 const event=planner.buildPlan({search:new URLSearchParams("view=1&bike=own&main=ev-1&day=2027-01-03&mainown=1200&single=1"),events:[sample]},"2027-02-01");
 assert.equal(event.main.id,"ev-1");
 assert.match(planner.content(event),/прошла/);
});

test("Прокат выходного дня, летний сезон, сутки и залог",()=>{
  const weekend={id:"weekend",name:"Эндуро",hasGuide:true,liveTariffs:{status:"ok",checkedAt:new Date().toISOString(),
    tariffs:[{label:"Эндуро Лайт",durationMinutes:120,weekdayPrice:null,weekendPrice:7000,weekendOnly:true}]}};
  assert.equal(build("day=2027-01-04",[weekend]).listings.length,0);
  assert.equal(build("day=2027-01-03",[weekend]).main.rent,7000);
  assert.ok(!build("day=2027-01-03").listings.some(v=>v.id==="r24"));
  assert.ok(build("day=2027-07-03").listings.some(v=>v.id==="r24" && v.rent===null));
  assert.match(build("day=2027-01-03&main=r24&view=1").main.note,/летн/i);
  const daily={...weekend,id:"daily",liveTariffs:{...weekend.liveTariffs,tariffs:[
    {label:"CFMOTO",durationMinutes:1440,bikeClass:"Турэндуро",weekdayPrice:11000,weekendPrice:11000,deposit:20000}]}};
  const plan=build("duration=1440&type=tour&budget=12000",[daily,weekend]);
  assert.equal(plan.filters.duration,1440);
  assert.equal(plan.filters.type,"tour");
  assert.equal(plan.listings.length,1);
  assert.equal(plan.main.rent,11000);
  assert.equal(plan.main.rank,0);
  assert.equal(plan.main.deposit,20000);
  assert.match(planner.content(plan),/Залог<\/dt><dd>20.000/);
  assert.equal(build("duration=1440&type=enduro",[daily]).listings.length,0);
  assert.match(plan.main.note,/сутки/i);
});

test('Старая ссылка с основной базой справа сохраняет порядок и контакты без переключателя', () => {
  const plan = build('people=3&main=r2&backup=r5&mainRight=1');
  const shared = build(planner.shareUrl('https://example.test/', plan).split('?')[1]);
  for (const current of [plan, shared]) {
    assert.equal(current.main.id, 'r2');
    assert.doesNotMatch(planner.content(current), /ep-choose|Сделать основным/);
    const cards = planner.content(current).split('<article ').slice(1);
    assert.equal(cards.length, 2);
    assert.match(cards[0], /ep-spare/);
    assert.match(cards[1], /ep-r-picked/);
    for (const [index, item] of [current.backup, current.main].entries()) {
      const visible = cards[index].split('class="ep-trip-info"')[0];
      assert.ok(visible.includes(item.title));
      assert.ok(visible.includes('Контакты организатора'));
      assert.ok(visible.includes(planner.contact(item).url));
    }
  }
});
