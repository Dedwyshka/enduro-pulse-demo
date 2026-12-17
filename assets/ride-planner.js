/* ENDURO.PULSE. A plan is an invitation to compare, not a reservation. */
(function () {
  'use strict';
  const regions = { north: 'Север', south: 'Юг', west: 'Запад', east: 'Восток' };
  const party = {
    rent: 'Один, нужен прокат', own: 'Один, свой байк',
    rent2: 'Двое, нужен прокат', mixed: 'Двое, один со своим', own2: 'Двое на своих'
  };
  const html = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const money = n => Number(n).toLocaleString('ru-RU') + ' ₽';
  const identifier = value => /^[a-z0-9_-]{1,90}$/i.test(value || '') ? value : '';
  const dayLabel = s => new Date(s + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  function isoDay(date) {
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  }
  function validDay(s) {
    return /^\d{4}-\d{2}-\d{2}$/.test(s) && isoDay(new Date(s + 'T12:00:00')) === s;
  }
  function moscowDay(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(now);
    const get = type => parts.find(part => part.type === type).value;
    return [get('year'), get('month'), get('day')].join('-');
  }
  function criteria(query) {
    const read = key => query.get(key) || '';
    const bike = ['own', 'mixed'].includes(read('bike')) ? read('bike') : 'rent';
    return {
      bike, people: bike === 'mixed' || read('people') === '2' ? 2 : 1,
      region: Object.hasOwn(regions, read('region')) ? read('region') : '',
      day: validDay(read('day')) ? read('day') : '',
      budget: /^[1-9]\d{0,6}$/.test(read('budget')) ? Number(read('budget')) : 0,
      level: read('level') === 'beginner' ? 'beginner' : ''
    };
  }
  function path(filters, main, backup) {
    const params = new URLSearchParams();
    for (const key of ['bike', 'region', 'day', 'budget', 'level', 'people']) {
      if (filters[key] && !(key === 'people' && filters[key] === 1)) params.set(key, filters[key]);
    }
    if (main) params.set('main', main.id);
    if (backup) params.set('backup', backup.id);
    return '#/ride?' + params;
  }
  function shareUrl(page, plan) {
    const url = new URL(page);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.search = url.username = url.password = '';
    url.hash = path(plan.filters, plan.main, plan.backup);
    return url.href;
  }
  function fitsDistrict(district, region) {
    if (!region) return true;
    const labels = String(district || '').split('/').map(value => value.trim());
    const label = /^Москва$/i.test(labels[0]) ? labels[1] || labels[0] : labels[0];
    return ({ north: /Север/i, south: /Юг|Юго-/i, east: /Восток/i, west: /Запад/i })[region].test(label);
  }

  function publishedRentalPackage(row, day, now) {
    const age = now - Date.parse(row?.checkedAt || "");
    if (row?.status !== "ok" || !(age >= 0 && age <= 24 * 3600000) || !Array.isArray(row.tariffs)) return null;
    const weekday = day ? new Date(day + "T12:00:00Z").getUTCDay() : null;
    const packages = row.tariffs.map(tariff => {
      const positive = n => Number.isSafeInteger(n) && n > 0;
      const stated = [tariff.weekdayPrice, tariff.weekendPrice, tariff.price].filter(positive);
      const price = weekday === null ? (stated.length ? Math.min(...stated) : null)
        : ((weekday === 0 || weekday === 6) ? tariff.weekendPrice : tariff.weekdayPrice) ?? tariff.price ?? null;
      return {tariff, price};
    }).filter(row => Number.isSafeInteger(row.price) && row.price > 0);
    return packages.sort((a,b) => a.price - b.price)[0] || null;
  }

  function eventMatches(e, f, today) {
    const start = e.startDate, end = validDay(e.endDate) ? e.endDate : start;
    if (!validDay(start) || end < today || end < start || (f.day && (start > f.day || end < f.day))) return false;
    if (f.level && e.level !== f.level && !e.levels?.includes(f.level)) return false;
    if (!(e.isMskMo || / МО$/.test(e.type) || /^(Москва|Московская область|МО)$/i.test((e.region || '').trim()) || e.city === 'Москва')) return false;
    if (!f.region) return true;
    // Use the nearest cardinal sector relative to central Moscow only for geocoded events.
    const {lat, lng} = e.coords || {};
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return fitsDistrict(e.district, f.region);
    const y = lat - 55.7558, x = (lng - 37.6173) * Math.cos(55.7558 * Math.PI / 180);
    return f.region === (Math.abs(y) > Math.abs(x) ? (y > 0 ? 'north' : 'south') : (x > 0 ? 'east' : 'west'));
  }
  function buildPlan({ search, rentals = [], events = [], now = Date.now() }, today = moscowDay()) {
    const filters = criteria(search), f = filters;
    const listings = [];
    if (!f.day || f.day >= today) {
      if (f.bike === 'own') {
        for (const ev of events.filter(e => eventMatches(e, f, today)).sort((a,b) => a.startDate.localeCompare(b.startDate))) {
          if (!identifier(ev.id)) continue;
          const range = validDay(ev.endDate) && ev.endDate !== ev.startDate;
          listings.push({id: ev.id, title: ev.title, where: ev.location || ev.city,
            when: dayLabel(ev.startDate) + (range ? ' – ' + dayLabel(ev.endDate) : ''),
            format: [ev.type, ev.levelLabel].filter(Boolean).join(' · '),
            note: ev.details?.cost || 'Взнос уточняйте у организатора', url: ev.url, event: true});
        }
      } else {
        for (const r of rentals) {
          if (!identifier(r.id) || !fitsDistrict(r.district, f.region) || (f.level && !r.hasGuide)) continue;
          const observed = r.liveTariffs;
          const published = publishedRentalPackage(observed, f.day, now);
          const minimum = Number.isFinite(r.minPrice) && r.minPrice > 0 ? r.minPrice : null;
          const priceText = published
            ? [published.tariff.label || 'Тариф клуба',
               published.tariff.durationMinutes ? published.tariff.durationMinutes + ' мин' : '',
               'от ' + money(published.price),
               published.tariff.instructorHourlyPrice ? 'инструктор отдельно ' + money(published.tariff.instructorHourlyPrice) + '/ч' : '',
               published.tariff.instructorHourlyPrice ? '' : observed.note,
               'цена из прайса; места уточнить'].filter(Boolean).join(' · ')
            : 'Уточнить цену' + (r.priceNote || minimum ? ' · ориентир каталога: ' + (r.priceNote || 'от ' + money(minimum)) : '');
          // A legacy minimum cannot rule out a club. Keep uncertain and above-budget prices visibly separate.
          const rank = f.budget ? (published ? (published.price <= f.budget ? 0 : 2) : 1) : 0;
          listings.push({ id: r.id, title: r.name, where: r.district,
            when: f.day ? 'Желаемая дата: ' + dayLabel(f.day) : 'Дату согласуйте с клубом',
            format: [r.hasGear && 'Экип', r.hasGuide && 'Гид'].filter(Boolean).join(' · ') || 'Уточнить у клуба',
            note: priceText, budgetStatus: f.budget ? (rank === 0 ? 'Базовый тариф в бюджете' :
              rank === 2 ? 'В проверенном прайсе выше бюджета' : 'Бюджет нужно уточнить') : '',
            rank, photo: r.photo, url: observed?.sourceUrl || r.website || r.sources?.[0]?.url });
        }
      }
    }
    if (f.bike !== "own" && f.budget) listings.sort((first,second)=>first.rank-second.rank);
    // Never silently switch a shared plan to another club when the original has gone missing.
    const find = key => listings.find(entry => entry.id === search.get(key));
    const main = search.has('main') ? find('main') : listings.find(o => o.id !== search.get('backup'));
    let backup = search.has('backup') ? find('backup') : listings.find(o => o !== main);
    if (backup === main) backup = undefined;
    const missing = (search.has('main') && !main) || (search.has('backup') && !backup);
    return { filters, listings, main, backup, missing, today };
  }
  function contact(offer) {
    const local = '#/' + (offer.event ? 'events' : 'rentals') + '/' + encodeURIComponent(offer.id);
    try {
      const u = new URL(offer.url);
      if (u.protocol === 'https:' && !u.username && !u.password) return { url: u.href, external: true, local };
    } catch { /* The catalogue card is the fallback contact. */ }
    return { url: local, external: false, local };
  }
  function field(key, label, values, active) {
    return '<label>' + html(label) + '<select id="ep-r-' + key + '" name="' + key + '" data-ride-native>' +
      Object.entries(values).map(([v, s]) => '<option value="' + html(v) + '"' +
        (active === v ? ' selected' : '') + '>' + html(s) + '</option>').join('') + '</select></label>';
  }
  function controls(f, today) {
    const group = f.bike === 'mixed' ? 'mixed' : f.bike + (f.people === 2 ? '2' : '');
    return `<form class="ep-r-filters">
      ${field('party', 'Кто едет', party, group)}
      ${field('region', 'Направление', { '': 'Москва и МО', ...regions }, f.region)}
      <label>Когда<input name="day" type="date" min="${today}" value="${f.day}"></label>
      ${field('level', 'Уровень', { '': 'Любой', beginner: 'Новичок' }, f.level)}
      <label>Бюджет на одного, ₽<input name="budget" type="number" step="1" min="1" max="9999999" placeholder="Любой" value="${f.budget || ''}"></label>
      <button class="btn btn-primary" type="submit">Подобрать</button>
    </form>`;
  }
  function choice(plan, slot) {
    const { filters: f, listings, main, backup } = plan;
    const first = slot === 'main', item = plan[slot], other = first ? backup : main;
    const available = listings.filter(o => o !== other);
    const select = field(slot, first ? 'Основной вариант' : 'План Б',
      Object.fromEntries([...(!item ? [['','Выберите вариант']] : []), ...available.map(o => [o.id,o.title + (o.budgetStatus ? " · " + o.budgetStatus : "")])]), item?.id || '');
    if (!item) return `<article class="ep-r-option">${select}<p>Вариант недоступен. Выберите другой.</p></article>`;
    const { local } = contact(item);
    const photo = /^\.\/assets\/rentals\/[\w-]+\.(jpg|png|webp)$/i.test(item.photo || '') ?
      `<img alt="" src="${html(item.photo)}" width="100" height="82">` : '';
    return `<article class="ep-r-option ${first ? 'ep-r-picked' : ''}">
      ${select}
      <div class="ep-r-summary">${photo}<div>
        <h2><a href="${html(local)}">${html(item.title)}</a></h2>
        <div>${html(item.where)}</div>
      </div></div>
      <dl>
        <div><dt>Дата</dt><dd>${html(item.when)}</dd></div>
        <div><dt>${item.event ? 'Формат' : 'На базе'}</dt><dd>${html(item.format)}</dd></div>
        <div><dt>${item.event ? 'Взнос' : 'Тариф'}</dt><dd>${html(item.note)}</dd></div>
        ${item.budgetStatus ? '<div><dt>Бюджет</dt><dd>' + html(item.budgetStatus) + '</dd></div>' : ''}
        ${f.bike === 'mixed' ? '<div><dt>Свой байк</dt><dd>Уточнить допуск и стоимость</dd></div>' : ''}
        <div><dt>${item.event ? 'Допуск' : 'Залог'}</dt><dd>Уточнить у ${item.event ? 'организатора' : 'клуба'}</dd></div>
      </dl>
      <div class="ep-r-estimate">
        <small>${f.people === 2 ? 'Сумма за двоих' : 'Итог за человека'}</small>
        <strong data-quote-total>Уточнить</strong>
        <details><summary>Посчитать по ответу ${item.event ? 'организатора' : 'клуба'}</summary>
          <p>Введите стоимость для каждого с доплатами, без возвратного залога. Суммы не входят в ссылку и сбрасываются при смене плана.</p>
          ${Array.from({ length: f.people }, (_, i) => `<label>${i ? 'Второй' : 'Первый'} райдер${f.bike === 'mixed' ? (i ? ' со своим байком' : ' с прокатом') : ''}, ₽<input type="number" step="1" min="0" max="9999999" placeholder="Сумма" data-quote></label>`).join('')}
        </details>
      </div>
      <div class="ep-r-actions">
        <a href="${html(local)}" class="btn">${item.event ? 'Программа' : 'Карточка базы'}</a>
        ${first ? '<span class="ep-r-mark">✓ Основной</span>' :
          `<a class="btn" href="${html(path(f, item, main))}">Сделать основным</a>`}
      </div>
    </article>`;
  }
  function content(plan) {
    const { listings, filters: f, main, backup, missing, today } = plan;
    const own = f.bike === 'own', ref = main && contact(main);
    let note = own ? 'События Москвы и МО из календаря. Допуск со своим байком и места уточните у организатора.' :
      'Прокаты из каталога, не подтверждённые слоты. Уточните места, доплаты и стоимость на вашу дату.';
    if (!own && f.level) note += ' Отобраны базы с гидом. Готовность принять новичка нужно проверить.';
    if (f.budget) note += own ? ' Взносы не стандартизированы: бюджет указан как ориентир, события не отсеивались по цене.' :
      ' Подходящие по подтверждённому прайсу идут первыми. Непроверенные и выше бюджета отмечены отдельно.';
    const intro = `<section class="ep-ride" aria-labelledby="ep-r-title">
      <div class="ep-r-top"><div><h1 id="ep-r-title">Мой выезд</h1>
        <p>Выберите основной и запасной варианты, затем поделитесь планом.</p></div>
        <a class="btn" href="#/ride">Сбросить</a></div>
      ${controls(f,today)}
      ${missing ? '<p class="ep-r-warning" role="status">Не все варианты из ссылки доступны с этими условиями. Проверьте выбор.</p>' : ''}
    `;
    if (!listings.length) return intro + `<div class="ep-r-empty">
        <h2>${f.day && f.day < today ? 'Выбранная дата уже прошла' : 'Нет подходящих вариантов'}</h2>
        <p>${own ? 'Попробуйте другие даты или проверьте весь календарь.' : 'Измените направление или бюджет.'}</p>
        <div class="ep-r-actions">${f.day || f.region || f.budget || f.level ?
          `<a class="btn btn-primary" href="${html(path({bike:f.bike,people:f.people}))}">Снять фильтры</a>` : ''}
          <a class="btn" href="${own ? '#/events' : '#/rentals'}">${own ? 'Весь календарь' : 'Все прокаты'}</a>
        </div></div></section>`;
    return intro + `<p class="ep-r-context"><b>${own ? 'Событий' : 'Баз'}: ${listings.length}.</b> ${note}</p>
      <div class="ep-r-pair">${choice(plan, 'main')}${backup || listings.length > 1 ? choice(plan, 'backup') : ''}</div>
      ${main ? `<div class="ep-r-foot">
        <div><small>Основной вариант</small><strong>${html(main.title)}</strong></div>
        <div class="ep-r-actions">
          <button type="button" class="btn" data-share ${missing ? 'disabled' : ''}>${backup ? 'Скопировать оба варианта' : 'Скопировать ссылку'}</button>
          <a class="btn btn-primary" href="${html(ref.url)}" ${ref.external ? 'target="_blank" rel="noopener noreferrer"' : ''}>
            ${!ref.external ? 'Смотреть контакты' : own ? 'Источник события' : 'Уточнить у клуба'}</a>
        </div>
      </div><div role="status" data-feedback></div>` : ''}
      <p class="ep-r-caption">Ссылка содержит только условия и выбранные варианты. Отправка ссылки не бронирует выезд.</p>
    </section>`;
  }
  function estimate(amounts) {
    return amounts.every(v => /^\d{1,7}$/.test(v)) ? amounts.reduce((s,v) => s + Number(v), 0) : null;
  }
  let nextFocus = '';
  function render(container, input) {
    const plan = buildPlan(input);
    container.innerHTML = content(plan);
    const root = container.querySelector('.ep-ride');
    if (nextFocus) {
      root.querySelector('#ep-r-' + nextFocus)?.focus({ preventScroll: true });
      nextFocus = '';
    }
    root.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const group = values.get('party');
      values.set('bike', group.replace(/2$/, ''));
      if (group.endsWith('2')) values.set('people', '2');
      window.location.hash = path(criteria(values));
    });
    root.querySelectorAll('.ep-r-option select').forEach(select => {
      select.addEventListener('change', () => {
        const picked = plan.listings.find(o => o.id === select.value);
        if (!picked) return;
        const { main, backup } = { ...plan, [select.name]:picked };
        nextFocus = select.name;
        window.location.hash = path(plan.filters, main, backup);
      });
    });
    root.querySelectorAll('.ep-r-estimate').forEach(box => {
      box.addEventListener('input', () => {
        const total = estimate(Array.from(box.querySelectorAll('[data-quote]'), el => el.value));
        box.querySelector('[data-quote-total]').textContent = total === null ? 'Уточнить' : money(total) + ' · ваш расчёт';
      });
    });
    root.querySelector('[data-share]')?.addEventListener('click', async () => {
      const feedback = root.querySelector('[data-feedback]');
      const url = shareUrl(window.location.href, plan);
      if (!url) {
        feedback.textContent = 'Чтобы поделиться ссылкой, откройте сайт через HTTP или HTTPS.';
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        feedback.textContent = 'Ссылка скопирована. Личные данные не передаются.';
      } catch {
        feedback.textContent = 'Скопируйте ссылку вручную:';
        const copy = document.createElement('input');
        copy.readOnly = true;
        copy.value = url;
        copy.setAttribute('aria-label', 'Ссылка на план');
        feedback.append(copy); copy.focus(); copy.select();
      }
    });
  }
  if (typeof window !== 'undefined') window.EnduroRidePlanner = { render };
  if (typeof module !== 'undefined') module.exports = { buildPlan, content, path, shareUrl, estimate, contact, moscowDay };
})();
