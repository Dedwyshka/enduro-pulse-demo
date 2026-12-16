(() => {
  "use strict";

  // News and catalog refreshes replace the entire view. Reuse the form so an
  // unfinished selection survives a refresh, a theme change or a trip back.
  let picker;

  function today() {
    const date = new Intl.DateTimeFormat("en", {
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
          <p>Москва и область</p>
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

  window.EnduroRideHome = { render };
})();
