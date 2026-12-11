const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = (file) => readFileSync(path.join(__dirname, "..", file), "utf8");
const app = read("app.js").replace(/\r\n/g, "\n");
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
  const context = vm.createContext({ window: {} });
  vm.runInContext(read("data.js"), context);
  const DATA = context.window.ENDURO_DATA;
  Object.assign(context, {
    DATA, BASE_EVENTS_SNAPSHOT: DATA.events.slice(),
    state: {
      eventsFilter: { type: "Турнир Мир", level: "all" }, favorites: { events: [] },
      openEventReviewsIds: [], expandedEventId: "e8",
    },
    mapLiveRaceToEvent: ({ id }) => ({ id, type: "Турнир РФ" }),
    esc: String, matchesQuery: () => true, getEntityImages: () => [],
    renderEntityCarousel: () => "", renderEventCoverSvg: () => "",
    renderEmptyState: () => "", renderStars: () => "<old-rating>",
  });
  vm.runInContext(extract("applyLiveRacesAndLocals") + "\n" + extract("renderEventsView"), context);
  return context;
}

function checkCards(context) {
  const html = context.renderEventsView();
  for (const [id, [start, end, label]] of Object.entries(expected)) {
    const ev = context.DATA.events.find((x) => x.id === id);
    assert.deepEqual([ev.startDate, ev.endDate, ev.dateLabel], [start, end, label]);
    assert.match(ev.details.schedule, new RegExp(label));
    assert.equal(ev.reviewsCount, 0);
    assert.ok(html.includes('datetime="' + start + '">' + label + "</time>"));
  }
  assert.ok(!html.includes("<old-rating>"));
  assert.ok(!html.includes("4 гоночных дня"));
}

test("all three world race cards render the 2027 dates and no legacy rating", () => {
  checkCards(setup());
});

test("race feed refresh retains the new static cards", () => {
  const context = setup();
  context.applyLiveRacesAndLocals(JSON.parse(read("assets/live-races.json")), null);
  checkCards(context);
});
