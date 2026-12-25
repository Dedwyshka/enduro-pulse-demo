// Единый порядок CSS-модулей Enduro Pulse (сохраняет исходный каскад styles.css).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT_DIR = path.resolve(__dirname, "..");

const CSS_MODULES = Object.freeze([
  "assets/styles/01-tokens-topbar.css",
  "assets/styles/02a-popovers-lk.css",
  "assets/styles/02b-layout-buttons-pulse.css",
  "assets/styles/03a-news-media-carousel.css",
  "assets/styles/03b-news-cover-log-comments.css",
  "assets/styles/04a-rentals-map.css",
  "assets/styles/04b-shops-events-bikes.css",
  "assets/styles/05-lightbox-shop-gallery.css",
  "assets/styles/06a-modals-extensions.css",
  "assets/styles/06b-owner-bar-drawer.css",
  "assets/styles/06c-inline-moderation.css",
  "assets/styles/07a-forum-profile-home.css",
  "assets/styles/07b-shops-grid-auth-responsive.css",
  "assets/styles/08a-roadbook-chrome.css",
  "assets/styles/08b-roadbook-frontpage.css",
  "assets/styles/09a-editorial-news-responsive.css",
  "assets/styles/09b-search-dropdown-bulk-map.css",
  "assets/styles/10a-checks-radios-stars.css",
  "assets/styles/10b-cselect-price-stepper.css",
  "assets/styles/11-settings-shell-preview.css",
  "assets/styles/12a-settings-pickers.css",
  "assets/styles/12b-settings-privacy-mobile.css",
  "assets/styles/13a-spotlight-feed.css",
  "assets/styles/13b-spotlight-preview-article.css",
  "assets/styles/14-catalog-rentals-theme.css",
  "assets/styles/15a-events-club-variants.css",
  "assets/styles/15b-tariffs-crop-overrides.css",
  "assets/styles/16-admin-shell.css",
  "assets/styles/17-admin-tables.css",
  "assets/styles/18-admin-moderation.css",
  "assets/styles/19-admin-forms.css",
  "assets/styles/20-admin-responsive.css",
]);

function normalizeNewlines(text) {
  return String(text).replace(/\r\n/g, "\n");
}

function rebaseModuleCssForRoot(cssText) {
  return cssText.replace(/url\((["']?)\.\.\/(fonts|profile|thumbs|rentals|bikes|events|news|products)\//g, "url($1./assets/$2/");
}

function readCombinedCss(rootDir = ROOT_DIR) {
  const parts = CSS_MODULES.map((relPath) =>
    normalizeNewlines(fs.readFileSync(path.join(rootDir, relPath), "utf8"))
  );
  return rebaseModuleCssForRoot(parts.join(""));
}

function hashCss(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function renderEntryStylesheet() {
  return (
    "/* Enduro Pulse — entry stylesheet; source modules live in assets/styles/ */\n" +
    CSS_MODULES.map((relPath) => `@import url("./${relPath}");`).join("\n") +
    "\n"
  );
}

function isThinEntryStylesheet(cssText) {
  const stripped = normalizeNewlines(cssText)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .trim();
  if (!stripped) return false;
  return stripped
    .split("\n")
    .every((line) => !line.trim() || /^@import\s+url\(["']\.\/assets\/styles\/[\w-]+\.css["']\);$/.test(line.trim()));
}

function checkBraceBalance(cssText) {
  let depth = 0;
  let minDepth = 0;
  let inComment = false;
  let inString = null;
  for (let i = 0; i < cssText.length; i++) {
    const ch = cssText[i];
    const next = cssText[i + 1];
    if (inComment) {
      if (ch === "*" && next === "/") {
        inComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === "/" && next === "*") {
      inComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < minDepth) minDepth = depth;
    }
  }
  return { ok: depth === 0 && minDepth === 0 && !inComment && !inString, depth, minDepth, inComment, inString };
}

function verifyCssModules(rootDir = ROOT_DIR, options = {}) {
  const stylesDir = path.join(rootDir, "assets", "styles");
  if (!fs.existsSync(stylesDir)) {
    throw new Error("Отсутствует директория assets/styles");
  }
  const diskFiles = fs
    .readdirSync(stylesDir)
    .filter((name) => name.endsWith(".css"))
    .sort()
    .map((name) => "assets/styles/" + name);
  const manifestSorted = [...CSS_MODULES].sort();
  if (JSON.stringify(diskFiles) !== JSON.stringify(manifestSorted)) {
    const missing = manifestSorted.filter((f) => !diskFiles.includes(f));
    const extra = diskFiles.filter((f) => !manifestSorted.includes(f));
    throw new Error(`Расхождение assets/styles и манифеста: missing=[${missing}] extra=[${extra}]`);
  }

  const stats = [];
  for (const relPath of CSS_MODULES) {
    const raw = fs.readFileSync(path.join(rootDir, relPath), "utf8");
    if (!raw.trim()) throw new Error(`Пустой CSS-модуль: ${relPath}`);
    if (/url\((["']?)\.?\/?assets\/fonts\//.test(raw)) {
      throw new Error(`Неверный относительный путь к шрифтам в ${relPath}: используйте ../fonts/`);
    }
    const bal = checkBraceBalance(raw);
    if (!bal.ok) {
      throw new Error(`Нарушен баланс скобок/комментариев в ${relPath}: ${JSON.stringify(bal)}`);
    }
    const lines = normalizeNewlines(raw).split("\n").length - (raw.endsWith("\n") ? 1 : 0);
    if (lines > 450) {
      throw new Error(`CSS-модуль превышает лимит 450 строк: ${relPath} (${lines} строк)`);
    }
    stats.push({ file: relPath, lines, bytes: Buffer.byteLength(raw, "utf8") });
  }

  const combined = readCombinedCss(rootDir);
  const combinedHash = hashCss(combined);
  const result = {
    modules: stats,
    totalModules: CSS_MODULES.length,
    totalLines: stats.reduce((acc, item) => acc + item.lines, 0),
    combinedBytes: Buffer.byteLength(combined, "utf8"),
    combinedSha256: combinedHash,
    comparedWith: null,
    entryMode: null,
  };

  const comparePath = options.compareFile ? path.resolve(rootDir, options.compareFile) : path.join(rootDir, "styles.css");
  if (fs.existsSync(comparePath)) {
    const targetRaw = normalizeNewlines(fs.readFileSync(comparePath, "utf8"));
    if (isThinEntryStylesheet(targetRaw)) {
      const imports = [...targetRaw.matchAll(/@import\s+url\(["']\.\/(assets\/styles\/[\w-]+\.css)["']\);/g)].map(
        (m) => m[1]
      );
      if (JSON.stringify(imports) !== JSON.stringify(CSS_MODULES)) {
        throw new Error("Порядок @import в styles.css не совпадает с CSS_MODULES");
      }
      result.entryMode = "thin-import";
    } else {
      const targetHash = hashCss(targetRaw);
      if (combined !== targetRaw) {
        const aLines = combined.split("\n");
        const bLines = targetRaw.split("\n");
        let firstDiff = -1;
        for (let i = 0; i < Math.max(aLines.length, bLines.length); i++) {
          if (aLines[i] !== bLines[i]) {
            firstDiff = i + 1;
            break;
          }
        }
        throw new Error(
          `Склейка CSS-модулей не совпадает с ${path.relative(rootDir, comparePath)} (строка ${firstDiff}, sha ${combinedHash.slice(0, 12)} != ${targetHash.slice(0, 12)})`
        );
      }
      result.comparedWith = path.relative(rootDir, comparePath);
      result.entryMode = "monolith-exact-match";
    }
  }

  return result;
}

module.exports = {
  CSS_MODULES,
  rebaseModuleCssForRoot,
  readCombinedCss,
  hashCss,
  renderEntryStylesheet,
  isThinEntryStylesheet,
  checkBraceBalance,
  verifyCssModules,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const compareIdx = args.indexOf("--compare");
  const compareFile = compareIdx !== -1 ? args[compareIdx + 1] : undefined;
  const info = verifyCssModules(ROOT_DIR, { compareFile });
  if (args.includes("--json")) {
    console.log(JSON.stringify(info, null, 2));
  } else {
    console.log(
      `CSS manifest OK: ${info.totalModules} modules, ${info.totalLines} lines, ${info.combinedBytes} bytes, sha256=${info.combinedSha256.slice(0, 16)}, mode=${info.entryMode || "modules-only"}`
    );
    for (const item of info.modules) {
      console.log(`  ${String(item.lines).padStart(4)} lines  ${String(item.bytes).padStart(6)} B  ${item.file}`);
    }
  }
}
