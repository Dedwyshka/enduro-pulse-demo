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

test("requests Dirt Hub covers without a referrer and keeps the default for other images", () => {
  const image = {};
  const render = vm.runInNewContext([
    ...["getEntityImages", "getImageRequest", "renderImageSource", "renderEntityCarousel", "stepEntitySlide"].map(appFunction),
    "({ renderEntityCarousel, stepEntitySlide });",
  ].join("\n"), {
    URL,
    esc: String,
    CSS: { escape: String },
    state: { newsPhotoIndex: {}, eventPhotoIndex: {} },
    DATA: { news: [{ id: "dirt-hub", images: ["https://www.dirthub.co.uk/cover.jpg?size=full", wp] }] },
    viewRoot: { querySelector: () => ({
      querySelector: selector => selector === ".news-photo" ? image : null,
      querySelectorAll: () => [],
    }) },
  });
  const cover = url => render.renderEntityCarousel("news", { id: "article", image: url }, "news-photo", "", "");
  for (const url of [
    "https://www.dirthub.co.uk/wp-content/uploads/Billy-Bolt-Husqvarna-Factory-Racing-6.jpg",
    "https://www.dirthub.co.uk/wp-content/uploads/90ced189-0c37-406c-be33-b56014d258f6.jpg",
  ]) {
    assert.match(cover(url), /referrerpolicy="no-referrer"/);
    assert.ok(cover(url).includes(`src="${url}?enduro-cover=1"`));
  }
  for (const url of [wp, "./assets/live-news/example.jpg", "https://www.dirthub.co.uk.example/cover.jpg"]) {
    assert.doesNotMatch(cover(url), /referrerpolicy="no-referrer"/);
  }
  render.stepEntitySlide("news", "dirt-hub", 0, 0);
  assert.equal(image.referrerPolicy, "no-referrer");
  assert.equal(image.src, "https://www.dirthub.co.uk/cover.jpg?size=full&enduro-cover=1");
  render.stepEntitySlide("news", "dirt-hub", 0, 1);
  assert.equal(image.referrerPolicy, "");
  assert.equal(image.src, wp);
});
