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
  assert.match(planner.content(plan), /от 4 500 ₽/);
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
  assert.match(friday.main.note,/90 мин.*6\D500 ₽.*места уточнить/);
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
