"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiFormsRender = function createUiFormsRender({ shared }) {
    const { FORUM_TAGS, getStore, esc, getActiveNick } = shared;

    function validCoords(lat, lng) {
      return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    }

    function renderMapLinkField(item = {}) {
      const lat = item.coords?.lat ?? item.lat ?? "";
      const lng = item.coords?.lng ?? item.lng ?? "";
      const hasCoords = lat !== "" && lng !== "" && validCoords(Number(lat), Number(lng));
      return `
        <div class="ep-adm-map-picker" data-map-picker>
          <div class="ep-adm-field">
            <label>Точка на карте — вставьте ссылку с карт (Яндекс.Карты, Google Maps, 2GIS, OSM)
              <input type="text" name="mapUrl" maxlength="1000" value="${esc(item.mapUrl || "")}" placeholder="https://yandex.ru/maps/?ll=37.6176,55.7558&z=14 или ссылка Google / 2GIS / OSM">
            </label>
          </div>
          <div class="ep-adm-map-bar">
            <span class="ep-adm-map-status" data-map-status>${hasCoords ? `Точка на карте: ${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}` : "Вставьте ссылку с карт — точка появится на превью автоматически."}</span>
            <button type="button" class="link-btn" data-map-clear ${hasCoords ? "" : "hidden"}>Очистить точку</button>
          </div>
          <div class="ep-adm-map-canvas" data-map-preview ${hasCoords ? "" : "hidden"}></div>
          <details class="ep-adm-coords-details">
            <summary>Координаты вручную (необязательно)</summary>
            <div class="ep-adm-grid-2" style="margin-top:8px;">
              <div class="ep-adm-field"><label>Широта (lat)<input type="text" name="lat" value="${esc(lat)}" placeholder="56.25"></label></div>
              <div class="ep-adm-field"><label>Долгота (lng)<input type="text" name="lng" value="${esc(lng)}" placeholder="37.48"></label></div>
            </div>
          </details>
        </div>`;
    }

    function renderStatusSegmented(currentStatus = "published") {
      const store = getStore();
      return `
        <div class="ep-adm-field">
          <span class="ep-adm-field-label">Статус публикации</span>
          <div class="ep-adm-seg" role="group" aria-label="Статус публикации">
            ${Object.entries(store.ENTITY_STATUSES).map(([code, label]) => `
              <button type="button" class="ep-adm-seg-btn${currentStatus === code ? " is-active" : ""}" data-status-seg="${esc(code)}" aria-pressed="${currentStatus === code}">${esc(label)}</button>`).join("")}
          </div>
          <input type="hidden" name="status" value="${esc(currentStatus)}">
        </div>`;
    }

    function renderImagePreviewField(imageUrl = "", label = "Обложка / фото (URL или ./assets/...)") {
      const store = getStore();
      const rawUrl = String(imageUrl || "").trim();
      const canRender = rawUrl && !store.isBlockedImageUrl?.(rawUrl);
      const placeholderText = rawUrl && !canRender ? "Внешний источник заблокирован (ORB)" : "Нет изображения";
      return `
        <div class="ep-adm-field">
          <label>${esc(label)}<input type="text" name="image" maxlength="500" value="${esc(rawUrl)}" placeholder="./assets/... или https://..." data-img-preview-input></label>
          <div class="ep-adm-img-preview">
            <div class="ep-adm-img-preview-box" data-img-preview-box>
              ${canRender ? `<img src="${esc(rawUrl)}" alt="Предпросмотр обложки">` : `<span>${esc(placeholderText)}</span>`}
            </div>
            <div class="ep-adm-img-preview-meta">Поддерживаются локальные пути <code>./assets/...</code> и безопасные <code>https://</code> ссылки.</div>
          </div>
        </div>`;
    }

    function renderEntityFormFields(kind, item = {}, { compact = false } = {}) {
      const store = getStore();
      const status = item.status || "published";

      if (kind === "news") {
        const cat = item.category || "new_bikes";
        const summaryText = Array.isArray(item.summary) ? item.summary.join("\n") : String(item.summary || "");
        const fullTextVal = Array.isArray(item.fullText) ? item.fullText.join("\n\n") : String(item.fullText || "");
        const galleryVal = Array.isArray(item.images) ? item.images.join("\n") : "";
        const sources = Array.isArray(item.sources) && item.sources.length ? item.sources : [{ name: "", url: "" }];
        return `
          ${renderStatusSegmented(status)}
          <div class="ep-adm-field"><label>Заголовок новости *<input type="text" name="title" required maxlength="300" value="${esc(item.title || "")}" placeholder="Например: Новый KTM 300 EXC 2027"></label></div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Рубрика<select name="category">${Object.entries(store.NEWS_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${cat === k ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label></div>
            <div class="ep-adm-field"><label>Регион<input type="text" name="region" maxlength="80" value="${esc(item.region || "РФ")}" placeholder="РФ / Мир / МО"></label></div>
          </div>
          <div class="ep-adm-field"><label>Дата публикации<input type="text" name="published" maxlength="80" value="${esc(item.published || new Date().toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" }))}"></label></div>
          ${renderImagePreviewField(item.image || "", "URL обложки")}
          ${!compact ? `<div class="ep-adm-field"><label>Галерея (по одному URL в строке)<textarea class="ep-adm-autogrow" name="images" rows="2" placeholder="./assets/news/n1.jpg">${esc(galleryVal)}</textarea></label></div>` : ""}
          <div class="ep-adm-field"><label>Тезисы (каждый пункт с новой строки)<textarea class="ep-adm-autogrow" name="summary" rows="3" placeholder="Ключевой факт 1&#10;Ключевой факт 2">${esc(summaryText)}</textarea></label></div>
          <div class="ep-adm-field"><label>Полный текст новости (абзацы через пустую строку)<textarea class="ep-adm-autogrow" name="fullText" rows="6" placeholder="Подробный текст статьи…">${esc(fullTextVal)}</textarea></label></div>
          ${!compact ? `
          <div class="ep-adm-repeater" data-repeater="sources">
            <div class="ep-adm-repeater-head"><strong>Источники</strong><button type="button" class="btn btn-sm" data-repeater-add="sources">+ Источник</button></div>
            <div class="ep-adm-repeater-list" data-repeater-list="sources">
              ${sources.map((s) => `
                <div class="ep-adm-repeater-row">
                  <div class="ep-adm-repeater-fields">
                    <input type="text" data-rep-field="name" placeholder="Название источника" value="${esc(s.name || "")}">
                    <input type="url" data-rep-field="url" placeholder="https://..." value="${esc(s.url || "")}">
                  </div>
                  <button type="button" class="btn btn-sm" data-repeater-remove title="Удалить источник">✕</button>
                </div>`).join("")}
            </div>
          </div>` : ""}`;
      }

      if (kind === "events") {
        const det = item.details || {};
        const lvl = item.level || "hard";
        const type = item.type || "Турнир РФ";
        return `
          ${renderStatusSegmented(status)}
          <div class="ep-adm-field"><label>Название события *<input type="text" name="title" required maxlength="240" value="${esc(item.title || "")}" placeholder="Например: 100% Эндуро — Геленджик"></label></div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Тип события<select name="type">${store.EVENT_TYPES.map((t) => `<option value="${esc(t)}"${type === t ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label></div>
            <div class="ep-adm-field"><label>Уровень сложности<select name="level">${Object.entries(store.EVENT_LEVELS).map(([k, v]) => `<option value="${esc(k)}"${lvl === k ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label></div>
          </div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Дата начала<input type="date" name="startDate" value="${esc(item.startDate || "")}"></label></div>
            <div class="ep-adm-field"><label>Дата окончания<input type="date" name="endDate" value="${esc(item.endDate || "")}"></label></div>
          </div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>День (на плашке)<input type="text" name="day" maxlength="10" value="${esc(item.day || "")}" placeholder="05"></label></div>
            <div class="ep-adm-field"><label>Месяц (на плашке)<input type="text" name="month" maxlength="16" value="${esc(item.month || "")}" placeholder="МАЯ"></label></div>
          </div>
          <div class="ep-adm-field"><label>Локация *<input type="text" name="location" required maxlength="240" value="${esc(item.location || "")}" placeholder="Город, полигон, трасса"></label></div>
          ${renderMapLinkField(item)}
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Источник<input type="text" name="sourceName" maxlength="120" value="${esc(item.sourceName || "")}" placeholder="100enduro.ru"></label></div>
            <div class="ep-adm-field"><label>HTTPS-ссылка<input type="url" name="url" maxlength="500" value="${esc(item.url || "")}" placeholder="https://..."></label></div>
          </div>
          ${renderImagePreviewField(item.image || "", "Обложка события")}
          <fieldset class="ep-adm-fieldset">
            <legend class="ep-adm-fieldset-title">Подробности события</legend>
            <div class="ep-adm-field"><label>Описание<textarea name="detail_description" rows="3">${esc(det.description || "")}</textarea></label></div>
            <div class="ep-adm-field"><label>Маршрут / спецучастки<textarea name="detail_route" rows="2">${esc(det.route || "")}</textarea></label></div>
            <div class="ep-adm-grid-2">
              <div class="ep-adm-field"><label>Требования<textarea name="detail_requirements" rows="2">${esc(det.requirements || "")}</textarea></label></div>
              <div class="ep-adm-field"><label>Расписание<textarea name="detail_schedule" rows="2">${esc(det.schedule || "")}</textarea></label></div>
            </div>
            <div class="ep-adm-grid-2">
              <div class="ep-adm-field"><label>Стоимость / взнос<input type="text" name="detail_cost" value="${esc(det.cost || "")}"></label></div>
              <div class="ep-adm-field"><label>Точка сбора<input type="text" name="detail_meetingPoint" value="${esc(det.meetingPoint || "")}"></label></div>
            </div>
          </fieldset>`;
      }

      if (kind === "rentals") {
        const classes = Array.isArray(item.classes) ? item.classes : [];
        const bikes = Array.isArray(item.bikes) && item.bikes.length ? item.bikes : [{ name: "", price: "", isNew: false }];
        const freshText = item.freshUpdate?.text || "";
        return `
          ${renderStatusSegmented(status)}
          <div class="ep-adm-field"><label>Название проката *<input type="text" name="name" required maxlength="200" value="${esc(item.name || "")}" placeholder="Например: Enduro Trail House (Дмитровка)"></label></div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Направление / округ<input type="text" name="district" maxlength="120" value="${esc(item.district || "")}" placeholder="Север / Дмитровское ш."></label></div>
            <div class="ep-adm-field"><label>Минимальная цена (₽)<input type="number" name="minPrice" min="0" step="100" value="${esc(item.minPrice ?? "")}"></label></div>
          </div>
          <div class="ep-adm-field"><label>Адрес<input type="text" name="address" maxlength="300" value="${esc(item.address || "")}"></label></div>
          <div class="ep-adm-field"><label>Примечание к тарифу<input type="text" name="priceNote" maxlength="300" value="${esc(item.priceNote || "")}" placeholder="от 7 500 ₽ / 2 часа с полным экипом"></label></div>
          ${renderMapLinkField(item)}
          <div class="ep-adm-field">
            <span class="ep-adm-field-label">Классы техники</span>
            <div class="ep-adm-status-chips">
              ${Object.entries(store.RENTAL_CLASSES).map(([code, lbl]) => `
                <label class="ep-adm-chip"><input type="checkbox" name="classes" value="${esc(code)}" ${classes.includes(code) ? "checked" : ""}> ${esc(lbl)}</label>`).join("")}
            </div>
          </div>
          <div class="ep-adm-toggle-row">
            <div class="ep-adm-toggle-copy"><span class="ep-adm-toggle-title">Экипировка включена</span><span class="ep-adm-toggle-sub">Выдаётся шлем, боты, защита</span></div>
            <label class="settings-switch"><input type="checkbox" name="hasGear" ${item.hasGear ? "checked" : ""}><span class="settings-switch-slider"></span></label>
          </div>
          <div class="ep-adm-toggle-row">
            <div class="ep-adm-toggle-copy"><span class="ep-adm-toggle-title">Выезд с гидом</span><span class="ep-adm-toggle-sub">Сопровождение инструктора по маршруту</span></div>
            <label class="settings-switch"><input type="checkbox" name="hasGuide" ${item.hasGuide ? "checked" : ""}><span class="settings-switch-slider"></span></label>
          </div>
          <div class="ep-adm-field"><label>Свежее обновление парка / о базе<textarea name="freshUpdateText" rows="2" maxlength="500">${esc(freshText)}</textarea></label></div>
          ${renderImagePreviewField(item.image || "", "Фото базы")}
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Сайт (HTTPS)<input type="url" name="website" value="${esc(item.website || "")}" placeholder="https://..."></label></div>
            <div class="ep-adm-field"><label>Telegram (HTTPS)<input type="url" name="telegram" value="${esc(item.telegram || "")}" placeholder="https://t.me/..."></label></div>
          </div>
          <div class="ep-adm-field"><label>VK (HTTPS)<input type="url" name="vk" value="${esc(item.vk || "")}" placeholder="https://vk.com/..."></label></div>
          ${!compact ? `
          <div class="ep-adm-repeater" data-repeater="bikes">
            <div class="ep-adm-repeater-head"><strong>Парк байков</strong><button type="button" class="btn btn-sm" data-repeater-add="bikes">+ Байк</button></div>
            <div class="ep-adm-repeater-list" data-repeater-list="bikes">
              ${bikes.map((b) => `
                <div class="ep-adm-repeater-row">
                  <div class="ep-adm-repeater-fields">
                    <input type="text" data-rep-field="name" placeholder="Модель байка" value="${esc(b.name || "")}">
                    <input type="text" data-rep-field="price" placeholder="Цена (напр. 7 500 ₽ / 2 ч)" value="${esc(b.price || "")}">
                    <label class="ep-adm-chip"><input type="checkbox" data-rep-field="isNew" ${b.isNew ? "checked" : ""}> Новинка</label>
                  </div>
                  <button type="button" class="btn btn-sm" data-repeater-remove title="Удалить байк">✕</button>
                </div>`).join("")}
            </div>
          </div>` : ""}`;
      }

      if (kind === "products") {
        const cat = item.category || "equip";
        const catSubs = store.SHOP_CATEGORY_SUBCATEGORIES?.[cat] || Object.keys(store.SHOP_SUBCATEGORIES);
        const sub = item.subcategory && Object.hasOwn(store.SHOP_SUBCATEGORIES, item.subcategory) ? item.subcategory : (catSubs[0] || "boots");
        const allowedSubs = catSubs.includes(sub) ? catSubs : [sub, ...catSubs];
        const img = item.image || (Array.isArray(item.images) ? item.images[0] : "") || "";
        const firstVariant = Array.isArray(item.variants) && item.variants[0] ? item.variants[0] : { label: "Базовый", offers: [{ store: "", price: "", oldPrice: "", inStock: true, url: "" }] };
        const offers = Array.isArray(firstVariant.offers) && firstVariant.offers.length ? firstVariant.offers : [{ store: "", price: "", oldPrice: "", inStock: true, url: "" }];
        return `
          ${renderStatusSegmented(status)}
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Название товара *<input type="text" name="name" required maxlength="240" value="${esc(item.name || "")}"></label></div>
            <div class="ep-adm-field"><label>Бренд *<input type="text" name="brand" required maxlength="120" value="${esc(item.brand || "")}"></label></div>
          </div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Категория<select name="category" data-shop-cat-select>${Object.entries(store.SHOP_CATEGORIES).map(([k, v]) => `<option value="${esc(k)}"${cat === k ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label></div>
            <div class="ep-adm-field"><label>Подкатегория<select name="subcategory" data-shop-subcat-select>${allowedSubs.map((k) => `<option value="${esc(k)}"${sub === k ? " selected" : ""}>${esc(store.SHOP_SUBCATEGORIES[k] || k)}</option>`).join("")}</select></label></div>
          </div>
          ${renderImagePreviewField(img, "Фото товара")}
          <div class="ep-adm-field"><label>Основной вариант / размер<input type="text" name="variantLabel" value="${esc(firstVariant.label || "Базовый")}" placeholder="Например: 42 EU / L"></label></div>
          ${!compact ? `
          <div class="ep-adm-repeater" data-repeater="offers">
            <div class="ep-adm-repeater-head"><strong>Предложения магазинов</strong><button type="button" class="btn btn-sm" data-repeater-add="offers">+ Предложение</button></div>
            <div class="ep-adm-repeater-list" data-repeater-list="offers">
              ${offers.map((o) => `
                <div class="ep-adm-repeater-row">
                  <div class="ep-adm-repeater-fields">
                    <input type="text" data-rep-field="store" placeholder="Магазин" value="${esc(o.store || "")}">
                    <input type="number" data-rep-field="price" placeholder="Цена ₽" value="${esc(o.price ?? "")}">
                    <input type="number" data-rep-field="oldPrice" placeholder="Старая цена" value="${esc(o.oldPrice ?? "")}">
                    <input type="url" data-rep-field="url" placeholder="https://..." value="${esc(o.url || "")}">
                    <label class="ep-adm-chip"><input type="checkbox" data-rep-field="inStock" ${o.inStock !== false ? "checked" : ""}> В наличии</label>
                  </div>
                  <button type="button" class="btn btn-sm" data-repeater-remove title="Удалить предложение">✕</button>
                </div>`).join("")}
            </div>
          </div>` : ""}`;
      }

      if (kind === "forumPosts") {
        const tag = item.tag || FORUM_TAGS[0];
        return `
          ${renderStatusSegmented(status)}
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Тег темы<select name="tag">${FORUM_TAGS.map((t) => `<option value="${esc(t)}"${tag === t ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label></div>
            <div class="ep-adm-field"><label>Автор<input type="text" name="author" maxlength="80" value="${esc(item.author || getActiveNick())}"></label></div>
          </div>
          <div class="ep-adm-field"><label>Текст поста *<textarea name="text" required rows="5" maxlength="4000">${esc(item.text || "")}</textarea></label></div>
          <div class="ep-adm-toggle-row">
            <div class="ep-adm-toggle-copy"><span class="ep-adm-toggle-title">Закрепить наверху форума</span><span class="ep-adm-toggle-sub">Важное объявление или гайд</span></div>
            <label class="settings-switch"><input type="checkbox" name="pinned" ${item.pinned ? "checked" : ""}><span class="settings-switch-slider"></span></label>
          </div>`;
      }

      if (kind === "channels") {
        const plat = item.platform || "Telegram";
        const platforms = ["Telegram", "VK", "Web"];
        if (plat && !platforms.includes(plat)) platforms.push(plat);
        const tagsStr = Array.isArray(item.tags) ? item.tags.join(", ") : "";
        return `
          ${renderStatusSegmented(status)}
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Название источника *<input type="text" name="title" required maxlength="160" value="${esc(item.title || "")}"></label></div>
            <div class="ep-adm-field"><label>Платформа<select name="platform">${platforms.map((p) => `<option value="${esc(p)}"${plat === p ? " selected" : ""}>${esc(p)}</option>`).join("")}</select></label></div>
          </div>
          <div class="ep-adm-grid-2">
            <div class="ep-adm-field"><label>Регион<input type="text" name="region" maxlength="80" value="${esc(item.region || "РФ")}"></label></div>
            <div class="ep-adm-field"><label>Теги (через запятую)<input type="text" name="tags" value="${esc(tagsStr)}" placeholder="Техника, Обзоры, Гонки"></label></div>
          </div>
          <div class="ep-adm-field"><label>HTTPS-ссылка *<input type="url" name="url" required value="${esc(item.url || "")}" placeholder="https://t.me/..."></label></div>
          <div class="ep-adm-toggle-row">
            <div class="ep-adm-toggle-copy"><span class="ep-adm-toggle-title">Автопарсинг новостей</span><span class="ep-adm-toggle-sub">Собирать новые материалы из этого источника</span></div>
            <label class="settings-switch"><input type="checkbox" name="autoParse" ${item.autoParse !== false ? "checked" : ""}><span class="settings-switch-slider"></span></label>
          </div>`;
      }

      if (kind === "support") {
        const supportUrl = store.loadStore().settings.supportUrl || "";
        return `
          <div class="ep-adm-field">
            <label>HTTPS-ссылка на поддержку проекта<input type="url" name="url" value="${esc(supportUrl)}" placeholder="https://... (оставьте пустым, чтобы скрыть блок)"></label>
          </div>`;
      }

      return "";
    }

    return {
      renderStatusSegmented,
      renderImagePreviewField,
      renderEntityFormFields
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
