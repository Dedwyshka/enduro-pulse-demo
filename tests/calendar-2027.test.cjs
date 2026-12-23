const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = (file) => readFileSync(path.join(__dirname, "..", file), "utf8");
const app = require("./helpers/modules.cjs")("events", "calendar");
const extract = (name) => {
  const match = app.match(new RegExp("^  function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
  assert.ok(match, name);
  return match[0];
};
const expected = {
  e2: ["2027-05-27", "2027-05-30", "27–30 мая 2027"],
  e5: ["2027-07-27", "2027-07-31", "27–31 июля 2027"],
  e8: ["2027-10-07", "2027-10-09", "7–9 октября 2027"],
};

function setup() {
  const env = { EnduroModules: {} };
  vm.runInNewContext(read("assets/app/format.js"),env);
  const context = vm.createContext({ window: {} });
  vm.runInContext(read("data.js"), context);
  const DATA = context.window.ENDURO_DATA;
  Object.assign(context, {
    moscowDay: env.EnduroModules.format().moscowDay,
    DATA, BASE_EVENTS_SNAPSHOT: DATA.events.slice(),
    state: {
      eventsFilter: { type: "Турнир Мир", level: "all" }, favorites: { events: [] },
      openEventReviewsIds: [], expandedEventId: "e8",
    },
    mapLiveRaceToEvent: ({ id }) => ({ id, type: "Турнир РФ" }),
    uiIcon: () => "", esc: String, matchesQuery: () => true, getEntityImages: () => [],
    renderEntityCarousel: () => "", renderEventCoverSvg: () => "",
    renderEmptyState: () => "", renderStars: () => "<old-rating>",
  });
  vm.runInContext(["applyLiveRacesAndLocals", "calendarPlace", "eventRegion", "eventCalendar", "renderEventsView"].map(extract).join("\n"), context);
  return context;
}

function checkCards(context) {
  for (const [id, [start, end, label]] of Object.entries(expected)) {
    context.state.expandedEventId = id;
    const html = context.renderEventsView();
    const ev = context.DATA.events.find((x) => x.id === id);
    assert.deepEqual([ev.startDate, ev.endDate, ev.dateLabel], [start, end, label]);
    assert.match(ev.details.schedule, new RegExp(label));
    assert.equal(ev.reviewsCount, 0);
    assert.ok(html.includes('datetime="' + start + '">' + label + "</time>"));
    assert.ok(!html.includes("<old-rating>"));
    assert.ok(!html.includes("4 гоночных дня"));
  }
}

test("all three world race cards render the 2027 dates and no legacy rating", () => {
  checkCards(setup());
});

test("race feed refresh retains the new static cards", () => {
  const context = setup();
  context.applyLiveRacesAndLocals(JSON.parse(read("assets/live-races.json")), null);
  checkCards(context);
});

test("Многодневный заезд попадает в оба месяца и не повторяется после финиша", () => {
  const { eventCalendar } = setup();
  const events = [{ id: "a", startDate: "2026-12-31", endDate: "2027-01-02" }, { id: "b", startDate: "2027-01-02" }];
  const dec = eventCalendar(events, "2026-12-12");
  assert.equal(dec.offset, 1);
  assert.equal(dec.selected.date, "2026-12-31");
  assert.equal(dec.next, "2027-01");
  const jan = eventCalendar(events, "2026-12-12", dec.next, "2027-01-02");
  assert.equal(jan.prev, "2026-12");
  assert.equal(jan.days[0].events.length, 1);
  assert.equal(jan.selected.events.length, 2);
  assert.equal(jan.days[2].events.length, 0);
});

test("Пустой календарь и високосный февраль", () => {
  const { eventCalendar } = setup();
  const feb = eventCalendar([], "2028-02-29");
  assert.equal(feb.days.length, 29);
  assert.equal(feb.selected.date, "2028-02-29");
  assert.equal(feb.selected.events.length, 0);
});
test("Переход не возвращает в архив, пустая лента убирает прошлую выгрузку",()=>{
 const ctx=setup();
 assert.equal(ctx.eventCalendar([{id:"a",startDate:"2026-12-12"}],"2026-12-15").jump,null);
 ctx.applyLiveRacesAndLocals({items:[{id:"example"}]},null);
 ctx.applyLiveRacesAndLocals({items:[]},null);
 assert.ok(!ctx.DATA.events.some(e=>e.id==="example"));
});
