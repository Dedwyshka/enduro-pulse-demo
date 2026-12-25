import fs from "node:fs";
import path from "node:path";
import { resolveDeployment, securityHeaders } from "../cloudflare/lib/http.mjs";

export const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

const ADMIN_UPSTREAM_ALLOWLIST = /^(?:\/index\.html|\/app\.js|\/data\.js|\/styles\.css|\/assets\/.+\.(?:js|css|json|png|jpe?g|webp|svg|gif|avif|woff2?))$/i;

export function defaultPublicDir(repoRoot) {
  for (const candidate of [
    path.join(repoRoot, "output", "public"),
    path.join(repoRoot, "public"),
    repoRoot,
  ]) {
    if (fs.existsSync(path.join(candidate, "index.html"))) return candidate;
  }
  return repoRoot;
}

export function resolvePublicFile(publicRoot, rawPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  if (!decoded.startsWith("/") || decoded.includes("\0") || decoded.includes("\\")) return null;
  const parts = decoded.split("/").filter(Boolean);
  if (parts.some((seg) => seg === "." || seg === ".." || seg.startsWith("."))) return null;

  const candidate = parts.length === 0
    ? path.join(publicRoot, "index.html")
    : path.join(publicRoot, ...parts);

  let realRoot;
  try {
    realRoot = fs.realpathSync(publicRoot);
  } catch {
    return null;
  }

  const normalizedRoot = path.resolve(publicRoot);
  const resolved = path.resolve(candidate);
  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) return null;

  const verifyContained = (targetPath) => {
    const realTarget = fs.realpathSync(targetPath);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) return null;
    return realTarget;
  };

  try {
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      const realPath = verifyContained(resolved);
      return realPath ? { filePath: realPath, stat } : null;
    }
    if (stat.isDirectory()) {
      const indexFile = path.join(resolved, "index.html");
      const indexStat = fs.statSync(indexFile);
      if (indexStat.isFile()) {
        const realPath = verifyContained(indexFile);
        return realPath ? { filePath: realPath, stat: indexStat } : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function buildStaticHeaders({ ext, pathname, query, isHttps, extraConnectOrigin = "" }) {
  const headers = {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(self), payment=()",
  };

  if (isHttps) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }

  if (ext === ".html" || ext === ".htm") {
    const connectSrc = extraConnectOrigin
      ? `'self' ${extraConnectOrigin} https://oauth.telegram.org`
      : "'self' https://oauth.telegram.org";
    headers["Content-Security-Policy"] = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      `connect-src ${connectSrc}`,
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; ");
    headers["Cache-Control"] = "no-cache";
  } else if (ext === ".svg") {
    headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
    headers["Cache-Control"] = "public, max-age=604800";
  } else if (
    pathname === "/version.txt"
    || pathname === "/robots.txt"
    || pathname === "/sitemap.xml"
    || /^\/assets\/(?:live-|locals-|shop-catalog\.js)/.test(pathname)
  ) {
    headers["Cache-Control"] = "public, max-age=300, must-revalidate";
  } else if (
    query.includes("v=")
    || /^\/assets\/(?:fonts|thumbs|bikes|events|rentals|products|profile|vendor)\//.test(pathname)
  ) {
    headers["Cache-Control"] = "public, max-age=604800, stale-while-revalidate=86400";
  } else {
    headers["Cache-Control"] = "public, max-age=3600";
  }

  return headers;
}

export function createLocalUpstreamFetch(publicRoot, workerEnv) {
  return async (rawUrl) => {
    const parsed = new URL(String(rawUrl));
    const deploymentPath = resolveDeployment(workerEnv)?.path || "/";
    const relative = deploymentPath !== "/" && parsed.pathname.startsWith(deploymentPath)
      ? "/" + parsed.pathname.slice(deploymentPath.length)
      : parsed.pathname;
    const normalizedPath = relative === "/" ? "/index.html" : relative;
    if (/\.\.|%2e/i.test(normalizedPath) || !ADMIN_UPSTREAM_ALLOWLIST.test(normalizedPath)) {
      return new Response(null, { status: 404, headers: securityHeaders() });
    }
    const found = resolvePublicFile(publicRoot, normalizedPath);
    if (!found) {
      return new Response(null, { status: 404, headers: securityHeaders() });
    }
    const ext = path.extname(found.filePath).toLowerCase();
    const content = await fs.promises.readFile(found.filePath);
    const extra = { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" };
    if (ext === ".svg") {
      extra["Content-Security-Policy"] = "default-src 'none'; sandbox";
    } else if (ext === ".html" || ext === ".htm") {
      extra["Referrer-Policy"] = "strict-origin-when-cross-origin";
    }
    return new Response(content, { status: 200, headers: securityHeaders(extra) });
  };
}
