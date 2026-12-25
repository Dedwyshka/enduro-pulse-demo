import "../../assets/deployment.js";
import {
  bearerToken,
  cookieToken,
  readRequestText,
  resolveDeployment,
  securityHeaders,
  siteApiHeaders,
  siteApiPreflight,
} from "./http.mjs";
import { browserProofPattern, cookieName, getSessionExpiry, linkedExpiry } from "./admin-auth.mjs";

export async function serveCoverHistory(request, url, env, secret, siteOrigin) {
  const origin = request.headers.get("origin");
  const fromSite = origin === siteOrigin;
  if (origin && !fromSite && origin !== url.origin) return new Response(null, { status: 403, headers: securityHeaders() });
  const responseHeaders = fromSite ? siteApiHeaders(siteOrigin) : securityHeaders();
  if (request.method === "OPTIONS" && fromSite) return siteApiPreflight(responseHeaders);
  if (!["GET", "POST"].includes(request.method)) return new Response(null, { status: 405, headers: responseHeaders });
  if (request.method === "POST" && !origin) return new Response(null, { status: 403, headers: responseHeaders });
  let expiresAt = 0;
  try {
    expiresAt = fromSite
      ? await linkedExpiry(bearerToken(request), secret, "news.", env)
      : (await getSessionExpiry(cookieToken(request, cookieName), secret))
        || (await linkedExpiry(bearerToken(request), secret, "news.", env));
  } catch {
    return new Response(null, { status: 503, headers: responseHeaders });
  }
  if (!expiresAt) return new Response(null, { status: 401, headers: responseHeaders });
  if (!env.COVER_HISTORY) return new Response(null, { status: 503, headers: responseHeaders });
  let response;
  try {
    response = await env.COVER_HISTORY.getByName("news-cover-history").fetch(request);
  } catch {
    return new Response(null, { status: 503, headers: responseHeaders });
  }
  const contentType = response.headers.get("Content-Type");
  if (contentType) responseHeaders["Content-Type"] = contentType;
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

export class CoverHistory {
  constructor(state, env) {
    this.sql = state.storage.sql;
    this.site = resolveDeployment(env).site;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cover_history (
      sequence INTEGER PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      recorded_at INTEGER NOT NULL,
      entries TEXT NOT NULL
    )`);
    this.sql.exec("CREATE INDEX IF NOT EXISTS cover_history_order ON cover_history (recorded_at DESC, sequence DESC)");
  }

  async fetch(request) {
    if (new URL(request.url).pathname === "/redeem-site-connection" && request.method === "POST") {
      let payload;
      try { payload = await request.json(); } catch { return new Response(null, { status: 400 }); }
      const { digest, expiresAt } = (payload && typeof payload === "object" && !Array.isArray(payload)) ? payload : {};
      const now = Date.now();
      if (!browserProofPattern.test(digest) || !Number.isSafeInteger(expiresAt) || expiresAt <= now) {
        return new Response(null, { status: 400 });
      }
      this.sql.exec("CREATE TABLE IF NOT EXISTS redeemed_connections (digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)");
      this.sql.exec("DELETE FROM redeemed_connections WHERE expires_at <= ?", now);
      const consumed = this.sql.exec(
        "INSERT OR IGNORE INTO redeemed_connections (digest, expires_at) VALUES (?, ?) RETURNING digest",
        digest,
        expiresAt,
      ).toArray();
      return new Response(null, { status: consumed.length ? 204 : 409 });
    }
    const parseRow = (row) => ({ ...row, entries: JSON.parse(row.entries) });
    if (request.method === "GET") {
      const before = new URL(request.url).searchParams.get("before");
      const cursor = before === null
        ? [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]
        : /^\d{1,16}\.\d{1,16}$/.test(before) ? before.split(".").map(Number) : [];
      if (cursor.length !== 2 || !cursor.every((value) => Number.isSafeInteger(value) && value > 0)) {
        return new Response(null, { status: 400 });
      }
      const rows = this.sql.exec(
        "SELECT sequence, id, recorded_at AS recordedAt, entries FROM cover_history WHERE (recorded_at, sequence) < (?, ?) ORDER BY recorded_at DESC, sequence DESC LIMIT 21",
        ...cursor,
      ).toArray();
      const batches = rows.slice(0, 20).map(parseRow);
      const last = batches.at(-1);
      return Response.json({ batches, nextBefore: rows.length > 20 ? `${last.recordedAt}.${last.sequence}` : null });
    }

    const contentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") return new Response(null, { status: 415 });
    const body = await readRequestText(request, 512 * 1024);
    if (body === null) return new Response(null, { status: 413 });
    let batch;
    try { batch = JSON.parse(body); } catch (_) { return new Response(null, { status: 400 }); }
    const { id, entries, recordedAt } = batch || {};
    if (
      typeof id !== "string"
      || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
      || !Array.isArray(entries)
      || !entries.length
      || entries.length > 512
    ) {
      return new Response(null, { status: 400 });
    }
    const clean = entries.map((entry) => {
      const { title, source, reason } = entry || {};
      if (![title, source, reason].every((value) => typeof value === "string" && value.trim() && value.length <= 2048)) return null;
      const cleanEntry = { title, source, reason };
      if (["failed", "retry-ok", "fallback-ok"].includes(entry.outcome)) {
        cleanEntry.outcome = entry.outcome;
        for (const field of ["stage", "articleId", "finalReason", "firstReason"]) {
          if (typeof entry[field] === "string" && entry[field]) cleanEntry[field] = entry[field].slice(0, 200);
        }
        for (const field of ["ms", "waitMs", "firstMs", "attempts", "http", "width", "height"]) {
          if (Number.isSafeInteger(entry[field]) && entry[field] >= 0) cleanEntry[field] = entry[field];
        }
        if (typeof entry.url === "string") {
          try {
            const parsed = new URL(entry.url, this.site + "/");
            if (["https:", "http:"].includes(parsed.protocol)) {
              cleanEntry.url = (parsed.origin + parsed.pathname).slice(0, 1024);
            }
          } catch {}
        }
      }
      return cleanEntry;
    });
    if (clean.includes(null)) return new Response(null, { status: 400 });
    const now = Date.now();
    const time = Number.isSafeInteger(recordedAt) && recordedAt > 0 && recordedAt <= now + 300000 ? recordedAt : now;
    this.sql.exec(
      "INSERT INTO cover_history (id, recorded_at, entries) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING",
      id,
      time,
      JSON.stringify(clean),
    );
    const [row] = this.sql.exec(
      "SELECT sequence, id, recorded_at AS recordedAt, entries FROM cover_history WHERE id = ?",
      id,
    ).toArray();
    return Response.json(parseRow(row));
  }
}
