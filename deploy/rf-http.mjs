import fs from "node:fs";
import path from "node:path";
import { buildStaticHeaders, resolvePublicFile } from "./rf-static.mjs";

const BACKEND_EXACT_PATHS = new Set([
  "/login",
  "/logout",
  "/reports",
  "/admin-handoff",
  "/connect-site",
]);

export function isBackendPath(pathname) {
  return (
    pathname.startsWith("/api/riders/")
    || pathname.startsWith("/api/admin/")
    || BACKEND_EXACT_PATHS.has(pathname)
  );
}

export function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const realIp = req.headers["x-real-ip"];
    if (typeof realIp === "string" && realIp.trim()) return realIp.trim().slice(0, 64);
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      const hops = forwarded.split(",").map((part) => part.trim()).filter(Boolean);
      const lastHop = hops.at(-1);
      if (lastHop) return lastHop.slice(0, 64);
    }
  }
  return (req.socket?.remoteAddress || "127.0.0.1").replace(/^::ffff:/, "");
}

export function resolveRequestHost(req, { trustProxy, allowedHosts, fallbackHost }) {
  const hostHeader = typeof req.headers.host === "string" && req.headers.host.trim()
    ? req.headers.host.trim()
    : fallbackHost;
  if (trustProxy && allowedHosts.size > 0 && typeof req.headers["x-forwarded-host"] === "string") {
    const candidate = req.headers["x-forwarded-host"].split(",")[0].trim();
    if (candidate) {
      try {
        const candidateHost = new URL(`http://${candidate}`).hostname.toLowerCase();
        if (allowedHosts.has(candidateHost)) return candidate;
      } catch {}
    }
  }
  return hostHeader;
}

export function readNodeRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      fn(arg);
    };
    const onData = (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.pause();
        finish(resolve, null);
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => finish(resolve, Buffer.concat(chunks));
    const onError = (err) => finish(reject, err);
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
  });
}

export async function sendWebResponse(res, webResponse, method) {
  const headers = {};
  const setCookies = typeof webResponse.headers.getSetCookie === "function"
    ? webResponse.headers.getSetCookie()
    : [];

  for (const [key, value] of webResponse.headers.entries()) {
    if (key.toLowerCase() === "set-cookie") continue;
    headers[key] = value;
  }
  if (setCookies.length) {
    headers["set-cookie"] = setCookies;
  }

  res.writeHead(webResponse.status, headers);
  if (method === "HEAD" || !webResponse.body) {
    res.end();
    return;
  }
  const buffer = Buffer.from(await webResponse.arrayBuffer());
  res.end(buffer);
}

export function handleHealthz(res, method, { ridersDb, coverDb, startedAt }) {
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
    res.end();
    return;
  }
  try {
    ridersDb.prepare("SELECT 1 AS ok").get();
    coverDb.prepare("SELECT 1 AS ok").get();
    const body = JSON.stringify({
      ok: true,
      service: "enduro-pulse-rf",
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      db: { riders: "ok", coverHistory: "ok" },
    });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
    });
    res.end(method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(503, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(method === "HEAD" ? undefined : JSON.stringify({ ok: false, error: "db_unavailable" }));
  }
}

export async function handleRobots(res, method, parsedUrl, { publicDir, siteUrl, isHttps, extraConnectOrigin }) {
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
    res.end();
    return;
  }
  const existing = resolvePublicFile(publicDir, "/robots.txt");
  const headers = buildStaticHeaders({
    ext: ".txt",
    pathname: parsedUrl.pathname,
    query: parsedUrl.search,
    isHttps,
    extraConnectOrigin,
  });
  if (existing) {
    const content = await fs.promises.readFile(existing.filePath);
    res.writeHead(200, headers);
    res.end(method === "HEAD" ? undefined : content);
    return;
  }
  const baseOrigin = siteUrl || parsedUrl.origin;
  const fallback = `User-agent: *\nAllow: /\nSitemap: ${baseOrigin}/sitemap.xml\n`;
  res.writeHead(200, headers);
  res.end(method === "HEAD" ? undefined : fallback);
}

export async function serveStaticFile(req, res, method, parsedUrl, { publicDir, isHttps, extraConnectOrigin }) {
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, {
      Allow: "GET, HEAD",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Cache-Control": "no-store",
    });
    res.end();
    return;
  }

  const found = resolvePublicFile(publicDir, parsedUrl.pathname);
  if (!found) {
    const notFoundPage = resolvePublicFile(publicDir, "/404.html");
    if (notFoundPage) {
      const headers = buildStaticHeaders({
        ext: ".html",
        pathname: "/404.html",
        query: "",
        isHttps,
        extraConnectOrigin,
      });
      const content = await fs.promises.readFile(notFoundPage.filePath);
      res.writeHead(404, headers);
      res.end(method === "HEAD" ? undefined : content);
      return;
    }
    res.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": "no-store",
    });
    res.end(method === "HEAD" ? undefined : "Not Found");
    return;
  }

  const ext = path.extname(found.filePath).toLowerCase();
  const headers = buildStaticHeaders({
    ext,
    pathname: parsedUrl.pathname,
    query: parsedUrl.search,
    isHttps,
    extraConnectOrigin,
  });
  const etag = `W/"${found.stat.size}-${Math.floor(found.stat.mtimeMs)}"`;
  headers.ETag = etag;

  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  res.writeHead(200, headers);
  if (method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(found.filePath);
  res.on("close", () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}
