/* ENDURO.PULSE. A plan is an invitation to compare, not a reservation. */
(function () {
  'use strict';
  const regions = { north: 'Север', south: 'Юг', west: 'Запад', east: 'Восток' };
  const bikeTypes={pit:"Питбайк",enduro:"Эндуро",cross:"Кроссовый",full:"Полноразмерный",tour:"Турэндуро"};
  const amount=value=>/^[0-9]{1,7}$/.test(String(value??""))?Number(value):null;
  function breakdown(f, rent, own) {
    const rented=f.people-f.own;
    const rates=[[rented,amount(rent),"Прокат"],[f.own,amount(own),"Свой байк"]].filter(([n])=>n);
    const total=rates.some(([,price])=>price===null)?null:rates.reduce((sum,[n,p])=>sum+n*p,0);
    return {rates,total,average:total===null?null:total/f.people,over:rates.some(([,p])=>f.budget>0&&p>f.budget)};
  }
  function quoteText(q) {
    const lines=q.rates.map(([n,p,name])=>name+" · "+n+" × "+(p===null?"уточнить":money(p)));
    lines.push(q.total===null?"Итог нужно уточнить":"Всего "+money(q.total)+" · в среднем "+money(Math.round(q.average*100)/100));
    if(q.over)lines.push("Лимит на человека превышен");
    return lines.join(" / ");
  }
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
  function criteria(query) {
    const read = key => query.get(key) || '';
    const people=Math.max(read("bike")==="mixed"?2:1,amount(read("people"))||1);
    const own=Math.min(people,amount(read("own"))??(read("bike")==="own"?people:read("bike")==="mixed"?1:0));
    const bike=own===people?"own":own?"mixed":"rent";
    return {
      bike,people,own,
      duration:[60,90,120,180,240,300,1440].includes(+read("duration"))?+read("duration"):0,
      type:Object.hasOwn(bikeTypes,read("type"))?read("type"):"",
      gear:read("gear")==="1"?1:0,guide:read("guide")==="1"?1:0,
      region: Object.hasOwn(regions, read('region')) ? read('region') : '',
      day: validDay(read('day')) ? read('day') : '',
      budget: /^[1-9]\d{0,6}$/.test(read('budget')) ? Number(read('budget')) : 0,
      level: ['beginner','medium','hard'].includes(read('level')) ? read('level') : ''
    };
  }
  function path(filters, main, backup) {
    const params = new URLSearchParams();
    for (const key of ['bike', 'region', 'day', 'budget', 'level', 'people','own','duration','type','gear','guide']) {
      if (filters[key] && !(key === 'people' && filters[key] === 1)) params.set(key, filters[key]);
    }
    if (main) params.set('main', main.id);
    if (backup) params.set('backup', backup.id);
    else if(main)params.set('single','1');
    return '#/ride?' + params;
  }
  function shareUrl(page, plan) {
    const url = new URL(page);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.search = url.username = url.password = '';
    const params=new URLSearchParams(path(plan.filters,plan.main,plan.backup).split("?")[1]);
    params.set("view","1");
    for(const slot of ["main","backup"]){
      if(!plan[slot])continue;
      for(const field of ["rent","own"]){
        const value=amount(plan[slot][field]);
        if(value!==null)params.set(slot+field,value);
      }
    }
    url.hash="#/ride?"+params;
    return url.href;
  }
  function fitsDistrict(district, region) {
    if (!region) return true;
    const labels = String(district || '').split('/').map(value => value.trim());
    const label = /^Москва$/i.test(labels[0]) ? labels[1] || labels[0] : labels[0];
    return ({ north: /Север/i, south: /Юг|Юго-/i, east: /Восток/i, west: /Запад/i })[region].test(label);
  }

  function publishedRentalPackage(row, day, now, filters) {
    const age = now - Date.parse(row?.checkedAt || "");
    if (row?.status !== "ok" || !(age >= 0 && age <= 24 * 3600000) || !Array.isArray(row.tariffs)) return null;
    const weekday = day ? new Date(day + "T12:00:00Z").getUTCDay() : null;
    const packages = row.tariffs.filter(t=>
      (!t.weekendOnly||weekday===null||weekday===0||weekday===6)&&
      (!filters.duration||t.durationMinutes===filters.duration)&&
      (!filters.type||((filters.type!=="enduro"||t.bikeClass!=="Турэндуро")&&
        [t.label,t.bikeClass].join(" ").toLowerCase().includes(bikeTypes[filters.type].toLowerCase())))&&
      !(filters.level==="beginner"&&/опытн/i.test(t.label))
    ).map(tariff => {
      const positive = n => Number.isSafeInteger(n) && n > 0;
      const stated = [tariff.weekdayPrice, tariff.weekendPrice, tariff.price].filter(positive);
      const price = weekday === null ? (stated.length ? Math.min(...stated) : null)
        : ((weekday === 0 || weekday === 6 || (weekday===5 && tariff.fridayWeekend)) ? tariff.weekendPrice : tariff.weekdayPrice) ?? tariff.price ?? null;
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
    const readonly=search.get('view')==='1';
    const listings = [];
    const linked=id=>readonly&&(search.get("main")===id||search.get("backup")===id);
    if (readonly || !f.day || f.day >= today) {
      if (f.bike === 'own') {
        for (const ev of events.filter(e => readonly?linked(e.id)&&validDay(e.startDate):eventMatches(e, f, today)).sort((a,b) => a.startDate.localeCompare(b.startDate))) {
          if (!identifier(ev.id)) continue;
          const range = validDay(ev.endDate) && ev.endDate !== ev.startDate;
          listings.push({id: ev.id, title: ev.title, where: ev.location || ev.city,
            when: dayLabel(ev.startDate) + (range ? ' – ' + dayLabel(ev.endDate) : ''),
            format: [ev.type, ev.levelLabel].filter(Boolean).join(' · '),
            note: ev.details?.cost || 'Взнос уточняйте у организатора', url: ev.url, event: true, location:ev.coords||ev.location||ev.city});
        }
      } else {
        for (const r of rentals) {
          if(!identifier(r.id))continue;
          if(readonly?!linked(r.id):(!fitsDistrict(r.district, f.region)||((f.level==="beginner"||f.guide)&&!r.hasGuide)||(f.gear&&!r.hasGear)))continue;
          const month=Number((f.day||today).slice(5,7));
          const outsideSeason=r.season==="summer" && (month<6||month>8);
          const weekday=f.day?new Date(f.day+"T12:00:00Z").getUTCDay():null;
          const outsideWeekend=weekday!==null&&weekday!==6&&weekday!==0&&r.liveTariffs?.tariffs?.length
            && r.liveTariffs.tariffs.every(t=>t.weekendOnly===true);
          if (!readonly && (outsideSeason||outsideWeekend)) continue;
          const observed = r.liveTariffs;
          const published = outsideSeason||outsideWeekend?null:publishedRentalPackage(observed, f.day, now,f);
          if((f.type||f.duration)&&!published&&!readonly)continue;
          const guideFee=f.guide&&published?.tariff.instructorHourlyPrice?published.tariff.instructorHourlyPrice*published.tariff.durationMinutes/60:0;
          const rent=published?published.price+guideFee:null;
          const minimum = Number.isFinite(r.minPrice) && r.minPrice > 0 ? r.minPrice : null;
          const priceText = published
            ? [published.tariff.label || 'Тариф клуба',
               published.tariff.durationMinutes===1440 ? 'сутки' : published.tariff.durationMinutes ? published.tariff.durationMinutes + ' мин' : '',
               (published.tariff.fromPrice || (!f.day && published.tariff.weekdayPrice !== published.tariff.weekendPrice)
                 ? 'от ' : '') + money(published.price),
               guideFee ? 'инструктор учтён один раз '+money(guideFee) : published.tariff.instructorHourlyPrice ? 'инструктор отдельно ' + money(published.tariff.instructorHourlyPrice) + '/ч' : '',
               published.tariff.instructorHourlyPrice ? '' : observed.note?.replace(/\.$/, ''),
               'Цена из прайса. Места уточните у клуба.'].filter(Boolean).join(' · ')
            : outsideWeekend ? 'Тур проходит только по выходным. Уточните дату у клуба.' : r.seasonNote || 'Уточнить цену' + (r.priceNote || minimum ? ' · ориентир каталога: ' + (r.priceNote || 'от ' + money(minimum)) : '');
          // A legacy minimum cannot rule out a club. Keep uncertain and above-budget prices visibly separate.
          const rank = f.budget ? (published ? (rent <= f.budget ? 0 : 2) : 1) : 0;
          listings.push({ id: r.id, title: r.name, where: r.district,
            when: f.day ? 'Желаемая дата: ' + dayLabel(f.day) : 'Дату согласуйте с клубом',
            format: [r.hasGear && 'Экип', r.hasGuide && 'Гид'].filter(Boolean).join(' · ') || 'Уточнить у клуба',
            note: priceText, budgetStatus: f.budget ? (rank === 0 ? 'Базовый тариф в бюджете' :
              rank === 2 ? 'В проверенном прайсе выше бюджета' : 'Бюджет нужно уточнить') : '',
            rank, rent, deposit:published?.tariff.deposit || null, location:Number.isFinite(r.lat)&&Number.isFinite(r.lng)?{lat:r.lat,lng:r.lng}:r.address, photo: r.photo, url: observed?.sourceUrl || r.website || r.sources?.[0]?.url });
        }
      }
    }
    if (f.bike !== "own" && f.budget) listings.sort((first,second)=>first.rank-second.rank);
    // Never silently switch a shared plan to another club when the original has gone missing.
    const find = key => listings.find(entry => entry.id === search.get(key));
    const main = search.has('main') ? find('main') : listings.find(o => o.id !== search.get('backup'));
    let backup = search.get('single')==='1' ? undefined : search.has('backup') ? find('backup') : listings.find(o => o !== main);
    if (backup === main) backup = undefined;
    const missing = (search.has('main') && !main) || (search.has('backup') && !backup);
    const plan={filters,listings,main,backup,missing,today,readonly};
    if(readonly)for(const slot of ["main","backup"]){
      if(!plan[slot])continue;
      for(const key of ["own","rent"])plan[slot][key]=amount(search.get(slot+key));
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
  function field(key, label, values, active) {
    return '<label>' + html(label) + '<select id="ep-r-' + key + '" name="' + key + '" data-ride-native>' +
      Object.entries(values).map(([v, s]) => '<option value="' + html(v) + '"' +
        (active === v ? ' selected' : '') + '>' + html(s) + '</option>').join('') + '</select></label>';
  }
  function controls(f, today) {

    return `<form class="ep-r-filters">
      <label>Всего райдеров<input name="people" type="number" min="1" max="9999999" required value="${f.people}"></label>
      <label>Со своим байком<input name="own" type="number" min="0" max="${f.people}" required value="${f.own}"></label>
      <span data-rented>Нужен прокат · ${f.people-f.own}</span>
      ${field('region', 'Направление', { '': 'Москва и МО', ...regions }, f.region)}
      <label>Когда<input name="day" type="date" min="${today}" value="${f.day}"></label>
      ${field('level', 'Уровень', { '': 'Любой', beginner: 'Новичок',medium:'Средний',hard:'Опытный' }, f.level)}
      <label>Бюджет на одного, ₽<input name="budget" type="number" step="1" min="1" max="9999999" placeholder="Любой" value="${f.budget || ''}"></label>
      ${field("duration","Длительность проката",{"":"Любая",60:"1 час",90:"1,5 часа",120:"2 часа",180:"3 часа",240:"4 часа",300:"5 часов",1440:"Сутки"},String(f.duration||""))}
      ${field("type","Тип проката",{"":"Любой",...bikeTypes},f.type)}
      ${field("gear","Экипировка",{"":"Неважно","1":"Нужна"},String(f.gear||""))}
      ${field("guide","Инструктор",{"":"Неважно","1":"Нужен"},String(f.guide||""))}
      <button class="btn btn-primary" type="submit">Подобрать</button>
    </form>`;
  }
  function choice(plan, slot) {
    const { filters: f, listings, main, backup } = plan;
    const first = slot === 'main', item = plan[slot], other = first ? backup : main;
    const available = listings.filter(o => o !== other);
    const select = field(slot, first ? 'Основной вариант' : 'План Б',
      Object.fromEntries([...(!first ? [['','Без запасного']] : !item ? [['','Выберите вариант']] : []), ...available.map(o => [o.id,o.title + (o.budgetStatus ? " · " + o.budgetStatus : "")])]), item?.id || '');
    if (!item) return `<article class="ep-r-option">${select}<p>${first?"Вариант недоступен. Выберите другой.":"Можно сохранить только основной вариант."}</p></article>`;
    const {local,url,external}=contact(item);
    const where=item.location;
    const point=Number.isFinite(where?.lat)&&Number.isFinite(where?.lng)?where.lat+","+where.lng:typeof where==="string"?where:"";
    const route=point?"https://yandex.ru/maps/?rtext=~"+encodeURIComponent(point):"";
    const cost=breakdown(f,item.rent,item.own);
    const photo = /^\.\/assets\/rentals\/[\w-]+\.(jpg|png|webp)$/i.test(item.photo || '') ?
      `<img alt="" src="${html(item.photo)}" width="100" height="82">` : '';
    return `<article class="ep-r-option ${first ? 'ep-r-picked' : ''}">
      ${plan.readonly?(first?"Основной вариант":"План Б"):select}
      <div class="ep-r-summary">${photo}<div>
        <h2><a href="${html(local)}">${html(item.title)}</a></h2>
        <div>${html(item.where)}</div>
      </div></div>
      <dl>
        <div><dt>Дата</dt><dd>${html(item.when)}</dd></div>
        <div><dt>${item.event ? 'Формат' : 'На базе'}</dt><dd>${html(item.format)}</dd></div>
        <div><dt>${plan.readonly?'Сейчас в каталоге':item.event ? 'Взнос' : 'Тариф'}</dt><dd>${html(item.note)}</dd></div>
        ${!plan.readonly&&item.budgetStatus ? '<div><dt>Бюджет</dt><dd>' + html(item.budgetStatus) + '</dd></div>' : ''}
        ${f.bike === 'mixed' ? '<div><dt>Свой байк</dt><dd>Уточнить допуск и стоимость</dd></div>' : ''}
        <div><dt>${item.event ? 'Допуск' : 'Залог'}</dt><dd>${item.deposit?html(money(item.deposit))+" за мотоцикл, отдельно":"Уточнить у "+(item.event ? 'организатора' : 'клуба')}</dd></div>
      </dl>
      <div class="ep-r-estimate" data-slot="${slot}">
        <small>${plan.readonly?"Расчёт автора ссылки · цены уточнить":"Стоимость на компанию"}</small>
        <strong data-quote-total>${cost.total===null?"Уточнить":money(cost.total)}</strong>
        <p data-breakdown aria-live="polite">${html(quoteText(cost))}</p>
        <p>${item.deposit?"Залог не входит в стоимость. Условия возврата уточни у клуба.":"Доплаты и залог уточни отдельно."} Места подтверждает организатор.</p>
        ${plan.readonly?"":`<details><summary>Посчитать по ответу организатора</summary>
          <p>Введи полную цену на одного с доплатами, без возвратного залога. В ссылку попадут только суммы и условия.</p>
          ${cost.rates.map(([,p,label])=>`<label>${label}, ₽<input type="number" min="0" max="9999999" value="${p??""}" data-quote="${label==="Прокат"?"rent":"own"}"></label>`).join("")}
        </details>`}
      </div>
      <div class="ep-r-actions">
        <a class="source-link" href="${html(url)}" ${external?'target="_blank" rel="noopener noreferrer"':''}>Контакты организатора</a>
        ${route?`<a class="source-link" target="_blank" rel="noopener noreferrer" href="${html(route)}">Построить маршрут</a>`:"Точку старта уточни у организатора"}
      </div>
      <div class="ep-r-actions">
        <a href="${html(local)}" class="btn">${item.event ? 'Программа' : 'Карточка базы'}</a>
        ${plan.readonly?"":first ? '<span class="ep-r-mark">Основной</span>' :
          `<a class="btn" href="${html(path(f, item, main))}">Сделать основным</a>`}
      </div>
    </article>`;
  }
  function content(plan) {
    const { listings, filters: f, main, backup, missing, today } = plan;
    const own = f.bike === 'own', ref = main && contact(main);
    let note = own ? 'События Москвы и МО из календаря. Допуск со своим байком и места уточните у организатора.' :
      'Прокаты из каталога, не подтверждённые слоты. Уточните места, доплаты и стоимость на вашу дату.';
    if (!own && f.level==="beginner") note += ' Отобраны базы с гидом. Готовность принять новичка нужно проверить.';
    if(!own && f.level && f.level!=="beginner")note+=" Сложность маршрута уточни у инструктора.";
    if (f.budget) note += own ? ' Взносы не стандартизированы: бюджет указан как ориентир, события не отсеивались по цене.' :
      ' Подходящие по подтверждённому прайсу идут первыми. Непроверенные и выше бюджета отмечены отдельно.';
    if(plan.readonly){
      const conditions=[regions[f.region],f.day&&dayLabel(f.day),{beginner:"Новичок",medium:"Средний",hard:"Опытный"}[f.level],
        bikeTypes[f.type],f.duration===1440?"Сутки":f.duration&&f.duration+" мин",f.gear&&"Нужна экипировка",f.guide&&"Нужен инструктор"].filter(Boolean);
      note=[...conditions,f.day&&f.day<today?"Выбранная дата уже прошла.":"Проверь условия и наличие мест у организатора."].join(" · ");
    }
    const intro = `<section class="ep-ride" aria-labelledby="ep-r-title">
      <div class="ep-r-top"><div><h1 id="ep-r-title">Мой выезд</h1>
        <p>${plan.readonly?"План для просмотра. Суммы указал автор ссылки.":"Можно сохранить один вариант или два на выбор."}</p></div>
        ${plan.readonly?"":'<a class="btn" href="#/ride">Сбросить</a>'}</div>
      ${plan.readonly?`<p>Райдеров · ${f.people}, со своей техникой · ${f.own}. ${f.budget?"Лимит на человека "+money(f.budget):""}</p>`:controls(f,today)+'<div data-plans></div>'}
      ${missing ? '<p class="ep-r-warning" role="status">Не все варианты из ссылки доступны с этими условиями. Проверьте выбор.</p>' : ''}
    `;
    if(plan.readonly){
      const available=[main&&choice(plan,"main"),backup&&choice(plan,"backup")].filter(Boolean).join("");
      return intro+'<p class="ep-r-context">'+html(note)+'</p>'+(available?'<div class="ep-r-pair">'+available+'</div>':'<p>Варианты недоступны. Уточни план у автора.</p>')+'</section>';
    }
    if (!listings.length) return intro + `<div class="ep-r-empty">
        <h2>${f.day && f.day < today ? 'Выбранная дата уже прошла' : 'Нет подходящих вариантов'}</h2>
        <p>${own ? 'Попробуйте другие даты или проверьте весь календарь.' : 'Измените направление или бюджет.'}</p>
        <div class="ep-r-actions">${f.day || f.region || f.budget || f.level ?
          `<a class="btn btn-primary" href="${html(path({bike:f.bike,people:f.people,own:f.own}))}">Снять фильтры</a>` : ''}
          <a class="btn" href="${own ? '#/events' : '#/rentals'}">${own ? 'Весь календарь' : 'Все прокаты'}</a>
        </div></div></section>`;
    return intro + `<p class="ep-r-context"><b>${own ? 'Событий' : 'Баз'}: ${listings.length}.</b> ${note}</p>
      <div class="ep-r-pair">${choice(plan, 'main')}${backup || (!plan.readonly&&listings.length > 1) ? choice(plan, 'backup') : ''}</div>
      ${main && !plan.readonly ? `<div class="ep-r-foot">
        <div><small>Основной вариант</small><strong>${html(main.title)}</strong></div>
        <div class="ep-r-actions">
          <button type="button" class="btn" data-save-plan ${missing?"disabled":""}>Сохранить выезд</button>
          <button type="button" class="btn" data-share ${missing ? 'disabled' : ''}>${backup ? 'Скопировать оба варианта' : 'Скопировать ссылку'}</button>
          <a class="btn btn-primary" href="${html(ref.url)}" ${ref.external ? 'target="_blank" rel="noopener noreferrer"' : ''}>
            ${!ref.external ? 'Смотреть контакты' : own ? 'Источник события' : 'Уточнить у клуба'}</a>
        </div>
      </div><div role="status" data-feedback></div>` : ''}
      <p class="ep-r-caption">Ссылка содержит условия, варианты и суммы. Места не подтверждены. Отправка ссылки не бронирует выезд.</p>
    </section>`;
  }
  function estimate(amounts) {
    return amounts.every(v => /^\d{1,7}$/.test(v)) ? amounts.reduce((s,v) => s + Number(v), 0) : null;
  }
  let nextFocus = '';
  const accounts = new WeakMap();
  function setAccount(planner, nick) {
    accounts.get(planner)?.(nick);
  }
  function render(container, input) {
    const plan = buildPlan(input);
    container.innerHTML = content(plan);
    const root = container.querySelector('.ep-ride');
    if(plan.readonly)return;
    const form=root.querySelector("form");
    root.addEventListener("input",event=>{
      if (form.contains(event.target) || event.target.matches("[data-quote]")) root.dataset.edited="true";
    });
    const count=()=>{form.elements.own.max=form.elements.people.value;
      root.querySelector("[data-rented]").textContent="Нужен прокат · "+Math.max(0,+form.elements.people.value-Number(form.elements.own.value));
      for(const key of ["guide","type","gear","duration"])form.elements[key].disabled=+form.elements.people.value===+form.elements.own.value;
    };
    form.addEventListener("input",count);count();
    if (nextFocus) {
      root.querySelector('#ep-r-' + nextFocus)?.focus({ preventScroll: true });
      nextFocus = '';
    }
    root.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const next=path(criteria(values));
      if(window.location.hash===next)render(container,input);
      else window.location.hash=next;
    });
    root.querySelectorAll('.ep-r-option select').forEach(select => {
      select.addEventListener('change', () => {
        const picked = plan.listings.find(o => o.id === select.value);
        if(!picked&&select.name!=="backup")return;
        const { main, backup } = { ...plan, [select.name]:picked };
        nextFocus = select.name;
        window.location.hash = path(plan.filters, main, backup);
      });
    });
    root.querySelectorAll('.ep-r-estimate').forEach(box => {
      box.addEventListener('input', () => {
        const item=plan[box.dataset.slot];
        for(const field of box.querySelectorAll("[data-quote]"))item[field.dataset.quote]=amount(field.value);
        const q=breakdown(plan.filters,item.rent,item.own);
        box.querySelector('[data-quote-total]').textContent=q.total===null?"Уточнить":money(q.total);
        box.querySelector('[data-breakdown]').textContent=quoteText(q);
      });
    });
    let account=input.account;
    const storageKey=()=>"ep-saved-rides-v1:"+JSON.stringify(account||null);
    const saved=root.querySelector("[data-plans]");
    function plans(){
      const rows=JSON.parse(localStorage.getItem(storageKey())||"[]");
      if(!Array.isArray(rows))throw Error("Некорректные данные");
      return rows;
    }
    function display(){
      const rows=plans().filter(row=>typeof row.hash==="string"&&row.hash.startsWith("#/ride?"));
      saved.innerHTML=rows.length?`<details class="club-panel"><summary>Сохранённые выезды · ${rows.length}</summary>
        <p>Хранятся в этом браузере${account?" для текущего профиля":" в гостевом режиме"}.</p>
        ${rows.map(row=>`<a class="link-btn" href="${html(row.hash)}">${html(row.title)}</a>`).join("")}</details>`:"";
    }
    function refreshPlans(){
      try{display()}catch{saved.textContent="Сохранённые выезды недоступны в этом браузере."}
    }
    accounts.set(root,nick=>{
      if(nick===account)return;
      account=nick;
      refreshPlans();
    });
    refreshPlans();
    root.querySelector("[data-save-plan]")?.addEventListener("click",()=>{
      const feedback=root.querySelector("[data-feedback]");
      try{
        const hash=new URL(shareUrl(location.href,plan)).hash;
        const title=[plan.filters.day,plan.main.title,plan.backup?.title,plan.filters.people+" чел."].filter(Boolean).join(" · ");
        const rows=plans();
        if(!rows.some(row=>row.hash===hash))localStorage.setItem(storageKey(),JSON.stringify([{hash,title},...rows]));
        display();window.EnduroDiagnostics?.count("ride_save");feedback.textContent="Выезд сохранён в этом браузере.";
      }catch{feedback.textContent="Не удалось сохранить выезд. Проверь хранилище браузера."}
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
