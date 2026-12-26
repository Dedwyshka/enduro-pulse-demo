"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiFormsParse = function createUiFormsParse({ shared, mapPicker }) {
    const { FORUM_TAGS, getStore, esc, getActiveNick } = shared;

    function bindFormInteractiveControls(form) {
      if (!form) return;
      // Segmented status buttons
      form.addEventListener("click", (e) => {
        const seg = e.target.closest("[data-status-seg]");
        if (seg) {
          const val = seg.dataset.statusSeg;
          form.querySelectorAll("[data-status-seg]").forEach((b) => {
            const activeSeg = b.dataset.statusSeg === val;
            b.classList.toggle("is-active", activeSeg);
            b.setAttribute("aria-pressed", String(activeSeg));
          });
          const hidden = form.querySelector('input[name="status"]');
          if (hidden) hidden.value = val;
          return;
        }
        const remBtn = e.target.closest("[data-repeater-remove]");
        if (remBtn) {
          const row = remBtn.closest(".ep-adm-repeater-row");
          row?.remove();
          return;
        }
        const addBtn = e.target.closest("[data-repeater-add]");
        if (addBtn) {
          const type = addBtn.dataset.repeaterAdd;
          const list = form.querySelector(`[data-repeater-list="${type}"]`);
          if (!list) return;
          const row = document.createElement("div");
          row.className = "ep-adm-repeater-row";
          if (type === "sources") {
            row.innerHTML = `<div class="ep-adm-repeater-fields"><input type="text" data-rep-field="name" placeholder="Название источника"><input type="url" data-rep-field="url" placeholder="https://..."></div><button type="button" class="btn btn-sm" data-repeater-remove title="Удалить">✕</button>`;
          } else if (type === "bikes") {
            row.innerHTML = `<div class="ep-adm-repeater-fields"><input type="text" data-rep-field="name" placeholder="Модель байка"><input type="text" data-rep-field="price" placeholder="Цена"><label class="ep-adm-chip"><input type="checkbox" data-rep-field="isNew"> Новинка</label></div><button type="button" class="btn btn-sm" data-repeater-remove title="Удалить">✕</button>`;
          } else if (type === "offers") {
            row.innerHTML = `<div class="ep-adm-repeater-fields"><input type="text" data-rep-field="store" placeholder="Магазин"><input type="number" data-rep-field="price" placeholder="Цена ₽"><input type="number" data-rep-field="oldPrice" placeholder="Старая цена"><input type="url" data-rep-field="url" placeholder="https://..."><label class="ep-adm-chip"><input type="checkbox" data-rep-field="inStock" checked> В наличии</label></div><button type="button" class="btn btn-sm" data-repeater-remove title="Удалить">✕</button>`;
          }
          list.append(row);
        }
      });

      // Live image preview + safe ORB/protocol check + JS error handler (CSP-safe)
      const store = getStore();
      const imgInput = form.querySelector("[data-img-preview-input]");
      const imgBox = form.querySelector("[data-img-preview-box]");
      if (imgBox) {
        imgBox.addEventListener("error", (ev) => {
          if (ev.target?.tagName === "IMG") ev.target.style.display = "none";
        }, true);
      }
      if (imgInput && imgBox) {
        imgInput.addEventListener("input", () => {
          const val = imgInput.value.trim();
          if (!val) {
            imgBox.innerHTML = `<span>Нет изображения</span>`;
          } else if (store.isBlockedImageUrl?.(val)) {
            imgBox.innerHTML = `<span>Источник недоступен или некорректный URL</span>`;
          } else {
            imgBox.innerHTML = `<img src="${esc(val)}" alt="Предпросмотр обложки">`;
          }
        });
      }

      // Dynamic shop subcategory filtering by selected category
      const catSel = form.querySelector("[data-shop-cat-select]");
      const subSel = form.querySelector("[data-shop-subcat-select]");
      if (catSel && subSel && store.SHOP_CATEGORY_SUBCATEGORIES) {
        catSel.addEventListener("change", () => {
          const allowed = store.SHOP_CATEGORY_SUBCATEGORIES[catSel.value] || Object.keys(store.SHOP_SUBCATEGORIES);
          const cur = subSel.value;
          const nextVal = allowed.includes(cur) ? cur : (allowed[0] || "");
          subSel.innerHTML = allowed.map((k) => `<option value="${esc(k)}"${k === nextVal ? " selected" : ""}>${esc(store.SHOP_SUBCATEGORIES[k] || k)}</option>`).join("");
        });
      }

      mapPicker?.bindAutoGrowTextareas?.(form);
      mapPicker?.initMapPickers?.(form);
    }

    const RU_MONTHS_SHORT = ["ЯНВ", "ФЕВ", "МАР", "АПР", "МАЯ", "ИЮН", "ИЮЛ", "АВГ", "СЕН", "ОКТ", "НОЯ", "ДЕК"];

    function deriveRuMonth(isoDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate || "")) return "";
      const m = Number(isoDate.slice(5, 7));
      return m >= 1 && m <= 12 ? RU_MONTHS_SHORT[m - 1] : "";
    }

    function extractEntityFormPayload(kind, form, existingItem = {}) {
      const store = getStore();
      const val = (name) => form.elements[name]?.value?.trim() || "";
      const status = val("status") || "published";

      // Clear old validation states
      form.querySelectorAll(".is-invalid").forEach((el) => el.classList.remove("is-invalid"));
      form.querySelectorAll(".field-error").forEach((el) => el.remove());

      const failField = (name, msg) => {
        const inp = form.elements[name];
        const wrap = inp?.closest?.(".ep-adm-field");
        if (wrap) {
          wrap.classList.add("is-invalid");
          const err = document.createElement("div");
          err.className = "field-error";
          err.textContent = msg;
          wrap.append(err);
        }
        inp?.focus?.();
        return { error: msg };
      };

      const checkHttpsIfSet = (name) => {
        const u = val(name);
        if (u && !store.isValidHttpsUrl(u)) return failField(name, "Нужна корректная HTTPS-ссылка без логина и пароля.");
        return null;
      };

      const checkImageIfSet = (name) => {
        const u = val(name);
        if (u && !store.isValidImageUrl(u)) return failField(name, "Допустимы только локальный путь ./assets/... или HTTPS-ссылка.");
        return null;
      };

      if (kind === "support") {
        const err = checkHttpsIfSet("url");
        if (err) return err;
        return { data: { url: val("url") } };
      }

      if (kind === "news") {
        const title = val("title");
        if (!title) return failField("title", "Укажите заголовок новости.");
        const imgErr = checkImageIfSet("image");
        if (imgErr) return imgErr;
        const image = val("image");
        let images;
        if (form.elements.images) {
          const parsedGallery = val("images") ? val("images").split(/\n+/).map((s) => s.trim()).filter(Boolean) : [];
          if (parsedGallery.some((u) => !store.isValidImageUrl(u))) {
            return failField("images", "Все URL в галерее должны начинаться с ./assets/ или https://.");
          }
          images = parsedGallery.length ? parsedGallery : (image ? [image] : []);
        } else {
          const prevImgs = Array.isArray(existingItem.images) ? existingItem.images : [];
          images = image ? [image, ...prevImgs.filter((x) => x !== image)] : prevImgs;
        }
        const sourcesListEl = form.querySelector('[data-repeater-list="sources"]');
        const sources = [];
        if (sourcesListEl) {
          for (const row of sourcesListEl.querySelectorAll(".ep-adm-repeater-row")) {
            const sName = row.querySelector('[data-rep-field="name"]')?.value?.trim() || "";
            const sUrl = row.querySelector('[data-rep-field="url"]')?.value?.trim() || "";
            if (!sName && !sUrl) continue;
            if (!sName) return { error: "Укажите название для каждого добавленного источника." };
            if (!store.isValidHttpsUrl(sUrl)) return { error: `Некорректная HTTPS-ссылка у источника «${sName}».` };
            sources.push({ name: sName, url: sUrl });
          }
        }
        return {
          data: {
            ...existingItem, title, image, images, status,
            category: val("category") || "new_bikes",
            region: val("region") || "РФ",
            published: val("published") || existingItem.published || "",
            publishedIso: existingItem.publishedIso || new Date().toISOString(),
            summary: val("summary").split(/\n+/).map((s) => s.trim()).filter(Boolean),
            fullText: val("fullText").split(/\n{2,}/).map((s) => s.trim()).filter(Boolean),
            sources: sourcesListEl ? sources : (existingItem.sources || []),
            comments: existingItem.comments || []
          }
        };
      }

      if (kind === "events") {
        const title = val("title");
        if (!title) return failField("title", "Укажите название события.");
        const location = val("location");
        if (!location) return failField("location", "Укажите локацию.");
        const urlErr = checkHttpsIfSet("url") || checkImageIfSet("image");
        if (urlErr) return urlErr;
        const startDate = val("startDate"), endDate = val("endDate"), image = val("image"), mapUrl = val("mapUrl");
        if (startDate && endDate && endDate < startDate) {
          return failField("endDate", "Дата окончания не может быть раньше даты начала.");
        }
        const parsedFromUrl = mapUrl ? mapPicker?.parseMapLink?.(mapUrl) : null;
        const latRaw = val("lat"), lngRaw = val("lng");
        const latNum = latRaw !== "" ? Number(latRaw.replace(",", ".")) : parsedFromUrl?.lat;
        const lngNum = lngRaw !== "" ? Number(lngRaw.replace(",", ".")) : parsedFromUrl?.lng;
        if (latRaw !== "" && (!Number.isFinite(latNum) || Math.abs(latNum) > 90)) return failField("lat", "Широта: число от -90 до 90.");
        if (lngRaw !== "" && (!Number.isFinite(lngNum) || Math.abs(lngNum) > 180)) return failField("lng", "Долгота: число от -180 до 180.");
        const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum);
        return {
          data: {
            ...existingItem, title, startDate, endDate, location, image, status, mapUrl,
            lat: hasCoords ? latNum : undefined,
            lng: hasCoords ? lngNum : undefined,
            coords: hasCoords ? { lat: latNum, lng: lngNum } : null,
            type: val("type") || "Турнир РФ",
            level: val("level") || "hard",
            day: val("day") || (startDate ? startDate.slice(8, 10) : ""),
            month: val("month") || deriveRuMonth(startDate),
            sourceName: val("sourceName"),
            url: val("url"),
            images: image ? [image, ...(existingItem.images || []).filter((x) => x !== image)] : (existingItem.images || []),
            details: {
              ...(existingItem.details || {}),
              description: val("detail_description"), route: val("detail_route"),
              requirements: val("detail_requirements"), schedule: val("detail_schedule"),
              cost: val("detail_cost"), meetingPoint: val("detail_meetingPoint")
            },
            reviews: existingItem.reviews || []
          }
        };
      }

      if (kind === "rentals") {
        const name = val("name");
        if (!name) return failField("name", "Укажите название проката.");
        for (const uField of ["website", "vk", "telegram"]) {
          const uErr = checkHttpsIfSet(uField);
          if (uErr) return uErr;
        }
        const imgErr = checkImageIfSet("image");
        if (imgErr) return imgErr;
        const minPriceRaw = val("minPrice");
        const minPriceNum = minPriceRaw === "" ? 0 : Number(minPriceRaw.replace(",", "."));
        if (!Number.isFinite(minPriceNum) || minPriceNum < 0) return failField("minPrice", "Укажите неотрицательную цену.");
        const mapUrl = val("mapUrl");
        const parsedFromUrl = mapUrl ? mapPicker?.parseMapLink?.(mapUrl) : null;
        const parseCoord = (fieldName, fallback, min, max, label) => {
          const raw = val(fieldName);
          if (raw === "") return { ok: true, value: fallback };
          const num = Number(raw.replace(",", "."));
          return (Number.isFinite(num) && num >= min && num <= max)
            ? { ok: true, value: num }
            : { ok: false, err: failField(fieldName, `${label}: число от ${min} до ${max}.`) };
        };
        const latParsed = parseCoord("lat", parsedFromUrl?.lat, -90, 90, "Широта");
        if (!latParsed.ok) return latParsed.err;
        const lngParsed = parseCoord("lng", parsedFromUrl?.lng, -180, 180, "Долгота");
        if (!lngParsed.ok) return lngParsed.err;

        const classInputs = form.querySelectorAll('input[name="classes"]');
        const checkedClasses = [...form.querySelectorAll('input[name="classes"]:checked')].map((c) => c.value);
        const bikesListEl = form.querySelector('[data-repeater-list="bikes"]');
        const bikes = [];
        if (bikesListEl) {
          for (const row of bikesListEl.querySelectorAll(".ep-adm-repeater-row")) {
            const bName = row.querySelector('[data-rep-field="name"]')?.value?.trim() || "";
            const bPrice = row.querySelector('[data-rep-field="price"]')?.value?.trim() || "";
            if (!bName && !bPrice) continue;
            if (!bName) return { error: "Укажите модель байка в заполненной строке парка." };
            bikes.push({ name: bName, price: bPrice, isNew: Boolean(row.querySelector('[data-rep-field="isNew"]')?.checked) });
          }
        }
        const freshText = val("freshUpdateText");
        const prevFresh = existingItem.freshUpdate;
        const freshUpdate = freshText
          ? { updatedAt: prevFresh?.text === freshText && prevFresh?.updatedAt ? prevFresh.updatedAt : new Date().toISOString().slice(0, 10), text: freshText }
          : null;
        return {
          data: {
            ...existingItem, name, minPrice: minPriceNum, lat: latParsed.value, lng: lngParsed.value, mapUrl, freshUpdate, status,
            district: val("district"), address: val("address"), priceNote: val("priceNote"),
            classes: classInputs.length ? checkedClasses : (existingItem.classes || []),
            hasGear: Boolean(form.elements.hasGear?.checked), hasGuide: Boolean(form.elements.hasGuide?.checked),
            image: val("image"), website: val("website"), vk: val("vk"), telegram: val("telegram"),
            bikes: bikesListEl ? bikes : (existingItem.bikes || []), reviews: existingItem.reviews || []
          }
        };
      }

      if (kind === "products") {
        const name = val("name");
        if (!name) return failField("name", "Укажите название товара.");
        const brand = val("brand");
        if (!brand) return failField("brand", "Укажите бренд.");
        const imgErr = checkImageIfSet("image");
        if (imgErr) return imgErr;
        const img = val("image"), variantLabel = val("variantLabel") || "Базовый";
        const offersListEl = form.querySelector('[data-repeater-list="offers"]');
        const offers = [];
        if (offersListEl) {
          for (const row of offersListEl.querySelectorAll(".ep-adm-repeater-row")) {
            const oStore = row.querySelector('[data-rep-field="store"]')?.value?.trim() || "";
            const oPriceRaw = row.querySelector('[data-rep-field="price"]')?.value?.trim() || "";
            const oOldRaw = row.querySelector('[data-rep-field="oldPrice"]')?.value?.trim() || "";
            const oUrl = row.querySelector('[data-rep-field="url"]')?.value?.trim() || "";
            if (!oStore && !oPriceRaw && !oUrl) continue;
            const oPrice = Number(oPriceRaw);
            if (!oStore) return { error: "Укажите название магазина в предложении." };
            if (!Number.isFinite(oPrice) || oPrice <= 0) return { error: `Укажите корректную цену (> 0) для магазина «${oStore}».` };
            if (oUrl && !store.isValidHttpsUrl(oUrl)) return { error: `Некорректная HTTPS-ссылка для магазина «${oStore}».` };
            const oldPrice = oOldRaw ? Number(oOldRaw) : null;
            if (oOldRaw && (!Number.isFinite(oldPrice) || oldPrice <= 0)) return { error: `Некорректная старая цена для магазина «${oStore}».` };
            offers.push({ store: oStore, price: oPrice, oldPrice, inStock: Boolean(row.querySelector('[data-rep-field="inStock"]')?.checked), url: oUrl });
          }
        }
        const existingVariants = Array.isArray(existingItem.variants) && existingItem.variants.length
          ? existingItem.variants.map((v) => ({ ...v }))
          : [{ label: variantLabel, offers: [] }];
        existingVariants[0] = { ...existingVariants[0], label: variantLabel, offers: offersListEl ? offers : (existingVariants[0].offers || []) };
        return {
          data: {
            ...existingItem, name, brand, image: img, variants: existingVariants, status,
            category: val("category") || "equip", subcategory: val("subcategory") || "boots",
            images: img ? [img, ...(existingItem.images || []).filter((x) => x !== img)] : (existingItem.images || []),
            reviews: existingItem.reviews || []
          }
        };
      }

      if (kind === "forumPosts") {
        const text = val("text");
        if (!text) return failField("text", "Введите текст поста.");
        const author = val("author") || getActiveNick();
        return {
          data: {
            ...existingItem,
            kind: existingItem.kind || "post",
            tag: val("tag") || FORUM_TAGS[0],
            author,
            handle: existingItem.handle || ("@" + author),
            text,
            pinned: Boolean(form.elements.pinned?.checked),
            time: existingItem.time || "только что",
            created: existingItem.created || Date.now(),
            likes: existingItem.likes || 0,
            replies: existingItem.replies || [],
            status
          }
        };
      }

      if (kind === "channels") {
        const title = val("title");
        if (!title) return failField("title", "Укажите название источника.");
        const uErr = checkHttpsIfSet("url");
        if (uErr) return uErr;
        if (!val("url")) return failField("url", "Укажите HTTPS-ссылку.");
        const tags = val("tags").split(",").map((t) => t.trim()).filter(Boolean);
        return {
          data: {
            ...existingItem,
            title,
            platform: val("platform") || "Telegram",
            region: val("region") || "РФ",
            tags,
            url: val("url"),
            autoParse: Boolean(form.elements.autoParse?.checked),
            status
          }
        };
      }

      return { error: "Неизвестный раздел." };
    }

    return {
      bindFormInteractiveControls,
      extractEntityFormPayload
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
