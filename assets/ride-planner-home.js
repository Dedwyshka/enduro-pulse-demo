(() => {
  "use strict";

  // News and catalog refreshes replace the entire view. Reuse the form so an
  // unfinished selection survives a refresh, a theme change or a trip back.
  let picker;

  let date;
  function today() {
    date ??= new Intl.DateTimeFormat("en", {
      timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit"
    });
    const parts = Object.fromEntries(date.formatToParts().map(({type,value}) => [type,value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  function buildPicker() {
    const section = document.createElement('section');
    section.className = 'ride-home';
    section.setAttribute('aria-labelledby', 'ride-home-title');
    const counter = (name, title, val, min) => `<div class="rh-field"><span>${title}</span>
      <span class="rh-counter">
        <button type="button" data-delta="-1" aria-label="Уменьшить · ${title}">−</button>
        <input name="${name}" type="number" min="${min}" max="9999999" value="${val}" required aria-label="${title}">
        <button type="button" data-delta="1" aria-label="Увеличить · ${title}">+</button>
      </span></div>`;
    section.innerHTML = `
      <form class="ride-home-picker" aria-label="Подбор выезда" novalidate>
        <div class="rh-track" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="rh-caption"><span data-progress></span><button type="reset">Сначала</button></div>
        <h1 id="ride-home-title" tabindex="-1"></h1>
        <div class="ride-home-fields">
          ${counter('people','Всего райдеров',3,1)}
          ${counter('own','Со своим байком',0,0)}
        </div>
        <div class="ride-home-fields" hidden>
          <label>Когда<input type="date" name="day"></label>
          <label>Направление<select name="region">
            <option value="">Москва и МО</option><option value="north">Север</option><option value="south">Юг</option>
            <option value="west">Запад</option><option value="east">Восток</option>
          </select></label>
          <label>Уровень<select name="level"><option value="">Любой</option><option value="beginner">Новичок</option><option value="medium">Средний</option><option value="hard">Опытный</option></select></label>
          <label>Бюджет на человека, ₽<input type="number" name="budget" min="1" max="9999999" placeholder="Любой"></label>
        </div>
        <div class="ride-home-fields" hidden>
          <label>Тип байка<select name="type"><option value="">Любой</option><option value="enduro">Эндуро</option><option value="pit">Питбайк</option><option value="cross">Кроссовый</option><option value="full">Полноразмерный</option><option value="tour">Турэндуро</option></select></label>
          <label>Длительность<select name="duration"><option value="">Любая</option><option value="60">1 час</option><option value="90">1,5 часа</option><option value="120">2 часа</option><option value="180">3 часа</option><option value="240">4 часа</option><option value="300">5 часов</option><option value="1440">Сутки</option></select></label>
          <label>Экипировка<select name="gear"><option value="">Неважно</option><option value="1">Нужна</option></select></label>
          <label>Инструктор<select name="guide"><option value="">Неважно</option><option value="1">Нужен</option></select></label>
        </div>
        <p data-hint aria-live="polite"></p>
        <div class="rh-actions">
          <button type="button" data-back>Назад</button>
          <button type="submit"><span></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h17m-6-6 6 6-6 6"/></svg></button>
        </div>
      </form>
      <figure><img alt="" fetchpriority="high"><figcaption>
        <div class="rh-intro">
          <h2>Куда катнуть?</h2>
          <p>За три шага подберём прокат в Москве и области или найдём выезд на своём байке.</p>
        </div>
        <span data-photo-label></span>
      </figcaption></figure>`;
    const form = section.querySelector('form'), fields = form.elements;
    const steps = [...form.querySelectorAll('.ride-home-fields')];
    const photos = [
      ['r21.jpg', 'ЭндуроЛидер · Балашиха'],
      ['r23.jpg', 'Ерино Родео · Новая Москва'],
      ['r1.jpg', 'Enduro Trail House · Дмитровка'],
      ['r5.jpg', 'KrossMoto · Пушкино'],
      ['r17.jpg', 'Эндуропрокат.Москва · Петрово-Дальнее'],
      ['r25.jpg', 'Pro_kat.enduro · Домодедово'],
      ['r24.webp', 'ENDUROQUADRO50 · Балашиха'],
      ['r12.jpg', 'KrossMoto · Звенигород'],
      ['r4.webp', 'ПИТБАЙК 24 · Домодедово'],
      ['r2.jpg', 'ПИТБАЙК 24 · Истра']
    ];
    const intro = section.querySelector('.rh-intro');
    const opening = [intro.querySelector('h2').textContent, intro.querySelector('p').textContent];
    const interval = 10 * 60 * 1000;
    let start = Date.now();
    try {
      const key = 'ep-ride-photo-start';
      const saved = Number(sessionStorage.getItem(key));
      if (saved > 0 && saved <= start) start = saved;
      else sessionStorage.setItem(key, String(start));
    } catch { /* В приватном режиме достаточно таймера страницы. */ }
    let timer, request = 0, current = '';
    function refreshPhoto() {
      clearTimeout(timer);
      const token = ++request;
      if (document.hidden || !section.isConnected) return;
      const elapsed = Math.max(0, Date.now() - start);
      const index = (Math.floor(elapsed / interval) + step * 3) % photos.length;
      timer = setTimeout(refreshPhoto, interval - elapsed % interval);
      const activeCover = document.querySelector?.('.home-location-book .location-image.is-current')?.dataset?.locationImage || '';
      function load(offset) {
        if (token !== request || offset >= photos.length) return;
        const [file, caption] = photos[(index + offset) % photos.length];
        if (activeCover && file.replace(/\.[^.]+$/, '') === activeCover && offset + 1 < photos.length) {
          load(offset + 1);
          return;
        }
        if (file === current) return;
        const next = new Image();
        next.alt = '';
        next.fetchPriority = current ? 'auto' : 'high';
        next.onerror = () => load(offset + 1);
        next.onload = () => {
          if (token !== request || !section.isConnected) return;
          section.querySelector('figure img').replaceWith(next);
          section.querySelector('[data-photo-label]').textContent = caption;
          current = file;
        };
        next.src = './assets/rentals/' + file;
      }
      load(0);
    }
    document.addEventListener('visibilitychange', refreshPhoto);
    section.refreshPhoto = refreshPhoto;
    const hint = form.querySelector('[data-hint]');
    let step = 0;
    const allOwn = () => +fields.own.value === +fields.people.value;
    function count() {
      fields.own.max = fields.people.value;
      const n = +fields.people.value - +fields.own.value;
      hint.textContent = n < 0 ? 'Проверь число райдеров со своим байком.' :
        n ? 'Нужен прокат для ' + n + ' из ' + fields.people.value + ' чел.' : 'Все на своих байках. Подберём события в календаре.';
      for (const button of steps[0].querySelectorAll('button')) {
        const input = button.parentNode.querySelector('input');
        button.disabled = +button.dataset.delta < 0 ? +input.value <= +input.min : +input.value >= +input.max;
      }
    }
    function show(index, focus = true) {
      step = index;
      section.dataset.step = String(step + 1);
      const own = allOwn();
      steps.forEach((panel, i) => { panel.hidden = i !== step || (i === 2 && own); });
      form.querySelectorAll('.rh-track i').forEach((el,i) => el.classList.toggle('filled',i <= step));
      form.querySelector('[data-progress]').textContent = 'Мой выезд   /   Шаг ' + (step+1) + ' из 3';
      form.querySelector('[data-back]').hidden = step === 0;
      const title = form.querySelector('h1');
      title.textContent = ['Кто едет?', 'Когда и куда?', own ? 'Едем на своих' : 'Что взять в прокате?'][step];
      form.querySelector('[type=submit] span').textContent = step < 2 ? 'Дальше' : own ? 'Показать события' : 'Показать варианты';
      const copy = [
        opening,
        ['Куда держим курс?', 'Выбери направление и уровень катания. Если с датой ещё не решили, оставь её открытой.'],
        own
          ? ['Свои байки, новые трассы', 'Загляни в календарь. Посмотри, где собираются райдеры и как присоединиться к выезду.']
          : ['Собираемся в путь', 'Выбери байк и время в седле. Если нужны экипировка или инструктор, отметь их в списке.']
      ][step];
      intro.querySelector('h2').textContent = copy[0];
      intro.querySelector('p').textContent = copy[1];
      refreshPhoto();
      if (!step) count();
      else if (step === 1) hint.textContent = 'Если дата пока под вопросом, оставь поле пустым.';
      else hint.textContent = own ? [fields.people.value + ' чел.', fields.region.selectedOptions[0].text, fields.day.value || 'Любая дата', fields.level.selectedOptions[0].text + ' уровень'].join(' · ') :
        'Нужен прокат для ' + (+fields.people.value - +fields.own.value) + ' чел. Места уточни у клуба.';
      if (focus) title.focus({preventScroll:true});
    }
    form.addEventListener('click', e => {
      const btn = e.target.closest('[data-delta]');
      if (!btn) return;
      const input = btn.parentNode.querySelector('input');
      input.stepUp(+btn.dataset.delta);
      if (+fields.own.value > +fields.people.value) fields.own.value = fields.people.value;
      count();
    });
    steps[0].addEventListener('input', count);
    form.querySelector('[data-back]').onclick = () => show(step - 1);
    form.onreset = () => queueMicrotask(() => {
      for (const el of form.querySelectorAll('select')) el.dispatchEvent(new Event('change',{bubbles:true}));
      show(0);
    });
    form.onsubmit = event => {
      event.preventDefault();
      fields.day.min = today();
      for (const [i,panel] of steps.entries()) {
        if (i > step || (i === 2 && allOwn())) continue;
        const invalid = panel.querySelector('input:invalid');
        if (invalid) { show(i); invalid.reportValidity(); return; }
      }
      if (step < 2) { show(step + 1); return; }
      const params = new URLSearchParams();
      for (const [key,value] of new FormData(form)) {
        if (allOwn() && ['type','duration','gear','guide'].includes(key)) continue;
        if (value) params.set(key,value);
      }
      params.set('bike',allOwn() ? 'own' : +fields.own.value ? 'mixed' : 'rent');
      window.location.hash = '#/ride?' + params;
    };
    show(0,false);
    return section;
  }


  function render(container) {
    if (!container) return;
    if (!picker) picker = buildPicker();
    picker.querySelector('input[name="day"]').min = today();
    if (picker.parentNode !== container) {
      container.replaceChildren(picker);
      picker.refreshPhoto();
    }
  }

  function chooseArea(regions,current,points,select){
    const modal=document.createElement("dialog");
    modal.className="club-dialog area-picker";
    modal.setAttribute("aria-label","Регион выездов");
    modal.innerHTML=`<h2>Регион выездов</h2>
      <input type="search" aria-label="Поиск региона" placeholder="Найди регион" autofocus>
      <button class="link-btn" type="button" data-geo>Определить по геопозиции</button>
      <p role="status"></p><div class="area-options"></div>
      <form method="dialog"><button class="btn">Отмена</button></form>`;
    const field=modal.querySelector("input"),status=modal.querySelector("p"),list=modal.querySelector("div");
    const option=region=>{
      const btn=document.createElement("button");
      btn.className="btn";btn.textContent=region;
      btn.setAttribute("aria-pressed",String(region===current));
      btn.onclick=()=>{modal.close();select(region)};
      return btn;
    };
    let request=0;
    field.oninput=()=>{
      request++;
      const matches=regions.filter(r=>r.toLowerCase().includes(field.value.trim().toLowerCase()));
      list.replaceChildren(...matches.map(option));
      status.textContent=matches.length?"":"Такого региона в афише пока нет.";
    };
    field.oninput();
    modal.querySelector("[data-geo]").onclick=()=>{
      const id=++request;
      const fallback=()=>{
        if(modal.open&&id===request)status.textContent="Не удалось определить регион. Выбери его из списка.";
      };
      if(!navigator.geolocation)return fallback();
      status.textContent="Ищем ближайший регион…";
      navigator.geolocation.getCurrentPosition(({coords})=>{
        if(!modal.open||id!==request)return;
        const distances=[...(Array.isArray(points)?points:[]),{region:"Москва и МО",coords:{lat:55.75,lng:37.62}}]
          .filter(p=>p.coords&&regions.includes(p.region))
          .map(p=>({region:p.region,km:111*Math.hypot(coords.latitude-p.coords.lat,
            (coords.longitude-p.coords.lng)*Math.cos(coords.latitude*Math.PI/180))})).sort((a,b)=>a.km-b.km);
        if(!distances.length||distances[0].km>120)return fallback();
        status.replaceChildren("Ближайший ориентир в афише. Подтверди регион ",option(distances[0].region));
      },fallback,{timeout:8000,maximumAge:0});
    };
    modal.onclose=()=>modal.remove();
    document.body.append(modal);modal.showModal();
  }
  window.EnduroRideHome = { render, chooseArea };
  // Подбор работает ещё до загрузки лент и общего приложения.
  if (!location.hash || /^#\/(?:home|pulse)?(?:[/?]|$)/.test(location.hash)) {
    render(document.getElementById("homeRidePlanner"));
  }
})();
