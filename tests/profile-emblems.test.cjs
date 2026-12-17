const assert = require("node:assert/strict");
const { existsSync, readFileSync, statSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const rootDir = path.join(__dirname, "..");
// The published repository is self-contained. Run the same contract against another checkout on request.
const protoDir = process.env.ENDURO_COMPARE_PROTOTYPE;

const app = readFileSync(path.join(rootDir, "app.js"), "utf8").replace(/\r\n/g, "\n");
const protoApp = protoDir && readFileSync(path.join(protoDir, "app.js"), "utf8").replace(/\r\n/g, "\n");
const styles = readFileSync(path.join(rootDir, "styles.css"), "utf8").replace(/\r\n/g, "\n");
const protoStyles = protoDir && readFileSync(path.join(protoDir, "styles.css"), "utf8").replace(/\r\n/g, "\n");

function extractFunction(src, name) {
  const match = src.match(new RegExp("^  function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
  assert.ok(match, "Missing function " + name);
  return match[0];
}

function extractConstArray(src, name) {
  const match = src.match(new RegExp("^  const " + name + " = \\[[\\s\\S]*?^  \\];$", "m"));
  assert.ok(match, "Missing const block " + name);
  return match[0];
}

function buildContext(src) {
  return vm.runInNewContext(
    [
      extractFunction(src, "esc"),
      extractConstArray(src, "AVATAR_PLATE_PRESETS"),
      extractConstArray(src, "AVATAR_PHOTO_PRESETS"),
      extractConstArray(src, "AVATAR_EMBLEM_PACKS"),
      extractConstArray(src, "AVATAR_EMBLEM_PRESETS"),
      extractConstArray(src, "AVATAR_PRESETS"),
      extractFunction(src, "normalizeAvatarPreset"),
      extractFunction(src, "getAvatarCategory"),
      extractFunction(src, "renderRacePlateSvg"),
      extractFunction(src, "renderAvatarEmblem"),
      extractFunction(src, "renderAvatarPresetVisual"),
      extractFunction(src, "renderStudioAvatarTile"),
      extractFunction(src, "renderStudioAvatarTiles"),
      "({ AVATAR_PLATE_PRESETS, AVATAR_PHOTO_PRESETS, AVATAR_EMBLEM_PACKS, AVATAR_EMBLEM_PRESETS, AVATAR_PRESETS, normalizeAvatarPreset, getAvatarCategory, renderAvatarEmblem, renderAvatarPresetVisual, renderStudioAvatarTiles });"
    ].join("\n"),
    {}
  );
}

const ctx = buildContext(app);
const protoCtx = protoDir && buildContext(protoApp);

const EXPECTED_EMBLEMS = [
  // Pack 1 — Вектор Pro
  { id: "emblem:visor", label: "Шлем Pro", pack: "vector", src: "./assets/profile/emblem-visor.webp" },
  { id: "emblem:sprocket", label: "Звезда", pack: "vector", src: "./assets/profile/emblem-sprocket.webp" },
  { id: "emblem:piston", label: "2T Поршень", pack: "vector", src: "./assets/profile/emblem-piston.webp" },
  { id: "emblem:shield", label: "Щит EP", pack: "vector", src: "./assets/profile/emblem-shield.webp" },
  { id: "emblem:checkered", label: "Финиш", pack: "vector", src: "./assets/profile/emblem-checkered.webp" },
  // Pack 2 — CNC Титан
  { id: "emblem:cnc-visor", label: "Шлем CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-visor.webp" },
  { id: "emblem:cnc-sprocket", label: "Звезда CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-sprocket.webp" },
  { id: "emblem:cnc-piston", label: "Поршень CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-piston.webp" },
  { id: "emblem:cnc-shield", label: "Щит CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-shield.webp" },
  { id: "emblem:cnc-checkered", label: "Финиш CNC", pack: "cnc", src: "./assets/profile/emblem-cnc-checkered.webp" },
  // Pack 3 — Патчи Клуба
  { id: "emblem:patch-visor", label: "Шлем Патч", pack: "patch", src: "./assets/profile/emblem-patch-visor.webp" },
  { id: "emblem:patch-sprocket", label: "Звезда Патч", pack: "patch", src: "./assets/profile/emblem-patch-sprocket.webp" },
  { id: "emblem:patch-piston", label: "Поршень Патч", pack: "patch", src: "./assets/profile/emblem-patch-piston.webp" },
  { id: "emblem:patch-shield", label: "Щит Патч", pack: "patch", src: "./assets/profile/emblem-patch-shield.webp" },
  { id: "emblem:patch-checkered", label: "Финиш Патч", pack: "patch", src: "./assets/profile/emblem-patch-checkered.webp" }
];

test("all 15 motorsport chevron presets match contract", () => {
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.equal(ctx.AVATAR_EMBLEM_PRESETS.length, 15);
  assert.deepEqual(
    plain(ctx.AVATAR_EMBLEM_PRESETS.map(({ id, label, pack, src }) => ({ id, label, pack, src }))),
    EXPECTED_EMBLEMS
  );
  if (protoDir) assert.deepEqual(
    plain(protoCtx.AVATAR_EMBLEM_PRESETS.map(({ id, label, pack, src }) => ({ id, label, pack, src }))),
    EXPECTED_EMBLEMS
  );

  assert.deepEqual(
    plain(ctx.AVATAR_EMBLEM_PACKS.map(({ id, label }) => ({ id, label }))),
    [
      { id: "vector", label: "Вектор Pro" },
      { id: "cnc", label: "CNC Титан" },
      { id: "patch", label: "Патчи Клуба" }
    ]
  );
  if (protoDir) assert.deepEqual(
    plain(protoCtx.AVATAR_EMBLEM_PACKS.map(({ id, label }) => ({ id, label }))),
    plain(ctx.AVATAR_EMBLEM_PACKS.map(({ id, label }) => ({ id, label })))
  );
});

test("all 15 emblem .webp asset files exist on disk in the repository", () => {
  for (const emblem of EXPECTED_EMBLEMS) {
    const relPath = emblem.src.replace(/^\.\//, "");
    const pubPath = path.join(rootDir, relPath);
    const prtPath = protoDir && path.join(protoDir, relPath);

    assert.ok(existsSync(pubPath), `Missing publish asset: ${relPath}`);
    if (protoDir) assert.ok(existsSync(prtPath), `Missing prototype asset: ${relPath}`);

    const pubSize = statSync(pubPath).size;
    const prtSize = protoDir && statSync(prtPath).size;
    assert.ok(pubSize > 100, `Publish asset too small (${pubSize}B): ${relPath}`);
    if (protoDir) assert.equal(pubSize, prtSize, `Asset size mismatch between publish and prototype: ${relPath}`);
  }
});

test("normalizeAvatarPreset supports all legacy avatar IDs and all 15 emblem IDs", () => {
  const legacyMap = {
    helmet: "emblem:visor",
    wheel: "emblem:sprocket",
    mountain: "emblem:shield",
    flag: "emblem:checkered",
    spark: "emblem:piston"
  };

  for (const [oldId, expected] of Object.entries(legacyMap)) {
    assert.equal(ctx.normalizeAvatarPreset(oldId), expected, `legacy ${oldId}`);
    if (protoDir) assert.equal(protoCtx.normalizeAvatarPreset(oldId), expected, `prototype legacy ${oldId}`);
    assert.equal(ctx.getAvatarCategory(oldId), "emblem");
  }

  for (const emblem of EXPECTED_EMBLEMS) {
    assert.equal(ctx.normalizeAvatarPreset(emblem.id), emblem.id);
    if (protoDir) assert.equal(protoCtx.normalizeAvatarPreset(emblem.id), emblem.id);
    assert.equal(ctx.getAvatarCategory(emblem.id), "emblem");
  }

  assert.equal(ctx.normalizeAvatarPreset("unknown:id"), "emblem:visor");
  assert.equal(ctx.normalizeAvatarPreset(""), "emblem:visor");
  assert.equal(ctx.normalizeAvatarPreset(null), "emblem:visor");
});

test("renderAvatarPresetVisual renders crisp webp img markup inside emblem surface (no polygonal SVG)", () => {
  assert.doesNotMatch(app, /function renderEmblemSvg\(/, "Old renderEmblemSvg should be removed from publish app.js");
  if (protoDir) assert.doesNotMatch(protoApp, /function renderEmblemSvg\(/, "Old renderEmblemSvg should be removed from prototype app.js");

  for (const emblem of EXPECTED_EMBLEMS) {
    const html = ctx.renderAvatarPresetVisual(emblem.id, "77", "EP");
    assert.doesNotMatch(html, /<svg\b/i, `${emblem.id} must not render polygonal SVG`);
    assert.match(html, /class="avatar-emblem-surface"/, `${emblem.id} surface wrapper`);
    assert.match(html, new RegExp(`data-emblem-pack="${emblem.pack}"`), `${emblem.id} pack attribute`);
    assert.match(html, /<img class="avatar-emblem-img"/, `${emblem.id} img class`);
    assert.ok(html.includes(`src="${emblem.src}"`), `${emblem.id} webp src`);
    assert.ok(html.includes(`alt="${emblem.label}"`), `${emblem.id} alt text`);
    assert.ok(html.includes('loading="lazy"'), `${emblem.id} lazy loading`);
    assert.ok(html.includes('decoding="async"'), `${emblem.id} async decoding`);
  }

  // Plates and photos continue rendering properly
  assert.match(ctx.renderAvatarPresetVisual("plate:ktm", "42", "EP"), /^<svg viewBox="0 0 64 64"/);
  assert.match(ctx.renderAvatarPresetVisual("photo:trail", "42", "EP"), /src="\.\/assets\/profile\/avatar-trail\.webp"/);
});

test("renderStudioAvatarTiles organizes the chevron picker into 3 visual packs of 5 tiles", () => {
  const html = ctx.renderStudioAvatarTiles("emblem:cnc-piston", false, "77", "EP");
  const packHeaders = [...html.matchAll(/class="settings-emblem-pack-title">([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(packHeaders, ["Вектор Pro", "CNC Титан", "Патчи Клуба"]);

  const tiles = [...html.matchAll(/data-set-avatar-preset="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tiles, EXPECTED_EMBLEMS.map((e) => e.id));

  const activeTiles = [...html.matchAll(/class="settings-avatar-tile is-active"[^>]*data-set-avatar-preset="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(activeTiles, ["emblem:cnc-piston"]);

  // Custom avatar URL disables preset active marker
  const customHtml = ctx.renderStudioAvatarTiles("emblem:cnc-piston", true, "77", "EP");
  assert.doesNotMatch(customHtml, /class="settings-avatar-tile is-active"/);
});

test("styles.css defines dark emblem badge surface, contain framing, and 3-pack responsive picker layout", () => {
  for (const [name, css] of [
    ["publish", styles],
    ...(protoDir ? [["prototype", protoStyles]] : [])
  ]) {
    assert.match(css, /\.forum-avatar img/, `${name}: .forum-avatar img rule`);
    assert.match(css, /\.avatar-emblem-surface\s*\{[\s\S]*?#111418/, `${name}: #111418 emblem surface`);
    assert.match(css, /\.avatar-emblem-surface\s+\.avatar-emblem-img\s*\{[\s\S]*?object-fit:\s*contain;/, `${name}: contain framing`);
    assert.match(css, /\.settings-avatar-grid\.is-grouped\s*\{[\s\S]*?flex-direction:\s*column;/, `${name}: grouped picker`);
    assert.match(css, /\.settings-emblem-pack-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\);/, `${name}: 5-col desktop pack grid`);
    assert.match(css, /@media\s*\(max-width:\s*640px\)[\s\S]*?\.settings-emblem-pack-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/, `${name}: 3-col mobile pack grid`);
  }
});


test("Пикер аватара и регистрация предлагают только шевроны, прежнее фото остаётся валидным", () => {
  assert.ok(ctx.AVATAR_PRESETS.length);
  assert.ok(ctx.AVATAR_PRESETS.every(p => p.id.startsWith("emblem:")));
  assert.equal(ctx.normalizeAvatarPreset(undefined),"emblem:visor");
  assert.equal(ctx.normalizeAvatarPreset("photo:trail"),"photo:trail");
  assert.equal(ctx.normalizeAvatarPreset("plate:ktm"),"plate:ktm");
  const legacyHtml = ctx.renderStudioAvatarTiles("photo:trail",false,"77","EP");
  assert.equal([...legacyHtml.matchAll(/data-set-avatar-preset="emblem:/g)].length,15);
  assert.doesNotMatch(legacyHtml,/photo:|avatar-trail\.webp|aria-pressed="true"/);
  assert.doesNotMatch(app,/data-studio-(avatar|banner)-tab/);
  assert.match(app,/id="regAvatarFile" type="file"/);
});
