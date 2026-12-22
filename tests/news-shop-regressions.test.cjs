const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.join(__dirname, "../app.js"), "utf8").replace(/\r\n/g, "\n");

function section(start, end) {
  const i = app.indexOf(start), j = app.indexOf(end, i + 1);
  assert.ok(i >= 0 && j > i, start);
  return app.slice(i, j);
}

test("После F5 статьи, пришедшие во время загрузки счётчиков, получают лайки без смены вкладки", async () => {
  const state = {activeTab:"news",session: {nick: "Test"}}, DATA = {news: [{id:"initial"}]};
  const ctx = vm.createContext({
    state, DATA, document:{hidden:false}, viewRoot: {querySelector:()=>null, querySelectorAll:()=>[]},
    riderRequest: async (_, {articles}) => ({stats: articles.map(article => ({
      article, likes: article === "live" ? 1 : 0, liked: article === "live"
    }))})
  });
  vm.runInContext(section("  let newsMetricsFlight", "  async function toggleNewsLike"), ctx);
  ctx.queueNewsMetrics();
  DATA.news.unshift({id:"live"});
  ctx.queueNewsMetrics();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.newsCounters.get("live")?.likes, 1);
  assert.ok(state.newsVerifiedLikes.has("live"));
});

function shop(result = {id:"review1"}) {
  const state = {shopReviewDrafts:new Map(), likedReviewKeys:[]};
  const product = {id:"boots", reviews:[]};
  const form = {id:"shopReviewForm", dataset:{productId:product.id}};
  const fields = {shopReviewText:{id:"shopReviewText",value:"",form},shopReviewRating:{id:"shopReviewRating",value:"5",form}};
  let input;
  const ctx = vm.createContext({
    state, DATA:{products:[product]}, activeProduct:product, esc:String,
    document:{getElementById:id=>fields[id]}, viewRoot:{addEventListener:(_,fn)=>{input=fn}},
    requireAuth:()=>true, getCurrentUser:()=>({nick:"Test"}), renderActiveView(){}, showToast(){},
    publishEntry:async (_,kind,target)=>{assert.equal(kind,"products");assert.equal(target,"boots");return result},
    renderReportBtn(){},reviewKey(){},renderAuthorInline(){},renderStars(){},iconHeart(){}
  });
  vm.runInContext(section("  function partialReviews", "  function renderStars") +
    section("  function renderStarRatingField", "  function closeAllCustomSelects") +
    section('  viewRoot.addEventListener("input",e=>{','  viewRoot.addEventListener("click", async (e) => {') +
    'async function submit(e){'+section('    if (e.target.id === "shopReviewForm")', '    if (e.target.classList.contains("event-review-form"))')+'}\n' +
    'function render(activeVariant){return `'+section('<h3>Отзывы покупателей (','</form>')+'`}', ctx);
  return {state, product, render:ctx.render, submit:()=>ctx.submit({target:form,preventDefault(){}}),
    edit(text,rating){
      fields.shopReviewText.value=text;
      fields.shopReviewRating.value=String(rating);
      input({target:{...fields.shopReviewText,matches:()=>false}});
    }};
}

test("Черновик и звёзды следуют за товаром при смене размера и очищаются после отправки", async () => {
  const ui=shop();
  ui.render({label:"43"});
  ui.edit("Мой черновик",3);
  assert.match(ui.render({label:"42"}), /id="shopReviewText"[^>]*value="Мой черновик"/);
  assert.match(ui.render({label:"43"}), /id="shopReviewRating" value="3"/);
  await ui.submit();
  assert.equal(ui.state.shopReviewDrafts.size,0);
  assert.match(ui.render({label:"42"}), /id="shopReviewRating" value="5"/);
});

test("Опубликованный отзыв и оценка общие для всех размеров товара", async () => {
  const ui=shop();
  ui.edit("Подходят",4);
  await ui.submit();
  assert.equal(ui.product.rating,4);
  assert.equal(ui.product.reviewsCount,1);
  for(const label of ["42","43"]){
    const html=ui.render({label});
    assert.match(html,/Отзывы покупателей \(1\)/);
    assert.match(html,/Подходят/);
  }
});

test("Ошибка отправки сохраняет черновик товара", async () => {
  const ui = shop(false);
  ui.edit("Попробую ещё раз", 2);
  await ui.submit();
  const html = ui.render({label:"42"});
  assert.match(html, /id="shopReviewText"[^>]*value="Попробую ещё раз"/);
  assert.match(html, /id="shopReviewRating" value="2"/);
  assert.equal(ui.product.reviews.length, 0);
});

test("Поздний ответ об отправке не стирает новый текст", async () => {
  const ui = shop();
  ui.edit("Первый", 4);
  const pending = ui.submit();
  ui.edit("Новый", 3);
  await pending;
  assert.equal(ui.product.reviews[0].text, "Первый");
  assert.match(ui.render({label:"43"}), /id="shopReviewText"[^>]*value="Новый"/);
});

test("Карточка объясняет неполный список отзывов только при наличии архива", () => {
  const ui=shop();
  assert.doesNotMatch(ui.render({}), /Загружено отзывов/);
  ui.product.reviewsCount=3;
  assert.match(ui.render({}), /Загружено отзывов: 0 из 3/);
});
