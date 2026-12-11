const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const app = readFileSync(path.join(__dirname, "..", "app.js"), "utf8").replace(/\r\n/g, "\n");

function appFunction(name) {
  const match = app.match(new RegExp("^  function " + name + "\\([^\\n]*\\n[\\s\\S]*?^  }$", "m"));
  assert.ok(match, "Missing " + name + " in app.js");
  return match[0];
}

const resizeSuffix = app.match(/^  const WP_RESIZE_SUFFIX_RE = .+;$/m);
assert.ok(resizeSuffix, "Missing WordPress resize suffix in app.js");
const pickCover = vm.runInNewContext([
  resizeSuffix[0],
  appFunction("feedUrl"),
  appFunction("pickHdPublisherCover"),
  "pickHdPublisherCover;",
].join("\n"), { URL });

const wp = "https://images.example/wp.jpg";
const yoast = "https://images.example/yoast.jpg";
const jetpack = "https://images.example/jetpack.jpg";
const featured = (dims, url = wp) => ({
  _embedded: { "wp:featuredmedia": [{ source_url: url, media_details: dims }] },
});
const og = (width = 1200, height = 800) => ({
  yoast_head_json: { og_image: [{ url: yoast, width, height }] },
});

test("uses the HD Yoast image rather than a 400 × 300 featured image", () => {
  assert.equal(pickCover({ ...featured({ width: 400, height: 300 }), ...og() }), yoast);
});

test("rejects known dimensions that fail width, height or aspect ratio", () => {
  for (const [width, height] of [[639, 360], [640, 359], [640, 900]]) {
    assert.equal(pickCover(featured({ width, height })), "");
    assert.equal(pickCover(og(width, height)), "");
  }
});

test("retains the featured image priority when its dimensions qualify", () => {
  assert.equal(pickCover({ ...featured({ width: "640", height: "360" }), ...og() }), wp);
});

test("keeps the existing fallback for missing dimensions and HTTPS filtering", () => {
  assert.equal(pickCover(featured(undefined)), wp);
  assert.equal(pickCover({ ...featured(undefined, "http://images.example/wp.jpg"), ...og() }), yoast);
  assert.equal(pickCover({ ...featured({ width: 400, height: 300 }), jetpack_featured_media_url: jetpack }), jetpack);
});

test("keeps WordPress filename normalization for an eligible image", () => {
  assert.equal(pickCover(featured({ width: 1200, height: 800 }, "https://images.example/wp-1200x800.jpg")), wp);
});
