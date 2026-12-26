"use strict";
// Garage, bike fitment, price history, and rider profile awards for createRiderClub.
globalThis.EnduroRiders = globalThis.EnduroRiders || {};
globalThis.EnduroRiders.createGarage = function ({
    state, DATA, esc, getUserProfile, money, terms, panel, getClubData
  }) {
  let onlyBike = false;
  let candidates = false;

  const normalized = s => String(s).toLowerCase().replace(/[^a-zа-яё0-9]/gi, "");
  const partCode = p => /^hiflo$/i.test(p.brand) ? p.name.toUpperCase().replaceAll("С", "C").match(/\bHFF?\d{3,4}C?\b/)?.[0] : "";

  function selectedBikes() {
    if (!state.session || !getUserProfile) return state.garage;
    const value = getUserProfile(state.session.nick)?.bike?.trim() || "";
    const match = value.match(/^(.+?)\s+((?:19|20)\d{2})$/);
    if (!match || +match[2] > new Date().getFullYear() + 1) return state.garage;
    const bike = { model: match[1], year: +match[2] };
    return state.garage.some(b => normalized(b.model) === normalized(bike.model) && +b.year === bike.year)
      ? state.garage : [...state.garage, bike];
  }

  function fit(p) {
    const code = partCode(p), rows = window.RIDER_PARTS?.[code] || [];
    for (const bike of selectedBikes()) {
      const exact = rows.filter(([name]) => normalized(name) === normalized(bike.model));
      const match = exact.find(([, start, end]) => bike.year >= start && bike.year <= end);
      if (match) return { confirmed: true, bike, match, code };
    }
    return { confirmed: false, code };
  }

  function fitLabel(p, details = false) {
    const { confirmed, bike, match, code } = fit(p);
    let result = "";
    if (confirmed) {
      const [model, from, to, note] = match;
      result = '<small class="fit-good">В каталоге Hiflofiltro · ' + esc(model) + ' · ' + bike.year + (note ? ' · ' + esc(note) : '') + '</small>';
      if (details) result += '<p>Годы выпуска ' + from + '–' + to + '. Проверь модификацию и обозначение двигателя по каталогу.</p>';
    } else if (selectedBikes().length && (details || onlyBike)) {
      result = '<small class="fit-unknown">Совместимость по году не подтверждена</small>';
    }
    if (details && window.RIDER_PARTS?.[code]) {
      result += '<p><a class="link-btn" href="https://www.hiflofiltro.com/catalogue/filter/' + code + '" target="_blank" rel="noopener">Проверить ' + code + ' у производителя</a></p>';
    }
    return result;
  }

  function getGarageBikeOptions() {
    const list = Array.isArray(globalThis.EnduroRiders?.BIKE_CATALOG) ? globalThis.EnduroRiders.BIKE_CATALOG : [];
    return list.map((m) => '<option value="' + esc(m) + '"></option>').join("");
  }

  function garage() {
    const bikes = state.garage.map((b, i) => '<div class="club-line"><strong>' + esc(b.model) + ' · ' + esc(b.year) + '</strong><button class="btn btn-sm" type="button" data-bike-remove="' + i + '">Убрать</button></div>').join("");
    const count = selectedBikes().length ? DATA.products.filter(p => !p.archived && fit(p).confirmed).length : 0;
    const fromProfile = selectedBikes().length > state.garage.length ? '<p>Из профиля · ' + esc(getUserProfile(state.session.nick).bike) + '</p>' : "";
    return panel("Мой гараж" + (state.garage.length ? " · " + state.garage.length : ""), bikes + fromProfile +
      '<form class="club-line" id="clubBike"><input required name="model" list="clubModels" autocomplete="off" aria-label="Марка и модель" maxlength="120" placeholder="Выбери эндуро/питбайк или введи свой вариант"><datalist id="clubModels">' + getGarageBikeOptions() + '</datalist><input name="year" type="number" aria-label="Год выпуска" required min="1960" max="' + (new Date().getFullYear() + 1) + '" placeholder="Год"><button class="btn btn-primary" type="submit">Добавить</button></form><p>Выбери модель из каталога эндуро, мотокросса, питбайков и электро-эндуро или введи свой вариант и укажи год.</p>' +
      (selectedBikes().length ? '<div class="club-line"><button type="button" class="chip ' + (onlyBike && !candidates ? 'is-active' : '') + '" data-fit="verified">По каталогу · ' + count + '</button><button type="button" class="chip ' + (onlyBike && candidates ? 'is-active' : '') + '" data-fit="possible">По упоминанию</button><button type="button" class="chip ' + (!onlyBike ? 'is-active' : '') + '" data-fit="all">Все товары</button></div>' : ''), onlyBike);
  }

  function bikeMatch(p) {
    if (!onlyBike || !selectedBikes().length) return true;
    if (!candidates) return fit(p).confirmed;
    const s = [p.name, p.details?.description, ...(p.details?.specifications || []).map(x => x.value)].join(" ").toLowerCase();
    return selectedBikes().some(({ model, year }) => {
      const years = [...s.matchAll(/\b((?:19|20)\d\d)(?:\s*[-–—]\s*((?:19|20)\d\d))?\b/g)];
      return model.toLowerCase().split(/[\s-]+/).every(t => s.includes(t)) && (!years.length || years.some(m => year >= +m[1] && year <= +(m[2] || m[1])));
    });
  }

  function history(variant) {
    return panel("История цен · 30 дней", (variant?.offers || []).map(o => {
      const rows = new Map(o.history || []);
      if (o.priceCheckedAt && o.price) rows.set(o.priceCheckedAt.slice(0, 10), o.price);
      const points = [...rows].filter(([d]) => Date.parse(d) > Date.now() - 30 * 86400000).sort();
      const prices = points.map(r => r[1]), min = Math.min(...prices), max = Math.max(...prices);
      const coords = points.map(([d, p]) => [Math.min(350, Math.max(10, 10 + 340 * (1 - (Date.now() - Date.parse(d)) / 2592000000))), max === min ? 45 : 80 - 70 * (p - min) / (max - min)]);
      const chart = points.length > 1 ? '<svg viewBox="0 0 360 90" role="img" aria-label="Изменение цены по дням"><polyline stroke="var(--accent)" stroke-width="2" fill="none" points="' + coords.join(" ") + '"/>' + coords.map(([x, y], i) => '<circle cx="' + x + '" cy="' + y + '" r="3" fill="currentColor"><title>' + esc(points[i][0]) + ' · ' + money(points[i][1]) + '</title></circle>').join("") + '</svg>' : points.length ? '<p>Пока есть одна проверка. График появится после следующей сверки в другой день.</p>' : '<p>Магазин пока не подтвердил цену за последние 30 дней.</p>';
      const delta = prices.at(-1) - prices[0];
      const summary = points.length > 1 ? '<p>Минимум ' + money(min) + ' · Максимум ' + money(max) + ' · ' + (delta === 0 ? 'Без изменений' : (delta > 0 ? '+' : '') + money(delta)) + '</p>' : '';
      return '<strong>' + esc(o.store) + ' · ' + esc(variant.label) + '</strong>' + summary + chart + '<p>' + points.map(([d, p]) => esc(d.slice(5).split("-").reverse().join(".")) + " · " + money(p)).join(" / ") + '</p>';
    }).join("") || "Проверенных предложений пока нет.");
  }

  function matches(n) {
    if (!n) return false;
    const summary = Array.isArray(n.summary) ? n.summary : n.summary ? [n.summary] : [];
    const full = Array.isArray(n.fullText) ? n.fullText : [];
    const text = [n.title, ...summary, ...full, n.categoryLabel, n.category, n.text, n.body, ...(n.paragraphs || [])].join(" ").toLowerCase();
    return terms(state.interests || "").some(t => text.includes(t));
  }

  function respectButton(nick) {
    const { entries, reputation, awardCounts } = getClubData();
    const mine = Boolean(reputation.find(x => x.recipient === nick)?.mine);
    const archived = awardCounts.get(nick);
    if (!mine && !archived?.posts && !archived?.replies && !entries.some(x => x.author === nick && (x.kind === "post" || x.kind === "reply"))) return "";
    return `<button type="button" class="btn rider-edit" aria-pressed="${mine}" data-respect="${esc(nick)}">${mine ? "Отозвать голос" : "Полезный автор"}</button>`;
  }

  function medal(icon) {
    const paths = {
      pen: '<path d="M5 19l1-5L16 4l4 4L10 18zM14 6l4 4M4 21h16"/>',
      flag: '<path d="M5 21V4m0 1c5-5 9 4 15 0v10c-6 4-10-5-15 0M10 5v9m5-8v10M5 10c6-4 9 4 15 0"/>',
      advice: '<path d="M4 4h16v12h-9l-5 4v-4H4zM8 10l3 3 5-6"/>',
      star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/>'
    };
    return '<svg class="medal" viewBox="0 0 42 46" aria-hidden="true"><path d="M21 1 40 8v22L21 45 2 30V8Z" fill="currentColor"/><path d="M21 4 37 10v18L21 41 5 28V10Z" fill="#17181d"/><path d="M8 27 21 37 34 27v2L21 39 8 29Z" fill="currentColor"/><g transform="translate(9 7)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + paths[icon] + '</g></svg>';
  }

  function awardStyle(profile) {
    return ["patch", "progress"].includes(profile.awardStyle) ? profile.awardStyle : "compact";
  }

  function achievements(profile, own) {
    const { entries, reputation, joins, visibility, awardCounts } = getClubData();
    const nick = profile.nick;
    const privacy = visibility.get(nick) || profile.privacy;
    if (!own && (privacy?.showAwards === false || privacy?.profilePublic === false)) return "";
    const archive = awardCounts.get(nick);
    const foreignPosts = archive ? null : new Set(entries.filter(x => x.kind === "post" && x.author !== nick).map(x => x.id));
    const r = {
      posts: archive?.posts ?? entries.filter(x => x.kind === "post" && x.author === nick).length,
      replies: archive?.replies ?? entries.filter(x => x.kind === "reply" && x.author === nick && foreignPosts.has(x.target)).length,
      rides: own && nick === state.session?.nick ? joins.filter(j => j.mine).length : 0,
      total: reputation.find(x => x.recipient === nick)?.total || 0
    };
    const awards = [
      ["pen", "Автор", r.posts, 1, "Опубликовать пост", "#ff785d"],
      ["flag", "На старте", r.rides, 1, "Отметить участие в заезде", "#60d8ba"],
      ["advice", "Наставник", r.replies, 3, "Ответить на чужие посты три раза", "#8cbfff"],
      ["star", "Признание", r.total || 0, 1, "Получить голос «Полезный автор»", "#ffca58"]
    ];
    const style = awardStyle(profile);
    const earned = awards.filter(a => a[2] >= a[3]);
    const shown = own && style === "progress" ? awards : earned;
    const marks = shown.map(([icon, name, value, goal, hint, color]) => `<span class="award${value < goal ? " pending" : ""}" style="--metal:${color}" title="${hint}">${medal(icon)}<span>${name}</span>${style === "progress" ? '<small>' + Math.min(value, goal) + ' / ' + goal + '</small>' : ""}</span>`).join("");
    if (!marks && !own) return "";
    return `<div class="achievements awards-${style}" aria-label="Достижения">
      ${marks ? '<div class="award-set">' + marks + '</div>' : '<small>Опубликуй первый пост, чтобы получить нашивку «Автор».</small>'}
    </div>`;
  }

  function joinButton(ev) {
    const { joins } = getClubData();
    const row = joins.find(j => j.event === ev.id);
    return '<button class="btn btn-sm" data-join="' + esc(ev.id) + '">' + (row?.mine && state.session ? "Снять отметку" : "Участвую") + ' · ' + (row?.count || 0) + '</button>';
  }

  function recovery(code) {
    const dialog = document.createElement("dialog");
    dialog.className = "club-dialog";
    dialog.innerHTML = '<h2>Сохрани резервный код</h2><p>Он понадобится при потере пароля. Код работает один раз и больше не будет показан.</p><code></code><button class="btn btn-primary">Код сохранён</button>';
    dialog.querySelector("code").textContent = code;
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.oncancel = e => e.preventDefault();
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  function bindEvents({ requireAuth, showToast, saveUserData, renderActiveView, request, apply, getNextCursor }) {
    document.addEventListener("submit", e => {
      if (e.target.id !== "clubBike") return;
      e.preventDefault();
      if (!requireAuth("Войди, чтобы сохранить настройки.")) return;
      const form = new FormData(e.target);
      const model = form.get("model").trim();
      if (!model) return;
      const year = Number(form.get("year"));
      if (!Number.isInteger(year) || year < 1960 || year > new Date().getFullYear() + 1) return showToast("Укажи корректный год выпуска");
      if (state.garage.some(b => normalized(b.model) === normalized(model) && b.year === year)) return showToast("Этот мотоцикл уже в гараже");
      state.garage.push({ model, year });
      onlyBike = true;
      candidates = !DATA.products.some(p => !p.archived && fit(p).confirmed);
      saveUserData();
      renderActiveView();
    });

    document.addEventListener("click", async e => {
      const d = e.target.closest("button")?.dataset;
      if (!d) return;
      if ("olderEntries" in d) {
        const button = e.target.closest("button"), session = state.session, cursor = getNextCursor();
        if (!cursor || button.disabled) return;
        button.disabled = true;
        const result = await request("load", { cursor });
        button.disabled = false;
        if (!result || session !== state.session) return;
        apply(result, true);
      } else if (d.fit) {
        onlyBike = d.fit !== "all";
        candidates = d.fit === "possible";
      } else if ("bikeRemove" in d) {
        state.garage.splice(+d.bikeRemove, 1);
        if (!selectedBikes().length) onlyBike = false;
        saveUserData();
      } else if (d.join) {
        if (!requireAuth("Войди, чтобы отметить участие.")) return;
        const button = e.target.closest("button");
        if (button.disabled) return;
        const session = state.session, event = d.join;
        const { joins } = getClubData();
        const join = !joins.some(x => x.event === event && x.mine);
        button.disabled = true;
        try {
          if (!await request("join", { target: event, join }) || session !== state.session) return;
          const result = await request("load");
          if (!result || session !== state.session || result.me?.nick !== session.nick) return;
          apply(result);
        } finally { button.disabled = false; }
      } else if (d.respect) {
        if (!requireAuth("Войди, чтобы оценить автора.")) return;
        const button = e.target.closest("button");
        if (button.disabled) return;
        const session = state.session;
        const { reputation } = getClubData();
        const vote = !reputation.find(v => v.recipient === d.respect)?.mine;
        button.disabled = true;
        try {
          if (!await request("respect", { target: d.respect, vote }) || session !== state.session) return;
          const result = await request("load");
          if (!result || session !== state.session || result.me?.nick !== session.nick) return;
          apply(result);
          showToast(vote ? "Голос учтён" : "Голос отозван");
        } finally { button.disabled = false; }
      } else return;
      renderActiveView();
    });
  }

  return {
    normalized, fit, fitLabel, garage, bikeMatch, history, matches, respectButton,
    awardStyle, achievements, joinButton, recovery, bindEvents,
    setFilter(nextOnlyBike, nextCandidates) { onlyBike = nextOnlyBike; candidates = nextCandidates; },
    resetBikeFilter() { onlyBike = false; candidates = false; }
  };
};
