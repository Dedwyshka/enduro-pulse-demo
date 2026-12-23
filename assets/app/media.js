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
    const url = new URL(src);
    // У Dirt Hub уменьшенная версия кешируется по тому же URL, что и оригинал.
    url.searchParams.set("enduro-cover", "1");
    return { src: url.href, referrerPolicy: "no-referrer" };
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
            http=performance.getEntriesByName?.(new URL(src,location.href).href)?.at(-1)?.responseStatus||undefined;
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

  return {
    getEntityImages, getImageRequest, renderImageSource, hasNewsCoverDimensions,
    createNewsCoverValidator, filterNewsCovers, renderEntityCarousel, stepEntitySlide
  };
};
