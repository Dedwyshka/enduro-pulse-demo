/* ENDURO.PULSE. A plan is an invitation to compare, not a reservation. */
(function () {
  'use strict';
  const calc = globalThis.EnduroRidePlannerCalc || (typeof require === 'function' ? require('./ride-planner-calc.js') : null);
  if (!calc) throw new Error('EnduroRidePlannerCalc is not loaded');
  const {
    regions, bikeTypes, amount, html, money, dayLabel, moscowDay, breakdown, quoteText,
    criteria, path, shareHash, shareUrl, buildPlan, contact, estimate
  } = calc;

  function field(key, label, values, active) {
    return '<label>' + html(label) + '<select id="ep-r-' + key + '" name="' + key + '">' +
      Object.entries(values).map(([v, s]) => '<option value="' + html(v) + '"' +
        (active === v ? ' selected' : '') + '>' + html(s) + '</option>').join('') + '</select></label>';
  }
  function controls(f, today) {
    return `<form class="ep-r-filters">
      <label>Всего райдеров<input name="people" type="number" min="1" max="9999999" required value="${f.people}"></label>
      <label>Со своим байком<input name="own" type="number" min="0" max="${f.people}" required value="${f.own}"></label>
      <span data-rented>Нужен прокат · ${f.people - f.own}</span>
      ${field('region', 'Направление', { '': 'Москва и МО', ...regions }, f.region)}
      <label>Когда<input name="day" type="date" min="${today}" value="${f.day}"></label>
      ${field('level', 'Уровень', { '': 'Любой', beginner: 'Новичок', medium: 'Средний', hard: 'Опытный' }, f.level)}
      <label>Бюджет на одного, ₽<input name="budget" type="number" step="1" min="1" max="9999999" placeholder="Любой" value="${f.budget || ''}"></label>
      ${field('duration', 'Длительность проката', { '': 'Любая', 60: '1 час', 90: '1,5 часа', 120: '2 часа', 180: '3 часа', 240: '4 часа', 300: '5 часов', 1440: 'Сутки' }, String(f.duration || ''))}
      ${field('type', 'Тип проката', { '': 'Любой', ...bikeTypes }, f.type)}
      ${field('gear', 'Экипировка', { '': 'Неважно', '1': 'Нужна' }, String(f.gear || ''))}
      ${field('guide', 'Инструктор', { '': 'Неважно', '1': 'Нужен' }, String(f.guide || ''))}
      <button class="btn btn-primary" type="submit">Подобрать</button>
      <a class="btn" href="#/ride">Сбросить</a>
    </form>`;
  }
  function choice(plan, slot) {
    const { filters: f, listings, main, backup } = plan;
    const first = slot === 'main', item = plan[slot], other = first ? backup : main;
    const available = listings.filter(o => o !== other);
    const select = field(slot, first ? 'Основной вариант' : 'План Б',
      Object.fromEntries([...(!first ? [['', 'Без запасного']] : !item ? [['', 'Выберите вариант']] : []), ...available.map(o => [o.id, o.title + (o.budgetStatus ? ' · ' + o.budgetStatus : '')])]), item?.id || '');
    if (!item) return `<article class="ep-r-option">${select}<p>${first ? 'Вариант недоступен. Выберите другой.' : 'Можно сохранить только основной вариант.'}</p></article>`;
    const { local, url, external } = contact(item);
    const where = item.location;
    const point = Number.isFinite(where?.lat) && Number.isFinite(where?.lng) ? where.lat + ',' + where.lng : typeof where === 'string' ? where : '';
    const route = point ? 'https://yandex.ru/maps/?rtext=~' + encodeURIComponent(point) : '';
    const cost = breakdown(f, item.rent, item.own, item.guideExtra || 0);
    const photo = /^\.\/assets\/rentals\/[\w-]+\.(jpg|png|webp)$/i.test(item.photo || '')
      ? `<img alt="" src="${html(item.photo)}" width="100" height="82">` : '';
    const rate = cost.average === null ? 'Цена на человека по запросу' : money(Math.round(cost.average * 100) / 100) + ' на человека';
    const switcher = !first && !plan.readonly
      ? `<a class="ep-choose" href="${html(path(f, item, main) + (plan.mainRight || !main ? '' : '&mainRight=1'))}">Сделать основным</a>`
      : '';
    return `<article class="ep-r-option ep-trip ${first ? 'ep-r-picked' : 'ep-spare'}">
      ${photo}
      <div class="ep-trip-body">
        <div class="ep-r-top">${switcher || `<span>${first ? 'Основной вариант' : 'План Б'}</span>`}
          ${plan.readonly ? '' : `<details class="ep-change"><summary>Заменить</summary>${select}</details>`}</div>
        <div class="ep-name"><h2><a href="${html(local)}">${html(item.title)}</a></h2>
          <p>${html(item.where)}${item.event ? ' · ' + html(item.when) : ''}</p></div>
        <div class="ep-price"><small>За компанию · ${f.people} чел.</small>
          <strong data-price>${cost.total === null ? 'Уточнить' : money(cost.total)}</strong>
          <span data-average>${html(rate)}</span></div>
        <div class="ep-r-actions">
          <button type="button" class="btn" data-toggle-trip aria-expanded="false" aria-controls="ep-details-${slot}">Условия и расчёт</button>
          <a class="source-link" href="${html(url)}" ${external ? 'target="_blank" rel="noopener noreferrer"' : ''}>${item.event ? 'Источник события' : 'Контакты организатора'}</a>
        </div>
      </div>
      <div id="ep-details-${slot}" class="ep-trip-info" hidden>
      <dl>
        <div><dt>Дата</dt><dd>${html(item.when)}</dd></div>
        <div><dt>${item.event ? 'Формат' : 'На базе'}</dt><dd>${html(item.format)}</dd></div>
        <div><dt>${plan.readonly ? 'Сейчас в каталоге' : item.event ? 'Взнос' : 'Тариф'}</dt><dd>${html(item.note)}</dd></div>
        ${!plan.readonly && item.budgetStatus ? '<div><dt>Бюджет</dt><dd>' + html(item.budgetStatus) + '</dd></div>' : ''}
        ${f.bike === 'mixed' ? '<div><dt>Свой байк</dt><dd>Уточнить допуск и стоимость</dd></div>' : ''}
        <div><dt>${item.event ? 'Допуск' : 'Залог'}</dt><dd>${item.deposit ? html(money(item.deposit)) + ' за мотоцикл, отдельно' : 'Уточнить у ' + (item.event ? 'организатора' : 'клуба')}</dd></div>
      </dl>
      <div class="ep-r-estimate" data-slot="${slot}">
        <small>${plan.readonly ? 'Расчёт автора ссылки · цены уточнить' : 'Стоимость на компанию'}</small>
        <strong data-quote-total>${cost.total === null ? 'Уточнить' : money(cost.total)}</strong>
        <p data-breakdown aria-live="polite">${html(quoteText(cost))}</p>
        <p>${item.deposit ? 'Залог не входит в стоимость. Условия возврата уточни у клуба.' : 'Доплаты и залог уточни отдельно.'} Места подтверждает организатор.</p>
        ${plan.readonly ? '' : `<details><summary>Посчитать по ответу организатора</summary>
          <p>Введи полную цену на одного с доплатами, без возвратного залога. В ссылку попадут только суммы и условия.</p>
          ${cost.rates.map(([, p, label]) => `<label>${label}, ₽<input type="number" min="0" max="9999999" value="${p ?? ''}" data-quote="${label === 'Прокат' ? 'rent' : 'own'}"></label>`).join('')}
        </details>`}
      </div>
      <div class="ep-r-actions">
        ${route ? `<a class="source-link" target="_blank" rel="noopener noreferrer" href="${html(route)}">Построить маршрут</a>` : 'Точку старта уточни у организатора'}
      </div>
      </div>
    </article>`;
  }
  function content(plan) {
    const { listings, filters: f, main, backup, missing, today } = plan;
    const own = f.bike === 'own';
    let note = own ? 'События Москвы и МО из календаря. Допуск со своим байком и места уточните у организатора.'
      : 'Прокаты из каталога, не подтверждённые слоты. Уточните места, доплаты и стоимость на вашу дату.';
    if (!own && f.level === 'beginner') note += ' Отобраны базы с гидом. Готовность принять новичка нужно проверить.';
    if (!own && f.level && f.level !== 'beginner') note += ' Сложность маршрута уточни у инструктора.';
    if (f.budget) note += own ? ' Взносы не стандартизированы: бюджет указан как ориентир, события не отсеивались по цене.'
      : ' Подходящие по подтверждённому прайсу идут первыми. Непроверенные и выше бюджета отмечены отдельно.';
    if (plan.readonly) {
      const conditions = [regions[f.region], f.day && dayLabel(f.day), { beginner: 'Новичок', medium: 'Средний', hard: 'Опытный' }[f.level],
        bikeTypes[f.type], f.duration === 1440 ? 'Сутки' : f.duration && f.duration + ' мин', f.gear && 'Нужна экипировка', f.guide && 'Нужен инструктор'].filter(Boolean);
      note = [...conditions, f.day && f.day < today ? 'Выбранная дата уже прошла.' : 'Проверь условия и наличие мест у организатора.'].join(' · ');
    }
    const intro = `<section class="ep-ride" aria-labelledby="ep-r-title">
      <div class="ep-r-top"><div><h1 id="ep-r-title">Мой выезд</h1>
        <p>${plan.readonly ? 'План для просмотра. Суммы указал автор ссылки.' : 'Цены ориентировочные. Места уточни у организатора.'}</p></div>
        ${main && !plan.readonly ? `<div class="ep-r-actions">
          <button type="button" class="btn" data-save-plan ${missing ? 'disabled' : ''}>Сохранить выезд</button>
          <button type="button" class="btn" data-share ${missing ? 'disabled' : ''}>Скопировать ссылку</button>
        </div>` : ''}</div>
      ${plan.readonly ? '' : '<div role="status" data-feedback></div>'}
      ${plan.readonly ? `<p>Райдеров · ${f.people}, со своей техникой · ${f.own}. ${f.budget ? 'Лимит на человека ' + money(f.budget) : ''}</p>` : `<details class="ep-settings"><summary>
        <span><small>Когда</small>${f.day ? html(dayLabel(f.day)) : 'Любая дата'}</span>
        <span><small>Направление</small>${html(regions[f.region] || 'Москва и МО')}</span>
        <span><small>Компания</small>${f.people} чел. · прокат для ${f.people - f.own}</span>
        <b>Все условия</b></summary>${controls(f, today)}</details><div data-plans></div>`}
      ${missing ? '<p class="ep-r-warning" role="status">Не все варианты из ссылки доступны с этими условиями. Проверьте выбор.</p>' : ''}
    `;
    function cards() {
      const slots = plan.mainRight ? ['backup', 'main'] : ['main', 'backup'];
      return slots.filter(slot => plan.readonly ? plan[slot] : slot === 'main' || backup || listings.length > 1)
        .map(slot => choice(plan, slot)).join('');
    }
    if (plan.readonly) {
      const available = cards();
      return intro + '<p class="ep-r-context">' + html(note) + '</p>' + (available ? '<div class="ep-r-pair">' + available + '</div>' : '<p>Варианты недоступны. Уточни план у автора.</p>') + '</section>';
    }
    const hasFilters = Boolean(f.day || f.region || f.budget || f.level || f.duration || f.type || f.gear || f.guide);
    if (!listings.length) return intro + `<div class="ep-r-empty">
        <h2>${f.day && f.day < today ? 'Выбранная дата уже прошла' : 'Нет подходящих вариантов'}</h2>
        <p>${own ? 'Попробуйте другие даты или проверьте весь календарь.' : 'Измените направление или бюджет.'}</p>
        <div class="ep-r-actions">${hasFilters
          ? `<a class="btn btn-primary" href="${html(path({ bike: f.bike, people: f.people, own: f.own }))}">Снять фильтры</a>` : ''}
          <a class="btn" href="${own ? '#/events' : '#/rentals'}">${own ? 'Весь календарь' : 'Все прокаты'}</a>
        </div></div></section>`;
    return intro + `<details class="ep-r-context"><summary>Как подобраны варианты · ${listings.length}</summary><b>${own ? 'Событий' : 'Баз'}: ${listings.length}.</b> ${note}</details>
      <div class="ep-r-pair">${cards()}</div>
      <p class="ep-r-caption">Ссылка содержит условия, варианты и суммы. Места не подтверждены. Отправка ссылки не бронирует выезд.</p>
    </section>`;
  }

  let nextFocus = '';
  const accounts = new WeakMap();
  const pendingSelection = new WeakMap();
  function setAccount(planner, nick) {
    accounts.get(planner)?.(nick);
  }
  function render(container, input) {
    const plan = buildPlan(input);
    // При смене основного варианта ручные цены остаются у своей базы.
    const transfer = pendingSelection.get(container);
    pendingSelection.delete(container);
    if (transfer && transfer.hash === window.location.hash && !plan.readonly) {
      for (const item of [plan.main, plan.backup]) {
        const previous = transfer.items.find(entry => entry?.id === item?.id);
        if (item && previous) {
          item.rent = previous.rent;
          item.own = previous.own;
          item.guideExtra = previous.guideExtra;
        }
      }
    }
    container.innerHTML = content(plan);
    const root = container.querySelector('.ep-ride');
    root.querySelectorAll('[data-toggle-trip]').forEach(button => {
      button.addEventListener('click', () => {
        const panel = root.querySelector('#' + button.getAttribute('aria-controls'));
        panel.hidden = !panel.hidden;
        button.setAttribute('aria-expanded', String(!panel.hidden));
        button.textContent = panel.hidden ? 'Условия и расчёт' : 'Свернуть';
      });
    });
    if (plan.readonly) return;
    root.querySelector('.ep-choose')?.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      pendingSelection.set(container, { hash: event.currentTarget.hash, items: [plan.main, plan.backup] });
    });
    const form = root.querySelector('form');
    root.addEventListener('input', event => {
      if (form.contains(event.target) || event.target.matches('[data-quote]')) root.dataset.edited = 'true';
    });
    const count = () => {
      form.elements.own.max = form.elements.people.value;
      root.querySelector('[data-rented]').textContent = 'Нужен прокат · ' + Math.max(0, +form.elements.people.value - Number(form.elements.own.value));
      for (const key of ['guide', 'type', 'gear', 'duration']) form.elements[key].disabled = +form.elements.people.value === +form.elements.own.value;
    };
    form.addEventListener('input', count);
    count();
    if (nextFocus) {
      const nextEl = root.querySelector('#ep-r-' + nextFocus);
      if (nextEl?.closest('details')) nextEl.closest('details').open = true;
      (nextEl?.matches('.cselect-native') ? nextEl.nextElementSibling : nextEl)?.focus({ preventScroll: true });
      nextFocus = '';
    }
    root.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const next = path(criteria(values));
      if (window.location.hash === next) render(container, input);
      else window.location.hash = next;
    });
    root.querySelectorAll('.ep-r-option select').forEach(select => {
      select.addEventListener('change', () => {
        const picked = plan.listings.find(o => o.id === select.value);
        if (!picked && select.name !== 'backup') return;
        const { main, backup } = { ...plan, [select.name]: picked };
        nextFocus = select.name;
        window.location.hash = path(plan.filters, main, backup) + (plan.mainRight && backup ? '&mainRight=1' : '');
      });
    });
    root.querySelectorAll('.ep-r-estimate').forEach(box => {
      box.addEventListener('input', () => {
        const item = plan[box.dataset.slot];
        for (const fEl of box.querySelectorAll('[data-quote]')) item[fEl.dataset.quote] = amount(fEl.value);
        item.guideExtra = 0;
        const q = breakdown(plan.filters, item.rent, item.own, item.guideExtra);
        box.querySelector('[data-quote-total]').textContent = q.total === null ? 'Уточнить' : money(q.total);
        box.querySelector('[data-breakdown]').textContent = quoteText(q);
        const trip = box.closest('.ep-trip');
        trip.querySelector('[data-price]').textContent = box.querySelector('[data-quote-total]').textContent;
        trip.querySelector('[data-average]').textContent = q.average === null ? 'Цена на человека по запросу' : money(Math.round(q.average * 100) / 100) + ' на человека';
      });
    });
    let account = input.account;
    const storageKey = () => 'ep-saved-rides-v1:' + JSON.stringify(account || null);
    const saved = root.querySelector('[data-plans]');
    function plans() {
      const rows = JSON.parse(localStorage.getItem(storageKey()) || '[]');
      if (!Array.isArray(rows)) throw Error('Некорректные данные');
      return rows;
    }
    function display() {
      const rows = plans().filter(row => typeof row.hash === 'string' && row.hash.startsWith('#/ride?'));
      saved.innerHTML = rows.length ? `<details class="club-panel"><summary>Сохранённые выезды · ${rows.length}</summary>
        <p>Хранятся в этом браузере${account ? ' для текущего профиля' : ' в гостевом режиме'}.</p>
        ${rows.map(row => `<a class="link-btn" href="${html(row.hash)}">${html(row.title)}</a>`).join('')}</details>` : '';
    }
    function refreshPlans() {
      try { display(); } catch { saved.textContent = 'Сохранённые выезды недоступны в этом браузере.'; }
    }
    accounts.set(root, nick => {
      if (nick === account) return;
      account = nick;
      refreshPlans();
    });
    refreshPlans();
    root.querySelector('[data-save-plan]')?.addEventListener('click', () => {
      const feedback = root.querySelector('[data-feedback]');
      try {
        const hash = shareHash(plan);
        const title = [plan.filters.day, plan.main.title, plan.backup?.title, plan.filters.people + ' чел.'].filter(Boolean).join(' · ');
        const rows = plans();
        if (!rows.some(row => row.hash === hash)) localStorage.setItem(storageKey(), JSON.stringify([{ hash, title }, ...rows]));
        display(); window.EnduroDiagnostics?.count('ride_save'); feedback.textContent = 'Выезд сохранён в этом браузере.';
      } catch { feedback.textContent = 'Не удалось сохранить выезд. Проверь хранилище браузера.'; }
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
  if (typeof window !== 'undefined') window.EnduroRidePlanner = { render, setAccount };
  if (typeof module !== 'undefined') module.exports = { buildPlan, content, path, shareUrl, estimate, contact, moscowDay, breakdown };
})();
