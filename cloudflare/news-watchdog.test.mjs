import assert from "node:assert/strict";
import test from "node:test";
import { checkNewsAndDispatch } from "./news-watchdog.mjs";

const now = Date.parse("2026-12-05T16:00:00Z");
const env = {
  GITHUB_ACTIONS_TOKEN: "test-token",
  NEWS_FEED_URL: "https://example.test/live-news.json",
  GITHUB_REPOSITORY: "example/project",
};

function fakeNetwork({ checkedAt, runs = [], dispatchStatus = 204 }) {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url: new URL(url), options });
    if (calls.at(-1).url.hostname === "example.test") {
      return Response.json({ checkedAt, items: [{ publishedIso: "2026-12-01T12:00:00Z" }] });
    }
    if (options.method === "POST") return new Response(null, { status: dispatchStatus });
    return Response.json({ workflow_runs: runs });
  };
  return { calls, request };
}

test("a recently checked feed skips GitHub even when the latest article is old", async () => {
  const { calls, request } = fakeNetwork({ checkedAt: "2026-12-05T15:40:00Z" });
  assert.equal((await checkNewsAndDispatch(env, now, request)).action, "fresh");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.headers, undefined);
});

test("a missed scheduled check kicks off the Pages workflow", async () => {
  const { calls, request } = fakeNetwork({ checkedAt: "2026-12-05T15:29:59Z" });
  assert.equal((await checkNewsAndDispatch(env, now, request)).action, "dispatched");
  assert.match(calls[1].url.pathname, /\/actions\/workflows\/pages\.yml\/runs$/);
  assert.match(calls[2].url.pathname, /\/actions\/workflows\/pages\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(calls[2].options.body), { ref: "main", inputs: { cloudflare_watchdog: "true" } });
});

test("an active or just completed run suppresses duplicate dispatch", async () => {
  for (const [run, action] of [
    [{ status: "queued" }, "active-run"],
    [{ status: "completed", updated_at: "2026-12-05T15:58:00Z" }, "recent-run"],
  ]) {
    const { calls, request } = fakeNetwork({ runs: [run] });
    assert.equal((await checkNewsAndDispatch(env, now, request)).action, action);
    assert.equal(calls.length, 2);
  }
});

test("a rejected GitHub dispatch fails the cron invocation", async () => {
  const { request } = fakeNetwork({ dispatchStatus: 403 });
  await assert.rejects(checkNewsAndDispatch(env, now, request), /GitHub dispatch: HTTP 403/);
});
