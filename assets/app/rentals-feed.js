"use strict";
globalThis.EnduroModules.rentalsFeed = function createRentalsFeed({
    DATA, state, viewRoot, modalBody, esc, formatMoscowTime, formatPrice, matchesQuery,
    renderLkPanel, getNewsJson, renderModalContent, renderActiveView, updateRentalListRates
  }) {
  function detectRentalLinkType(url, explicitType) {
    if (explicitType === "website" || explicitType === "vk" || explicitType === "telegram") {
      return explicitType;
    }
    const lower = String(url || "").toLowerCase();
    if (/(?:^|\/\/)(?:www\.|m\.)?vk\.com\b/.test(lower)) return "vk";
    if (/(?:^|\/\/)(?:t\.me|telegram\.me|telegram\.dog)\b/.test(lower)) return "telegram";
    return "website";
  }

  function defaultRentalLinkLabel(type) {
    if (type === "vk") return "VK";
    if (type === "telegram") return "Telegram";
    return "Сайт";
  }

  function getRentalLinks(rental) {
    if (!rental) return [];
    const result = [];
    const seen = new Set();

    const addLink = (url, label, explicitType) => {
      const raw = String(url || "").trim();
      if (!/^https?:\/\//i.test(raw)) return;
      const norm = raw.toLowerCase().replace(/\/+$/, "");
      if (seen.has(norm)) return;
      seen.add(norm);
      const type = detectRentalLinkType(raw, explicitType);
      const shortLabel = defaultRentalLinkLabel(type);
      const finalLabel = String(label || "").trim() || shortLabel;
      result.push({ label: finalLabel, shortLabel, url: raw, type });
    };

    if (rental.liveTariffs) addLink(rental.liveTariffs.sourceUrl, "Прайс клуба", "website");
    if (Array.isArray(rental.sources)) {
      rental.sources.forEach((s) => {
        if (s && s.url) addLink(s.url, s.label, s.type);
      });
    }
    if (rental.website) addLink(rental.website, "Сайт", "website");
    if (rental.url) addLink(rental.url, "Сайт", "website");
    if (rental.vk) addLink(rental.vk, "VK", "vk");
    if (rental.telegram) addLink(rental.telegram, "Telegram", "telegram");

    if (Array.isArray(rental.socials)) {
      rental.socials.forEach((s) => {
        if (s && s.url) addLink(s.url, s.label, s.type);
      });
    } else if (rental.socials && typeof rental.socials === "object") {
      if (rental.socials.website) addLink(rental.socials.website, "Сайт", "website");
      if (rental.socials.vk) addLink(rental.socials.vk, "VK", "vk");
      if (rental.socials.telegram) addLink(rental.socials.telegram, "Telegram", "telegram");
    }

    return result;
  }

  // Match exact branches, not just hosts: Istra and Domodedovo have separate price lists.
  const rentalRateSources = new Map([
    ["r1", "https://endurotrailhouse.ru/"],
    ["r2", "https://pitbike24.ru/prokat-pitbaykov-enduro-istra"],
    ["r4", "https://pitbike24.ru/prokat-pitbaykov-domodedovo"],
    ["r5", "https://pushkino.krossmoto.ru/"],
    ["r12", "https://zvenigorod.krossmoto.ru/"],
    ["r6", "https://aktivmoto.ru/"],
    ["r8", "https://epicmoto.ru/"],
    ["r11", "https://xn----7sbnsvhdl0an6g.xn--p1ai/"],
    ["r13", "https://prokatenduro.ru/"],
    ["r19", "https://endurent.ru/"],
    ["r7", "https://crossmania.club/"],
    ["r20", "https://foxdrive.ru/"],
    ["r3", "https://pitbikegarage.ru/drive/moto-tury/591-moto-tur.html"],
    ["r9", "https://motoacademy.ru/arenda-i-prokat-motociklov/"],
    ["r14", "https://motorbikeland.ru/"],
    ["r15", "https://motoproject18.ru/arenda.html"],
    ["r16", "https://www.adventurerent.ru/payment/"],
    ["r17", "https://xn--80ahskgaggcxd1j.xn--80adxhks/"],
    ["r18", "https://enduro.club/enduro"],
    ["r23", "https://erinorodeo.ru/motoprokat"],
    ["r21", "https://prokatenduromsk.ru/"],
    ["r22", "https://prokatpit.ru/"]
  ]);
  const publishedRentalsFeed = document.querySelector('meta[name="enduro-rentals-feed"]')?.content;
  const rentalRatesKey = "enduro-pulse-rental-tariffs-v1";
  let rentalFeedBusy = false;
  let lastRequested = 0;
  let fleetChanged = false;
  const modelMin = new Map([["r2",7],["r4",3],["r5",2],["r6",2],["r13",5],["r17",5],["r19",10],["r20",9]]);

  function applyFleet(rental, row, now) {
    const names = row.models;
    if (!modelMin.has(rental.id) || !currentRentalRate(row, now) || !Array.isArray(names) ||
        names.length < modelMin.get(rental.id) || names.length > 40 ||
        !names.every(n => typeof n === "string" && /^[\p{L}\d][\p{L}\d³ .()/-]{1,74}$/u.test(n)) ||
        new Set(names.map(n => n.toLowerCase())).size !== names.length) return;
    const existing = new Map((rental.bikes || []).map(b => [b.name.toLowerCase(), b]));
    const bikes = names.map(name => existing.get(name.toLowerCase()) || {name, spec:{cls:"Мотоцикл"}});
    for (const bike of existing.values()) {
      if (bike.separatePage && !bikes.some(b => b.name.toLowerCase() === bike.name.toLowerCase())) bikes.push(bike);
    }
    const fleet = bikes.map(b => b.name);
    if (JSON.stringify(rental.fleet) !== JSON.stringify(fleet)) fleetChanged = true;
    rental.fleet = fleet;
    rental.bikes = bikes;
    rental.fleetNote = (rental.id === "r13" ? "Эндуро сверены на " : "Список клуба на ") + formatMoscowTime(new Date(row.checkedAt)) + " МСК. Наличие уточни при записи.";
  }
  let rentalFeedSignature = "";

  function currentRentalRate(row, now = Date.now()) {
    const age = now - Date.parse(row?.checkedAt);
    return row?.status === "ok" && age >= 0 && age <= 86400000;
  }

  function applyRentalFeed(payload, now = Date.now()) {
    const items = payload?.schemaVersion === 1 && Array.isArray(payload.items) ? payload.items : [];
    if (new Set(items.map(item => item?.id)).size !== items.length) return false;
    const amount = n => Number.isSafeInteger(n) && n > 0;
    const valid = t => t && typeof t.label === "string" && t.label.trim() && amount(t.durationMinutes)
      && (t.weekendOnly === true ? t.weekdayPrice === null : amount(t.weekdayPrice)) && amount(t.weekendPrice)
      && (t.deposit == null || amount(t.deposit))
      && (t.instructorHourlyPrice == null || amount(t.instructorHourlyPrice));
    for (const r of DATA.rentals) {
      if (!rentalRateSources.has(r.id)) continue;
      const row = items.find(item => item?.id === r.id);
      const old = r.liveTariffs;
      const timestamp = Date.parse(row?.checkedAt);
      if (row && old && row.sourceUrl === rentalRateSources.get(r.id) && timestamp < Date.parse(old.checkedAt)) continue;
      if (row && row.sourceUrl === rentalRateSources.get(r.id) && ["ok", "stale"].includes(row.status)
          && timestamp <= now && (!old || timestamp >= Date.parse(old.checkedAt))
          && Array.isArray(row.tariffs) && row.tariffs.length && row.tariffs.every(valid)) {
        r.liveTariffs = { ...row, status: payload.collectionFailed && !payload.partial ? "stale" : row.status };
        applyFleet(r, r.liveTariffs, now);
      } else if (old) {
        r.liveTariffs = { ...old, status: "stale" };
      }
    }
    let photosChanged = false;
    for (const rental of DATA.rentals) {
      const photos = payload?.fleetPhotos?.[rental.id];
      if (!photos || !/^r\d+$/.test(rental.id)) continue;
      for (const bike of rental.bikes || []) {
        const path = photos[(bike.exampleKey || bike.name).toLowerCase()];
        const field = bike.exampleKey ? "examplePhoto" : "photo";
        if (typeof path === "string" && path.startsWith("./assets/rentals/fleet/" + rental.id + "-") &&
            /^\.\/assets\/rentals\/fleet\/r\d+-[a-f0-9]{16}\.webp$/.test(path) && bike[field] !== path) {
          photosChanged = true;
          bike[field] = path;
          fleetChanged = true;
        }
      }
    }
    const rows = DATA.rentals.map(r => r.liveTariffs).filter(Boolean);
    const signature = JSON.stringify(rows.map(row => [row, currentRentalRate(row, now)]));
    if (signature === rentalFeedSignature) return photosChanged;
    rentalFeedSignature = signature;
    if (rows.length) {
      try { window.localStorage.setItem(rentalRatesKey, JSON.stringify({ schemaVersion: 1, items: rows })); }
      catch (_) { /* A full cache must not prevent the live display. */ }
    }
    return photosChanged || rows.length > 0;
  }

  function hydrateRentalFeed() {
    if (!publishedRentalsFeed) return;
    try { applyRentalFeed(JSON.parse(window.localStorage.getItem(rentalRatesKey))); }
    catch (_) { /* Start from the built-in catalogue. */ }
  }

  function rentalFeedCaption() {
    const bases = DATA.rentals.filter(r => r.fleetStatus !== "community");
    const rows = bases.map(r => r.liveTariffs).filter(r => currentRentalRate(r));
    const last = rows.length ? " Последняя сверка " + formatMoscowTime(new Date(Math.max(...rows.map(r => Date.parse(r.checkedAt))))) + " МСК." : "";
    const comm = DATA.rentals.length - bases.length;
    const extra = comm > 0 ? ` (+${comm} сообщество без проката)` : "";
    return `Тарифы проверены за сутки: ${rows.length} из ${bases.length} прокатных баз${extra}.${last} Остальные цены уточняй в клубах.`;
  }

  function rentalInclusions(r) {
    if (r.fleetStatus === "community") return "Сообщество райдеров";
    return [...rentalClassLabels(r), r.hasGear && "Экип включён", r.hasGuide ? "Гид" : "Без гида / стадион"].filter(Boolean).join(" · ");
  }

  function refreshOpenRide() {
    const planner = viewRoot.querySelector(".ep-ride");
    if (!planner || state.activeTab !== "ride") return;
    if (planner.dataset.edited || planner.contains(document.activeElement) ||
        planner.querySelector("details[open]")) {
      if (!planner.querySelector("[data-ride-update]") && planner.querySelector("form")) {
        const notice = document.createElement("p");
        notice.dataset.rideUpdate = "";
        notice.className = "ep-r-context";
        notice.setAttribute("role", "status");
        notice.textContent = "Каталог обновился. Текущий расчёт сохранён на экране. Для нового расчёта нажми «Подобрать».";
        planner.querySelector("form").after(notice);
      }
      return;
    }
    renderActiveView();
  }

  async function refreshRentalFeed(onReturn = false) {
    if (!publishedRentalsFeed || rentalFeedBusy) return;
    if (onReturn && Date.now() - lastRequested < 60000) return;
    lastRequested = Date.now();
    rentalFeedBusy = true;
    try {
      const feed = await getNewsJson(publishedRentalsFeed, 7500).catch(() => null);
      fleetChanged = false;
      if (!applyRentalFeed(feed)) return;
      if (state.lkOpen) renderLkPanel();
      if (state.activeTab === "rentals" && (fleetChanged || !updateRentalListRates())) {
        const input = document.activeElement?.id === "rentalSearch" ? document.activeElement : null;
        const cursor = input?.selectionStart;
        renderActiveView();
        if (input) {
          const field = viewRoot.querySelector("#rentalSearch");
          if (field) {
            field.focus({ preventScroll: true });
            if (typeof cursor === "number") field.setSelectionRange(cursor, cursor);
          }
        }
      } else if (state.activeTab === "ride") {
        refreshOpenRide();
      } else if (state.activeTab === "home") {
        viewRoot.querySelectorAll(".home-row[data-open-rental]").forEach(button => {
          const rental = DATA.rentals.find(item => item.id === button.dataset.openRental);
          const label = button.querySelector("small");
          if (label && rental) label.textContent = [rental.district, formatRentalMinPrice(rental, "all")].filter(Boolean).join(" · ");
        });
        const caption = viewRoot.querySelector(".cover-caption .cover-price");
        const r = DATA.rentals.find(item => item.id === state.featuredRentalId);
        if (caption?.firstChild && r) caption.firstChild.textContent = formatRentalMinPrice(r, "all");
      }
      if (state.modal.type === "rental") {
        const review = modalBody.querySelector("#rentalReviewsSection");
        const focus = document.activeElement;
        renderModalContent();
        if (review) {
          modalBody.querySelector("#rentalReviewsSection")?.replaceWith(review);
          if (review.contains(focus)) focus.focus({ preventScroll: true });
        }
      }
    } finally { rentalFeedBusy = false; }
  }

  const RENTAL_CLASS_LABELS = {
    pitbike: "Питбайк", soft_enduro: "Софт-эндуро", hard_enduro: "Хард-эндуро",
    adv_tour: "Турэндуро", adv: "Турэндуро", kids: "Детская техника",
    electric: "Электро", motocross: "Мотокросс", cross: "Мотокросс", enduro: "Эндуро"
  };
  function resolveRentalClassLabel(raw) {
    const text = String(raw ?? "").trim();
    if (!text) return "";
    const key = text.toLowerCase().replace(/[\s-]+/g, "_");
    if (Object.hasOwn(RENTAL_CLASS_LABELS, key)) return RENTAL_CLASS_LABELS[key];
    if (/^питбайк[иа-я]*$/i.test(text)) return "Питбайк";
    return /^[a-z0-9_-]+$/i.test(text) ? "" : text;
  }
  function rentalClassLabels(r) {
    if (!r) return [];
    const raw = [...(r.classLabels || []), ...(r.classes || []), ...(currentRentalRate(r.liveTariffs) ? r.liveTariffs.tariffs.map(t => t.bikeClass) : [])];
    const out = [], seen = new Set();
    for (const item of raw) {
      const label = resolveRentalClassLabel(item);
      const norm = label.toLowerCase().replace(/[иы]$/u, "");
      if (label && !seen.has(norm)) { seen.add(norm); out.push(label); }
    }
    return out;
  }
  function rentalTariffOptions(r, type) {
    const row = r.liveTariffs;
    if (!currentRentalRate(row)) return [];
    if (!type || type === "all") return row.tariffs;
    const expected = resolveRentalClassLabel(type);
    return row.tariffs.filter(t => expected && resolveRentalClassLabel(t.bikeClass) === expected);
  }

  function minimumTariffPrice(t) {
    return t.weekendOnly === true ? t.weekendPrice : Math.min(t.weekdayPrice, t.weekendPrice);
  }

  function rentalPrice(rental, type = state.rentalsFilter.bikeClass) {
    if (rental.liveTariffs) {
      const prices = rentalTariffOptions(rental, type).map(minimumTariffPrice);
      return prices.length ? Math.min(...prices) : null;
    }
    if (type === "all" || !type) return rental.minPrice;
    return rental.classPrices?.[type] ?? (rental.classes?.length === 1 ? rental.minPrice : null);
  }

  function renderRentalTariffs(r, compact = false) {
    const row = r.liveTariffs;
    if (r.fleetStatus === "community") return "";
    if (!row && r.seasonNote) return '<p class="form-hint">' + esc(r.seasonNote) + '</p>';
    if (!row) return compact ? "" : '<p class="form-hint">Ориентир из каталога. Тариф и места уточните у клуба.</p>';
    const fresh = currentRentalRate(row);
    const stamp = formatMoscowTime(new Date(row.checkedAt));
    const dates = fresh ? "Проверено" : "Архив цен";
    const line = t => {
      const price = t.weekendOnly ? formatPrice(t.weekendPrice) + " · только выходные"
        : t.weekdayPrice === t.weekendPrice ? formatPrice(t.weekdayPrice)
        : `${t.fridayWeekend ? "пн–чт" : "будни"} ${formatPrice(t.weekdayPrice)} · ${t.fridayWeekend ? "пт–вс" : "выходные"} ${formatPrice(t.weekendPrice)}`;
      const duration = t.durationMinutes === 1440 ? "сутки" : t.durationMinutes % 60 ? t.durationMinutes + " мин" : t.durationMinutes / 60 + " ч";
      const quote = (t.fromPrice ? "от " : "") + price + (t.deposit ? " · залог " + formatPrice(t.deposit) : "");
      return `<div><b>${esc(t.label)} · ${duration}</b><span>${esc(quote)}</span></div>`;
    };
    const options = rentalTariffOptions(r, state.rentalsFilter.bikeClass);
    const minimum = rentalPrice(r);
    const best = options.find(t => minimumTariffPrice(t) === minimum);
    return `<div class="rental-tariffs${fresh ? "" : " is-stale"}">
      ${compact ? (best ? line(best) : "<span>Тариф уточните у клуба.</span>") : row.tariffs.map(line).join("")}
      ${row.note && (!compact || best) ? `<small>${esc(row.note)}</small>` : ""}
      <small>${dates} ${esc(stamp)} МСК · <a class="source-link" href="${esc(row.sourceUrl)}" target="_blank" rel="noopener noreferrer">Прайс клуба ↗</a></small>
      ${compact ? "" : "<small>Свободные места и стоимость на выбранную дату уточните у клуба. Спросите о залоге, ограничениях и доплатах.</small>"}
    </div>`;
  }

  function freshRental(r, now = Date.now()) {
    const age = now - Date.parse(r.freshUpdate?.updatedAt);
    return age >= 0 && age < 7 * 86400000;
  }

  function formatRentalMinPrice(rental, type = state.rentalsFilter.bikeClass) {
    if (rental?.fleetStatus === "community") return "Сообщество";
    if (rental?.season === "summer" && !rental.liveTariffs) return "Летний сезон";
    const val = rental ? Number(rentalPrice(rental, type)) : NaN;
    if (!Number.isFinite(val) || val <= 0) return "По запросу";
    return (rental.liveTariffs ? "от " : "Ориентир от ") + formatPrice(val);
  }

  function getRentalReviewsCount(rental) {
    if (!rental) return 0;
    if (typeof rental.reviewsCount === "number" && Number.isFinite(rental.reviewsCount)) {
      return rental.reviewsCount;
    }
    return Array.isArray(rental.reviews) ? rental.reviews.length : 0;
  }

  function normalizeRentalText(value) {
    return String(value || "").toLowerCase().replaceAll("ё", "е").replace(/[^a-zа-я0-9]+/g, " ").trim();
  }

  function getFilteredRentals() {
    const f = state.rentalsFilter;
    const words = normalizeRentalText(f.query).split(" ").filter(Boolean);
    return DATA.rentals.filter((r) => {
      if (f.district !== "all" && r.district !== f.district) return false;
      if (f.bikeClass !== "all" && !r.classes?.includes(f.bikeClass) && !rentalTariffOptions(r, f.bikeClass).length) return false;
      if (f.maxBudget !== "all") {
        const price = Number(rentalPrice(r));
        if (!Number.isFinite(price) || price <= 0 || price > Number(f.maxBudget)) return false;
      }
      if (f.onlyGear && !r.hasGear) return false;
      if (f.onlyGuide && !r.hasGuide) return false;
      if (f.onlyFresh && !currentRentalRate(r.liveTariffs)) return false;
      if (!words.length && !state.searchQuery) return true;
      const fields = [
        r.name, r.district, r.address, r.description,
        r.liveTariffs ? r.liveTariffs.note : r.priceNote,
        ...rentalClassLabels(r),
        ...(r.fleet || []),
        ...(r.liveTariffs ? r.liveTariffs.tariffs.map(t => t.label) : []),
        ...(r.bikes || []).map((b) => b && b.name),
        ...getRentalLinks(r).map((l) => `${l.label} ${l.url}`),
        r.freshUpdate ? r.freshUpdate.text : ""
      ];
      const search = normalizeRentalText(fields.join(" "));
      return words.every(word => search.includes(word)) && matchesQuery(fields, state.searchQuery);
    });
  }

  function getRentalNum(rental) {
    if (!rental) return 1;
    if (typeof rental.mapNum === "number") return rental.mapNum;
    const idx = DATA.rentals.findIndex((r) => r.id === rental.id);
    return idx >= 0 ? idx + 1 : 1;
  }

  return {
    getRentalLinks, hydrateRentalFeed, rentalFeedCaption, rentalInclusions, refreshOpenRide,
    refreshRentalFeed, rentalClassLabels, rentalPrice, renderRentalTariffs, freshRental,
    formatRentalMinPrice, getRentalReviewsCount, getFilteredRentals, getRentalNum
  };
};
