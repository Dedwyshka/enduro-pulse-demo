"use strict";
globalThis.EnduroModules.media = function createMedia({ DATA, state, viewRoot, esc }) {
  // Multi-photo Media Carousel Helpers
  function getEntityImages(entity) {
    if (!entity) return [];
    if (Array.isArray(entity.images) && entity.images.length > 0) {
      return entity.images.filter(Boolean);
    }
    return entity.image ? [entity.image] : [];
  }

  function getImageRequest(src) {
    if (!/^https:\/\/(?:www\.)?dirthub\.co\.uk\//i.test(src)) return { src, referrerPolicy: "" };
    try {
      const url = new URL(src);
      // У Dirt Hub уменьшенная версия кешируется по тому же URL, что и оригинал.
      url.searchParams.set("enduro-cover", "1");
      return { src: url.href, referrerPolicy: "no-referrer" };
    } catch {
      return { src, referrerPolicy: "" };
    }
  }

  function renderImageSource(url) {
    const { src, referrerPolicy } = getImageRequest(url);
    const policyAttr = referrerPolicy ? `referrerpolicy="${referrerPolicy}" ` : "";
    return `${policyAttr}src="${esc(src)}"`;
  }

  function hasNewsCoverDimensions(img) {
    return img.naturalWidth >= 640 && img.naturalHeight >= 360;
  }

  function createNewsCoverValidator(onRejected) {
    // Shared across the feed, browser cache and publisher lookups.
    const shared = createNewsCoverValidator.cache ??= {active:0, queue:[], tasks:new Map(), passed:new Map()};
    const reported = new Set(), local = new Map(), recovered = new Set(), gone = new Set();
    function schedule(work) {
      return new Promise(resolve => {
        const run = async () => {
          shared.active++;
          try { resolve(await work()); }
          finally { shared.active--; shared.queue.shift()?.(); }
        };
        if (shared.active < 4) run(); else shared.queue.push(run);
      });
    }
    function attempt(url) {
      return new Promise(resolve => {
        const {src,referrerPolicy}=getImageRequest(url);
        const img=new Image();
        const localFile=src.startsWith("./assets/live-news/") && typeof fetch==="function" && typeof URL.createObjectURL==="function";
        const controller=localFile ? new AbortController() : null;
        let done=false, blobUrl, http;
        const start=Date.now();
        function finish(reason,timeout=false) {
          if(done)return;
          done=true;
          clearTimeout(timer);
          if(timeout){controller?.abort();img.removeAttribute("src");}
          if(blobUrl)URL.revokeObjectURL(blobUrl);
          if(!http && typeof performance!=="undefined" && typeof location!=="undefined"){
            try {
              http=performance.getEntriesByName?.(new URL(src,location.href).href)?.at(-1)?.responseStatus||undefined;
            } catch {}
          }
          resolve({reason,timeout,http,width:img.naturalWidth||0,height:img.naturalHeight||0,ms:Date.now()-start});
        }
        const timer=setTimeout(()=>finish("Изображение не загрузилось за 10 секунд",true),10000);
        (async()=>{
          if(localFile){
            const response=await fetch(src,{signal:controller.signal});
            http=response.status;
            if(!response.ok)return finish("HTTP "+http);
            const blob=await response.blob();
            if(done)return;
            blobUrl=URL.createObjectURL(blob);
          }
          img.referrerPolicy=referrerPolicy;
          img.src=blobUrl||src;
          await img.decode();
          finish(hasNewsCoverDimensions(img)?"":`${img.naturalWidth}×${img.naturalHeight} пикселей при минимуме 640×360`);
        })().catch(()=>finish("Не удалось загрузить или декодировать изображение"));
      });
    }
    async function verify(url) {
      let waitMs=0;
      const run=()=>{
        const queued=Date.now();
        return schedule(()=>{waitMs+=Date.now()-queued;return attempt(url);});
      };
      const first=await run();
      if(!first.timeout)return {...first,attempts:1,waitMs};
      await new Promise(resolve=>setTimeout(resolve,800));
      const last=await run();
      return {...last,attempts:2,waitMs,ms:first.ms+last.ms,
        firstReason:first.reason,firstMs:first.ms};
    }
    const check = async (url, article) => {
      if(!url)return false;
      const identity=article&&JSON.stringify([article.title,article.source]);
      if(!local.has(url) && shared.passed.get(url)>Date.now()){
        if(identity)recovered.add(identity);
        return true;
      }
      if(!local.has(url)){
        let task=shared.tasks.get(url);
        if(!task){
          task=verify(url);
          shared.tasks.set(url,task);
          task.then(result=>{
            shared.tasks.delete(url);
            if(!result.reason){
              if(shared.passed.size>=500)shared.passed.delete(shared.passed.keys().next().value);
              shared.passed.set(url,Date.now()+60000);
            }
          });
        }
        local.set(url,task);
      }
      const result=await local.get(url);
      if(result.http===404||result.http===410)gone.add(url);
      if(!result.reason && identity)recovered.add(identity);
      if(article && onRejected && (result.reason||result.firstReason)){
        const key=JSON.stringify([identity,url]);
        if(!reported.has(key)){
          reported.add(key);
          onRejected({...article,...result,url,reason:result.firstReason||result.reason,
            finalReason:result.reason,outcome:result.reason?"failed":"retry-ok"});
        }
      }
      return !result.reason;
    };
    check.gone=gone;
    check.recovered=entry=>recovered.has(JSON.stringify([entry.title,entry.source]));
    return check;
  }

  async function filterNewsCovers(item, checkCover, stage="Лента") {
    const images = getEntityImages(item);
    const source = item.sources?.map((entry) => entry?.name || entry?.url).filter(Boolean).join(", ");
    const article = { title: item.title, source: source || "Источник не указан", stage, articleId:item.id };
    const valid = await Promise.all(images.map((url) => checkCover(url, article)));
    item.images = images.filter((_, index) => valid[index]);
    item.image = item.images[0] || "";
    return item;
  }

  function renderEntityCarousel(kind, entity, imgClass, fallbackHtml, fallbackAttr) {
    const imgs = getEntityImages(entity);
    if (imgs.length === 0) return fallbackHtml;
    const indexMap = kind === "news" ? state.newsPhotoIndex : state.eventPhotoIndex;
    const rawIdx = Number(indexMap[entity.id] || 0);
    const curIdx = ((rawIdx % imgs.length) + imgs.length) % imgs.length;
    const curSrc = imgs[curIdx];
    const imgTag = `<img class="${imgClass}" ${renderImageSource(curSrc)} alt="${esc(entity.title)}" loading="lazy" decoding="async" ${fallbackAttr}>`;
    if (imgs.length === 1) return imgTag;
    return `
      ${imgTag}
      <button class="media-nav-btn is-prev" type="button" data-slide-kind="${esc(kind)}" data-slide-id="${esc(entity.id)}" data-slide-dir="-1" aria-label="Предыдущее фото">‹</button>
      <button class="media-nav-btn is-next" type="button" data-slide-kind="${esc(kind)}" data-slide-id="${esc(entity.id)}" data-slide-dir="1" aria-label="Следующее фото">›</button>
      <div class="media-dots" role="group" aria-label="Фотографии">
        ${imgs
          .map(
            (_, idx) => `
          <button class="media-dot ${idx === curIdx ? "is-active" : ""}" type="button" data-slide-kind="${esc(kind)}" data-slide-id="${esc(entity.id)}" data-slide-to="${idx}" aria-label="Фото ${idx + 1} из ${imgs.length}"></button>
        `
          )
          .join("")}
      </div>
      <span class="media-counter mono">${curIdx + 1} / ${imgs.length}</span>
    `;
  }

  function stepEntitySlide(kind, id, dir, exactIdx) {
    const list = kind === "news" ? DATA.news : DATA.events;
    const entity = list.find((x) => x.id === id);
    const imgs = getEntityImages(entity);
    if (imgs.length <= 1) return;
    const indexMap = kind === "news" ? state.newsPhotoIndex : state.eventPhotoIndex;
    const cur = Number(indexMap[id] || 0);
    const nextIdx =
      typeof exactIdx === "number" && Number.isFinite(exactIdx)
        ? ((exactIdx % imgs.length) + imgs.length) % imgs.length
        : (((cur + Number(dir || 1)) % imgs.length) + imgs.length) % imgs.length;
    indexMap[id] = nextIdx;

    const cardSel = kind === "news" ? `[data-news-id="${CSS.escape(id)}"]` : `[data-event-id="${CSS.escape(id)}"]`;
    const card = viewRoot.querySelector(cardSel);
    if (!card) return;
    const imgEl = card.querySelector(kind === "news" ? ".news-photo" : ".event-cover-photo");
    if (imgEl) {
      const { src, referrerPolicy } = getImageRequest(imgs[nextIdx]);
      imgEl.referrerPolicy = referrerPolicy;
      imgEl.src = src;
    }
    card.querySelectorAll(".media-dot").forEach((dot, dIdx) => {
      dot.classList.toggle("is-active", dIdx === nextIdx);
    });
    const counterEl = card.querySelector(".media-counter");
    if (counterEl) counterEl.textContent = `${nextIdx + 1} / ${imgs.length}`;
  }

  // Shop product image protection against ORB/broken third-party hosts + local SVG placeholder
  const BLOCKED_SHOP_IMAGE_HOST_RE = /(?:^|\.)(?:sevenmx\.com|images\.cmsnl\.com|rozetka\.com\.ua|skybike\.ua|avantsb\.ru)$/i;
  const failedShopImageUrls = new Set();

  function isBlockedShopImageUrl(url) {
    const raw = String(url || "").trim();
    if (!raw) return true;
    if (failedShopImageUrls.has(raw)) return true;
    if (/^(?:\.?\/|assets\/)/i.test(raw) && !raw.startsWith("//")) return false;
    if (!/^https?:\/\//i.test(raw)) return true;
    try {
      const parsed = new URL(raw);
      return BLOCKED_SHOP_IMAGE_HOST_RE.test(parsed.hostname);
    } catch {
      return true;
    }
  }

  function filterSafeShopImages(urls) {
    if (!Array.isArray(urls)) return [];
    const out = [];
    const seen = new Set();
    for (const u of urls) {
      const clean = String(u || "").trim();
      if (!clean || seen.has(clean) || isBlockedShopImageUrl(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }

  function getProductCandidateImages(product, variant) {
    if (!product) return [];
    const own = Array.isArray(variant?.images) ? variant.images : product.images;
    return filterSafeShopImages(own);
  }

  function renderShopCategoryPlaceholder(product) {
    const cat = String(product?.subcategory || product?.category || "equip");
    const label = String(product?.categoryLabel || "Экипировка и запчасти");
    const brand = String(product?.brand || "ENDURO.PULSE");
    const iconPath = cat === "helmets"
      ? '<path d="M22 44c0-14 10-22 22-22 10 0 18 6 20 15l-12 3-3 8H22z" fill="#64748b" fill-opacity=".22" stroke="#475569" stroke-width="2.6" stroke-linejoin="round"/><path d="M40 33h18l-2 9H38z" fill="#1b1b1b" stroke="#ff5449" stroke-width="2"/>'
      : cat === "boots"
      ? '<path d="M26 16h16l4 24 14 4c3 1 4 4 3 7H22v-7l4-28z" fill="#64748b" fill-opacity=".22" stroke="#475569" stroke-width="2.6" stroke-linejoin="round"/><path d="M28 24h12M29 31h12M22 51h41" stroke="#ff5449" stroke-width="2.6" stroke-linecap="round"/>'
      : cat === "tires"
      ? '<circle cx="42" cy="34" r="19" fill="none" stroke="#475569" stroke-width="6" stroke-dasharray="6 3"/><circle cx="42" cy="34" r="10" fill="none" stroke="#ff5449" stroke-width="2.4"/><circle cx="42" cy="34" r="3.5" fill="#ff5449"/>'
      : cat === "drivetrain"
      ? '<circle cx="42" cy="34" r="17" fill="#64748b" fill-opacity=".2" stroke="#475569" stroke-width="3" stroke-dasharray="5 3"/><circle cx="42" cy="34" r="7" fill="none" stroke="#ff5449" stroke-width="2.4"/>'
      : cat === "consumables" || cat === "chemistry"
      ? '<path d="M31 20h22l4 8v21a4 4 0 0 1-4 4H31a4 4 0 0 1-4-4V28z" fill="#64748b" fill-opacity=".2" stroke="#475569" stroke-width="2.4" stroke-linejoin="round"/><rect x="36" y="13" width="12" height="7" rx="2" fill="#ff5449"/><circle cx="42" cy="38" r="5" fill="#ff5449"/>'
      : '<rect x="20" y="18" width="44" height="32" rx="8" fill="#64748b" fill-opacity=".18" stroke="#475569" stroke-width="2.4"/><path d="M28 38l9-10 7 8 5-6 7 8" fill="none" stroke="#ff5449" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';
    const svgUri = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="84" height="64" viewBox="0 0 84 64">${iconPath}</svg>`);
    return `<div class="shop-photo-placeholder" role="img" aria-label="${esc(product?.name || label)}"><img class="shop-photo-placeholder-img" src="${svgUri}" width="84" height="64" alt=""><span>${esc(brand)}</span><small>${esc(label)}</small></div>`;
  }

  function renderSafeShopPhoto(product, photoIdx, fallbackView, variant, extraAttrs = "") {
    if (!product) return "";
    const imgs = getProductCandidateImages(product, variant);
    const view = fallbackView || "side";
    if (!imgs.length) return renderShopCategoryPlaceholder(product);
    const idx = Math.max(0, Math.min(Number(photoIdx || 0), imgs.length - 1));
    const src = imgs[idx];
    const variantIdx = variant && Array.isArray(product.variants) ? product.variants.indexOf(variant) : -1;
    const varAttr = variantIdx >= 0 ? ` data-shop-variant-idx="${variantIdx}"` : "";
    return `<img src="${esc(src)}" alt="${esc(product.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-fallback-product="${esc(product.id)}" data-fallback-view="${esc(view)}" data-cover-index="${idx}"${varAttr}${extraAttrs ? " " + extraAttrs : ""}>`;
  }

  const shopMediaApi = {
    isBlockedUrl: isBlockedShopImageUrl,
    markFailedUrl(url) { if (url) failedShopImageUrls.add(String(url).trim()); },
    filterImages: filterSafeShopImages,
    getCandidateImages: getProductCandidateImages,
    renderPlaceholder: renderShopCategoryPlaceholder,
    renderPhoto: renderSafeShopPhoto
  };
  globalThis.EnduroShopMedia = shopMediaApi;

  if (typeof window === "object" && typeof window.addEventListener === "function") {
    window.addEventListener("error", (e) => {
      const img = e.target;
      if (!img || img.tagName !== "IMG" || !img.dataset?.fallbackProduct) return;
      const failedSrc = img.getAttribute("src") || "";
      if (failedSrc) failedShopImageUrls.add(failedSrc.trim());
      const prod = DATA?.products?.find((p) => p.id === img.dataset.fallbackProduct);
      const parent = img.parentElement;
      if (!prod || !parent) return;
      const vIdx = Number(img.dataset.shopVariantIdx);
      const variant = Number.isInteger(vIdx) && vIdx >= 0 ? prod.variants?.[vIdx] : null;
      const candidates = getProductCandidateImages(prod, variant);
      const nextPhoto = candidates.find((url) => url !== failedSrc);
      if (nextPhoto) {
        img.referrerPolicy = "no-referrer";
        img.src = nextPhoto;
        e.stopPropagation();
        return;
      }
      parent.classList.remove("is-photo", "is-zoom");
      if (parent.matches?.("[data-shop-gallery]")) {
        parent.textContent = "Нет фото";
        parent.classList.add("is-unavailable");
        const prevLabel = parent.getAttribute?.("aria-label") || "";
        if (!prevLabel.startsWith("Нет фото")) parent.setAttribute?.("aria-label", "Нет фото · " + prevLabel);
      } else {
        parent.innerHTML = renderShopCategoryPlaceholder(prod);
      }
      e.stopPropagation();
    }, true);
  }

  return {
    getEntityImages, getImageRequest, renderImageSource, hasNewsCoverDimensions,
    createNewsCoverValidator, filterNewsCovers, renderEntityCarousel, stepEntitySlide,
    shopMedia: shopMediaApi
  };
};
