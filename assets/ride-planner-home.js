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
    const section = document.createElement("section");
    section.className = "ride-home";
    section.setAttribute("aria-labelledby", "ride-home-title");
    section.innerHTML = `
      <div class="ride-home-banner">
        <img src="./assets/profile/banner-forest.webp" width="960" height="280" alt="" fetchpriority="high">
        <div class="ride-home-copy">
          <p>Прокаты Москвы и области</p>
          <h1 id="ride-home-title">Куда катнуть?</h1>
          <p>Подбери прокат или выезд на своём байке.</p>
        </div>
      </div>
      <form class="ride-home-picker" aria-label="Быстрый подбор выезда">
        <div class="ride-home-top">
          <strong>Мой выезд</strong>
          <div class="ride-home-bike" role="radiogroup" aria-label="Мотоцикл">
            <label><input type="radio" name="bike" value="rent" checked><span>Нужен байк</span></label>
            <label><input type="radio" name="bike" value="own"><span>Еду на своём</span></label>
          </div>
          <label class="ride-home-level">
            <input type="checkbox" name="level" value="beginner"> Я новичок
          </label>
        </div>
        <div class="ride-home-fields">
          <label class="ride-home-region">Направление
            <select name="region" data-ride-native>
              <option value="">Москва и МО</option>
              <option value="north">Север</option>
              <option value="south">Юг</option>
              <option value="west">Запад</option>
              <option value="east">Восток</option>
            </select>
          </label>
          <label>Когда
            <input type="date" name="day" aria-describedby="ride-home-hint">
          </label>
          <label>Бюджет на человека
            <select name="budget" data-ride-native>
              <option value="">Любой</option>
              <option value="5000">До 5 000 ₽</option>
              <option value="7500">До 7 500 ₽</option>
              <option value="10000">До 10 000 ₽</option>
              <option value="15000">До 15 000 ₽</option>
            </select>
          </label>
          <button type="submit" class="btn btn-primary">Показать варианты</button>
        </div>
        <p id="ride-home-hint">Дату можно не выбирать. Свободные места уточни у организатора.</p>
      </form>`;

    const form = section.querySelector("form");
    form.addEventListener("submit", event => {
      event.preventDefault();
      form.elements.day.min = today();
      if (!form.reportValidity()) return;
      const params = new URLSearchParams();
      for (const [key, value] of new FormData(form)) {
        if (value) params.set(key, value);
      }
      window.location.hash = "#/ride?" + params.toString();
    });
    return section;
  }

  function render(container) {
    if (!container) return;
    if (!picker) picker = buildPicker();
    picker.querySelector('input[name="day"]').min = today();
    if (picker.parentNode !== container) container.replaceChildren(picker);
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
