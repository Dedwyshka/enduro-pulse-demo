"use strict";
(function (root) {
  root.EnduroAdminModules = root.EnduroAdminModules || {};
  root.EnduroAdminModules.uiFormsParse = function createUiFormsParse({ shared }) {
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
            row.innerHTML = `<div class="ep-adm-repeater-fields"><input type="text" data-rep-field="name" placeholder="Модель байка"><input type="text" data-rep-field="price" placeholder="Цена"><label class="ep-adm-chip"><input type="checkbox" data-rep-field="isNew"> NEW</label></div><button type="button" class="btn btn-sm" data-repeater-remove title="Удалить">✕</button>`;
          } else if (type === "offers") {
            row.innerHTML = `<div class="ep-adm-repeater-fields"><input type="text" data-rep-field="store" placeholder="Магазин"><input type="number" data-rep-field="price" placeholder="Цена ₽"><input type="number" data-rep-field="oldPrice" placeholder="Старая цена"><input type="url" data-rep-field="url" placeholder="https://..."><label class="ep-adm-chip"><input type="checkbox" data-rep-field="inStock" checked> В наличии</label></div><button type="button" class="btn btn-sm" data-repeater-remove title="Удалить">✕</button>`;
          }
          list.append(row);
        }
      });

      // Live image preview
      const imgInput = form.querySelector("[data-img-preview-input]");
      const imgBox = form.querySelector("[data-img-preview-box]");
      if (imgInput && imgBox) {
        imgInput.addEventListener("input", () => {
          const val = imgInput.value.trim();
          imgBox.innerHTML = val
            ? `<img src="${esc(val)}" alt="Предпросмотр обложки" onerror="this.style.display='none'">`
            : `<span>Нет изображения</span>`;
        });
      }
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

      if (kind === "support") {
        const err = checkHttpsIfSet("url");
        if (err) return err;
        return { data: { url: val("url") } };
      }

      if (kind === "news") {
        const title = val("title");
        if (!title) return failField("title", "Укажите заголовок новости.");
        const image = val("image");
        const galleryRaw = val("images");
        const images = galleryRaw
          ? galleryRaw.split(/\n+/).map((s) => s.trim()).filter(Boolean)
          : (image ? [image] : existingItem.images || []);
        const summary = val("summary").split(/\n+/).map((s) => s.trim()).filter(Boolean);
        const fullText = val("fullText").split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
        const sources = [];
        form.querySelectorAll('[data-repeater-list="sources"] .ep-adm-repeater-row').forEach((row) => {
          const sName = row.querySelector('[data-rep-field="name"]')?.value?.trim() || "";
          const sUrl = row.querySelector('[data-rep-field="url"]')?.value?.trim() || "";
          if (sName && sUrl && store.isValidHttpsUrl(sUrl)) sources.push({ name: sName, url: sUrl });
        });
        return {
          data: {
            ...existingItem,
            title,
            category: val("category") || "new_bikes",
            region: val("region") || "РФ",
            published: val("published") || existingItem.published || "",
            publishedIso: existingItem.publishedIso || new Date().toISOString(),
            image,
            images,
            summary,
            fullText,
            sources: sources.length ? sources : (existingItem.sources || []),
            comments: existingItem.comments || [],
            status
          }
        };
      }

      if (kind === "events") {
        const title = val("title");
        if (!title) return failField("title", "Укажите название события.");
        const location = val("location");
        if (!location) return failField("location", "Укажите локацию.");
        const urlErr = checkHttpsIfSet("url");
        if (urlErr) return urlErr;
        const image = val("image");
        return {
          data: {
            ...existingItem,
            title,
            type: val("type") || "Турнир РФ",
            level: val("level") || "hard",
            startDate: val("startDate"),
            endDate: val("endDate"),
            day: val("day") || (val("startDate") ? val("startDate").slice(8, 10) : ""),
            month: val("month") || "",
            location,
            sourceName: val("sourceName"),
            url: val("url"),
            image,
            images: image ? [image, ...(existingItem.images || []).filter((x) => x !== image)] : (existingItem.images || []),
            details: {
              ...(existingItem.details || {}),
              description: val("detail_description"),
              route: val("detail_route"),
              requirements: val("detail_requirements"),
              schedule: val("detail_schedule"),
              cost: val("detail_cost"),
              meetingPoint: val("detail_meetingPoint")
            },
            reviews: existingItem.reviews || [],
            status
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
        const checkedClasses = [...form.querySelectorAll('input[name="classes"]:checked')].map((c) => c.value);
        const bikes = [];
        form.querySelectorAll('[data-repeater-list="bikes"] .ep-adm-repeater-row').forEach((row) => {
          const bName = row.querySelector('[data-rep-field="name"]')?.value?.trim() || "";
          const bPrice = row.querySelector('[data-rep-field="price"]')?.value?.trim() || "";
          const bNew = Boolean(row.querySelector('[data-rep-field="isNew"]')?.checked);
          if (bName) bikes.push({ name: bName, price: bPrice, isNew: bNew });
        });
        const minPriceNum = val("minPrice") !== "" ? Number(val("minPrice")) : (existingItem.minPrice ?? 0);
        const latVal = val("lat") !== "" ? Number(val("lat")) : existingItem.lat;
        const lngVal = val("lng") !== "" ? Number(val("lng")) : existingItem.lng;
        const freshText = val("freshUpdateText");
        return {
          data: {
            ...existingItem,
            name,
            district: val("district"),
            address: val("address"),
            minPrice: Number.isFinite(minPriceNum) ? minPriceNum : 0,
            priceNote: val("priceNote"),
            lat: Number.isFinite(latVal) ? latVal : undefined,
            lng: Number.isFinite(lngVal) ? lngVal : undefined,
            classes: checkedClasses.length ? checkedClasses : (existingItem.classes || []),
            hasGear: Boolean(form.elements.hasGear?.checked),
            hasGuide: Boolean(form.elements.hasGuide?.checked),
            freshUpdate: freshText ? { updatedAt: new Date().toISOString().slice(0, 10), text: freshText } : null,
            image: val("image"),
            website: val("website"),
            vk: val("vk"),
            telegram: val("telegram"),
            bikes: form.querySelector('[data-repeater-list="bikes"]') ? bikes : (existingItem.bikes || []),
            reviews: existingItem.reviews || [],
            status
          }
        };
      }

      if (kind === "products") {
        const name = val("name");
        if (!name) return failField("name", "Укажите название товара.");
        const brand = val("brand");
        if (!brand) return failField("brand", "Укажите бренд.");
        const img = val("image");
        const variantLabel = val("variantLabel") || "Базовый";
        const offers = [];
        form.querySelectorAll('[data-repeater-list="offers"] .ep-adm-repeater-row').forEach((row) => {
          const oStore = row.querySelector('[data-rep-field="store"]')?.value?.trim() || "";
          const oPrice = Number(row.querySelector('[data-rep-field="price"]')?.value);
          const oOldRaw = row.querySelector('[data-rep-field="oldPrice"]')?.value?.trim() || "";
          const oUrl = row.querySelector('[data-rep-field="url"]')?.value?.trim() || "";
          const oStock = Boolean(row.querySelector('[data-rep-field="inStock"]')?.checked);
          if (oStore && Number.isFinite(oPrice) && oPrice > 0) {
            offers.push({
              store: oStore,
              price: oPrice,
              oldPrice: oOldRaw && Number.isFinite(Number(oOldRaw)) ? Number(oOldRaw) : null,
              inStock: oStock,
              url: store.isValidHttpsUrl(oUrl) ? oUrl : ""
            });
          }
        });
        const existingVariants = Array.isArray(existingItem.variants) && existingItem.variants.length
          ? existingItem.variants.map((v) => ({ ...v }))
          : [{ label: variantLabel, offers: [] }];
        existingVariants[0] = {
          ...existingVariants[0],
          label: variantLabel,
          offers: form.querySelector('[data-repeater-list="offers"]') ? offers : (existingVariants[0].offers || [])
        };
        return {
          data: {
            ...existingItem,
            name,
            brand,
            category: val("category") || "equip",
            subcategory: val("subcategory") || "boots",
            image: img,
            images: img ? [img, ...(existingItem.images || []).filter((x) => x !== img)] : (existingItem.images || []),
            variants: existingVariants,
            reviews: existingItem.reviews || [],
            status
          }
        };
      }

      if (kind === "forumPosts") {
        const text = val("text");
        if (!text) return failField("text", "Введите текст поста.");
        return {
          data: {
            ...existingItem,
            tag: val("tag") || FORUM_TAGS[0],
            author: val("author") || getActiveNick(),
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
