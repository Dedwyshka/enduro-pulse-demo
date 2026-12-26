"use strict";
// Map link parser, interactive Leaflet preview picker, and auto-growing textarea helper for Admin Studio forms.
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiMapPicker = function createUiMapPicker() {
    const YANDEX_TILES = "https://core-renderer-tiles.maps.yandex.net/tiles?l=map&x={x}&y={y}&z={z}&scale=1&lang=ru_RU";
    let leafletPromise = null;

    function validCoords(lat, lng) {
      return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    }

    function parsePair(str, swapped = false) {
      const m = String(str || "").trim().match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/);
      if (!m) return null;
      const a = Number(m[1]), b = Number(m[2]);
      const lat = swapped ? b : a, lng = swapped ? a : b;
      return validCoords(lat, lng) ? { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 } : null;
    }

    function parseMapLink(raw) {
      const s = String(raw || "").trim();
      if (!s) return null;
      const decoded = (() => { try { return decodeURIComponent(s); } catch { return s; } })();
      if (/^geo:/i.test(decoded)) return parsePair(decoded.slice(4));
      const isYandex = /yandex\.|ya\.ru/i.test(decoded);
      const is2Gis = /2gis\./i.test(decoded);
      const gBang = decoded.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
      if (gBang) return parsePair(`${gBang[1]},${gBang[2]}`);
      const gAt = decoded.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
      if (gAt) return parsePair(`${gAt[1]},${gAt[2]}`);
      const osmHash = decoded.match(/#map=\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
      if (osmHash) return parsePair(`${osmHash[1]},${osmHash[2]}`);
      try {
        const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
        const p = u.searchParams;
        if (p.get("mlat") && p.get("mlon")) return parsePair(`${p.get("mlat")},${p.get("mlon")}`);
        if (p.get("whatshere[point]")) return parsePair(p.get("whatshere[point]"), true);
        if (p.get("pt")) return parsePair(p.get("pt").split("~")[0], true);
        if (p.get("m") && is2Gis) return parsePair(p.get("m").split("/")[0], true);
        if (p.get("ll")) return parsePair(p.get("ll"), isYandex);
        for (const k of ["rtext", "q", "query", "destination", "center", "text"]) {
          const v = p.get(k);
          if (v) {
            const hit = parsePair(v.replace(/^~/, ""));
            if (hit) return hit;
          }
        }
        if (is2Gis) {
          const pathPair = decodeURIComponent(u.pathname).match(/\/(-?\d+\.\d+),(-?\d+\.\d+)(?:\/|$)/);
          if (pathPair) return parsePair(`${pathPair[1]},${pathPair[2]}`, true);
        }
      } catch {}
      return parsePair(decoded);
    }

    function ensureLeaflet() {
      if (typeof window === "undefined") return Promise.resolve(false);
      if (window.L) return Promise.resolve(true);
      if (!leafletPromise && typeof document !== "undefined" && typeof document.createElement === "function") {
        leafletPromise = new Promise((resolve) => {
          const sc = document.createElement("script");
          sc.src = "./assets/vendor/leaflet.js";
          sc.onload = () => resolve(Boolean(window.L));
          sc.onerror = () => resolve(false);
          document.head?.append(sc);
        });
      }
      return leafletPromise || Promise.resolve(false);
    }

    function autoSizeTextarea(el) {
      if (!el || !el.style) return;
      el.style.height = "auto";
      const minH = el.name === "fullText" ? 180 : 88;
      if (el.scrollHeight) el.style.height = `${Math.max(minH, el.scrollHeight + 4)}px`;
    }

    function bindAutoGrowTextareas(container) {
      if (!container || typeof container.querySelectorAll !== "function") return;
      const areas = [...container.querySelectorAll("textarea")];
      for (const el of areas) {
        el.classList?.add("ep-adm-autogrow");
        autoSizeTextarea(el);
        el.addEventListener("input", () => autoSizeTextarea(el));
      }
      if (areas.length && typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => areas.forEach(autoSizeTextarea));
      }
    }

    function initMapPickers(form) {
      if (!form || typeof form.querySelectorAll !== "function") return;
      form.querySelectorAll("[data-map-picker]").forEach((wrap) => {
        const urlInp = wrap.querySelector('[name="mapUrl"]');
        const latInp = wrap.querySelector('[name="lat"]');
        const lngInp = wrap.querySelector('[name="lng"]');
        const statusEl = wrap.querySelector("[data-map-status]");
        const canvas = wrap.querySelector("[data-map-preview]");
        const clearBtn = wrap.querySelector("[data-map-clear]");
        if (!urlInp || !latInp || !lngInp || !canvas) return;
        let map = null;
        let marker = null;

        const readCoords = () => {
          const la = latInp.value.trim(), ln = lngInp.value.trim();
          if (la === "" || ln === "") return null;
          const lat = Number(la.replace(",", ".")), lng = Number(ln.replace(",", "."));
          return validCoords(lat, lng) ? { lat, lng } : null;
        };

        const syncMap = (pt) => {
          if (typeof window === "undefined" || !canvas.isConnected) return;
          if (!pt) { canvas.hidden = true; return; }
          canvas.hidden = false;
          if (!window.L) {
            canvas.textContent = "Загружаем превью карты…";
            void ensureLeaflet().then((ok) => {
              if (!canvas.isConnected) return;
              if (ok) { canvas.textContent = ""; syncMap(readCoords()); }
              else canvas.textContent = `Координаты сохранены (${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}). Клик по карте доступен онлайн.`;
            });
            return;
          }
          if (!map) {
            canvas.textContent = "";
            map = window.L.map(canvas, { crs: window.L.CRS.EPSG3395, scrollWheelZoom: false, zoomAnimation: false, fadeAnimation: false }).setView([pt.lat, pt.lng], 13);
            map.attributionControl?.setPrefix?.(false);
            window.L.tileLayer(YANDEX_TILES, { attribution: "© Яндекс", maxZoom: 18 }).addTo(map);
            map.on("click", (ev) => {
              const p = { lat: Math.round(ev.latlng.lat * 1e6) / 1e6, lng: Math.round(ev.latlng.lng * 1e6) / 1e6 };
              setCoords(p, "уточнено кликом по карте");
            });
          } else {
            map.setView([pt.lat, pt.lng], Math.max(map.getZoom(), 12), { animate: false });
          }
          if (!marker) marker = window.L.circleMarker([pt.lat, pt.lng], { radius: 8, color: "#ff493e", fillColor: "#ff493e", fillOpacity: 0.9 }).addTo(map);
          else marker.setLatLng([pt.lat, pt.lng]);
          setTimeout(() => map?.invalidateSize?.(), 40);
        };

        const setCoords = (pt, note = "") => {
          latInp.value = pt ? String(pt.lat) : "";
          lngInp.value = pt ? String(pt.lng) : "";
          if (statusEl) {
            statusEl.textContent = pt
              ? `Точка на карте: ${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}${note ? " · " + note : ""}`
              : (note || "Вставьте ссылку с Яндекс.Карт, Google Maps, 2GIS или OSM — точка появится на карте автоматически.");
          }
          if (clearBtn) clearBtn.hidden = !pt;
          syncMap(pt);
        };

        const onLinkChange = () => {
          const raw = urlInp.value.trim();
          if (!raw) { if (!readCoords()) setCoords(null); return; }
          const parsed = parseMapLink(raw);
          if (parsed) setCoords(parsed, "распознано из ссылки");
          else if (statusEl) statusEl.textContent = "Не удалось распознать координаты из ссылки — скопируйте ссылку с меткой из Яндекс.Карт, Google Maps, 2GIS или OSM.";
        };

        urlInp.addEventListener("input", onLinkChange);
        urlInp.addEventListener("paste", () => setTimeout(onLinkChange, 0));
        [latInp, lngInp].forEach((inp) => inp.addEventListener("change", () => setCoords(readCoords(), "задано вручную")));
        if (clearBtn) clearBtn.onclick = () => { urlInp.value = ""; setCoords(null); };
        setCoords(readCoords() || parseMapLink(urlInp.value));
      });
    }

    return {
      parseMapLink,
      autoSizeTextarea,
      bindAutoGrowTextareas,
      initMapPickers
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
