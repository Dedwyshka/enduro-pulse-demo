const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const rootDir = path.join(__dirname, "..");
const app = readFileSync(path.join(rootDir, "app.js"), "utf8").replace(/\r\n/g, "\n");
const styles = readFileSync(path.join(rootDir, "styles.css"), "utf8").replace(/\r\n/g, "\n");

function appFunction(name) {
  const match = app.match(new RegExp("^  function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
  assert.ok(match, "Missing function " + name + " in app.js");
  return match[0];
}

function appConstBlock(name) {
  const match = app.match(new RegExp("^  const " + name + " = \\[[\\s\\S]*?^  \\];$", "m"));
  assert.ok(match, "Missing const block " + name + " in app.js");
  return match[0];
}

const ctx = vm.runInNewContext(
  [
    "let svgCounter = 0;",
    appFunction("esc"),
    appConstBlock("BANNER_PHOTO_PRESETS"),
    appConstBlock("BANNER_GFX_PRESETS"),
    appFunction("normalizeBannerPreset"),
    appFunction("renderGraphicBannerSvg"),
    appFunction("renderBannerPresetVisual"),
    appFunction("renderBannerArtwork"),
    appFunction("renderStudioBannerTiles"),
    "({ BANNER_PHOTO_PRESETS, BANNER_GFX_PRESETS, normalizeBannerPreset, renderGraphicBannerSvg, renderBannerPresetVisual, renderBannerArtwork, renderStudioBannerTiles });"
  ].join("\n"),
  {}
);

test("every graphic banner SVG uses full-bleed responsive outer SVG, 960x170 art layer, and safe-zone xMaxYMax HUD", () => {
  const expectedText = {
    "gfx:monolith": "ENDURO",
    "gfx:carbon": "FACTORY SPEC // 300 2T",
    "gfx:tread": "FIM KNOBBY // HARD",
    "gfx:telemetry": "MAX 94 KM/H",
    "gfx:topo": "55.9105"
  };

  for (const preset of ctx.BANNER_GFX_PRESETS) {
    const svg = ctx.renderGraphicBannerSvg(preset.id);
    assert.match(svg, /^<svg class="banner-gfx-svg" width="100%" height="100%" aria-hidden="true">/, `${preset.id} outer svg`);
    assert.match(svg, /class="banner-gfx-art"[^>]*viewBox="0 0 960 170" preserveAspectRatio="xMidYMid slice"/, `${preset.id} art layer`);
    assert.match(svg, /class="banner-gfx-hud[^"]*"[^>]*viewBox="0 0 420 170" preserveAspectRatio="xMaxYMax meet"/, `${preset.id} safe HUD layer`);
    assert.ok(svg.includes(expectedText[preset.id]), `${preset.id} includes expected text`);

    // Every HUD <text> y coordinate must sit safely inside the bottom-right band (120..152), never near top/bottom clip edge
    const textYs = [...svg.matchAll(/<text[^>]*\by="(\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
    assert.ok(textYs.length > 0, `${preset.id} has HUD text`);
    for (const y of textYs) {
      assert.ok(y >= 120 && y <= 152, `${preset.id} text y=${y} must stay in safe vertical zone 120..152`);
    }

    // No duplicate SVG IDs inside a single render
    const ids = [...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${preset.id} has unique defs IDs`);
  }
});

test("repeated graphic banner renders produce globally unique defs IDs", () => {
  const first = ctx.renderGraphicBannerSvg("gfx:carbon");
  const second = ctx.renderGraphicBannerSvg("gfx:carbon");
  const ids1 = new Set([...first.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const ids2 = [...second.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(ids1.size > 0 && ids2.length > 0);
  for (const id of ids2) {
    assert.ok(!ids1.has(id), `Duplicate ID across renders: ${id}`);
  }
});

test("every photo banner preset references an existing webp file and sets an explicit focal object-position", () => {
  assert.equal(ctx.BANNER_PHOTO_PRESETS.length, 5);
  for (const preset of ctx.BANNER_PHOTO_PRESETS) {
    const absPath = path.join(rootDir, preset.src.replace(/^\.\//, ""));
    assert.ok(existsSync(absPath), `Missing photo banner asset: ${preset.src}`);
    assert.match(preset.objectPosition || "", /^\d+%\s+\d+%$/, `${preset.id} focal position`);

    const html = ctx.renderBannerPresetVisual(preset.id, preset.label);
    assert.match(html, new RegExp(`src="${preset.src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.ok(html.includes(`object-position:${preset.objectPosition};`), `${preset.id} inline focal object-position`);
  }
});

test("custom uploaded banner URL and legacy preset normalization render cleanly", () => {
  const custom = ctx.renderBannerArtwork({ nick: 'Rider <1>', bannerUrl: "data:image/png;base64,AAA", bannerPreset: "tarmac" });
  assert.match(custom, /class="profile-banner-custom"/);
  assert.match(custom, /src="data:image\/png;base64,AAA"/);
  assert.match(custom, /alt="Баннер Rider &lt;1&gt;"/);

  assert.equal(ctx.normalizeBannerPreset("tarmac"), "gfx:monolith");
  assert.equal(ctx.normalizeBannerPreset("alpine"), "gfx:topo");
  assert.equal(ctx.normalizeBannerPreset("rally"), "photo:forest");
  assert.equal(ctx.normalizeBannerPreset("sunset"), "photo:jump");
  assert.equal(ctx.normalizeBannerPreset("invalid"), "gfx:monolith");
  assert.equal(ctx.normalizeBannerPreset(), "blank");
});

test("styles.css defines profile banner scrim, frosted action button, z-index layering, and clean cover framing", () => {
  assert.match(styles, /\.profile-banner::after\s*\{[\s\S]*?pointer-events:\s*none;/);
  assert.match(styles, /\.profile-banner\s*>\s*img,\s*\.profile-banner\s*>\s*svg\s*\{[\s\S]*?object-fit:\s*cover;[\s\S]*?object-position:\s*center center;/);
  assert.match(styles, /\.profile-banner-actions\s*\{[\s\S]*?z-index:\s*2;/);
  assert.match(styles, /\.profile-banner-actions\s+\.btn\s*\{[\s\S]*?backdrop-filter:\s*blur\(/);
  assert.match(styles, /\.profile-avatar-xl\s*\{[\s\S]*?z-index:\s*2;/);
  assert.match(styles, /\.settings-banner-thumb\s+\.banner-gfx-meta\s*\{\s*display:\s*none;\s*\}/);
});


test("в выборе фона только пять графических вариантов, старый фотофон не выбран вместо них", () => {
  const html = ctx.renderStudioBannerTiles("photo:forest", false);
  assert.deepEqual([...html.matchAll(/data-set-banner-draft="([^"]+)"/g)].map(m=>m[1]),
    Array.from(ctx.BANNER_GFX_PRESETS,p=>p.id));
  assert.doesNotMatch(html, /photo:|banner-forest\.webp|aria-pressed="true"/);
  assert.match(ctx.renderBannerArtwork({nick:"Rider",bannerPreset:"photo:forest"}), /src="\.\/assets\/profile\/banner-forest\.webp"/);
  assert.equal(ctx.renderBannerArtwork({nick:"Rider"}),"");
  assert.doesNotMatch(ctx.renderStudioBannerTiles(undefined,false),/aria-pressed="true"/);
  assert.doesNotMatch(ctx.renderStudioBannerTiles("gfx:monolith", true), /aria-pressed="true"/);
  assert.match(styles, /@media \(max-width: 460px\)\s*\{\s*\.settings-banner-grid\s*\{\s*grid-template-columns: repeat\(3,/);
});
