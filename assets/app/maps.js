"use strict";
globalThis.EnduroModules.maps = function createMaps({
    loadMap, state, viewRoot, esc, formatPrice, ratingLabel, scrollMotion, navigateTo,
    getRentalLinks, rentalPrice, formatRentalMinPrice, getRentalNum, yandexTiles, renderActiveView
  }) {
  let yandexLeafletMap = null;
  let yandexMarkersLayer = null;
  let yandexMarkersById = {};
  let yandexMapContainer = null;
  let yandexLastFilterKey = "";
  let yandexPopupSeq = 0;

  // Leaflet Yandex Map Singleton (CRS.EPSG3395)
  function destroyYandexMap() {
    if (yandexLeafletMap) {
      try {
        yandexLeafletMap.remove();
      } catch (_) {
        // ignore
      }
    }
    yandexLeafletMap = null;
    yandexMarkersLayer = null;
    yandexMarkersById = {};
    yandexMapContainer = null;
    yandexLastFilterKey = "";
  }

  function buildYandexPopupHtml(r) {
    const num = getRentalNum(r);
    const imgHtml = r.photo
      ? `<img class="ymap-popup-img" src="${esc(r.photo)}" alt="${esc(r.name)}">`
      : "";
    const links = getRentalLinks(r);
    const linksHtml = links.length
      ? `
        <div class="sources-row ymap-popup-links">
          ${links
            .filter((s) => /^https?:\/\//i.test(String(s?.url || "").trim()))
            .map(
              (s) =>
                `<a class="source-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.shortLabel || s.label)} ↗</a>`
            )
            .join("")}
        </div>
      `
      : "";
    const hasCoords = Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng));
    const routeHtml = hasCoords
      ? `<a class="btn btn-sm" href="https://yandex.ru/maps/?rtext=~${encodeURIComponent(r.lat)},${encodeURIComponent(r.lng)}" target="_blank" rel="noopener noreferrer">Маршрут ↗</a>`
      : "";
    return `
      <div class="ymap-popup">
        <div class="ymap-popup-head">
          ${imgHtml}
          <div style="min-width:0; flex:1;">
            <div style="font-weight:800; font-size:13.5px; line-height:1.25;">#${num} ${esc(r.name)}</div>
            <div style="font-size:11.5px; color:var(--text-secondary); margin-top:2px;">${esc(r.address || r.district || "")}</div>
          </div>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <span class="price-num" style="font-weight:800; color:var(--accent); font-size:13px;">${esc(formatRentalMinPrice(r))}</span>
          ${ratingLabel(r.rating,r.reviewsCount)}
        </div>
        ${linksHtml}
        <div class="ymap-popup-actions">
          <button class="btn btn-primary btn-sm" type="button" data-popup-open-rental="${esc(r.id)}">Парк и отзывы</button>
          ${routeHtml}
        </div>
      </div>
    `;
  }

  function selectRentalFromMap(rentalId) {
    state.selectedRentalId = rentalId;
    state.focusedRentalId = rentalId;
    state.selectedFromMap = true;
    renderActiveView({ openPopupId: rentalId });
    const listEl = viewRoot.querySelector(".rentals-list");
    const isListVisible = listEl && listEl.offsetParent !== null;
    if (isListVisible) {
      const card = viewRoot.querySelector(`[data-rental-card="${CSS.escape(rentalId)}"]`);
      if (card && typeof card.scrollIntoView === "function") {
        card.scrollIntoView({ behavior: scrollMotion(), block: "center" });
      }
    }
  }

  function makeYandexPinIcon(r, isSel) {
    const price = Number(rentalPrice(r));
    const label = r.season === "summer" && !r.liveTariffs ? "Сезон" :
      Number.isFinite(price) && price > 0 ? formatPrice(price) : "Запрос";
    return L.divIcon({
      className: "ymap-div-icon",
      html: `<div class="ymap-pin ${isSel ? "is-selected" : ""}">${esc(label)}</div>`,
      iconSize: [74, 30],
      iconAnchor: [37, 36]
    });
  }

  // У тесно расположенных баз оставляем точку до приближения карты.
  function layoutRentalPrices() {
    if (!yandexLeafletMap) return;
    const occupied = [];
    const size = yandexLeafletMap.getSize();
    const markers = Object.entries(yandexMarkersById);
    markers.sort(([a], [b]) => Number(b === state.selectedRentalId) - Number(a === state.selectedRentalId));
    for (const [id, marker] of markers) {
      const el = marker.getElement();
      if (!el) continue;
      const p = yandexLeafletMap.latLngToContainerPoint(marker.getLatLng());
      const selected = id === state.selectedRentalId;
      const compact = !selected && (p.x < 38 || p.x > size.x - 38 || p.y < 38 ||
        occupied.some(q => Math.abs(q.x - p.x) < 80 && Math.abs(q.y - p.y) < 40));
      el.classList.toggle("is-compact", compact);
      const visible = (el.querySelector(".ymap-pin")?.textContent || "").replace(/\s+/g, " ").trim();
      const title = String(marker.options.title ?? "");
      const normalizedTitle = String(title || "").replace(/\s+/g, " ");
      const visibleRe = visible
        ? new RegExp(`(?:^|[^\\p{L}\\p{N}])${visible.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "iu")
        : null;
      el.setAttribute("aria-label", visible && !visibleRe.test(normalizedTitle)
        ? visible + " · " + title : title);
      marker.setZIndexOffset(selected ? 2000 : compact ? 0 : 1000);
      if (!compact) occupied.push(p);
    }
  }

  function getYandexPopupOptions() {
    const mapWidth = yandexMapContainer ? yandexMapContainer.clientWidth : 480;
    const isNarrow = mapWidth > 0 && mapWidth < 430;
    const maxWidth = isNarrow ? Math.max(190, Math.min(236, mapWidth - 102)) : 260;
    return {
      maxWidth,
      autoPan: true,
      autoPanPaddingTopLeft: L.point(52, 12),
      autoPanPaddingBottomRight: L.point(12, 12)
    };
  }

  function openRentalMarkerPopup(marker, opts) {
    if (!yandexLeafletMap || !marker) return;
    const popupOpts = getYandexPopupOptions();
    const popup = marker.getPopup();
    if (popup) {
      popup.options.maxWidth = popupOpts.maxWidth;
      popup.options.autoPan = true;
      popup.options.autoPanPaddingTopLeft = popupOpts.autoPanPaddingTopLeft;
      popup.options.autoPanPaddingBottomRight = popupOpts.autoPanPaddingBottomRight;
    }
    yandexLeafletMap.invalidateSize(false);
    if (marker.isPopupOpen()) {
      marker.closePopup();
    }
    marker.openPopup();
    const openedPopup = marker.getPopup();
    if (openedPopup && typeof openedPopup.update === "function") {
      openedPopup.update();
    }
    if (opts && opts.ensureVisible) {
      requestAnimationFrame(() => {
        if (!yandexLeafletMap || !marker.isPopupOpen()) return;
        const popEl = yandexMapContainer && yandexMapContainer.querySelector(".leaflet-popup-content-wrapper");
        const mapRect = yandexMapContainer && yandexMapContainer.getBoundingClientRect();
        if (!popEl || !mapRect || mapRect.width === 0 || mapRect.height === 0) return;
        const popRect = popEl.getBoundingClientRect();
        let dx = 0;
        let dy = 0;
        const padLeft = 52;
        const padTop = 12;
        const padRight = 12;
        const padBottom = 12;
        if (popRect.top < mapRect.top + padTop) {
          dy = popRect.top - (mapRect.top + padTop);
        } else if (popRect.bottom > mapRect.bottom - padBottom) {
          dy = popRect.bottom - (mapRect.bottom - padBottom);
        }
        if (popRect.left < mapRect.left + padLeft) {
          dx = popRect.left - (mapRect.left + padLeft);
        } else if (popRect.right > mapRect.right - padRight) {
          dx = popRect.right - (mapRect.right - padRight);
        }
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          yandexLeafletMap.panBy([Math.round(dx), Math.round(dy)], { animate: false });
        }
      });
    }
  }

  function syncYandexLeafletMap(filtered, options) {
    const opts = options || {};
    const slot = viewRoot.querySelector("#yandexLeafletSlot");
    if (!slot) {
      destroyYandexMap();
      return;
    }
    if(state.rentalsMobileView==="list" && window.matchMedia("(max-width: 820px)").matches)return;
    if(!slot.getClientRects().length)return;
    if (typeof L === "undefined") {
      slot.textContent="Карта загружается…";
      loadMap().then(ok=>{
        if(!slot.isConnected)return;
        if(ok)syncYandexLeafletMap(filtered,opts);
        else slot.textContent="Карта не загрузилась. Список баз и ссылки доступны.";
      });
      return;
    }

    if (yandexLeafletMap && yandexMapContainer) {
      slot.replaceWith(yandexMapContainer);
    } else {
      yandexMapContainer = document.createElement("div");
      yandexMapContainer.id = "yandexLeafletMap";
      yandexMapContainer.className = "yandex-leaflet-map";
      slot.replaceWith(yandexMapContainer);

      yandexLeafletMap = L.map(yandexMapContainer, {
        crs: L.CRS.EPSG3395,
        zoomAnimation: false,
        center: [55.7558, 37.6176],
        zoom: 9,
        zoomControl: true,
        attributionControl: false
      });

      L.tileLayer(yandexTiles, {
        maxZoom: 18,
        minZoom: 4,
        tileSize: 256
      }).addTo(yandexLeafletMap);

      yandexLeafletMap.on("moveend resize", layoutRentalPrices);
      yandexMarkersLayer = L.layerGroup().addTo(yandexLeafletMap);
      yandexMapContainer.addEventListener("error", (e) => {
        if (e.target && e.target.classList && e.target.classList.contains("ymap-popup-img")) {
          e.target.style.display = "none";
        }
      }, true);
      yandexMapContainer.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-popup-open-rental]");
        if (btn) {
          e.stopPropagation();
          navigateTo(`#/rentals/${encodeURIComponent(btn.dataset.popupOpenRental)}`);
        }
      });
    }

    const withCoords = (filtered || []).filter(
      (r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))
    );
    const filterKey = withCoords.map((r) => `${r.id}:${getRentalNum(r)}:${rentalPrice(r)}`).join(",");

    yandexLeafletMap.invalidateSize(false);

    if (filterKey !== yandexLastFilterKey) {
      yandexMarkersLayer.clearLayers();
      yandexMarkersById = {};
      const popupOpts = getYandexPopupOptions();
      withCoords.forEach((r) => {
        const isSel = state.selectedRentalId === r.id;
        const marker = L.marker([Number(r.lat), Number(r.lng)], {
          title: `${r.name} · ${formatRentalMinPrice(r)}`,
          icon: makeYandexPinIcon(r, isSel),
          zIndexOffset: isSel ? 500 : 0
        });
        marker.bindTooltip(esc(marker.options.title), { direction: "top", offset: [0, -36] });
        marker.bindPopup(buildYandexPopupHtml(r), popupOpts);
        marker.on("click", () => selectRentalFromMap(r.id));
        marker.addTo(yandexMarkersLayer);
        yandexMarkersById[r.id] = marker;
      });
      yandexLastFilterKey = filterKey;
      if (!opts.flyToId && !opts.fitAll && withCoords.length > 0 && !state.selectedRentalId) {
        const bounds = L.latLngBounds(withCoords.map((r) => [Number(r.lat), Number(r.lng)]));
        yandexLeafletMap.fitBounds(bounds, { padding: [44, 44], maxZoom: 11, animate: false });
      }
    } else {
      withCoords.forEach((r) => {
        const marker = yandexMarkersById[r.id];
        if (marker) {
          const isSel = state.selectedRentalId === r.id;
          const title = r.name + " · " + formatRentalMinPrice(r);
          if (marker.options.title !== title) {
            marker.options.title = title;
            marker.setTooltipContent(esc(title));
          }
          marker.setIcon(makeYandexPinIcon(r, isSel));
          marker.setZIndexOffset(isSel ? 500 : 0);
          if (!marker.isPopupOpen()) {
            marker.setPopupContent(buildYandexPopupHtml(r));
          }
        }
      });
    }

    layoutRentalPrices();
    const reqSeq = ++yandexPopupSeq;

    if (opts.fitAll && withCoords.length > 0) {
      yandexLeafletMap.closePopup();
      const bounds = L.latLngBounds(withCoords.map((r) => [Number(r.lat), Number(r.lng)]));
      yandexLeafletMap.fitBounds(bounds, { padding: [44, 44], maxZoom: 11, animate: false });
    } else if (opts.flyToId && yandexMarkersById[opts.flyToId]) {
      const target = withCoords.find((r) => r.id === opts.flyToId);
      if (target) {
        const marker = yandexMarkersById[target.id];
        const targetZoom = 12;
        const mapSize = yandexLeafletMap.getSize();
        const pt = yandexLeafletMap.project([Number(target.lat), Number(target.lng)], targetZoom);
        const yOffset = Math.round(Math.min(110, Math.max(70, mapSize.y * 0.28)));
        const xOffset = mapSize.x > 0 && mapSize.x < 430 ? -24 : 0;
        const shiftedCenter = yandexLeafletMap.unproject(L.point(pt.x + xOffset, pt.y - yOffset), targetZoom);

        let opened = false;
        const finishOpen = () => {
          if (opened || reqSeq !== yandexPopupSeq || !yandexLeafletMap) return;
          opened = true;
          openRentalMarkerPopup(marker, { ensureVisible: true });
        };

        yandexLeafletMap.closePopup();
        yandexLeafletMap.once("moveend", finishOpen);
        yandexLeafletMap.flyTo(shiftedCenter, targetZoom, { duration: 0.35 });
        setTimeout(finishOpen, 420);
      }
    } else if (opts.openPopupId && yandexMarkersById[opts.openPopupId]) {
      openRentalMarkerPopup(yandexMarkersById[opts.openPopupId], { ensureVisible: true });
    }

    setTimeout(() => {
      if (yandexLeafletMap) yandexLeafletMap.invalidateSize(false);
    }, 80);
  }

  return {
    get yandexLeafletMap() { return yandexLeafletMap; }, destroyYandexMap, syncYandexLeafletMap
  };
};
