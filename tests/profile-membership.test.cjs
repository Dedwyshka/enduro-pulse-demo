const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const app = readFileSync(path.join(__dirname, "..", "app.js"), "utf8").replace(/\r\n/g, "\n");
const now = Date.parse("2026-12-11T12:00:00Z");
const profileMembershipLabel = () => {
  const match = app.match(/^  function profileMembershipLabel\([^\n]*\n[\s\S]*?^  }$/m);
  assert.ok(match, "Missing profileMembershipLabel");
  return vm.runInNewContext(`(${match[0]})`);
};

test("the profile menu shows elapsed membership from a persisted date", () => {
  const label = profileMembershipLabel();
  assert.equal(label({ registeredAt: now }, now), "С нами меньше дня");
  assert.equal(label({ registeredAt: Date.parse("2026-11-07T12:00:00Z") }, now), "С нами 1 месяц");
  assert.equal(label({ registeredAt: Date.parse("2024-12-11T12:00:00Z") }, now), "С нами 2 года");
});

test("old month-only dates remain approximate and unknown dates stay unknown", () => {
  const label = profileMembershipLabel();
  assert.equal(label({ joinedAt: "Июль 2026 (4 мес. 12 дн.)" }, now), "С нами около 5 месяцев");
  assert.equal(label({ joinedAt: "Сегодня" }, now), "Дата регистрации неизвестна");
  assert.equal(label({ joinedAt: "Участник клуба" }, now), "Дата регистрации неизвестна");
  assert.equal(label({ registeredAt: now + 1000 }, now), "Дата регистрации неизвестна");
});
