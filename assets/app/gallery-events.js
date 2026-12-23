"use strict";
globalThis.EnduroModules.galleryEvents = function installGalleryEvents({
    DATA, catalogStore, state, viewRoot, getInitials, esc, renderBikePreviewSvg,
    renderProductPhotoFallback, getEntityImages, getImageRequest, hasNewsCoverDimensions,
    createNewsCoverValidator, stepEntitySlide, markNewsAsRead, publishedNewsCacheKey
  }) {
  // Middle-click on external news source links also marks the news item as read
  viewRoot.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    const newsSourceLink = e.target.closest("[data-news-source-link]");
    if (newsSourceLink) {
      markNewsAsRead(newsSourceLink.dataset.newsSourceLink);
    }
  });

  // Keyboard accessibility
  viewRoot.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const pin = e.target.closest("[data-pin-id]");
    if (pin) {
      e.preventDefault();
      pin.click();
      return;
    }
    const card = e.target.closest("[data-select-rental], [data-open-rental], [data-toggle-news-expand], [data-select-product]");
    if (card && e.target === card) {
      e.preventDefault();
      card.click();
    }
  });

  function hideInvalidNewsCover(img) {
    const expandedCard =
      state.activeTab === "news" && state.expandedNewsId
        ? viewRoot.querySelector(`article.news-card-feed[data-news-id="${CSS.escape(state.expandedNewsId)}"]`)
        : null;
    const prevTop = expandedCard ? expandedCard.getBoundingClientRect().top : null;
    const item = DATA.news.find((news) => news.id === img.dataset.fallbackNews);
    const src = img.getAttribute("src");
    if (item) {
      try {
        const cache=JSON.parse(localStorage.getItem(publishedNewsCacheKey)||"[]");
        const saved=cache.find(entry=>entry.id===item.id);
        if(saved && getEntityImages(saved).some(url=>getImageRequest(url).src===src)){
          saved.images=getEntityImages(saved).filter(url=>getImageRequest(url).src!==src);
          saved.image=saved.images[0]||"";
          localStorage.setItem(publishedNewsCacheKey,JSON.stringify(cache));
        }
      } catch {}
      item.images = getEntityImages(item).filter((url) => {
        if(getImageRequest(url).src!==src)return true;
        createNewsCoverValidator.cache?.passed.delete(url);
        return false;
      });
      item.image = item.images[0] || "";
    }
    img.closest(".news-card-feed, .home-news-feature")?.classList.add("is-no-media");
    (img.closest(".news-vk-media") || img).remove();
    if (expandedCard && prevTop !== null && expandedCard.isConnected) {
      const delta = expandedCard.getBoundingClientRect().top - prevTop;
      if (Math.abs(delta) > 1) window.scrollBy(0, delta);
    }
  }

  document.addEventListener("load", (e) => {
    const img = e.target;
    if (img?.dataset?.fallbackNews && !hasNewsCoverDimensions(img)) hideInvalidNewsCover(img);
  }, true);

  // Image fallback (real photo -> SVG)
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!img || img.tagName !== "IMG" || !img.dataset) return;
      if (img.dataset.fallbackProduct) {
        const prod = DATA.products.find((p) => p.id === img.dataset.fallbackProduct);
        const parent = img.parentElement;
        if (prod && parent) {
          if (parent.classList.contains("shop-photo-frame")) {
            const nextIndex = Number(img.dataset.coverIndex || 0) + 1;
            const nextPhoto = prod.images?.filter(Boolean)[nextIndex];
            if (nextPhoto) {
              img.dataset.coverIndex = nextIndex;
              img.src = nextPhoto;
              return;
            }
          }
          parent.classList.remove("is-photo", "is-zoom");
          if (parent.matches("[data-shop-gallery]") && catalogStore.verifiedCatalog && !prod.archived) {
            parent.textContent = "Нет фото";
            parent.classList.add("is-unavailable");
            parent.setAttribute("aria-label", parent.textContent+" · "+parent.getAttribute("aria-label"));
          } else {
            parent.innerHTML = renderProductPhotoFallback(prod, img.dataset.fallbackView || "side");
          }
        }
      } else if (img.dataset.fallbackNews) {
        hideInvalidNewsCover(img);
      } else if (img.dataset.fallbackEvent) {
        // The text card stays usable even if an organizer's poster stops loading.
        img.closest(".event-cover")?.remove();
      } else if (img.dataset.fallbackBikeRental) {
        const r = DATA.rentals.find((x) => x.id === img.dataset.fallbackBikeRental);
        const bike = r && r.bikes ? r.bikes[Number(img.dataset.fallbackBikeIdx)] : null;
        const parent = img.parentElement;
        if (bike && parent) {
          parent.innerHTML = renderBikePreviewSvg(bike);
        }
      } else if (img.dataset.fallbackRentalAvatar) {
        const r = DATA.rentals.find((x) => x.id === img.dataset.fallbackRentalAvatar);
        const parent = img.parentElement;
        if (r && parent) {
          const avif = parent.querySelector('source[type="image/avif"]');
          if (avif && img.currentSrc.endsWith(".avif")) {
            avif.remove();
            return;
          }
          parent.removeAttribute("data-lightbox-src");
          parent.style.cursor = "default";
          parent.innerHTML = `<div class="rental-avatar-fallback">${esc(getInitials(r.name))}</div>`;
        }
      }
    },
    true
  );

  // Touch swipe support for News & Events carousels
  let swipeTouchStart = null;
  viewRoot.addEventListener(
    "touchstart",
    (e) => {
      const box = e.target.closest("[data-swipe-kind]");
      const t = e.touches && e.touches[0];
      if (!box || !t) {
        swipeTouchStart = null;
        return;
      }
      swipeTouchStart = {
        x: t.clientX,
        y: t.clientY,
        kind: box.dataset.swipeKind,
        id: box.dataset.swipeId
      };
    },
    { passive: true }
  );

  viewRoot.addEventListener(
    "touchend",
    (e) => {
      if (!swipeTouchStart) return;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) {
        swipeTouchStart = null;
        return;
      }
      const dx = t.clientX - swipeTouchStart.x;
      const dy = t.clientY - swipeTouchStart.y;
      if (Math.abs(dx) >= 38 && Math.abs(dx) > Math.abs(dy)) {
        state.justSwipedAt = Date.now();
        stepEntitySlide(swipeTouchStart.kind, swipeTouchStart.id, dx < 0 ? 1 : -1);
      }
      swipeTouchStart = null;
    },
    { passive: true }
  );
};
