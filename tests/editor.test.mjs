import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fixture, localApi } from "./fixture.mjs";
import { handleAdminRequest } from "../cloudflare/admin.mjs";

test("EP-17 только владелец, журнал и откат с проверкой версии", async (t) => {
  const { env, db } = fixture(), call = localApi(env);
  t.after(() => db.close());
  const a = await call("register", { nick: "PilotOne", password: crypto.randomUUID() });
  const owner = (data) => call("editor", data, "", { admin: true });
  const change = { kind: "rentals", target: "r1", field: "name", value: "Тестовый прокат", mode: "save", version: 0 };
  assert.equal((await call("editor", { ...change, admin: true }, a.next)).status, 403);
  assert.equal((await call("editor", { mode: "history" }, "", { moderator: true })).status, 403);
  assert.equal((await owner({ ...change, mode: "preview" })).version, 0);
  assert.deepEqual((await call("load")).corrections, []);
  assert.equal((await owner(change)).status, 200);
  assert.equal((await owner(change)).status, 409);
  assert.equal((await call("load")).corrections[0].value, change.value);
  const { history } = await owner({ mode: "history" });
  assert.equal(history[0].author, "Owner");
  assert.deepEqual((await owner({ mode: "undo", id: history[0].id })).corrections, []);
  assert.equal((await owner({ mode: "undo", id: history[0].id })).status, 409);
  assert.equal((await owner({ ...change, field: "price" })).status, 400);
  const block = { ...change, kind: "users", target: a.nick, field: "blocked", value: "1" };
  assert.equal((await owner({ ...block, target: "Owner" })).status, 400);
  assert.deepEqual((await owner(block)).corrections, []);
  const post = () => call("publish", { kind: "post", text: "Вопрос", as: a.nick, operation: "p" }, a.next);
  assert.equal((await post()).status, 403);
  assert.equal((await owner({ mode: "undo", id: (await owner({ mode: "history" })).history[0].id })).status, 200);
  assert.equal((await post()).status, 200);
});

test("U29 разрешены только HTTPS-ссылки без логина, отключение скрывает адрес", async (t) => {
  const { env, db } = fixture(), call = localApi(env);
  t.after(() => db.close());
  const submit = (value, version = 0) => call("editor", { kind: "support", target: "footer", field: "url", value, mode: "save", version }, "", { admin: true });
  for (const bad of ["http://example.test/", "https://user@example.test/", "/path", "javascript:void(0)"]) {
    assert.equal((await submit(bad)).status, 400);
  }
  const url = "https://example.test/support";
  assert.equal((await submit(url)).corrections[0].value, url);
  assert.deepEqual((await submit(null, 1)).corrections, []);
});

test("Расширенная схема editor.mjs: новые поля сущностей и строгая валидация", async (t) => {
  const { env, db } = fixture(), call = localApi(env);
  t.after(() => db.close());
  const save = (kind, target, field, value, version = 0) =>
    call("editor", { kind, target, field, value, mode: "save", version }, "", { admin: true });

  // Valid expanded fields
  assert.equal((await save("rentals", "r1", "district", "Север / Дмитровка")).status, 200);
  assert.equal((await save("rentals", "r1", "minPrice", "8500")).status, 200);
  assert.equal((await save("rentals", "r1", "hasGear", "1")).status, 200);
  assert.equal((await save("rentals", "r1", "status", "draft")).status, 200);
  assert.equal((await save("rentals", "r1", "telegram", "https://t.me/enduro_house")).status, 200);
  assert.equal((await save("events", "e1", "level", "pro")).status, 200);
  assert.equal((await save("news", "n1", "image", "./assets/news/n1.jpg")).status, 200);
  assert.equal((await save("news", "n1", "summary", "Длинный тезис новости")).status, 200);
  assert.equal((await save("channels", "c1", "platform", "Telegram")).status, 200);
  assert.equal((await save("forumPosts", "fp1", "pinned", "1")).status, 200);

  // Invalid values rejected
  assert.equal((await save("rentals", "r1", "minPrice", "not-a-number")).status, 400);
  assert.equal((await save("rentals", "r1", "status", "unknown_status")).status, 400);
  assert.equal((await save("rentals", "r1", "telegram", "http://t.me/insecure")).status, 400);
  assert.equal((await save("events", "e1", "level", "extreme_invalid")).status, 400);
  assert.equal((await save("news", "n1", "image", "javascript:alert(1)")).status, 400);
  assert.equal((await save("rentals", "r1", "hasGear", "maybe")).status, 400);
});

test("Серверная страница /reports рендерит человеческие русские типы/причины/решения без сырых ключей", async (t) => {
  const pass = crypto.randomUUID();
  const { env, db } = fixture({
    FORUM_POST_PAUSE_SECONDS: "0",
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(pass).digest("hex"),
  });
  t.after(() => db.close());
  const call = localApi(env);

  const rider = await call("register", { nick: "TestRider", password: crypto.randomUUID() });
  const review = await call("publish", { as: "TestRider", kind: "rentals", target: "r1", text: "Реклама стороннего канала", rating: 1, operation: "rev1" }, rider.next);
  assert.equal(review.status, 200);
  const rep = await call("publish", { as: "TestRider", kind: "report", target: `review:rentals:r1:${review.id}`, text: "Спам и реклама" }, rider.next);
  assert.equal(rep.status, 200);

  const loginRes = await handleAdminRequest(
    new Request("https://admin.unit.test/login", {
      method: "POST",
      headers: { origin: "https://admin.unit.test" },
      body: new URLSearchParams({ username: "Owner", password: pass }),
    }),
    env,
  );
  const cookie = loginRes.headers.get("set-cookie").split(";")[0];

  const html = await (
    await handleAdminRequest(new Request("https://admin.unit.test/reports", { headers: { cookie } }), env)
  ).text();

  assert.match(html, /Жалоба на отзыв о прокате/);
  assert.match(html, /Спам/);
  assert.match(html, /← Вернуться на сайт/);
  assert.match(html, /Скрыть контент/);
  assert.match(html, /Отклонить жалобу/);
  assert.doesNotMatch(html, /<h2>review:rentals:r1/);
  assert.doesNotMatch(html, /<h2>r1<\/h2>/);
  assert.doesNotMatch(html, /undefined/);
});
