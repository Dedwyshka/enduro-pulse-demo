import assert from "node:assert/strict";
import test from "node:test";
import { checkNewsAndDispatch } from "./news-watchdog.mjs";

const now = Date.parse("2026-12-05T16:00:00Z");
const env = {
  GITHUB_ACTIONS_TOKEN: "test-token",
  NEWS_FEED_URL: "https://example.test/assets/live-news.json",
  GITHUB_REPOSITORY: "example/project",
};

function fakeNetwork({
  checkedAt,
  racesCheckedAt = checkedAt,
  racesStatus = 200,
  runs = [],
  dispatchStatus = 204,
}) {
  const calls = [];
  const request = async (url, options) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, options });
    if (parsed.hostname === "example.test") {
      if (parsed.pathname.endsWith("/live-races.json")) {
        if (racesStatus !== 200) return new Response(null, { status: racesStatus });
        return Response.json({ checkedAt: racesCheckedAt, items: [{ id: "ec-1283", startDate: "2026-12-12" }] });
      }
      return Response.json({ checkedAt, items: [{ publishedIso: "2026-12-01T12:00:00Z" }] });
    }
    if (options.method === "POST") return new Response(null, { status: dispatchStatus });
    return Response.json({ workflow_runs: runs });
  };
  return { calls, request };
}

test("fresh news and races feeds skip GitHub even when articles are old", async () => {
  const { calls, request } = fakeNetwork({ checkedAt: "2026-12-05T15:40:00Z" });
  const result = await checkNewsAndDispatch(env, now, request);
  assert.equal(result.action, "fresh");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers, undefined);
  assert.equal(calls[1].url.pathname, "/assets/live-races.json");
});

test("a stale news feed kicks off the Pages workflow", async () => {
  const { calls, request } = fakeNetwork({
    checkedAt: "2026-12-05T15:29:59Z",
    racesCheckedAt: "2026-12-05T15:45:00Z",
  });
  const result = await checkNewsAndDispatch(env, now, request);
  assert.equal(result.action, "dispatched");
  assert.deepEqual(result.staleFeeds, ["live-news"]);
  assert.match(calls[2].url.pathname, /\/actions\/workflows\/pages\.yml\/runs$/);
  assert.match(calls[3].url.pathname, /\/actions\/workflows\/pages\.yml\/dispatches$/);
  assert.deepEqual(JSON.parse(calls[3].options.body), { ref: "main", inputs: { cloudflare_watchdog: "true" } });
});

test("a stale or missing races feed triggers dispatch even when news is fresh", async () => {
  for (const opts of [
    { checkedAt: "2026-12-05T15:45:00Z", racesCheckedAt: "2026-12-05T15:20:00Z" },
    { checkedAt: "2026-12-05T15:45:00Z", racesStatus: 404 },
  ]) {
    const { calls, request } = fakeNetwork(opts);
    const result = await checkNewsAndDispatch(env, now, request);
    assert.equal(result.action, "dispatched");
    assert.deepEqual(result.staleFeeds, ["live-races"]);
    assert.match(calls.at(-1).url.pathname, /\/actions\/workflows\/pages\.yml\/dispatches$/);
  }
});

test("an active or just completed run suppresses duplicate dispatch", async () => {
  for (const [run, action] of [
    [{ status: "queued" }, "active-run"],
    [{ status: "completed", updated_at: "2026-12-05T15:58:00Z" }, "recent-run"],
  ]) {
    const { calls, request } = fakeNetwork({ runs: [run] });
    assert.equal((await checkNewsAndDispatch(env, now, request)).action, action);
    assert.equal(calls.length, 3);
  }
});

test("a rejected GitHub dispatch fails the cron invocation", async () => {
  const { request } = fakeNetwork({ dispatchStatus: 403 });
  await assert.rejects(checkNewsAndDispatch(env, now, request), /GitHub dispatch: HTTP 403/);
});
test("Свежая попытка при неудаче не маскирует старый календарь",async()=>{
 const network=fakeNetwork({checkedAt:"2026-12-05T15:59:00Z"});
 const request=(url,options)=>String(url).includes("live-races.json")?Response.json({checkedAt:"2026-12-05T15:59:00Z",lastSuccessAt:null,items:[]}):network.request(url,options);
 const result=await checkNewsAndDispatch(env,now,async(...args)=>request(...args));
 assert.deepEqual(result.staleFeeds,["live-races"]);
});

test("Пустая новостная лента и сломанные записи не свежие, пустой календарь допустим",async()=>{
 const checkedAt="2026-12-05T15:59:00Z";
 for(const items of [[],[{}]]){
   const network=fakeNetwork({checkedAt});
   const result=await checkNewsAndDispatch(env,now,async(url,options)=>{
     if(String(url).includes("live-news.json"))return Response.json({checkedAt,items});
     if(String(url).includes("live-races.json"))return Response.json({checkedAt,items:[]});
     return network.request(url,options);
   });
   assert.deepEqual(result.staleFeeds,["live-news"]);
 }
});
