import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const PBKDF2_RE = /^pbkdf2-sha256:([a-f0-9]{32}):([a-f0-9]{64})$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const TOTP_RE = /^[A-Z2-7]{32}$/;
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const PLACEHOLDER_RE = /replace_with|change_me|example\.|0{32,}|test-secret|secret-key/i;

export function parseEnvFile(filePath) {
  const out = {};
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function resolvePublicDir(explicit) {
  if (explicit) return path.resolve(explicit);
  for (const candidate of [path.join(REPO_ROOT, "output", "public"), path.join(REPO_ROOT, "public")]) {
    if (fs.existsSync(path.join(candidate, "index.html"))) return candidate;
  }
  return path.join(REPO_ROOT, "public");
}

export function runPreflight(options = {}) {
  const exampleMode = Boolean(options.example);
  const envFile = options.envPath
    ? path.resolve(options.envPath)
    : path.join(__dirname, exampleMode ? ".env.example" : ".env");
  const publicDir = resolvePublicDir(options.publicDir);
  const results = [];
  const add = (status, code, message) => results.push({ status, code, message });

  let env = { ...process.env };
  if (fs.existsSync(envFile)) {
    env = { ...parseEnvFile(envFile), ...options.overrideEnv };
    add("PASS", "env-file", `Загружен файл конфигурации: ${path.relative(REPO_ROOT, envFile)}`);
  } else if (!exampleMode && env.SITE_URL && env.ADMIN_SESSION_SECRET) {
    add("PASS", "env-vars", "Конфигурация получена из переменных окружения процесса");
  } else {
    add("FAIL", "env-file", `Не найден ${path.relative(REPO_ROOT, envFile)} (скопируйте deploy/.env.example в deploy/.env)`);
  }

  // 1. Домен, SITE_URL и ADMIN_HOST
  const siteUrl = String(env.SITE_URL || "").trim().replace(/\/+$/, "");
  let siteOrigin = "";
  if (!siteUrl) {
    add("FAIL", "site-url", "SITE_URL не задан");
  } else {
    try {
      const u = new URL(siteUrl);
      if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) {
        add("FAIL", "site-url", `SITE_URL должен быть чистым HTTPS-адресом: ${siteUrl}`);
      } else if (!exampleMode && u.hostname.endsWith("github.io")) {
        add("WARN", "site-url", `SITE_URL всё ещё указывает на GitHub Pages (${siteUrl})`);
      } else {
        siteOrigin = u.origin;
        add("PASS", "site-url", `SITE_URL корректен: ${siteUrl}`);
      }
    } catch {
      add("FAIL", "site-url", `Невалидный URL в SITE_URL: ${siteUrl}`);
    }
  }

  const adminHost = String(env.ADMIN_HOST || "").trim();
  if (adminHost) {
    if (HOSTNAME_RE.test(adminHost)) add("PASS", "admin-host", `ADMIN_HOST корректен: ${adminHost}`);
    else add("FAIL", "admin-host", `Некорректный ADMIN_HOST (нужен только hostname без схемы): ${adminHost}`);
  } else {
    add("PASS", "admin-host", "ADMIN_HOST не задан (однодоменный режим)");
  }

  // 2. Профиль владельца и секреты
  const username = String(env.ADMIN_USERNAME || "").trim();
  if (username === "Dedwyshka") {
    add("PASS", "admin-username", "ADMIN_USERNAME=Dedwyshka (совпадает с OWNER_NICK)");
  } else {
    add("FAIL", "admin-username", `ADMIN_USERNAME должен быть "Dedwyshka" (сейчас: "${username || ""}")`);
  }

  const email = String(env.ADMIN_EMAIL || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    add("FAIL", "admin-email", "ADMIN_EMAIL не задан или некорректен");
  } else if (!exampleMode && /example\./i.test(email)) {
    add("WARN", "admin-email", `ADMIN_EMAIL похож на шаблонный: ${email}`);
  } else {
    add("PASS", "admin-email", `ADMIN_EMAIL задан (${email})`);
  }

  const pbkdf2 = String(env.ADMIN_PASSWORD_PBKDF2 || "").trim();
  const sha256 = String(env.ADMIN_PASSWORD_SHA256 || "").trim();
  if (pbkdf2) {
    if (!PBKDF2_RE.test(pbkdf2)) {
      add("FAIL", "admin-password", "ADMIN_PASSWORD_PBKDF2 не соответствует формату pbkdf2-sha256:<32hex>:<64hex>");
    } else if (!exampleMode && PLACEHOLDER_RE.test(pbkdf2)) {
      add("FAIL", "admin-password", "ADMIN_PASSWORD_PBKDF2 содержит шаблонный хэш из .env.example — сгенерируйте реальный!");
    } else {
      add("PASS", "admin-password", exampleMode ? "Шаблон ADMIN_PASSWORD_PBKDF2 валидного формата" : "ADMIN_PASSWORD_PBKDF2 задан (PBKDF2-SHA256)");
    }
  } else if (SHA256_RE.test(sha256)) {
    add(exampleMode ? "WARN" : "WARN", "admin-password", "Используется устаревший несолёный ADMIN_PASSWORD_SHA256; рекомендуется ADMIN_PASSWORD_PBKDF2");
  } else {
    add("FAIL", "admin-password", "Не задан ADMIN_PASSWORD_PBKDF2");
  }

  const sessionSecret = String(env.ADMIN_SESSION_SECRET || "").trim();
  const riderPepper = String(env.RIDER_PEPPER || "").trim();
  for (const [key, val] of [["ADMIN_SESSION_SECRET", sessionSecret], ["RIDER_PEPPER", riderPepper]]) {
    if (val.length < 32) {
      add("FAIL", key.toLowerCase(), `${key} слишком короткий (минимум 32 символа)`);
    } else if (!exampleMode && PLACEHOLDER_RE.test(val)) {
      add("FAIL", key.toLowerCase(), `${key} содержит дефолтную заглушку — замените через openssl rand -hex 32`);
    } else {
      add("PASS", key.toLowerCase(), `${key} задан (${val.length} симв.)`);
    }
  }
  if (!exampleMode && sessionSecret && riderPepper && sessionSecret === riderPepper) {
    add("FAIL", "distinct-secrets", "ADMIN_SESSION_SECRET и RIDER_PEPPER не должны совпадать");
  }

  const totp = String(env.ADMIN_TOTP_BASE32 || "").trim();
  if (totp && !TOTP_RE.test(totp)) {
    add("FAIL", "admin-totp", "ADMIN_TOTP_BASE32 должен состоять из 32 символов Base32 (A-Z2-7)");
  }

  const tgId = String(env.TELEGRAM_CLIENT_ID || "").trim();
  const tgSec = String(env.TELEGRAM_CLIENT_SECRET || "").trim();
  if (Boolean(tgId) !== Boolean(tgSec)) {
    add("FAIL", "telegram-oidc", "TELEGRAM_CLIENT_ID и TELEGRAM_CLIENT_SECRET должны быть заданы парой");
  }

  if (["1", "true"].includes(String(env.TRUST_PROXY || "").toLowerCase())) {
    add("PASS", "trust-proxy", "TRUST_PROXY=1 (корректно за Caddy/Nginx)");
  } else {
    add("WARN", "trust-proxy", "TRUST_PROXY выключен — за reverse proxy rate-limiter будет видеть IP прокси");
  }

  // 3. Собранная статика, SEO и PWA
  const requiredPublic = [
    ["index.html", true],
    ["sitemap.xml", true],
    ["robots.txt", true],
    ["rentals/index.html", true],
    ["events/index.html", true],
    ["shops/index.html", true],
    ["manifest.webmanifest", !exampleMode],
    ["sw.js", !exampleMode],
  ];
  for (const [rel, strict] of requiredPublic) {
    const full = path.join(publicDir, rel);
    if (fs.existsSync(full)) {
      add("PASS", `public:${rel}`, `Найден ${path.relative(REPO_ROOT, full)}`);
    } else {
      add(strict ? "FAIL" : "WARN", `public:${rel}`, `Отсутствует ${path.relative(REPO_ROOT, full)}`);
    }
  }

  const sitemapPath = path.join(publicDir, "sitemap.xml");
  if (fs.existsSync(sitemapPath)) {
    const xml = fs.readFileSync(sitemapPath, "utf8");
    const locCount = (xml.match(/<loc>/g) || []).length;
    const hasSections = xml.includes("/rentals/") && xml.includes("/events/") && xml.includes("/shops/");
    if (locCount > 10 && hasSections) {
      add("PASS", "sitemap-content", `sitemap.xml валиден (${locCount} URL, разделы rentals/events/shops на месте)`);
    } else {
      add("FAIL", "sitemap-content", `sitemap.xml неполный (${locCount} URL)`);
    }
    if (!exampleMode && siteOrigin && !xml.includes(`<loc>${siteOrigin}`)) {
      add("WARN", "sitemap-origin", `sitemap.xml собран не под ${siteOrigin} — пересоберите с SITE_URL=${siteUrl}`);
    }
  }

  // 4. Конфиги прокси и Docker
  const checkFileRules = (relPath, rules) => {
    const full = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(full)) {
      add("FAIL", `cfg:${relPath}`, `Не найден файл ${relPath}`);
      return;
    }
    const text = fs.readFileSync(full, "utf8");
    const missing = rules.filter(([, re]) => !re.test(text)).map(([label]) => label);
    if (missing.length) add("FAIL", `cfg:${relPath}`, `${relPath}: не найдено ${missing.join(", ")}`);
    else add("PASS", `cfg:${relPath}`, `${relPath}: все обязательные директивы на месте`);
  };

  checkFileRules("deploy/Caddyfile", [
    ["ACME_EMAIL", /ACME_EMAIL/],
    ["request_body max_size", /request_body\s*\{[\s\S]*?max_size/],
    ["X-Forwarded-Host", /header_up\s+X-Forwarded-Host/],
    ["manifest.webmanifest", /manifest\.webmanifest/],
    ["sw.js + Service-Worker-Allowed", /Service-Worker-Allowed/],
    ["SEO try_files", /try_files\s+\{path\}\s+\{path\}\/index\.html/],
  ]);
  checkFileRules("deploy/nginx.conf", [
    ["X-Forwarded-Host", /proxy_set_header\s+X-Forwarded-Host\s+\$host;/],
    ["limit_req_status 429", /limit_req_status\s+429;/],
    ["manifest.webmanifest", /manifest\.webmanifest/],
    ["sw.js + Service-Worker-Allowed", /Service-Worker-Allowed/],
    ["SEO try_files", /try_files\s+\$uri\s+\$uri\/index\.html\s+=404;/],
  ]);
  checkFileRules("deploy/docker-compose.yml", [
    ["ACME_EMAIL в caddy", /ACME_EMAIL:/],
    ["именованные volumes ep_data/ep_backups", /ep_data:[\s\S]*ep_backups:/],
  ]);

  const counts = { PASS: 0, WARN: 0, FAIL: 0 };
  for (const r of results) counts[r.status] += 1;
  return { ok: counts.FAIL === 0, exampleMode, publicDir, counts, results };
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--example") opts.example = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--env" && argv[i + 1]) opts.envPath = argv[++i];
    else if (arg === "--public" && argv[i + 1]) opts.publicDir = argv[++i];
  }
  return opts;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const report = runPreflight(opts);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[preflight] Режим: ${report.exampleMode ? "EXAMPLE (шаблон)" : "PRODUCTION"} · public=${report.publicDir}`);
    for (const r of report.results) {
      console.log(`  [${r.status}] ${r.code}: ${r.message}`);
    }
    console.log(`[preflight] Итого: PASS=${report.counts.PASS}, WARN=${report.counts.WARN}, FAIL=${report.counts.FAIL}`);
  }
  process.exit(report.ok ? 0 : 1);
}
