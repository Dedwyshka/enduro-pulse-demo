"use strict";
globalThis.EnduroModules.events = function createEvents({
    moscowDay, DATA, state, viewRoot, esc, matchesQuery, partialReviews, renderStars, iconHeart,
    renderAuthorInline, reviewKey, renderReportBtn, renderStarRatingField, uiIcon, getEntityImages,
    renderEntityCarousel, club, renderCardMenuBtn
  }) {
  // View 5: Events & Channels (Inline Event Details Expansion)
  function eventCalendar(events, today, month, day, expandedId) {
    const ordered = events.slice().sort((a,b) => a.startDate.localeCompare(b.startDate));
    const onDay = (ev, date) => ev.startDate <= date && (ev.endDate || ev.startDate) >= date;
    const target = ordered.find(ev => ev.id === expandedId);
    const nearest = ordered.find(ev => (ev.endDate || ev.startDate) >= today);
    const initial = target?.startDate || (nearest && !onDay(nearest, today) ? nearest.startDate : today);
    const rawMonth = month || (day || initial).slice(0, 7);
    const current = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth) ? rawMonth : today.slice(0, 7);
    const [year, number] = current.split("-").map(Number);
    const iso = (offset, d) => new Date(Date.UTC(year, number - 1 + offset, d)).toISOString().slice(0, 10);
    const start = iso(0, 1);
    const end = iso(1, 0);
    const offset = (new Date(start).getUTCDay() + 6) % 7;
    const days = Array.from({ length: Number(end.slice(-2)) }, (_, i) => {
      const date = iso(0, i + 1);
      return { date, events: ordered.filter(ev => onDay(ev, date)) };
    });
    const first = days.find(d => d.events.length);
    const selected = days.find(d => d.date === day) || days.find(d => d.date === initial) || first || days[0];
    return { current, offset, days, selected, prev: iso(-1, 1).slice(0, 7), next: iso(1, 1).slice(0, 7),
      jump: ordered.find(ev => ev.startDate > selected.date&&ev.startDate>=today)?.startDate || null };
  }

  function calendarPlace(ev) {
    return ev.city || (ev.location || ev.title || "Место уточняется").split(/[,()]/)[0].trim();
  }

  function eventRegion(ev) {
    if (ev.type === "Турнир Мир") return "За рубежом";
    if (ev.isMskMo || ev.type?.endsWith(" МО") || /^(Москва|Московская область|МО)$/i.test(ev.region?.trim() || "")) return "Москва и МО";
    const region = (ev.region || "").trim().replace(/^Респ\.\s+/i, "Республика ");
    if (/Ярославск/i.test(region))return "Ярославская область";
    if (/Республика Карелия/i.test(region))return "Республика Карелия";
    if (region) return region;
    const place = calendarPlace(ev) || "Место уточняется";
    return place.length > 3 && place === place.toUpperCase() ? place[0].toUpperCase() + place.slice(1).toLowerCase() : place;
  }

  function renderEventsView() {
    const levels = [
      { id: "all", label: "Все уровни" }, { id: "beginner", label: "Новичок" },
      { id: "light", label: "Лайт" }, { id: "hard", label: "Хард" }, { id: "pro", label: "Профи" }
    ];
    const types = [
      { id: "all", label: "Все форматы" }, { id: "Прохват МО", label: "Прохват МО" },
      { id: "Тренировка МО", label: "Тренировка МО" }, { id: "Прохват РФ", label: "Прохват РФ" },
      { id: "Тренировка РФ", label: "Тренировка РФ" }, { id: "Турнир РФ", label: "Турнир РФ" },
      { id: "Турнир Мир", label: "Турнир Мир" }
    ];

    const filteredEvents = DATA.events.filter((ev) => {
      if (!ev.startDate) return false;
      if (state.eventsFilter.region && state.eventsFilter.region !== "all" && eventRegion(ev) !== state.eventsFilter.region) return false;
      if (state.eventsFilter.level !== "all" && !(ev.levels||[ev.level]).includes(state.eventsFilter.level)) return false;
      if (state.eventsFilter.type !== "all" && ev.type !== state.eventsFilter.type) return false;
      return matchesQuery([ev.title, ev.type, ev.levelLabel, ev.location, ev.sourceName], state.searchQuery);
    });

    const kinds = {all:"Все",chat:"Чаты",channel:"Каналы",group:"Группы",site:"Сайты",other:"Прочее"};
    const kindLabel = {chat:"Чат",channel:"Канал",group:"Группа",site:"Сайт"};
    const fields = ch => [ch.title, ch.description, ch.platform, kindLabel[ch.kind], ch.region, ...(ch.tags || [])];
    const filteredChannels = DATA.channels.filter(ch => matchesQuery(fields(ch), state.searchQuery));
    const activeKind = filteredChannels.some(ch => ch.kind && ch.kind === state.directoryKind) ? state.directoryKind : "all";
    const showChannel = ch => (activeKind === "all" || ch.kind === activeKind) && matchesQuery(fields(ch), state.directoryQuery || "");

    const today = moscowDay();
    const cal = eventCalendar(filteredEvents, today, state.eventMonth, state.eventDay, state.expandedEventId);
    const { selected } = cal;
    const inMonth=[...new Map(cal.days.flatMap(d=>d.events).map(e=>[e.id,e])).values()];
    const sources=new Map();
    for(const e of DATA.events){
      // Для федерации важен путь к календарю, для организатора — официальный сайт.
      const index=e.sourceIndex;
      if (index && /^https:\/\/[a-z0-9.-]+\/[a-z0-9/-]*$/i.test(index)) {
        if(!sources.has(index))sources.set(index,e.sourceIndexName||e.sourceName);
        continue;
      }
      const base=String(e.url||"").match(/^https:\/\/([a-z0-9.-]+)(?:\/|$)/i);
      if(!base)continue;
      const host=base[1].toLowerCase().replace(/^www\./,"");
      const url=host==="t.me"?String(e.url).match(/^https:\/\/t\.me\/[a-z0-9_]+/i)?.[0]:"https://"+host+"/";
      if(url&&!sources.has(url))sources.set(url,e.sourceName||host);
    }
    const RU_GEN = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];
    const fmtIso = (iso) => {
      const m = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(String(iso || "").trim());
      if (!m) return "";
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
      return dt.toISOString().slice(0, 10) === m[0] ? `${Number(m[3])} ${RU_GEN[Number(m[2]) - 1]} ${m[1]}` : "";
    };
    const fmtIsoRange = (a, b) => {
      const s = fmtIso(a), e = b && b !== a ? fmtIso(b) : "";
      if (!s || !e) return s;
      const p1 = a.split("-"), p2 = b.split("-");
      if (p1[0] === p2[0] && p1[1] === p2[1]) return `${Number(p1[2])}–${Number(p2[2])} ${RU_GEN[Number(p1[1]) - 1]} ${p1[0]}`;
      if (p1[0] === p2[0]) return `${Number(p1[2])} ${RU_GEN[Number(p1[1]) - 1]} – ${Number(p2[2])} ${RU_GEN[Number(p2[1]) - 1]} ${p1[0]}`;
      return `${s} – ${e}`;
    };
    const humanizeText = (raw) => {
      const src = String(raw ?? "");
      if (!src) return "";
      const tokens = [];
      return src.replace(
        /https?:\/\/[^\s<>"']+|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:ru|su|рф|com|org|net|me|io|pro|club|info|tv|app|dev)(?:\/[^\s<>"']*)?/gi,
        (m) => `\u0000L${tokens.push(m) - 1}\u0000`
      )
        .replace(/\b(\d{4}-\d{2}-\d{2})\s*[—–-]\s*(\d{4}-\d{2}-\d{2})\b/g, (m, a, b) => fmtIsoRange(a, b) || m)
        .replace(/(?<![\w/-])(\d{4}-\d{2}-\d{2})(?![\w/-])/g, (m, d) => fmtIso(d) || m)
        .replace(/\s+([.!?:])([А-ЯЁA-Z«(])/g, "$1 $2")
        .replace(/([а-яёa-z0-9»)"])([.!?])([А-ЯЁA-Z«"(])/g, "$1$2 $3")
        .replace(/([А-ЯЁA-Z]{2,})([.!?])([А-ЯЁA-Z«"(])/g, "$1$2 $3")
        .replace(/([а-яёА-ЯЁa-zA-Z»)])(:)([А-ЯЁA-Z«(])/g, "$1$2 $3")
        .replace(/(»)([А-ЯЁA-Z0-9])/g, "$1 $2")
        .replace(/\u0000L(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
    };
    const tagLabel = (ev) => calendarPlace(ev).replace(/^Кабардино-Балкарская\s+Республика$/i, "КБР")
      .replace(/^Республика\s+/i, "Респ. ").replace(/\s+область$/i, " обл.");
    const tagTitle = (ev) => {
      const place = ev.location || calendarPlace(ev);
      return place && !String(ev.title || "").includes(place) ? `${ev.title} — ${place}` : (ev.title || place);
    };
    const dateText = (date, options) => new Date(date).toLocaleDateString("ru-RU", { timeZone: "UTC", ...options });
    const cap = text => text ? text[0].toUpperCase() + text.slice(1) : "";
    const count = n => n + " " + (({one:"событие", few:"события", many:"событий"})[new Intl.PluralRules("ru").select(n)] || "событий");
    const regions = [...new Set(DATA.events.filter(ev => ev.startDate).map(eventRegion))].sort((a,b) => a.localeCompare(b, "ru"));
    const select = (key, options) => `<select data-calendar-filter="${key}" aria-label="${esc(options[0].label)}">
      ${options.map(({id,label}) => `<option value="${esc(id)}" ${(state.eventsFilter[key] || "all") === id ? "selected" : ""}>${esc(label)}</option>`).join("")}
    </select>`;
    const kind = ev => { const t = String(ev.type || ""); return t.startsWith("Турнир") ? "race" : t.startsWith("Тренировка") ? "training" : "ride"; };
    return `
      <div class="section-head calendar-heading">
        <h1>Прохваты и турниры</h1>
        <span role="status">За все даты · ${count(filteredEvents.length)}. В месяце · ${count(inMonth.length)}</span>
      </div>
      ${state.raceStatus ? `<p class="catalog-check" role="status">${esc(state.raceStatus)}</p>` : ""}
      <div class="race-layout">
        <section class="race-month" aria-label="Календарь событий">
          <div class="race-toolbar">
            <div class="race-switch">
              <button type="button" aria-label="Предыдущий месяц" data-month="${cal.prev}">${uiIcon("chevron")}</button>
              <h2>${cap(dateText(selected.date, {month:"long"}))} ${cal.current.slice(0,4)}</h2>
              <button type="button" aria-label="Следующий месяц" data-month="${cal.next}">${uiIcon("chevron")}</button>
            </div>
            <div class="race-filters">
              ${select("level", levels)}${select("type", types)}
              ${select("region", [{id:"all",label:"Регион"}, ...regions.map(id => ({id,label:id}))])}
            </div>
          </div>
          <div class="race-grid">
            ${["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map(d => `<strong>${d}</strong>`).join("")}
            ${Array.from({ length: Math.ceil((cal.offset + cal.days.length) / 7) * 7 }, (_, i) => {
              const cell = cal.days[i - cal.offset];
              if (!cell) return '<div class="race-blank"></div>';
              const {date, events} = cell;
              return `<button type="button" class="race-day" data-day="${date}" aria-pressed="${date === selected.date}" ${date === today ? 'aria-current="date"' : ""}
                >
                <b>${Number(date.slice(-2))}</b>
                <span class="sr-only">${dateText(date,{month:"long",year:"numeric"})}, ${count(events.length)}</span>
                <span class="race-marks">${events.slice(0,3).map(ev => `<span class="race-tag ${kind(ev)}" title="${esc(tagTitle(ev))}">${esc(tagLabel(ev))}</span>`).join("")}
                ${events.length > 3 ? `<small>+${events.length - 3}</small>` : ""}</span>
              </button>`;
            }).join("")}
          </div>
          <div class="race-key">
            <span class="race">Турнир</span><span class="ride">Прохват</span><span class="training">Тренировка</span>
            <button type="button" class="link-btn" data-day="${today}">Сегодня</button>
          </div>
          ${sources.size?`<nav class="race-sources" aria-label="Источники календаря"><strong>Источники событий</strong>
            ${[...sources].map(([url,name])=>`<a class="source-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`).join("")}</nav>`:""}
        </section>
        <aside class="race-side">
          <section class="race-agenda" tabindex="-1">
            <h2>${dateText(selected.date,{day:"numeric",month:"long"})}</h2>
            <p aria-live="polite">${cap(dateText(selected.date,{weekday:"long"}))} · ${count(selected.events.length)}</p>
            ${!selected.events.length ? `<div class="race-empty">
              ${filteredEvents.length ? "На эту дату опубликованных заездов нет." : "По этим условиям опубликованных заездов нет."}
              ${!filteredEvents.length && (state.searchQuery || Object.values(state.eventsFilter).some(value => value && value !== "all")) ?
                '<button class="link-btn" type="button" data-calendar-reset>Сбросить фильтры</button>' : ""}
              ${cal.jump ? `<button type="button" class="link-btn" data-day="${cal.jump}">К дате с событиями ${uiIcon("arrow")}</button>` : ""}
              ${filteredChannels.length ? '<button type="button" class="link-btn" data-open-event-directory>Найти компанию: группы и чаты</button>' : ""}
            </div>` : ""}
            ${selected.events
              .map((ev) => {
                const isFav = state.favorites.events.includes(ev.id);
                const isExpanded = state.expandedEventId === ev.id;
                const reviewsOpen = state.openEventReviewsIds.includes(ev.id);
                const d = ev.details || {};
                const evImgs = getEntityImages(ev);
                const evReviews = Array.isArray(ev.reviews) ? ev.reviews : [];
              return `
              <article class="event-card ${isExpanded ? "is-expanded" : ""}" data-event-id="${esc(ev.id)}">
                ${evImgs.length ? `<div class="event-cover has-photo" data-toggle-event-expand="${esc(ev.id)}" data-swipe-kind="events" data-swipe-id="${esc(ev.id)}">
                  ${renderEntityCarousel("events", ev, "event-cover-photo", "", `data-fallback-event="${esc(ev.id)}"`)}
                </div>` : ""}
                <div class="race-summary">
                  <h3><button type="button" data-toggle-event-expand="${esc(ev.id)}" aria-expanded="${isExpanded}">${esc(ev.title)}</button></h3>
                  <div class="ep-card-tools">
                    <button class="race-fav" type="button" aria-pressed="${isFav}" aria-label="${isFav ? "Убрать из избранного" : "В избранное"}" data-fav-event="${esc(ev.id)}">${uiIcon("heart")}</button>
                    ${typeof renderCardMenuBtn === "function" ? renderCardMenuBtn({ kind: "event", id: ev.id, title: ev.title }) : ""}
                  </div>
                  <div class="race-meta">${uiIcon("pin")} ${esc(calendarPlace(ev))} <span>${esc(ev.levelLabel)}</span></div>
                  ${ev.stale ? "<small>Прошлая выгрузка. Сверьте дату у организатора.</small>" : ""}
                  <div class="race-source-line">
                    <span><time datetime="${esc(ev.startDate)}">${esc(ev.dateLabel ? humanizeText(ev.dateLabel) : dateText(ev.startDate,{day:"numeric",month:"long"}))}</time>${!ev.dateLabel && ev.endDate && ev.endDate !== ev.startDate ? ` – <time datetime="${esc(ev.endDate)}">${esc(dateText(ev.endDate,{day:"numeric",month:"long"}))}</time>` : ""}${ev.sourceName ? ` · ${esc(ev.sourceName)}` : ""}</span>
                  </div>
                  <button type="button" class="race-arrow" data-toggle-event-expand="${esc(ev.id)}" aria-label="${isExpanded ? "Свернуть" : "Подробнее"}" aria-expanded="${isExpanded}">${uiIcon("arrow")}</button>
                </div>
                ${
                  isExpanded
                    ? `
                  <div class="event-details-panel">
                    ${(ev.endDate||ev.startDate)<today?"<span>Заезд завершён</span>":typeof club!=="undefined"?club.joinButton(ev):""}
                    <strong>${esc(ev.type)} · ${esc(ev.location)}</strong>
                    ${ev.reviewsCount ? renderStars(ev.rating, ev.reviewsCount) : "Пока нет оценок"}
                    <button class="link-btn" type="button" data-toggle-event-reviews="${esc(ev.id)}" aria-expanded="${reviewsOpen}">Отзывы (${evReviews.length})</button>
                    <p style="margin:0; font-size:13.5px; line-height:1.5;">${esc(humanizeText(d.description || ""))}</p>
                    <div class="event-details-grid">
                      <div class="event-detail-cell"><span>Маршрут</span>${esc(humanizeText(d.route || "—"))}</div>
                      <div class="event-detail-cell"><span>Требования</span>${esc(humanizeText(d.requirements || "—"))}</div>
                      <div class="event-detail-cell"><span>Тайминг</span>${esc(humanizeText(d.schedule || "—"))}</div>
                      <div class="event-detail-cell"><span>Стоимость</span>${esc(humanizeText(d.cost || "—"))}</div>
                    </div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; font-size:12px; color:var(--text-secondary);">
                      <span><strong>Точка сбора:</strong> ${esc(humanizeText(d.meetingPoint || ev.location))}</span>
                      ${ev.url?`<a class="source-link" href="${esc(ev.url)}" target="_blank" rel="noopener noreferrer">Источник (${esc(ev.sourceName)}) ↗</a>`:"Источник уточняется"}
                    </div>
                  </div>
                `
                    : ""
                }

                ${
                  reviewsOpen
                    ? `
                  <div class="event-reviews-box">
                    ${partialReviews(ev)}
            ${
                      evReviews.length === 0
                        ? `<p style="color:var(--text-muted); font-size:12.5px; margin:0 0 10px;">${ev.reviewsCount?"":"Отзывов участников пока нет — оставьте первый."}</p>`
                        : evReviews
                            .map((rv) => {
                              const rk = `event:${ev.id}:${rv.id}`;
                              const rLiked = state.likedReviewKeys.includes(rk);
                              return `
                              <div class="comment-box">
                                <div class="comment-head">
                                  ${renderAuthorInline(rv.author)}
                                  <div style="display:flex; align-items:center; gap:8px;">
                                    ${renderStars(rv.rating)}
                                    <span class="mono">${esc(rv.time)}</span>
                                  </div>
                                </div>
                                ${rv.text ? `<div style="font-size:13px; margin:6px 0;">${esc(rv.text)}</div>` : ""}
                                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; ${rv.text ? "" : "margin-top:6px;"}">
                                  <button class="action-stat-btn ${rLiked ? "is-liked" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-like-review="${esc(rk)}">
                                    ${iconHeart(rLiked)}
                                    <span>${rv.likes || 0}</span>
                                  </button>
                                  ${renderReportBtn(reviewKey("events",ev.id,rv),rv.author)}
                                </div>
                              </div>
                            `;
                            })
                            .join("")
                    }
                    <form class="event-review-form form-stack" data-event-id="${esc(ev.id)}" style="margin-top:8px;">
                      <div class="form-grid">
                        <div class="field">
                          <label>Рейтинг</label>
                          ${renderStarRatingField({
                            inputClass: "event-review-rating",
                            labels: {
                              5: "5 — Топ выезд",
                              4: "4 — Хорошо",
                              3: "3 — Нормально",
                              2: "2 — Были накладки",
                              1: "1 — Плохо"
                            }
                          })}
                        </div>
                        <div class="field">
                          <label>Описание (необязательно)</label>
                          <input class="event-review-text" type="text" placeholder="Как трек, организация и компания? (необязательно)">
                        </div>
                      </div>
                      <div>
                        <button class="btn btn-primary btn-sm" type="submit">Добавить отзыв</button>
                      </div>
                    </form>
                  </div>
                `
                    : ""
                }
              </article>
            `;
              })
              .join("")}
          </section>
          <details class="race-channels" ${state.directoryOpen ? "open" : ""}>
            <summary>Группы, каналы и чаты (${filteredChannels.length}) ${uiIcon("arrow")}</summary>
            <div class="directory-filters" role="group" aria-label="Тип сообщества">
              ${Object.entries(kinds).map(([id, label]) => {
                const amount = id === "all" ? filteredChannels.length : filteredChannels.filter(ch => ch.kind === id).length;
                return !amount && id !== "all" ? "" : `<button type="button" class="btn btn-sm" aria-pressed="${activeKind === id}" data-directory-kind="${id}">${label} · ${amount}</button>`;
              }).join("")}
            </div>
            <input id="directorySearch" type="search" value="${esc(state.directoryQuery || "")}" autocomplete="off" placeholder="Город, тема или название" aria-label="Поиск по сообществам">
            <div class="channel-list">
              ${filteredChannels.map(ch => `
                <div class="channel-card" data-search="${esc(fields(ch).filter(Boolean).join(" "))}" data-kind="${esc(ch.kind)}" ${showChannel(ch) ? "" : "hidden"}>
                  <div class="directory-line">
                    <span class="pill ${ch.platform === "Telegram" ? "pill-accent" : "pill-neutral"}">${esc(ch.platform)}${kindLabel[ch.kind] ? " · " + kindLabel[ch.kind] : ""}</span>
                    <small>${esc(ch.region)}</small>
                  </div>
                  <strong>${esc(ch.title)}</strong>
                  ${ch.description ? `<small>${esc(ch.description)}</small>` : ""}
                  ${ch.verifiedAt ? `<small>Ссылка сверена: ${esc(ch.verifiedAt)}</small>` : ""}
                  <div class="directory-line">
                    <div>${(ch.tags || []).filter(t => t !== kindLabel[ch.kind]).map(t => `<span class="pill pill-neutral">${esc(t)}</span>`).join("")}</div>
                    <a class="link-btn" href="${esc(ch.url)}" target="_blank" rel="noopener noreferrer" aria-label="Открыть ${esc(ch.title)}">Открыть ↗</a>
                  </div>
                </div>`).join("")}
            </div>
            <p data-directory-empty role="status" ${filteredChannels.some(showChannel) ? "hidden" : ""}>Ничего не найдено. Измените запрос или выберите «Все».</p>
          </details>
        </aside>
      </div>
    `;
  }

  viewRoot.addEventListener("toggle", e => {
    if (!e.target.matches(".race-channels")) return;
    state.directoryOpen = e.target.open;
    if (e.target.open) revealEventDirectory(e.target, false);
    else e.target.classList.remove("is-highlighted");
  }, true);

    let directoryFlashTimer = 0;
  function revealEventDirectory(panel, focusSearch) {
    if (!panel) return;
    panel.open = true;
    state.directoryOpen = true;
    panel.classList.remove("is-highlighted");
    panel.classList.add("is-highlighted");
    clearTimeout(directoryFlashTimer);
    directoryFlashTimer = setTimeout(() => panel.classList.remove("is-highlighted"), 1400);
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    panel.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth", block: "start" });
    (focusSearch ? panel.querySelector("#directorySearch") || panel.querySelector("summary") : panel.querySelector("summary"))?.focus?.({ preventScroll: true });
  }

  function filterDirectory(panel) {
    if (!panel) return;
    state.directoryOpen = panel.open;
    state.directoryQuery = panel.querySelector("#directorySearch")?.value || "";
    const kind = panel.querySelector('[data-directory-kind][aria-pressed=true]')?.dataset.directoryKind || "all";
    state.directoryKind = kind;
    let count = 0;
    for (const card of panel.querySelectorAll(".channel-card")) {
      card.hidden = (kind !== "all" && kind !== card.dataset.kind) || !matchesQuery([card.dataset.search ?? card.textContent], state.directoryQuery);
      if (!card.hidden) count++;
    }
    const emptyEl = panel.querySelector("[data-directory-empty]");
    if (emptyEl) emptyEl.hidden = Boolean(count);
  }

  viewRoot.addEventListener("input", e => {
    if (e.target.id === "directorySearch") filterDirectory(e.target.closest(".race-channels"));
  });
  viewRoot.addEventListener("click", e => {
    if (e.target.closest("[data-open-event-directory]")) {
      revealEventDirectory(viewRoot.querySelector(".race-channels"), true);
      return;
    }
    const button = e.target.closest("[data-directory-kind]");
    if (!button) return;
    const panel = button.closest(".race-channels");
    panel.querySelectorAll("[data-directory-kind]").forEach(b => b.setAttribute("aria-pressed", String(b === button)));
    filterDirectory(panel);
  });

  return { eventRegion, renderEventsView };
};
