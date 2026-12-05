const MAX_FEED_AGE_MS = 30 * 60_000;
const DISPATCH_COOLDOWN_MS = 10 * 60_000;

export async function checkNewsAndDispatch(env, now = Date.now(), request = fetch) {
  const feedUrl = new URL(env.NEWS_FEED_URL);
  feedUrl.searchParams.set("watchdog", String(now));
  const feed = await request(feedUrl, { signal: AbortSignal.timeout(8_000) })
    .then((response) => response.ok ? response.json() : null)
    .catch(() => null);
  const checkedAt = Date.parse(feed?.checkedAt);
  if (Array.isArray(feed?.items) && checkedAt <= now && now - checkedAt < MAX_FEED_AGE_MS) {
    return { action: "fresh", checkedAt: feed.checkedAt };
  }

  if (!env.GITHUB_ACTIONS_TOKEN) throw new Error("Missing GITHUB_ACTIONS_TOKEN");
  const workflow = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/pages.yml`;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${env.GITHUB_ACTIONS_TOKEN}`,
    "X-GitHub-Api-Version": "2026-03-10",
    "User-Agent": "EnduroPulse-News-Watchdog",
  };
  const response = await request(`${workflow}/runs?branch=main&per_page=10`, { headers, signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`GitHub workflow runs: HTTP ${response.status}`);
  const { workflow_runs: runs } = await response.json();
  if (runs.some((run) => run.status !== "completed")) return { action: "active-run" };
  if (runs.some((run) => now - Date.parse(run.updated_at) < DISPATCH_COOLDOWN_MS)) return { action: "recent-run" };

  const dispatch = await request(`${workflow}/dispatches`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs: { cloudflare_watchdog: "true" } }),
    signal: AbortSignal.timeout(8_000),
  });
  if (!dispatch.ok) throw new Error(`GitHub dispatch: HTTP ${dispatch.status}`);
  return { action: "dispatched", previousCheck: feed?.checkedAt ?? null };
}

export default {
  async scheduled(event, env) {
    const result = await checkNewsAndDispatch(env);
    console.log({ ...result, scheduledAt: new Date(event.scheduledTime).toISOString() });
  },
};
