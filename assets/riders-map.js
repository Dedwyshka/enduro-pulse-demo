"use strict";
// Monthly event map rendering and fallback address list for createRiderClub.
globalThis.EnduroRiders = globalThis.EnduroRiders || {};
globalThis.EnduroRiders.createMap = function ({
    esc, panel, locateEvent, yandexTiles, loadMap, navigateTo
  }) {
  let map = null;
  let mapOpen = false;
  let mapped = [];
  let lastTotal = 0;

  function mapPanel(list) {
    lastTotal = list.length;
    mapped = list.map(locateEvent).filter(Boolean);
    const n = mapped.length;
    const approx = mapped.filter(e => e.place).length;
    const missing = list.length - n;
    const missingNote = missing > 0
      ? 'Без координат: ' + missing + ' — организатор не указал точку, все выезды остаются в календаре.'
      : 'Без координат: 0. Все выезды остаются в календаре.';
    return panel(
      "Карта за месяц · " + n + " из " + list.length,
      '<div class="club-line"><span><i style="background:#ff493e"></i>По данным организаторов · ' + (n - approx) +
      '</span><span><i style="background:#f6b644"></i>Район события · ' + approx + '</span></div>' +
      '<p>' + missingNote + ' Метки с одинаковыми координатами объединены. Жёлтые метки показывают населённый пункт. Уточни место старта у организатора.</p>' +
      '<div id="clubMap"></div><div id="clubPlaces"></div>' +
      '<small>Ориентиры по данным <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a></small>',
      mapOpen
    );
  }

  // Адреса и маршруты остаются доступными без библиотеки карты и её тайлов.
  function showPlaces() {
    const places = document.querySelector("#clubPlaces");
    if (!places) return [];
    places.replaceChildren();
    const rows = [];
    for (const e of [...mapped].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title, "ru"))) {
      const pos = [e.coords.lat, e.coords.lng];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "link-btn";
      b.dataset.lkOpenEvent = e.id;
      b.textContent = e.startDate.split("-").reverse().join(".") + " · " + e.title;
      if (e.place) b.style.color = "var(--text-primary)";
      const row = document.createElement("div");
      row.append(b);
      if (e.place) {
        const src = document.createElement("a");
        src.href = e.geoSource;
        src.target = "_blank";
        src.rel = "noopener";
        src.textContent = "Ориентир · " + e.place;
        src.style.cssText = "display:block;font-size:12px;margin:3px 0;color:var(--text-secondary)";
        row.append(src);
      }
      const route = document.createElement("a");
      route.href = "https://yandex.ru/maps/?rtext=~" + pos.join(",");
      route.textContent = e.place ? "Маршрут до ориентира" : "Построить маршрут";
      route.className = "source-link";
      route.target = "_blank";
      route.rel = "noopener noreferrer";
      row.append(document.createElement("br"), document.createTextNode((e.location || e.city || e.place || pos.join(", ")) + " · "), route);
      places.append(row);
      rows.push({ e, pos, row });
    }
    return rows;
  }

  function draw(prepared) {
    const root = document.querySelector("#clubMap");
    if (!root?.isConnected) return;
    const rows = prepared || showPlaces();
    root.classList.add("is-map-message");
    if (!rows.length) {
      root.textContent = lastTotal > 0
        ? "У событий этого месяца нет подтверждённых координат. Все заезды остаются в календаре."
        : "Нет точек для карты за этот месяц. Проверь календарь и выбранные фильтры.";
      return;
    }
    if (!window.L) {
      root.textContent = "Загружаем карту…";
      loadMap().then(ok => {
        if (!root.isConnected) return;
        if (!ok) { root.textContent = "Карта недоступна. Адреса и маршруты доступны ниже."; return; }
        root.textContent = "";
        if (mapOpen && !map) draw(rows);
      }).catch(() => {
        if (root.isConnected) root.textContent = "Карта недоступна. Адреса и маршруты доступны ниже.";
      });
      return;
    }
    root.classList.remove("is-map-message");
    map?.remove();
    map = L.map(root, { crs: L.CRS.EPSG3395, scrollWheelZoom: false, zoomAnimation: false, fadeAnimation: false }).setView([55.7558, 37.6176], 7);
    map.attributionControl.setPrefix(false);
    L.tileLayer(yandexTiles, { attribution: '<a href="https://yandex.ru/maps/" target="_blank" rel="noopener">© Яндекс</a>', maxZoom: 18 }).on("tileerror", () => {
      if (!root.isConnected || root.previousElementSibling?.hasAttribute("data-tile-error")) return;
      const warning = document.createElement("p");
      warning.setAttribute("data-tile-error", "");
      warning.textContent = "Не все участки карты загрузились. Адреса и маршруты есть под картой.";
      root.before(warning);
    }).addTo(map);
    const points = [], groups = new Map();
    for (const { e, pos, row } of rows) {
      const key = pos.join(",");
      if (!groups.has(key)) {
        const box = document.createElement("div");
        groups.set(key, box);
        L.circleMarker(pos, { radius: 8, color: e.place ? "#f6b644" : "#ff493e", fillOpacity: 0.85 }).addTo(map).bindPopup(box);
        points.push(pos);
      }
      const popup = row.cloneNode(true);
      const popupBtn = popup.querySelector("button");
      if (popupBtn) {
        delete popupBtn.dataset.lkOpenEvent;
        popupBtn.onclick = ev => { ev.stopPropagation(); navigateTo("#/events/" + encodeURIComponent(e.id)); };
      }
      groups.get(key).append(popup);
    }
    map.fitBounds(points, { padding: [22, 22], maxZoom: 11, animate: false });
  }

  function mount() {
    const list = document.getElementById("clubModels");
    if (list) {
      const details = list.closest("details");
      if (details) {
        const fill = () => {
          if (!details.open || list.childElementCount) return;
          const models = [...new Set(Object.values(window.RIDER_PARTS || {}).flat().map(x => x[0]))].sort();
          list.innerHTML = models.map(m => '<option value="' + esc(m) + '"></option>').join("");
        };
        details.ontoggle = fill;
        fill();
      }
    }
    map?.remove();
    map = null;
    const root = document.querySelector("#clubMap");
    if (root) {
      const details = root.closest("details");
      if (details) {
        details.ontoggle = () => { if (!details.isConnected) return; mapOpen = details.open; if (mapOpen && !map) draw(); };
        if (details.open && !map) draw();
      }
    }
  }

  return { mapPanel, mount };
};
