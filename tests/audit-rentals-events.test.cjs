"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const escHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function createEnv() {
  const storage = new Map();
  const listeners = new Map();
  const viewRoot = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const ctx = vm.createContext({
    EnduroModules: {},
    window: {
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k),
      },
      matchMedia: () => ({ matches: false }),
    },
    document: { querySelector: (sel) => (String(sel).startsWith("meta") ? { content: "./assets/live-rentals.json" } : null) },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    URL,
    Date,
    Intl,
    setTimeout: (fn) => { return 1; },
    clearTimeout: () => {},
  });
  ctx.globalThis = ctx;
  for (const file of [
    "data.js",
    "assets/app/format.js",
    "assets/rental-view.js",
    "assets/app/rentals-feed.js",
    "assets/app/rentals.js",
    "assets/app/dialogs-rental.js",
    "assets/app/calendar.js",
    "assets/app/events.js",
    "assets/admin/store-constants.js",
    "assets/admin/store-persistence.js",
    "assets/admin/store-sync.js",
    "assets/admin/store-crud.js",
    "assets/admin/store-reports.js",
    "assets/admin/store-resolver.js",
    "assets/admin-store.js",
  ]) {
    vm.runInNewContext(read(file), ctx, { filename: file });
  }
  const DATA = ctx.window.ENDURO_DATA;
  const fmt = ctx.EnduroModules.format();
  const state = {
    activeTab: "rentals",
    searchQuery: "",
    rentalsFilter: { district: "all", bikeClass: "all", maxBudget: "all", onlyGear: false, onlyGuide: false, onlyFresh: false },
    rentalsMobileView: "list",
    rentalsFiltersOpen: false,
    selectedRentalId: null,
    focusedRentalId: null,
    eventsFilter: { type: "all", level: "all", region: "all" },
    eventMonth: null,
    eventDay: null,
    expandedEventId: null,
    openEventReviewsIds: [],
    favorites: { rentals: [], events: [] },
    likedReviewKeys: [],
    directoryOpen: false,
    directoryKind: "all",
    directoryQuery: "",
    modal: { type: null, id: null },
  };
  const rentalsFeed = ctx.EnduroModules.rentalsFeed({
    DATA, state, viewRoot, modalBody: { querySelector: () => null }, esc: escHtml,
    formatMoscowTime: fmt.formatMoscowTime, formatPrice: fmt.formatPrice, matchesQuery: fmt.matchesQuery,
    renderLkPanel() {}, getNewsJson: async () => null, renderModalContent() {}, renderActiveView() {},
    updateRentalListRates: () => false,
  });
  const rentalsMod = ctx.EnduroModules.rentals({
    DATA, state, viewRoot, bikeTooltip: { classList: { add() {}, remove() {} }, setAttribute() {}, style: {} },
    getInitials: () => "EP", esc: escHtml, renderEmptyState: () => "", ratingLabel: () => "",
    renderStars: () => "", renderBikePreviewSvg: () => "", uiIcon: () => "", syncYandexLeafletMap() {},
    ...rentalsFeed, renderCardMenuBtn: () => "",
  });
  const dialogsRental = ctx.EnduroModules.dialogsRental({
    DATA, state, esc: escHtml, partialReviews: () => "", renderStars: () => "", renderAuthorInline: (a) => escHtml(a),
    reviewKey: (...p) => p.join(":"), renderReportBtn: () => "", renderStarRatingField: () => "",
    ...rentalsFeed, renderBikePreviewSvg: () => "", getInitials: () => "EP",
    formatPrice: fmt.formatPrice, formatMoscowTime: fmt.formatMoscowTime, epIcon: () => "", renderCardMenuBtn: () => "",
  });
  const calendar = ctx.EnduroModules.calendar({
    DATA, state, viewRoot, globalSearchInput: null, globalSearchDropdown: null,
    renderLkPanel() {}, renderGlobalSearchDropdown() {}, feedUrl: (u) => (typeof u === "string" && /^https?:\/\//.test(u) ? u : ""),
    getNewsJson: async () => null, refreshOpenRide() {}, renderActiveView() {}, club: { evaluate() {} },
  });
  const events = ctx.EnduroModules.events({
    moscowDay: () => "2026-12-31", DATA, state, viewRoot, esc: escHtml, matchesQuery: fmt.matchesQuery,
    partialReviews: () => "", renderStars: () => "", iconHeart: () => "", renderAuthorInline: (a) => escHtml(a),
    reviewKey: (...p) => p.join(":"), renderReportBtn: () => "", renderStarRatingField: () => "",
    uiIcon: () => "", getEntityImages: (ev) => ev.images || [], renderEntityCarousel: () => '<img class="event-cover-photo" src="poster.jpg" alt="p">',
    club: undefined, renderCardMenuBtn: () => "",
  });
  return { ctx, DATA, state, viewRoot, listeners, rentalsFeed, rentalsMod, dialogsRental, calendar, events };
}

test("Прокаты: ни одна база (data.js + live-rentals.json + admin-store) не отдаёт сырой ID вроде adv_tour", () => {
  const { ctx, DATA, state, rentalsFeed, dialogsRental } = createEnv();
  const liveRentals = JSON.parse(read("assets/live-rentals.json"));
  const freshNow = new Date().toISOString();
  liveRentals.items = liveRentals.items.map((item) => ({ ...item, checkedAt: freshNow, status: "ok" }));

  // Применяем админ-стор поверх DATA (именно он раньше перетирал adv_tour)
  ctx.window.EnduroAdminStore.applyToData(DATA, state);

  // Симулируем приход живых тарифов через localStorage + hydrateRentalFeed
  ctx.window.localStorage.setItem("enduro-pulse-rental-tariffs-v1", JSON.stringify(liveRentals));
  rentalsFeed.hydrateRentalFeed();

  for (const r of DATA.rentals) {
    const labels = rentalsFeed.rentalClassLabels(r);
    if (r.fleetStatus !== "community") {
      assert.ok(labels.length > 0, `У базы ${r.id} (${r.name}) должны быть классы`);
    }
    for (const label of labels) {
      assert.doesNotMatch(label, /^[a-z0-9_]+$/i, `Сырой ID "${label}" у базы ${r.id} (${r.name})`);
      assert.doesNotMatch(label, /\badv_tour\b|\bsoft_enduro\b|\bhard_enduro\b|\bpitbike\b/i, `Непереведённый код "${label}" у ${r.id}`);
    }
    const inclusions = rentalsFeed.rentalInclusions(r);
    assert.doesNotMatch(inclusions, /\badv_tour\b/i, `adv_tour в rentalInclusions у ${r.id}`);
    assert.doesNotMatch(inclusions, /Питбайки\s*·\s*Питбайк/i, `Дубль питбайков у ${r.id}`);

    state.modal = { type: "rental", id: r.id };
    const modalHtml = dialogsRental.renderRentalModalHtml();
    assert.doesNotMatch(modalHtml, />adv_tour</i, `Сырой adv_tour в модалке ${r.id}`);
  }

  for (const id of ["r7", "r13", "r15", "r16"]) {
    const r = DATA.rentals.find((x) => x.id === id);
    assert.ok(rentalsFeed.rentalClassLabels(r).includes("Турэндуро"), `У ${id} (${r.name}) должен быть тег «Турэндуро»`);
  }

  // Защита от произвольного сырого snake_case кода, попавшего в classLabels или liveTariffs
  const synthetic = {
    id: "r-test",
    classes: ["adv_tour", "pitbike", "unknown_raw_code"],
    classLabels: ["adv_tour", "Питбайки", "soft_enduro", "custom_snake_id"],
  };
  assert.deepEqual([...rentalsFeed.rentalClassLabels(synthetic)], ["Турэндуро", "Питбайк", "Софт-эндуро"]);
});

test("Прокаты: счётчик в шапке и строка «Тарифы проверены за сутки» строго согласованы (нет 27 vs 26)", () => {
  const { ctx, DATA, state, rentalsFeed } = createEnv();
  const { renderRentalHeader } = ctx.EnduroRentalView({ esc: escHtml, uiIcon: () => "", getInitials: () => "EP" });
  ctx.window.EnduroAdminStore.applyToData(DATA, state);
  const liveRentals = JSON.parse(read("assets/live-rentals.json"));
  const freshNow = new Date().toISOString();
  liveRentals.items = liveRentals.items.map((item) => ({ ...item, checkedAt: freshNow, status: "ok" }));
  ctx.window.localStorage.setItem("enduro-pulse-rental-tariffs-v1", JSON.stringify(liveRentals));
  rentalsFeed.hydrateRentalFeed();

  const filtered = rentalsFeed.getFilteredRentals();
  const caption = rentalsFeed.rentalFeedCaption();
  const headerHtml = renderRentalHeader(filtered.length, caption);

  assert.equal(filtered.length, DATA.rentals.length);
  const totalMatch = headerHtml.match(/class="rentals-total"[^>]*>\s*(\d+)\s+баз/);
  const capMatch = caption.match(/Тарифы проверены за сутки:\s*(\d+)\s+из\s+(\d+)\s+прокатных баз(?:\s*\(\+(\d+)\s+сообщество без проката\))?/);
  assert.ok(totalMatch, "В шапке должен быть счётчик баз");
  assert.ok(capMatch, `В подписи должен быть согласованный счётчик проверенных баз: ${caption}`);
  const rentalBases = DATA.rentals.filter((r) => r.fleetStatus !== "community").length;
  const communityCount = DATA.rentals.length - rentalBases;
  assert.equal(Number(totalMatch[1]), DATA.rentals.length);
  assert.equal(Number(capMatch[2]), rentalBases, "Знаменатель прокатных баз должен совпадать с числом прокатных баз");
  assert.equal(Number(capMatch[3] || 0), communityCount, "Количество сообществ без проката должно объяснять разницу с шапкой");
  assert.equal(Number(capMatch[2]) + Number(capMatch[3] || 0), Number(totalMatch[1]), "Сумма прокатных баз и сообществ должна сходиться с шапкой");
  assert.equal(Number(capMatch[1]), 22, "Ожидается 22 свежих тарифа из live-rentals.json");
});

test("События: нет сырых ISO-дат YYYY-MM-DD в тайминге и видимом тексте, склеенные предложения нормализованы", () => {
  const { ctx, DATA, state, calendar, events } = createEnv();
  const liveRaces = JSON.parse(read("assets/live-races.json"));
  ctx.window.localStorage.setItem("enduro-pulse-live-races-v2", JSON.stringify(liveRaces));
  calendar.hydrateCachedRacesAndLocals();

  // Добавляем событие со склеенными предложениями, URL, временем, т.д. и датой 2027-01-04
  DATA.events.push({
    id: "audit-iso-test",
    startDate: "2027-01-04",
    endDate: "2027-01-04",
    city: "Кабардино-Балкарская Республика",
    location: "Кабардино-Балкарская Республика, Нальчик",
    title: "Новогодний тест-заезд",
    type: "Прохват РФ",
    level: "light",
    levels: ["light"],
    levelLabel: "Лайт",
    sourceName: "Enduro Club",
    url: "https://enduro-club.ru/9999",
    details: {
      description: "Старт в 10.00 на трассе 3.5 км (и т.д.).Второй абзац!ТРЕТИЙ АБЗАЦ. Формат:Хобби. Подробности на https://enduro-club.ru/9999 и t.me/EnduroChat, А.С. Пушкин.",
      route: "Эндуро · 2027-01-04",
      requirements: "Классы: Лайт",
      schedule: "2027-01-04 · Регистрация открыта",
      cost: "3 000 ₽",
      meetingPoint: "44.827973,37.512265",
    },
    reviews: [],
  });

  state.eventMonth = "2027-01";
  state.eventDay = "2027-01-04";
  state.expandedEventId = "audit-iso-test";
  const html = events.renderEventsView();

  // Проверяем отсутствие сырой ISO-даты в видимом тексте (вне HTML-атрибутов)
  const visibleText = html.replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(visibleText, /\b20\d{2}-\d{2}-\d{2}\b/, "Сырая ISO-дата не должна выводиться пользователю");
  assert.match(visibleText, /4 января 2027/);

  // Проверяем нормализацию пунктуации и сохранность URL/чисел/сокращений
  assert.match(visibleText, /\(и т\.д\.\)\. Второй абзац! ТРЕТИЙ АБЗАЦ/);
  assert.match(visibleText, /Формат: Хобби/);
  assert.match(visibleText, /10\.00/);
  assert.match(visibleText, /3\.5 км/);
  assert.match(visibleText, /https:\/\/enduro-club\.ru\/9999/);
  assert.match(visibleText, /t\.me\/EnduroChat/);
  assert.match(visibleText, /А\.С\. Пушкин/);
  assert.match(visibleText, /44\.827973,37\.512265/);

  // Проверяем, что длинное имя локации в ячейке календаря сокращено, а полный title сохранён
  assert.match(html, /title="Новогодний тест-заезд — Кабардино-Балкарская Республика, Нальчик">КБР<\/span>/);

  // Прогоняем ВСЕ реальные события из live-races.json — нигде нет сырого YYYY-MM-DD в details.schedule
  for (const ev of DATA.events) {
    if (ev.id === "audit-iso-test" || !ev.details?.schedule) continue;
    assert.doesNotMatch(ev.details.schedule, /\b20\d{2}-\d{2}-\d{2}\b/, `Сырая ISO-дата в schedule у ${ev.id}: ${ev.details.schedule}`);
    if (ev.details.description) {
      assert.doesNotMatch(ev.details.description, /[а-яё][.!?][А-ЯЁ]/, `Склеенное предложение в description у ${ev.id}: ${ev.details.description}`);
    }
  }
});

test("События: клик и раскрытие «Группы, каналы и чаты» плавно скроллит, подсвечивает и переводит фокус", () => {
  const { state, viewRoot, listeners } = createEnv();
  const classes = new Set();
  const calls = [];
  const summaryEl = { focus: (opts) => calls.push(["focus-summary", opts]) };
  const searchEl = { focus: (opts) => calls.push(["focus-search", opts]) };
  const panel = {
    open: false,
    matches: (sel) => sel === ".race-channels",
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
    },
    scrollIntoView: (opts) => calls.push(["scroll", opts]),
    querySelector: (sel) => (sel === "#directorySearch" ? searchEl : sel === "summary" ? summaryEl : null),
  };
  viewRoot.querySelector = (sel) => (sel === ".race-channels" ? panel : null);

  // 1) Сценарий клика по кнопке [data-open-event-directory]
  for (const fn of listeners.get("click") || []) {
    fn({ target: { closest: (sel) => (sel === "[data-open-event-directory]" ? {} : null) } });
  }
  assert.equal(panel.open, true);
  assert.equal(state.directoryOpen, true);
  assert.ok(classes.has("is-highlighted"));
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ["scroll", { behavior: "smooth", block: "start" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), ["focus-search", { preventScroll: true }]);

  // 2) Сценарий раскрытия <details class="race-channels"> через summary (событие toggle)
  calls.length = 0;
  classes.clear();
  panel.open = true;
  for (const fn of listeners.get("toggle") || []) {
    fn({ target: panel });
  }
  assert.equal(state.directoryOpen, true);
  assert.ok(classes.has("is-highlighted"));
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ["scroll", { behavior: "smooth", block: "start" }]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), ["focus-summary", { preventScroll: true }]);
});

test("Стили событий: у постера нет чёрного letterbox-фона и задана подсветка .race-channels.is-highlighted", () => {
  const css = read("assets/styles/15a-events-club-variants.css");
  assert.match(css, /\.race-agenda\s+\.event-cover\.has-photo\s*\{[\s\S]*?radial-gradient/);
  assert.match(css, /\.race-agenda\s+\.event-cover-photo\s*\{[\s\S]*?width:\s*auto;[\s\S]*?max-width:\s*100%;/);
  assert.match(css, /\.race-channels\.is-highlighted\s*\{[\s\S]*?border-color:\s*var\(--accent\)/);
});

test("События: .race-channels вынесен в .race-layout под календарь, а .race-sources выровнен с симметричными отступами", () => {
  const { events } = createEnv();
  const html = events.renderEventsView();

  // 1) .race-channels должен быть прямым потомком .race-layout ПОСЛЕ </aside>, а НЕ внутри <aside class="race-side">
  const asideMatch = html.match(/<aside class="race-side">([\s\S]*?)<\/aside>/);
  assert.ok(asideMatch, "В разметке должен быть <aside class=\"race-side\">");
  assert.doesNotMatch(asideMatch[1], /class="race-channels"/, ".race-channels не должен находиться внутри .race-side");
  assert.match(html, /<\/aside>\s*<details class="race-channels"/, ".race-channels должен идти непосредственно в .race-layout после </aside>");

  // 2) В .race-sources ссылки обёрнуты в .race-sources-list
  assert.match(html, /<nav class="race-sources"[^>]*><strong>Источники событий<\/strong><div class="race-sources-list">/);

  // 3) CSS: 2-колоночный grid с .race-month и .race-channels в колонке 1, .race-side в колонке 2 (span 2) и сетка .channel-list
  const css15a = read("assets/styles/15a-events-club-variants.css");
  const css15b = read("assets/styles/15b-tariffs-crop-overrides.css");
  assert.match(css15a, /\.race-layout\s*\{[^}]*grid-template-rows:\s*auto\s+1fr;/);
  assert.match(css15a, /\.race-month\s*\{[^}]*grid-column:\s*1;\s*grid-row:\s*1;/);
  assert.match(css15a, /\.race-side\s*\{[^}]*grid-column:\s*2;\s*grid-row:\s*1\s*\/\s*span\s+2;/);
  assert.match(css15a, /\.race-channels\s*\{[^}]*grid-column:\s*1;\s*grid-row:\s*2;\s*margin-top:\s*0;/);
  assert.match(css15a, /\.race-channels\s+\.channel-list\s*\{[^}]*display:\s*grid;[^}]*repeat\(auto-fill,\s*minmax\(260px,\s*1fr\)\)/);
  assert.match(css15a, /\.race-sources\s*\{[^}]*padding:\s*14px\s+20px\s+18px;[^}]*border-top:\s*1px\s+solid\s+var\(--border-subtle\);/);
  assert.doesNotMatch(css15b, /\.race-sources\s*\{/, "Старое правило .race-sources с padding: 14px 0 должно быть удалено из 15b");
});
