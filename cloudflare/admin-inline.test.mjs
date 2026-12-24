import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { handleAdminRequest } from "./admin.mjs";
import { fixture } from "../tests/fixture.mjs";

const SITE_ORIGIN = "https://dedwyshka.github.io";
const ADMIN_ORIGIN = "https://admin.unit.test";

function createClient(env) {
  return async (action, data = {}, { cookie = "", bearer = "", origin = SITE_ORIGIN } = {}) => {
    const headers = { origin, "content-type": "application/json" };
    if (cookie) headers.cookie = cookie;
    if (bearer) headers.authorization = "Bearer " + bearer;
    const response = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/riders/${action}`, {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      }),
      env,
    );
    return {
      status: response.status,
      body: await response.json(),
      cookie: response.headers.get("set-cookie")?.split(";")[0] || "",
    };
  };
}

test("Inline-модерация: reports и resolve (hide/dismiss/restore/hideDirect/restoreDirect) доступны только владельцу", async () => {
  const ownerPass = crypto.randomUUID();
  const { env, db } = fixture({
    FORUM_POST_PAUSE_SECONDS: "0",
    ADMIN_PASSWORD_SHA256: createHash("sha256").update(ownerPass).digest("hex"),
  });
  try {
    const call = createClient(env);

    // 1. Обычный райдер создаёт 2 поста и жалобу
    const rider = await call("register", { nick: "InlineRider", password: crypto.randomUUID() });
    assert.equal(rider.status, 200);
    const post1 = await call("publish", { as: "InlineRider", kind: "post", text: "Пост с жалобой", operation: "p1" }, { cookie: rider.cookie });
    assert.equal(post1.status, 200);
    const post2 = await call("publish", { as: "InlineRider", kind: "post", text: "Пост для прямого скрытия", operation: "p2" }, { cookie: rider.cookie });
    assert.equal(post2.status, 200);
    const post3 = await call("publish", { as: "InlineRider", kind: "post", text: "Пост для отклонения жалобы", operation: "p3" }, { cookie: rider.cookie });
    assert.equal(post3.status, 200);

    const rep1 = await call(
      "publish",
      { as: "InlineRider", kind: "report", target: "forum:" + post1.body.id, text: "Нарушение п. 1" },
      { cookie: rider.cookie },
    );
    assert.equal(rep1.status, 200);
    const rep2 = await call(
      "publish",
      { as: "InlineRider", kind: "report", target: "forum:" + post3.body.id, text: "Ошибочная жалоба" },
      { cookie: rider.cookie },
    );
    assert.equal(rep2.status, 200);

    // 2. Гость и обычный райдер строго получают 403 на reports / resolve (вкл. hideDirect и попытку подложить moderator:true)
    for (const auth of [{}, { cookie: rider.cookie }]) {
      assert.equal((await call("reports", { moderator: true }, auth)).status, 403);
      assert.equal((await call("resolve", { target: rep1.body.id, decision: "hide", reason: "Спам", moderator: true }, auth)).status, 403);
      assert.equal((await call("resolve", { entryId: post2.body.id, decision: "hideDirect", reason: "Спам", moderator: true }, auth)).status, 403);
      assert.equal((await call("resolve", { entryId: post2.body.id, decision: "restoreDirect", reason: "Возврат", moderator: true }, auth)).status, 403);
    }

    // 3. Владелец получает Bearer-токен (сайт) и cookie (выделенная админка)
    const siteLogin = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/api/admin/session`, {
        method: "POST",
        headers: { origin: SITE_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password: ownerPass }),
      }),
      env,
    );
    assert.equal(siteLogin.status, 200);
    const { token: ownerBearer } = await siteLogin.json();

    const adminLogin = await handleAdminRequest(
      new Request(`${ADMIN_ORIGIN}/login`, {
        method: "POST",
        headers: { origin: ADMIN_ORIGIN },
        body: new URLSearchParams({ username: "Owner", password: ownerPass }),
      }),
      env,
    );
    assert.equal(adminLogin.status, 303);
    const ownerCookie = adminLogin.headers.get("set-cookie").split(";")[0];

    // 4. Владелец через Bearer (с основного сайта) читает reports (200)
    const listed = await call("reports", {}, { bearer: ownerBearer });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.reports.length, 2);
    assert.equal(listed.body.reports.find((r) => r.id === rep1.body.id)?.context?.id, post1.body.id);

    // Владелец через cookie (выделенная админка) тоже читает reports (200)
    const listedAdmin = await call("reports", {}, { cookie: ownerCookie, origin: ADMIN_ORIGIN });
    assert.equal(listedAdmin.status, 200);
    assert.equal(listedAdmin.body.reports.length, 2);

    // 5. hide -> restore по жалобе rep1
    const hideRes = await call("resolve", { target: rep1.body.id, decision: "hide", reason: "Спам (п. 1)" }, { bearer: ownerBearer });
    assert.equal(hideRes.status, 200);
    assert.equal(hideRes.body.ok, true);
    assert.equal((await call("load")).body.hiddenIds.includes(post1.body.id), true);

    const restoreRes = await call("resolve", { target: rep1.body.id, decision: "restore", reason: "Ошибка модерации" }, { bearer: ownerBearer });
    assert.equal(restoreRes.status, 200);
    assert.equal((await call("load")).body.hiddenIds.includes(post1.body.id), false);

    // 6. dismiss по жалобе rep2
    const dismissRes = await call("resolve", { target: rep2.body.id, decision: "dismiss", reason: "Нарушений нет" }, { bearer: ownerBearer });
    assert.equal(dismissRes.status, 200);
    assert.equal((await call("reports", {}, { bearer: ownerBearer })).body.reports.length, 0);

    // 7. Прямое скрытие без жалобы (hideDirect) + проверка конфликта 409 + restoreDirect + 404 на несуществующий ID
    assert.equal((await call("resolve", { entryId: post2.body.id, decision: "hideDirect", reason: "   " }, { bearer: ownerBearer })).status, 400);
    assert.equal((await call("resolve", { entryId: "nonexistent-id", decision: "hideDirect", reason: "Спам" }, { bearer: ownerBearer })).status, 404);

    const revBefore = (await call("revision")).body.revision;
    const directHide = await call(
      "resolve",
      { entryId: post2.body.id, decision: "hideDirect", reason: "Прямое скрытие спама" },
      { bearer: ownerBearer },
    );
    assert.equal(directHide.status, 200);
    assert.equal(directHide.body.ok, true);
    assert.equal(directHide.body.id, post2.body.id);
    assert.match(directHide.body.hiddenBy, /^direct:/);
    assert.equal((await call("revision")).body.revision, revBefore + 1);
    assert.equal((await call("load")).body.hiddenIds.includes(post2.body.id), true);

    // Повторное hideDirect на уже скрытый пост -> 409
    assert.equal(
      (await call("resolve", { entryId: post2.body.id, decision: "hideDirect", reason: "Дубль" }, { bearer: ownerBearer })).status,
      409,
    );

    // HTML-страница /reports продолжает рендериться без undefined в журнале решений
    const reportsHtml = await (
      await handleAdminRequest(new Request(`${ADMIN_ORIGIN}/reports`, { headers: { cookie: ownerCookie } }), env)
    ).text();
    assert.match(reportsHtml, /Скрыто/);
    assert.doesNotMatch(reportsHtml, /undefined/);

    // Прямой возврат restoreDirect снимает скрытие
    const directRestore = await call(
      "resolve",
      { entryId: post2.body.id, decision: "restoreDirect", reason: "Разблокировано владельцем" },
      { bearer: ownerBearer },
    );
    assert.equal(directRestore.status, 200);
    assert.equal((await call("load")).body.hiddenIds.includes(post2.body.id), false);
    assert.equal(
      (await call("resolve", { entryId: post2.body.id, decision: "restoreDirect", reason: "Повтор" }, { bearer: ownerBearer })).status,
      409,
    );

    // Повторное hideDirect того же поста работает без конфликта UNIQUE по полю report
    const directHideAgain = await call(
      "resolve",
      { entryId: post2.body.id, decision: "hideDirect", reason: "Повторное нарушение" },
      { bearer: ownerBearer },
    );
    assert.equal(directHideAgain.status, 200);
    assert.notEqual(directHideAgain.body.hiddenBy, directHide.body.hiddenBy);
  } finally {
    db.close();
  }
});
