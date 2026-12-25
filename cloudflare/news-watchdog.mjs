const MAX_FEED_AGE_MS = 30 * 60_000;
const DISPATCH_COOLDOWN_MS = 10 * 60_000;

async function fetchFeedStatus(rawUrl, now, request, isRaces = false) {
  const url = new URL(rawUrl);
  url.searchParams.set("watchdog", String(now));
  const payload = await request(url, { signal: AbortSignal.timeout(8_000) })
    .then((response) => response.ok ? response.json() : null)
    .catch(() => null);
  const last = payload&&Object.hasOwn(payload,"lastSuccessAt")?payload.lastSuccessAt:payload?.checkedAt;
  const checkedAt = Date.parse(last);
  const items=payload?.items;
  const races=Boolean(isRaces);
  const valid=Array.isArray(items) && (races || items.length>0) && items.every(item=>
    races ? Boolean(item?.id)&&Number.isFinite(Date.parse(item.startDate))
          : Number.isFinite(Date.parse(item?.publishedIso)));
  const fresh = valid && !payload.collectionFailed && checkedAt <= now && now - checkedAt < MAX_FEED_AGE_MS;
  return { fresh, checkedAt: last ?? null };
}

export async function checkNewsAndDispatch(env, now = Date.now(), request = fetch) {
  if (!env.NEWS_FEED_URL) throw new Error("Missing NEWS_FEED_URL");
  const racesFeedUrl = env.RACES_FEED_URL || new URL("./live-races.json", env.NEWS_FEED_URL).href;
  const [news, races] = await Promise.all([
    fetchFeedStatus(env.NEWS_FEED_URL, now, request, false),
    fetchFeedStatus(racesFeedUrl, now, request, true),
  ]);
  if (news.fresh && races.fresh) {
    return { action: "fresh", checkedAt: news.checkedAt, racesCheckedAt: races.checkedAt };
  }
  const staleFeeds = [
    ...(!news.fresh ? ["live-news"] : []),
    ...(!races.fresh ? ["live-races"] : []),
  ];

  if (!env.GITHUB_ACTIONS_TOKEN) throw new Error("Missing GITHUB_ACTIONS_TOKEN");
  if (!env.GITHUB_REPOSITORY || !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY)) {
    throw new Error("Missing or invalid GITHUB_REPOSITORY");
  }
  const workflow = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/pages.yml`;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${env.GITHUB_ACTIONS_TOKEN}`,
    "X-GitHub-Api-Version": "2026-03-10",
    "User-Agent": "EnduroPulse-News-Watchdog",
  };
  const response = await request(`${workflow}/runs?branch=main&per_page=10`, { headers, signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`GitHub workflow runs: HTTP ${response.status}`);
  const runsPayload = await response.json();
  const runs = Array.isArray(runsPayload?.workflow_runs) ? runsPayload.workflow_runs : [];
  if(runs.length>=3&&!runs.some(run=>run.event==="schedule"&&run.conclusion==="success")){
    console.warn("Нет успешных плановых запусков среди последних "+runs.length+" публикаций");
  }
  if (runs.some((run) => run.status !== "completed")) return { action: "active-run", staleFeeds };
  if (runs.some((run) => now - Date.parse(run.updated_at) < DISPATCH_COOLDOWN_MS)) return { action: "recent-run", staleFeeds };

  const dispatch = await request(`${workflow}/dispatches`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { cloudflare_watchdog: "true" } }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!dispatch.ok) throw new Error(`GitHub dispatch: HTTP ${dispatch.status}`);
  return {
    action: "dispatched",
    previousCheck: news.checkedAt,
    previousRacesCheck: races.checkedAt,
    staleFeeds,
  };
}

export default {
  async scheduled(event, env) {
    const result = await checkNewsAndDispatch(env);
    console.log({ ...result, scheduledAt: new Date(event.scheduledTime).toISOString() });
  },
};
