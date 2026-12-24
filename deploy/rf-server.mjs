import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { CoverHistory, Riders, handleAdminRequest } from "../cloudflare/admin.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const MAX_HTTP_BODY_BYTES = 1024 * 1024;

const MIME_TYPES = {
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

const BACKEND_EXACT_PATHS = new Set([
  "/login",
  "/logout",
  "/reports",
  "/admin-handoff",
  "/connect-site",
]);

function isBackendPath(pathname) {
  return (
    pathname.startsWith("/api/riders/")
    || pathname.startsWith("/api/admin/")
    || BACKEND_EXACT_PATHS.has(pathname)
  );
}

export function createSqliteDoStorage(db, { isMemory = false } = {}) {
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  if (!isMemory) {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
  }

  let txDepth = 0;

  return {
    sql: {
      exec(statement, ...params) {
        if (params.length === 0 && /^\s*CREATE\b/i.test(statement)) {
          db.exec(statement);
          const empty = [];
          empty.toArray = () => empty;
          return empty;
        }
        const rows = db.prepare(statement).all(...params);
        rows.toArray = () => rows;
        return rows;
      },
    },
    transactionSync(fn) {
      if (txDepth > 0) {
        const sp = "sp_" + txDepth;
        txDepth += 1;
        db.exec(`SAVEPOINT ${sp}`);
        try {
          const result = fn();
          db.exec(`RELEASE SAVEPOINT ${sp}`);
          return result;
        } catch (err) {
          db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
          db.exec(`RELEASE SAVEPOINT ${sp}`);
          throw err;
        } finally {
          txDepth -= 1;
        }
      }
      txDepth = 1;
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (err) {
        try { db.exec("ROLLBACK"); } catch {}
        throw err;
      } finally {
        txDepth = 0;
      }
    },
  };
}

function createDoNamespace(Ctor, storage, workerEnv) {
  const instances = new Map();
  return {
    getByName(name) {
      const key = String(name || "default");
      if (!instances.has(key)) {
        instances.set(key, new Ctor({ storage }, workerEnv));
      }
      const instance = instances.get(key);
      return {
        fetch(input, init) {
          const request = input instanceof Request ? input : new Request(input, init);
          return instance.fetch(request);
        },
      };
    },
  };
}

function defaultPublicDir() {
  for (const candidate of [
    path.join(REPO_ROOT, "output", "public"),
    path.join(REPO_ROOT, "public"),
    REPO_ROOT,
  ]) {
    if (fs.existsSync(path.join(candidate, "index.html"))) return candidate;
  }
  return REPO_ROOT;
}

function resolvePublicFile(publicRoot, rawPathname) {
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

  const normalizedRoot = path.resolve(publicRoot);
  const resolved = path.resolve(candidate);
  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) return null;

  try {
    const stat = fs.statSync(resolved);
    if (stat.isFile()) return { filePath: resolved, stat };
    if (stat.isDirectory()) {
      const indexFile = path.join(resolved, "index.html");
      const indexStat = fs.statSync(indexFile);
      if (indexStat.isFile()) return { filePath: indexFile, stat: indexStat };
    }
  } catch {
    return null;
  }
  return null;
}

function buildStaticHeaders({ ext, pathname, query, isHttps, extraConnectOrigin = "" }) {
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

function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const realIp = req.headers["x-real-ip"];
    if (typeof realIp === "string" && realIp.trim()) return realIp.trim().slice(0, 64);
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      const first = forwarded.split(",")[0].trim();
      if (first) return first.slice(0, 64);
    }
  }
  return (req.socket?.remoteAddress || "127.0.0.1").replace(/^::ffff:/, "");
}

function readNodeRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let exceeded = false;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        exceeded = true;
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (exceeded) resolve(null);
      else resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

async function sendWebResponse(res, webResponse, method) {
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

function createLocalUpstreamFetch(publicRoot) {
  return async (rawUrl) => {
    const parsed = new URL(String(rawUrl));
    const deploymentPath = globalThis.EnduroDeployment?.path || "/";
    const relative = deploymentPath !== "/" && parsed.pathname.startsWith(deploymentPath)
      ? "/" + parsed.pathname.slice(deploymentPath.length)
      : parsed.pathname;
    const found = resolvePublicFile(publicRoot, relative);
    if (!found) {
      return new Response(null, { status: 404 });
    }
    const ext = path.extname(found.filePath).toLowerCase();
    const content = fs.readFileSync(found.filePath);
    return new Response(content, {
      status: 200,
      headers: { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" },
    });
  };
}

export function createRfServer(options = {}) {
  const procEnv = options.env || process.env;
  const host = options.host ?? procEnv.HOST ?? "0.0.0.0";
  const port = Number(options.port ?? procEnv.PORT ?? 3000);
  const publicDir = path.resolve(options.publicDir ?? procEnv.PUBLIC_DIR ?? defaultPublicDir());
  const dataDir = path.resolve(options.dataDir ?? procEnv.DATA_DIR ?? path.join(REPO_ROOT, "data"));
  const trustProxy = Boolean(
    options.trustProxy ?? (procEnv.TRUST_PROXY === "1" || procEnv.TRUST_PROXY === "true"),
  );
  const adminHost = (options.adminHost ?? procEnv.ADMIN_HOST ?? "").trim().toLowerCase();
  const siteUrl = (options.siteUrl ?? procEnv.SITE_URL ?? "").trim().replace(/\/+$/, "");

  const ridersDbPath = options.ridersDbPath ?? procEnv.RIDERS_DB_PATH ?? path.join(dataDir, "riders.sqlite");
  const coverDbPath = options.coverHistoryDbPath ?? procEnv.COVER_HISTORY_DB_PATH ?? path.join(dataDir, "cover-history.sqlite");

  for (const dbPath of [ridersDbPath, coverDbPath]) {
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
  }

  const ridersDb = new DatabaseSync(ridersDbPath);
  const coverDb = new DatabaseSync(coverDbPath);
  const ridersStorage = createSqliteDoStorage(ridersDb, { isMemory: ridersDbPath === ":memory:" });
  const coverStorage = createSqliteDoStorage(coverDb, { isMemory: coverDbPath === ":memory:" });

  const workerEnv = {
    ADMIN_USERNAME: procEnv.ADMIN_USERNAME,
    ADMIN_EMAIL: procEnv.ADMIN_EMAIL,
    ADMIN_PASSWORD_PBKDF2: procEnv.ADMIN_PASSWORD_PBKDF2,
    ADMIN_PASSWORD_SHA256: procEnv.ADMIN_PASSWORD_SHA256,
    ADMIN_SESSION_SECRET: procEnv.ADMIN_SESSION_SECRET,
    ADMIN_TOTP_BASE32: procEnv.ADMIN_TOTP_BASE32,
    RIDER_PEPPER: procEnv.RIDER_PEPPER,
    TELEGRAM_CLIENT_ID: procEnv.TELEGRAM_CLIENT_ID,
    TELEGRAM_CLIENT_SECRET: procEnv.TELEGRAM_CLIENT_SECRET,
    FORUM_POST_PAUSE_SECONDS: procEnv.FORUM_POST_PAUSE_SECONDS,
  };

  workerEnv.RIDERS = createDoNamespace(Riders, ridersStorage, workerEnv);
  workerEnv.COVER_HISTORY = createDoNamespace(CoverHistory, coverStorage, workerEnv);

  // Прогреваем схему при старте, чтобы /healthz и бэкапы сразу видели актуальные таблицы.
  workerEnv.RIDERS.getByName("community");
  workerEnv.COVER_HISTORY.getByName("news-cover-history");

  const upstreamFetch = createLocalUpstreamFetch(publicDir);
  const startedAt = Date.now();
  let extraConnectOrigin = "";
  try {
    if (globalThis.EnduroDeployment?.api) {
      const apiOrigin = new URL(globalThis.EnduroDeployment.api).origin;
      if (!siteUrl || new URL(siteUrl).origin !== apiOrigin) {
        extraConnectOrigin = apiOrigin;
      }
    }
  } catch {}

  const server = http.createServer(async (req, res) => {
    const method = (req.method || "GET").toUpperCase();
    const rawHost = (trustProxy && typeof req.headers["x-forwarded-host"] === "string"
      ? req.headers["x-forwarded-host"].split(",")[0].trim()
      : req.headers.host) || `${host}:${port}`;
    const proto = trustProxy && String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https"
      ? "https"
      : "http";
    const isHttps = proto === "https";

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url || "/", `${proto}://${rawHost}`);
    } catch {
      res.writeHead(400, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Cache-Control": "no-store",
      });
      res.end("Bad Request");
      return;
    }

    const pathname = parsedUrl.pathname;

    // 1. Healthcheck
    if (pathname === "/healthz") {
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
      return;
    }

    // 2. Корневой /robots.txt
    if (pathname === "/robots.txt") {
      if (method !== "GET" && method !== "HEAD") {
        res.writeHead(405, { Allow: "GET, HEAD", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
        res.end();
        return;
      }
      const existing = resolvePublicFile(publicDir, "/robots.txt");
      const headers = buildStaticHeaders({
        ext: ".txt",
        pathname,
        query: parsedUrl.search,
        isHttps,
        extraConnectOrigin,
      });
      if (existing) {
        const content = fs.readFileSync(existing.filePath);
        res.writeHead(200, headers);
        res.end(method === "HEAD" ? undefined : content);
        return;
      }
      const baseOrigin = siteUrl || parsedUrl.origin;
      const fallback = `User-agent: *\nAllow: /\nSitemap: ${baseOrigin}/sitemap.xml\n`;
      res.writeHead(200, headers);
      res.end(method === "HEAD" ? undefined : fallback);
      return;
    }

    const requestHostname = parsedUrl.hostname.toLowerCase();
    const routeToAdmin = (adminHost && requestHostname === adminHost) || isBackendPath(pathname);

    // 3. API и маршруты админки через handleAdminRequest
    if (routeToAdmin) {
      let bodyBuffer;
      if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        try {
          bodyBuffer = await readNodeRequestBody(req, MAX_HTTP_BODY_BYTES);
        } catch {
          res.writeHead(400, { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
          res.end();
          return;
        }
        if (bodyBuffer === null) {
          res.writeHead(413, { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" });
          res.end();
          return;
        }
      }

      const webHeaders = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        const lower = key.toLowerCase();
        if (value === undefined || lower === "cf-connecting-ip" || lower === "connection" || lower === "keep-alive" || lower === "transfer-encoding") {
          continue;
        }
        if (Array.isArray(value)) {
          for (const item of value) webHeaders.append(key, item);
        } else {
          webHeaders.set(key, value);
        }
      }
      webHeaders.set("cf-connecting-ip", getClientIp(req, trustProxy));

      try {
        const webRequest = new Request(parsedUrl.toString(), {
          method,
          headers: webHeaders,
          body: bodyBuffer && bodyBuffer.length > 0 ? bodyBuffer : undefined,
        });
        const webResponse = await handleAdminRequest(webRequest, workerEnv, upstreamFetch);
        await sendWebResponse(res, webResponse, method);
      } catch (err) {
        console.error("[rf-server] backend error:", err?.message || err);
        if (!res.headersSent) {
          res.writeHead(500, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
          });
          res.end(JSON.stringify({ error: "Внутренняя ошибка сервера." }));
        }
      }
      return;
    }

    // 4. Раздача статики из PUBLIC_DIR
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

    const found = resolvePublicFile(publicDir, pathname);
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
        res.writeHead(404, headers);
        res.end(method === "HEAD" ? undefined : fs.readFileSync(notFoundPage.filePath));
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
      pathname,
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
    stream.on("error", () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  });

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.requestTimeout = 30000;

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    await new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
      if (typeof server.closeIdleConnections === "function") {
        server.closeIdleConnections();
      }
    });
    for (const [db, dbPath] of [[ridersDb, ridersDbPath], [coverDb, coverDbPath]]) {
      try {
        if (dbPath !== ":memory:") db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      } catch {}
      try { db.close(); } catch {}
    }
  }

  function listen(listenPort = port, listenHost = host) {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        const addr = server.address();
        resolve({
          host: typeof addr === "object" && addr ? addr.address : listenHost,
          port: typeof addr === "object" && addr ? addr.port : listenPort,
        });
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(listenPort, listenHost);
    });
  }

  return { server, listen, close, ridersDb, coverDb, workerEnv, publicDir };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const app = createRfServer();
  app.listen().then(({ host, port }) => {
    console.log(
      `[rf-server] ENDURO.PULSE запущен на http://${host}:${port} (public=${app.publicDir})`,
    );
  }).catch((err) => {
    console.error("[rf-server] ошибка запуска:", err);
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[rf-server] получен ${signal}, выполняется graceful shutdown...`);
    const forceTimer = setTimeout(() => process.exit(1), 10000);
    forceTimer.unref();
    app.close().then(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}
