import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { CoverHistory, Riders, handleAdminRequest } from "../cloudflare/admin.mjs";
import { createDoNamespace, createSqliteDoStorage } from "./rf-storage.mjs";
import { createLocalUpstreamFetch, defaultPublicDir } from "./rf-static.mjs";
import {
  getClientIp,
  handleHealthz,
  handleRobots,
  isBackendPath,
  readNodeRequestBody,
  resolveRequestHost,
  sendWebResponse,
  serveStaticFile,
} from "./rf-http.mjs";

export { createSqliteDoStorage };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const MAX_HTTP_BODY_BYTES = 1024 * 1024;

export function createRfServer(options = {}) {
  const procEnv = options.env || process.env;
  const host = options.host ?? procEnv.HOST ?? "0.0.0.0";
  const port = Number(options.port ?? procEnv.PORT ?? 3000);
  const publicDir = path.resolve(options.publicDir ?? procEnv.PUBLIC_DIR ?? defaultPublicDir(REPO_ROOT));
  const dataDir = path.resolve(options.dataDir ?? procEnv.DATA_DIR ?? path.join(REPO_ROOT, "data"));
  const trustProxy = Boolean(
    options.trustProxy ?? (procEnv.TRUST_PROXY === "1" || procEnv.TRUST_PROXY === "true"),
  );
  const adminHost = (options.adminHost ?? procEnv.ADMIN_HOST ?? "").trim().toLowerCase();
  const siteUrl = (options.siteUrl ?? procEnv.SITE_URL ?? "").trim().replace(/\/+$/, "");

  const allowedHosts = new Set();
  if (siteUrl) {
    try { allowedHosts.add(new URL(siteUrl).hostname.toLowerCase()); } catch {}
  }
  if (adminHost) allowedHosts.add(adminHost);
  if (allowedHosts.size > 0) {
    for (const local of ["localhost", "127.0.0.1", "::1"]) allowedHosts.add(local);
  }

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
    SITE_URL: siteUrl || undefined,
    ADMIN_USERNAME: procEnv.ADMIN_USERNAME,
    ADMIN_EMAIL: procEnv.ADMIN_EMAIL,
    ADMIN_PASSWORD_PBKDF2: procEnv.ADMIN_PASSWORD_PBKDF2,
    ADMIN_PASSWORD_SHA256: procEnv.ADMIN_PASSWORD_SHA256,
    ADMIN_SESSION_SECRET: procEnv.ADMIN_SESSION_SECRET,
    ADMIN_TOTP_BASE32: procEnv.ADMIN_TOTP_BASE32,
    RIDER_PEPPER: procEnv.RIDER_PEPPER,
    RESEND_API_KEY: procEnv.RESEND_API_KEY,
    MAIL_FROM: procEnv.MAIL_FROM,
    TELEGRAM_CLIENT_ID: procEnv.TELEGRAM_CLIENT_ID,
    TELEGRAM_CLIENT_SECRET: procEnv.TELEGRAM_CLIENT_SECRET,
    FORUM_POST_PAUSE_SECONDS: procEnv.FORUM_POST_PAUSE_SECONDS,
  };

  workerEnv.RIDERS = createDoNamespace(Riders, ridersStorage, workerEnv);
  workerEnv.COVER_HISTORY = createDoNamespace(CoverHistory, coverStorage, workerEnv);

  // Прогреваем схему при старте, чтобы /healthz и бэкапы сразу видели актуальные таблицы.
  workerEnv.RIDERS.getByName("community");
  workerEnv.COVER_HISTORY.getByName("news-cover-history");

  const upstreamFetch = createLocalUpstreamFetch(publicDir, workerEnv);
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
    const rawHost = resolveRequestHost(req, { trustProxy, allowedHosts, fallbackHost: `${host}:${port}` });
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

    const requestHostname = parsedUrl.hostname.toLowerCase();
    if (allowedHosts.size > 0 && !allowedHosts.has(requestHostname)) {
      res.writeHead(421, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Cache-Control": "no-store",
      });
      res.end("Misdirected Request");
      return;
    }

    const pathname = parsedUrl.pathname;
    if (pathname === "/healthz") {
      handleHealthz(res, method, { ridersDb, coverDb, startedAt });
      return;
    }
    if (pathname === "/robots.txt") {
      await handleRobots(res, method, parsedUrl, { publicDir, siteUrl, isHttps, extraConnectOrigin });
      return;
    }

    const routeToAdmin = (adminHost && requestHostname === adminHost) || isBackendPath(pathname);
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
          res.writeHead(413, {
            Connection: "close",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
          });
          res.end(() => req.destroy());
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

    await serveStaticFile(req, res, method, parsedUrl, { publicDir, isHttps, extraConnectOrigin });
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
