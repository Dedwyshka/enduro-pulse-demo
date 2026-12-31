"use strict";
globalThis.EnduroModules.routing = function createRouting({
    DATA, catalogStore, ensureCatalog, NEWS_PER_PAGE, state, viewRoot, globalSearchInput,
    getStickyHeaderOffset, scrollElementIntoTopView, flashElement, toggleNotifDropdown,
    syncBulkIndeterminate, enhanceCustomSelects, toggleLkPanel, closeGlobalSearchDropdown,
    renderGlobalSearchView, renderHomeView, markNewsAsRead, getSortedNews, renderNewsView,
    getFilteredRentals, appendInBatches, mountRentalView, hideBikeTooltip, closeWishlistPopover,
    defaultVariantIndex, renderShopsView, renderEventsView, renderForumView, renderProfileView,
    openModal, closeModal, destroyYandexMap, syncYandexLeafletMap, queueNewsMetrics, club,
    openNewsCoverHistory, renderNewsCoverLog, adminSession, showToast, openUndo, updateAdminBadge
  }) {
  const ADMIN_SECTIONS = new Set(["overview", "reports", "news", "events", "rentals", "shops", "forum", "comments", "settings"]);
  function navigateTo(hash) {
    const normalized = hash.startsWith("#") ? hash : "#" + hash;
    if (window.location.hash === normalized) {
      syncFromHash();
    } else {
      window.location.hash = normalized;
    }
  }

  function syncFromHash() {
    const prevTab = state.activeTab;
    const prevExpandedNewsId = state.expandedNewsId;
    const prevShopsSelectedId = state.shopsSelectedId;
    const prevShopsMode = state.shopsMode;
    const rawHash = (window.location.hash || "#/home").replace(/^#\/?/, "");
    const qIdx = rawHash.indexOf("?");
    const rawPath = qIdx === -1 ? rawHash : rawHash.slice(0, qIdx);
    const rawQuery = qIdx === -1 ? "" : rawHash.slice(qIdx + 1);
    const parts = rawPath.split("/").filter(Boolean);
    const rawRoute = parts[0] || "home";
    const routeAliases = { shop: "shops", calendar: "events", riders: "forum", club: "forum" };
    const route = routeAliases[rawRoute] || rawRoute;
    const decode=value=>{try{return value?decodeURIComponent(value):null}catch{return null}};
    const sub=decode(parts[1]),sub2=decode(parts[2]);

    hideBikeTooltip();
    closeWishlistPopover();
    toggleNotifDropdown(false);
    toggleLkPanel(false);
    closeGlobalSearchDropdown();
    if (state.modal.type === "rental" && route !== "rentals") {
      closeModal(true);
    }

    state.rideSearch = route === "ride" ? rawQuery : "";
    state.lastEmptyQuery=null;
    if (route === "search") {
      const params = new URLSearchParams(rawQuery);
      const q = (params.get("q") || "").trim();
      state.activeTab = "search";
      state.searchQuery = q;
      state.globalSearchDraft = q;
      if (globalSearchInput) globalSearchInput.value = q;
    } else {
      state.searchQuery = "";
      if (route === "profile") {
        state.activeTab = "profile";
        state.viewingProfileNick = sub || state.session?.nick || "";
        state.profileTab = "posts";
      } else if (route === "news") {
        state.activeTab = "news";
        if (sub) {
          markNewsAsRead(sub);
        }
        if (sub && DATA.news.some((n) => n.id === sub)) {
          state.expandedNewsId = sub;
          let listForPage = getSortedNews().filter((n) => {
            if(state.newsFilter==="personal")return club.matches(n);
          if (state.newsFilter === "liked") return (state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id));
            return state.newsFilter === "all" || n.category === state.newsFilter;
          });
          let targetIdx = listForPage.findIndex((n) => n.id === sub);
          if (targetIdx === -1) {
            state.newsFilter = "all";
            listForPage = getSortedNews();
            targetIdx = listForPage.findIndex((n) => n.id === sub);
          }
          if (targetIdx >= 0) {
            state.newsPage = Math.floor(targetIdx / NEWS_PER_PAGE) + 1;
          }
        } else {
          state.expandedNewsId = null;
        }
      } else if (route === "ride") {
        state.activeTab = "ride";
      } else if (route === "rentals") {
        state.activeTab = "rentals";
        if (sub && DATA.rentals.some((r) => r.id === sub)) {
          state.selectedRentalId = sub;
          openModal("rental", sub);
        } else if (state.modal.type === "rental") {
          closeModal(true);
        }
      } else if (route === "shops") {
        state.activeTab = "shops";
        if (sub === "wishlist") {
          state.shopsMode = "wishlist";
          state.shopsSelectedId = null;
        } else if (sub === "item" && sub2 && DATA.products.some((p) => p.id === sub2)) {
          state.shopsMode = "catalog";
          const product = DATA.products.find((p) => p.id === sub2);
          const shopQuery = new URLSearchParams(rawQuery);
          const variantSku = shopQuery.get("sku");
          const variantLabel = shopQuery.get("variant");
          const requested = variantSku
            ? product.variants.findIndex((variant) => variant.sku === variantSku)
            : variantLabel ? product.variants.findIndex((variant) => variant.label === variantLabel) : -1;
          const variantIdx = requested >= 0 ? requested : defaultVariantIndex(sub2);
          if (state.shopsSelectedId !== sub2 || state.shopsFilter.variantIdx !== variantIdx) state.shopsFilter.galleryIdx = 0;
          state.shopsFilter.variantIdx = variantIdx;
          state.shopsFilter.missingVariant = Boolean((variantSku || variantLabel) && requested < 0);
          state.shopsSelectedId = sub2;
          state.shopsFilter.productId = sub2;
        } else {
          state.shopsMode = "catalog";
          state.shopsSelectedId = null;
        }
      } else if (route === "events") {
        state.activeTab = "events";
        if (sub) {
          state.eventMonth = state.eventDay = null;
          state.eventsFilter = {level:"all", type:"all"};
          state.expandedEventId = sub;
        }
      } else if (route === "forum") {
        state.activeTab = "forum";
        if (sub) {
          if (!state.openForumThreadIds.includes(sub)) {
            state.openForumThreadIds.push(sub);
          }
        }
      } else if (route === "admin") {
        if (!state.session?.serverOwner) {
          state.activeTab = "home";
          if (window.location.hash !== "#/home") window.history.replaceState(null, "", "#/home");
        } else {
          state.activeTab = "admin";
          state.adminSection = sub && ADMIN_SECTIONS.has(sub) ? sub : "overview";
          state.adminItemId = sub2 || null;
        }
      } else {
        state.activeTab = "home";
      }
    }
    state.route = state.activeTab;

    syncNavActiveState();

    renderActiveView();
    if (route === "ride" && prevTab !== "ride") viewRoot.focus({ preventScroll: true });
    if (route === "search") {
      const targetRow =
        prevTab === "rentals" && state.selectedRentalId
          ? [...viewRoot.querySelectorAll(".search-feed-row[data-open-rental]")].find(el => el.dataset.openRental === state.selectedRentalId)
          : prevTab === "shops" && state.shopsSelectedId
          ? [...viewRoot.querySelectorAll(".search-feed-row[data-open-shop-product]")].find(el => el.dataset.openShopProduct === state.shopsSelectedId)
          : prevTab === "events" && state.expandedEventId
          ? [...viewRoot.querySelectorAll(".search-feed-row[data-lk-open-event]")].find(el => el.dataset.lkOpenEvent === state.expandedEventId)
          : null;
      if (targetRow || (prevTab === "rentals" && state.selectedRentalId)) {
        (targetRow || viewRoot).focus({ preventScroll: true });
      }
    }

    const isShopDetail = route === "shops" && sub === "item" && Boolean(state.shopsSelectedId);
    const shopSubViewChanged = route === "shops" && (
      prevShopsSelectedId !== state.shopsSelectedId || prevShopsMode !== state.shopsMode
    );
    const resetScrollTop = () => {
      window.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
      if (viewRoot && "scrollTop" in viewRoot) viewRoot.scrollTop = 0;
    };

    if (state.pendingScrollSelector) {
      const sel = state.pendingScrollSelector;
      state.pendingScrollSelector = null;
      const target = document.querySelector(sel);
      if (target) flashElement(target, { behavior: "auto" });
      else if (isShopDetail) resetScrollTop();
      requestAnimationFrame(() => {
        const liveTarget = document.querySelector(sel);
        if (liveTarget) scrollElementIntoTopView(liveTarget, "auto");
        else if (isShopDetail && state.activeTab === "shops") resetScrollTop();
      });
    } else if (isShopDetail) {
      resetScrollTop();
      viewRoot.focus?.({ preventScroll: true });
      const openedShopId = state.shopsSelectedId;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (state.activeTab === "shops" && state.shopsSelectedId === openedShopId) resetScrollTop();
        });
      }
    } else if (route === "news" && sub) {
      const sel = `article.news-card-feed[data-news-id="${CSS.escape(sub)}"]`;
      const target = viewRoot.querySelector(sel);
      flashElement(target, { behavior: "auto" });
      requestAnimationFrame(() => {
        const liveTarget = viewRoot.querySelector(sel);
        if (liveTarget) scrollElementIntoTopView(liveTarget, "auto");
      });
    } else if (route === "news" && !sub && prevTab === "news" && prevExpandedNewsId) {
      const collapsedCard = viewRoot.querySelector(`article.news-card-feed[data-news-id="${CSS.escape(prevExpandedNewsId)}"]`);
      if (collapsedCard) {
        const rect = collapsedCard.getBoundingClientRect();
        const offset = getStickyHeaderOffset();
        if (rect.top < offset || rect.top > window.innerHeight - 60) {
          scrollElementIntoTopView(collapsedCard, "auto");
        }
      }
    } else if (route === "events" && sub) {
      requestAnimationFrame(() => {
        flashElement(viewRoot.querySelector(`[data-event-id="${CSS.escape(sub)}"]`), { behavior: "smooth" });
      });
    } else if (route === "forum" && sub) {
      requestAnimationFrame(() => {
        flashElement(viewRoot.querySelector(`[data-forum-id="${CSS.escape(sub)}"]`), { behavior: "smooth" });
      });
    } else if (prevTab !== state.activeTab || shopSubViewChanged) {
      resetScrollTop();
      if (shopSubViewChanged) viewRoot.focus?.({ preventScroll: true });
    }
  }

  function syncNavActiveState() {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      const active = btn.dataset.nav === state.activeTab;
      btn.classList.toggle("is-active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
  }

  // При первом открытии отдаём управление браузеру между категориями.
  // При смене маршрута или фильтров старую очередь заменяет новый список.
  let firstShopList=true;
  function paintShopPage() {
    if (!catalogStore.verifiedCatalog && !catalogStore.catalogFailed && viewRoot.querySelector("[data-shop-intro]")) return;
    const deferred=firstShopList && !state.shopsSelectedId ? [] : null;
    const early=viewRoot.querySelector("[data-early-search]");
    const input=early?.elements.query;
    const keepFocus=input && input===document.activeElement;
    if (early && (early.dataset.submitted || catalogStore.catalogFailed)) state.shopsFilter.query=input.value.trim();
    const markup=renderShopsView(deferred);
    const current=viewRoot.querySelector("[data-shop-intro]");
    if (current && catalogStore.verifiedCatalog && !state.shopsSelectedId && state.shopsMode === "catalog") {
      // Список и карточка используют одну сводку. Сохраняем первый кадр.
      const template=document.createElement("template");
      template.innerHTML=markup;
      const head=template.content.querySelector(".section-head");
      const caption=current.querySelector(".section-sub");
      const headSub=head?.querySelector(".section-sub");
      if (head && caption && headSub && current.lastElementChild && head.lastElementChild) {
        const text=headSub.textContent;
        if (caption.textContent!==text) caption.textContent=text;
        current.removeAttribute("data-shop-intro");
        current.lastElementChild.replaceWith(head.lastElementChild);
        head.remove();
        while (current.nextSibling) current.nextSibling.remove();
        current.after(template.content);
      } else viewRoot.innerHTML=markup;
    } else viewRoot.innerHTML=markup;
    const search=viewRoot.querySelector("[data-shop-search-form] input");
    if (search && input) {
      search.value=input.value;
      if (keepFocus) {
        search.focus({preventScroll:true});
        search.setSelectionRange(input.selectionStart,input.selectionEnd);
      }
    }
    const list=viewRoot.querySelector(".shop-category-blocks");
    if (!list) return;
    firstShopList=false;
    appendInBatches(list, deferred);
  }

  // Main View Switch
  function renderActiveView(mapOpts) {
    window.EnduroAdminStore?.applyToData?.(DATA, state);
    window.EnduroEditor?.apply?.(DATA);
    if(["shops","profile","search","admin"].includes(state.activeTab)||state.wishlist.length)ensureCatalog();
    club.merge();
    hideBikeTooltip();
    closeWishlistPopover();
    if (state.activeTab !== "rentals") {
      destroyYandexMap();
    }
    if (state.activeTab === "home") {
      if (window.EnduroRideHome) {
        if (!viewRoot.querySelector("#homeRidePlanner")) {
          viewRoot.innerHTML = '<div id="homeRidePlanner"></div><div id="homeFeed"></div>';
        }
        // Сохраняем фокус и значения формы при позднем ответе ленты.
        (viewRoot.querySelector("#homeFeed") || viewRoot).innerHTML = renderHomeView();
      } else {
        viewRoot.innerHTML = renderHomeView();
      }
      const selectedLocation = viewRoot.querySelector('[data-cover-location][aria-pressed="true"]');
      if (selectedLocation?.parentElement) {
        const track = selectedLocation.parentElement;
        track.scrollLeft = selectedLocation.offsetLeft - (track.clientWidth - selectedLocation.offsetWidth) / 2;
      }
      const preview=viewRoot.querySelector("[data-home-catalog]");
      if(preview)preview.onclick=()=>{
        catalogStore.catalogFailed=false;
        preview.disabled=true;
        preview.textContent="Загружаем товары…";
        ensureCatalog();
      };
      const mount = viewRoot.querySelector("#homeRidePlanner");
      if (mount) window.EnduroRideHome?.render(mount, { events: DATA.events });
    } else if (state.activeTab === "ride") {
      viewRoot.innerHTML = "";
      if (window.EnduroRidePlanner) {
        window.EnduroRidePlanner.render(viewRoot, {
          search: new URLSearchParams(state.rideSearch),
          account: state.session?.nick,
          rentals: DATA.rentals,
          events: DATA.events
        });
      } else {
        viewRoot.innerHTML = '<h1>Мой выезд</h1><p>Подбор не загрузился. <a href="#/rentals">Открыть прокаты</a> или <a href="#/events">посмотреть календарь</a>.</p>';
      }
    } else if (state.activeTab === "search") {
      viewRoot.innerHTML = renderGlobalSearchView(state.searchQuery);
    } else if (state.activeTab === "news") {
      viewRoot.innerHTML = renderNewsView();
    } else if (state.activeTab === "rentals") {
      const early=viewRoot.querySelector("[data-rental-intro] #rentalSearch");
      const focused=early && early===document.activeElement;
      if (early && !state.selectedRentalId) state.rentalsFilter.query=early.value;
      mountRentalView(early);
      if (focused && !state.selectedRentalId) {
        const input=viewRoot.querySelector("#rentalSearch");
        if (input) {
          input.focus({preventScroll:true});
          input.setSelectionRange(early.selectionStart,early.selectionEnd);
        }
      }
      syncYandexLeafletMap(getFilteredRentals(), mapOpts);
    } else if (state.activeTab === "shops") {
      paintShopPage();
    } else if (state.activeTab === "events") {
      const field = document.activeElement?.id === "directorySearch" ? document.activeElement : null;
      const cursor = field?.selectionStart;
      viewRoot.innerHTML = renderEventsView();
      if (field) {
        const input = viewRoot.querySelector("#directorySearch");
        if (input) {
          input.focus({preventScroll:true});
          input.setSelectionRange(cursor,cursor);
        }
      }
    } else if (state.activeTab === "forum") {
      viewRoot.innerHTML = renderForumView();
      for(const log of viewRoot.querySelectorAll("[data-chat]"))log.scrollTop=log.scrollHeight;
    } else if (state.activeTab === "profile") {
      viewRoot.innerHTML = renderProfileView();
      syncBulkIndeterminate(viewRoot);
    } else if (state.activeTab === "admin") {
      if (!state.session?.serverOwner) {
        viewRoot.innerHTML = renderHomeView();
      } else {
        viewRoot.innerHTML = '<section id="adminStudioRoot" class="ep-adm-root"></section>';
        const container = viewRoot.querySelector("#adminStudioRoot");
        const onDataChange = () => {
          window.EnduroAdminStore?.applyToData?.(DATA, state);
          updateAdminBadge?.();
          renderActiveView();
        };
        window.EnduroEditor?.renderAdminPage?.({
          container,
          section: state.adminSection || "overview",
          itemId: state.adminItemId || null,
          DATA,
          state,
          onDataChange,
          navigateTo,
          showToast,
          openUndo,
          openCoverLog: () => { if (!adminSession?.isLocalOrigin?.()) openNewsCoverHistory?.(); },
          renderCoverLogHtml: renderNewsCoverLog,
          openProfileSettings: () => openModal("settings"),
          request: adminSession?.ownerApi
        });
      }
    }
    club.mount();
    enhanceCustomSelects(viewRoot);
    if (typeof queueNewsMetrics === "function") queueNewsMetrics();
  }

  return { navigateTo, syncFromHash, syncNavActiveState, renderActiveView };
};
