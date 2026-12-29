/* ENDURO.PULSE. Pure ride planner calculations, filtering, and link helpers. */
(function (root) {
  'use strict';
  const regions = { north: 'Север', south: 'Юг', west: 'Запад', east: 'Восток' };
  const bikeTypes = { pit: 'Питбайк', enduro: 'Эндуро', cross: 'Кроссовый', full: 'Полноразмерный', tour: 'Турэндуро' };
  const eventLevelMap = {
    beginner: ['beginner'],
    medium: ['medium', 'light'],
    hard: ['hard', 'pro']
  };
  const amount = value => /^[0-9]{1,7}$/.test(String(value ?? '')) ? Number(value) : null;
  const html = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const money = n => Number(n).toLocaleString('ru-RU') + '\u00a0₽';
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
  function breakdown(f, rent, own, guideExtra = 0) {
    const rented = f.people - f.own;
    const extra = amount(guideExtra) || 0;
    const rates = [[rented, amount(rent), 'Прокат'], [f.own, amount(own), 'Свой байк']].filter(([n]) => n);
    const hasNull = rates.some(([, price]) => price === null);
    const baseTotal = hasNull ? null : rates.reduce((sum, [n, p]) => sum + n * p, 0);
    const total = baseTotal === null ? null : baseTotal + (rented > 0 ? extra : 0);
    const perRented = rented > 0 && amount(rent) !== null ? amount(rent) + extra / rented : amount(rent);
    const over = (rented > 0 && f.budget > 0 && perRented !== null && perRented > f.budget)
      || (f.own > 0 && f.budget > 0 && amount(own) !== null && amount(own) > f.budget);
    return { rates, guideExtra: rented > 0 ? extra : 0, total, average: total === null ? null : total / f.people, over };
  }
  function quoteText(q) {
    const lines = q.rates.map(([n, p, name]) => name + ' · ' + n + ' × ' + (p === null ? 'уточнить' : money(p)));
    if (q.guideExtra > 0) lines.push('Инструктор · ' + money(q.guideExtra));
    lines.push(q.total === null ? 'Итог нужно уточнить' : 'Всего ' + money(q.total) + ' · в среднем ' + money(Math.round(q.average * 100) / 100));
    if (q.over) lines.push('Лимит на человека превышен');
    return lines.join(' / ');
  }
  function criteria(query) {
    const read = key => query.get(key) || '';
    const people = Math.max(read('bike') === 'mixed' ? 2 : 1, amount(read('people')) || 1);
    const own = Math.min(people, amount(read('own')) ?? (read('bike') === 'own' ? people : read('bike') === 'mixed' ? 1 : 0));
    const bike = own === people ? 'own' : own ? 'mixed' : 'rent';
    return {
      bike, people, own,
      duration: [60, 90, 120, 180, 240, 300, 1440].includes(+read('duration')) ? +read('duration') : 0,
      type: Object.hasOwn(bikeTypes, read('type')) ? read('type') : '',
      gear: read('gear') === '1' ? 1 : 0,
      guide: read('guide') === '1' ? 1 : 0,
      region: Object.hasOwn(regions, read('region')) ? read('region') : '',
      day: validDay(read('day')) ? read('day') : '',
      budget: /^[1-9]\d{0,6}$/.test(read('budget')) ? Number(read('budget')) : 0,
      level: ['beginner', 'medium', 'hard'].includes(read('level')) ? read('level') : ''
    };
  }
  function path(filters, main, backup) {
    const params = new URLSearchParams();
    for (const key of ['bike', 'region', 'day', 'budget', 'level', 'people', 'own', 'duration', 'type', 'gear', 'guide']) {
      if (filters[key] && !(key === 'people' && filters[key] === 1)) params.set(key, filters[key]);
    }
    if (main) params.set('main', main.id);
    if (backup) params.set('backup', backup.id);
    else if (main) params.set('single', '1');
    return '#/ride?' + params;
  }
  function shareHash(plan) {
    const params = new URLSearchParams(path(plan.filters, plan.main, plan.backup).split('?')[1]);
    if (plan.mainRight && plan.backup) params.set('mainRight', '1');
    params.set('view', '1');
    for (const slot of ['main', 'backup']) {
      if (!plan[slot]) continue;
      for (const field of ['rent', 'own']) {
        const value = amount(plan[slot][field]);
        if (value !== null) params.set(slot + field, value);
      }
      const guideExtra = amount(plan[slot].guideExtra);
      if (guideExtra) params.set(slot + 'guide', guideExtra);
    }
    return '#/ride?' + params;
  }
  function shareUrl(page, plan) {
    const url = new URL(page);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.search = url.username = url.password = '';
    url.hash = shareHash(plan);
    return url.href;
  }
  function fitsDistrict(district, region) {
    if (!region) return true;
    const labels = String(district || '').split('/').map(value => value.trim());
    const label = /^Москва$/i.test(labels[0]) ? labels[1] || labels[0] : labels[0];
    return ({ north: /Север/i, south: /Юг|Юго-/i, east: /Восток/i, west: /Запад/i })[region].test(label);
  }
  function publishedRentalPackage(row, day, now, filters) {
    const age = now - Date.parse(row?.checkedAt || '');
    if (row?.status !== 'ok' || !(age >= 0 && age <= 24 * 3600000) || !Array.isArray(row.tariffs)) return null;
    const weekday = day ? new Date(day + 'T12:00:00Z').getUTCDay() : null;
    const packages = row.tariffs.filter(t =>
      (!t.weekendOnly || weekday === null || weekday === 0 || weekday === 6) &&
      (!filters.duration || t.durationMinutes === filters.duration) &&
      (!filters.type || ((filters.type !== 'enduro' || t.bikeClass !== 'Турэндуро') &&
        [t.label, t.bikeClass].join(' ').toLowerCase().includes(bikeTypes[filters.type].toLowerCase()))) &&
      !(filters.level === 'beginner' && /опытн/i.test(t.label))
    ).map(tariff => {
      const positive = n => Number.isSafeInteger(n) && n > 0;
      const stated = [tariff.weekdayPrice, tariff.weekendPrice, tariff.price].filter(positive);
      const price = weekday === null ? (stated.length ? Math.min(...stated) : null)
        : ((weekday === 0 || weekday === 6 || (weekday === 5 && tariff.fridayWeekend)) ? tariff.weekendPrice : tariff.weekdayPrice) ?? tariff.price ?? null;
      return { tariff, price };
    }).filter(entry => Number.isSafeInteger(entry.price) && entry.price > 0);
    return packages.sort((a, b) => a.price - b.price)[0] || null;
  }
  function eventMatches(e, f, today) {
    const start = e.startDate, end = validDay(e.endDate) ? e.endDate : start;
    if (!validDay(start) || end < today || end < start || (f.day && (start > f.day || end < f.day))) return false;
    if (f.level) {
      const allowed = eventLevelMap[f.level] || [f.level];
      const matchesLevel = allowed.includes(e.level) || (Array.isArray(e.levels) && e.levels.some(lv => allowed.includes(lv)));
      if (!matchesLevel) return false;
    }
    if (!(e.isMskMo || / МО$/.test(e.type) || /^(Москва|Московская область|МО)$/i.test((e.region || '').trim()) || e.city === 'Москва')) return false;
    if (!f.region) return true;
    const { lat, lng } = e.coords || {};
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return fitsDistrict(e.district, f.region);
    const y = lat - 55.7558, x = (lng - 37.6173) * Math.cos(55.7558 * Math.PI / 180);
    return f.region === (Math.abs(y) > Math.abs(x) ? (y > 0 ? 'north' : 'south') : (x > 0 ? 'east' : 'west'));
  }
  function buildPlan({ search, rentals = [], events = [], now = Date.now() }, today = moscowDay()) {
    const filters = criteria(search), f = filters;
    const readonly = search.get('view') === '1';
    const listings = [];
    const linked = id => readonly && (search.get('main') === id || search.get('backup') === id);
    const rentedCount = Math.max(0, f.people - f.own);
    if (readonly || !f.day || f.day >= today) {
      if (f.bike === 'own') {
        for (const ev of events.filter(e => readonly ? linked(e.id) && validDay(e.startDate) : eventMatches(e, f, today)).sort((a, b) => a.startDate.localeCompare(b.startDate))) {
          if (!identifier(ev.id)) continue;
          const range = validDay(ev.endDate) && ev.endDate !== ev.startDate;
          listings.push({
            id: ev.id, title: ev.title, where: ev.location || ev.city,
            when: dayLabel(ev.startDate) + (range ? ' – ' + dayLabel(ev.endDate) : ''),
            format: [ev.type, ev.levelLabel].filter(Boolean).join(' · '),
            note: ev.details?.cost || 'Взнос уточняйте у организатора', url: ev.url, event: true, location: ev.coords || ev.location || ev.city
          });
        }
      } else {
        for (const r of rentals) {
          if (!identifier(r.id)) continue;
          if (readonly ? !linked(r.id) : (!fitsDistrict(r.district, f.region) || ((f.level === 'beginner' || f.guide) && !r.hasGuide) || (f.gear && !r.hasGear))) continue;
          const month = Number((f.day || today).slice(5, 7));
          const outsideSeason = r.season === 'summer' && (month < 6 || month > 8);
          const weekday = f.day ? new Date(f.day + 'T12:00:00Z').getUTCDay() : null;
          const outsideWeekend = weekday !== null && weekday !== 6 && weekday !== 0 && r.liveTariffs?.tariffs?.length
            && r.liveTariffs.tariffs.every(t => t.weekendOnly === true);
          if (!readonly && (outsideSeason || outsideWeekend)) continue;
          const observed = r.liveTariffs;
          const published = outsideSeason || outsideWeekend ? null : publishedRentalPackage(observed, f.day, now, f);
          if ((f.type || f.duration) && !published && !readonly) continue;
          const guideFee = f.guide && published?.tariff.instructorHourlyPrice
            ? Math.round(published.tariff.instructorHourlyPrice * published.tariff.durationMinutes / 60) : 0;
          const multiRenter = rentedCount > 1;
          const rent = published ? published.price + (multiRenter ? 0 : guideFee) : null;
          const guideExtra = published && multiRenter ? guideFee : 0;
          const perPersonCost = published ? published.price + (rentedCount > 0 ? guideFee / rentedCount : guideFee) : null;
          const minimum = Number.isFinite(r.minPrice) && r.minPrice > 0 ? r.minPrice : null;
          const priceText = published
            ? [published.tariff.label || 'Тариф клуба',
              published.tariff.durationMinutes === 1440 ? 'сутки' : published.tariff.durationMinutes ? published.tariff.durationMinutes + ' мин' : '',
              (published.tariff.fromPrice || (!f.day && published.tariff.weekdayPrice !== published.tariff.weekendPrice)
                ? 'от ' : '') + money(published.price),
              guideFee ? 'инструктор учтён один раз ' + money(guideFee) : published.tariff.instructorHourlyPrice ? 'инструктор отдельно ' + money(published.tariff.instructorHourlyPrice) + '/ч' : '',
              published.tariff.instructorHourlyPrice ? '' : observed.note?.replace(/\.$/, ''),
              'Цена из прайса. Места уточните у клуба.'].filter(Boolean).join(' · ')
            : outsideWeekend ? 'Тур проходит только по выходным. Уточните дату у клуба.' : r.seasonNote || 'Уточнить цену' + (r.priceNote || minimum ? ' · ориентир каталога: ' + (r.priceNote || 'от ' + money(minimum)) : '');
          const rank = f.budget ? (published ? (perPersonCost <= f.budget ? 0 : 2) : 1) : 0;
          listings.push({
            id: r.id, title: r.name, where: r.district,
            when: f.day ? 'Желаемая дата: ' + dayLabel(f.day) : 'Дату согласуйте с клубом',
            format: [r.hasGear && 'Экип', r.hasGuide && 'Гид'].filter(Boolean).join(' · ') || 'Уточнить у клуба',
            note: priceText, budgetStatus: f.budget ? (rank === 0 ? 'Базовый тариф в бюджете' :
              rank === 2 ? 'В проверенном прайсе выше бюджета' : 'Бюджет нужно уточнить') : '',
            rank, rent, guideExtra, deposit: published?.tariff.deposit || null,
            location: Number.isFinite(r.lat) && Number.isFinite(r.lng) ? { lat: r.lat, lng: r.lng } : r.address,
            photo: r.photo, url: observed?.sourceUrl || r.website || r.sources?.[0]?.url
          });
        }
      }
    }
    if (f.bike !== 'own' && f.budget) listings.sort((first, second) => first.rank - second.rank);
    const find = key => listings.find(entry => entry.id === search.get(key));
    const main = search.has('main') ? find('main') : listings.find(o => o.id !== search.get('backup'));
    let backup = search.get('single') === '1' ? undefined : search.has('backup') ? find('backup') : listings.find(o => o !== main);
    if (backup === main) backup = undefined;
    const missing = (search.has('main') && !main) || (search.has('backup') && !backup);
    const plan = { filters, listings, main, backup, missing, today, readonly };
    if (main && backup && search.get('mainRight') === '1') plan.mainRight = true;
    if (readonly) for (const slot of ['main', 'backup']) {
      if (!plan[slot]) continue;
      for (const key of ['own', 'rent']) plan[slot][key] = amount(search.get(slot + key));
      plan[slot].guideExtra = amount(search.get(slot + 'guide')) || 0;
    }
    return plan;
  }
  function contact(offer) {
    const local = '#/' + (offer.event ? 'events' : 'rentals') + '/' + encodeURIComponent(offer.id);
    try {
      const u = new URL(offer.url);
      if (u.protocol === 'https:' && !u.username && !u.password) return { url: u.href, external: true, local };
    } catch { /* The catalogue card is the fallback contact. */ }
    return { url: local, external: false, local };
  }
  function estimate(amounts) {
    return amounts.every(v => /^\d{1,7}$/.test(v)) ? amounts.reduce((s, v) => s + Number(v), 0) : null;
  }

  const api = {
    regions, bikeTypes, amount, html, money, dayLabel, moscowDay, breakdown, quoteText,
    criteria, path, shareHash, shareUrl, buildPlan, contact, estimate
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.EnduroRidePlannerCalc = api;
})(globalThis);
