"use strict";
globalThis.EnduroModules.newsFeed = function createNewsFeed({
    DATA, isNewsDigest, NEWS_PER_PAGE, state, viewRoot, showToast, scrollElementIntoTopView,
    syncFromHash, getEntityImages, createNewsCoverValidator, filterNewsCovers, syncExpiredNewsBadges,
    getSortedNews, normalizeLiveNewsItem, publishedNewsFeed, adminSession, publishedNewsCacheKey,
    canViewNewsCoverLog, rememberPendingNewsCoverHistory, saveNewsCoverHistory,
    isPromoNormalizedNews, pagesNewsSources, feedUrl, getNewsJson, upgradeExistingNewsContent,
    loadMotoGlossary, applyNewsTextOverrides, fetchPagesNews, fetchApprovedNewsQueue,
    applyApprovedNewsOverlay, renderActiveView, club, isDuplicateNewsStory
  }) {
  let initialPublishedNewsPending = Boolean(publishedNewsFeed);
  let nextPagesNewsCheckAt = 0;

  async function refreshNewsFeed(manual) {
    if (!manual && document.hidden) return;
    if (state.newsRefreshing) {
      if (manual) showToast("Лента уже обновляется…");
      return;
    }
    state.newsRefreshing = true;
    const initialLoad = initialPublishedNewsPending;
    const button = viewRoot.querySelector("[data-refresh-news]");
    if (button) button.setAttribute("aria-busy", "true");
    try {
    let addedCount = 0;
    let updatedCovers = 0;
    let updatedText = false;
    let updatedContent = 0;
    let overlayChanged = false;
    let snapshotAvailable = false;
    let checkedSources = 0;
    let incomplete = false;
    let zonaInSnapshot = false;
    const coverRejections = [];
    const checkCover = createNewsCoverValidator(canViewNewsCoverLog() ? (entry) => coverRejections.push(entry) : undefined);
    const existingById = new Map(DATA.news.map((item) => [item.id, item]));
    const existingTitles = new Set(DATA.news.map((item) => (item.title || "").trim().toLowerCase()));
    const existingByUrl = new Map(DATA.news.flatMap((item) => (item.sources || [])
      .map((source) => [feedUrl(source.url), item]).filter(([url]) => url)));
    const snapshotLocalCovers = new Set();

    const snapshotRequest = getNewsJson(publishedNewsFeed || "./api/live-news", publishedNewsFeed ? 6500 : 30000).catch(() => null);
    const approvedQueueRequest = typeof fetchApprovedNewsQueue === "function"
      ? fetchApprovedNewsQueue(4000).catch(() => null)
      : Promise.resolve(null);
    const glossary = publishedNewsFeed ? await loadMotoGlossary().catch(() => null) : null;

    function removeGone(item) {
      const images = getEntityImages(item);
      const kept = images.filter(url => !checkCover.gone?.has(url));
      if (kept.length === images.length) return false;
      item.images = kept;
      item.image = kept[0] || "";
      return true;
    }

    const publishable = item => item && !isNewsDigest(item) && !isPromoNormalizedNews(item);

    function add(item, fresh = false) {
      if (!item || typeof item !== "object") return;
      applyNewsTextOverrides(item, glossary);
      removeGone(item);
      const title = String(item.title || "").trim().toLowerCase();
      if (!title) return;
      const urls = (item.sources || []).map((source) => feedUrl(source.url)).filter(Boolean);
      const existing = existingById.get(item.id)
        || urls.map((url) => existingByUrl.get(url)).find(Boolean)
        || (typeof isDuplicateNewsStory === "function" ? DATA.news.find((prev) => isDuplicateNewsStory(prev, item)) : null);
      if (existing) {
        if (removeGone(existing)) updatedCovers++;
        if (applyNewsTextOverrides(existing, glossary)) updatedText = true;
        if (Array.isArray(item.sources) && item.sources.length) {
          existing.sources = Array.isArray(existing.sources) ? existing.sources : [];
          const known = new Set(existing.sources.map((s) => feedUrl(s?.url)).filter(Boolean));
          for (const src of item.sources) {
            const u = feedUrl(src?.url);
            if (u && !known.has(u)) {
              existing.sources.push(src);
              known.add(u);
              existingByUrl.set(u, existing);
            }
          }
          existing.clusterCount = existing.sources.length || existing.clusterCount || 1;
        }
        const nextImages = getEntityImages(item);
        const nextPrimary = item.image || nextImages[0] || "";
        if (nextImages.length && (!getEntityImages(existing).length || (fresh && existing.id === item.id && nextPrimary !== existing.image))) {
          existing.image = nextPrimary;
          existing.images = item.images?.length ? item.images : [nextPrimary];
          updatedCovers += 1;
        }
        if (upgradeExistingNewsContent(existing, item)) {
          updatedContent += 1;
        }
        return;
      }
      if (existingTitles.has(title)) return;
      DATA.news.unshift(item);
      existingById.set(item.id, item);
      existingTitles.add(title);
      urls.forEach((url) => existingByUrl.set(url, item));
      addedCount += 1;
    }

    async function addItems(rawItems, limit = Infinity, stage = "Лента") {
      const preview = stage === "Лента" && initialLoad && initialPublishedNewsPending && !canViewNewsCoverLog();
      const items = [];
      for (let i = 0; i < rawItems.length; i++) {
        if (preview && i && i % 5 === 0 && ["shops", "rentals"].includes(state.activeTab)) {
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        const item = normalizeLiveNewsItem(rawItems[i], i);
        if (item && (!preview || publishable(item))) items.push(item);
      }
      const checked = preview ? items : await Promise.all(items.map((item) => filterNewsCovers(item, checkCover, stage)));
      for (const item of checked) {
        if (!preview && !publishable(item)) continue;
        add(item, stage === "Лента");
        if (addedCount >= limit) break;
      }
    }

    try {
      const { items: main, zonaItems } = (await snapshotRequest) || {};
      if (Array.isArray(main)) {
        const extra = Array.isArray(zonaItems) ? zonaItems.slice(0, 12) : [];
        const items = main.concat(extra);
        for (const entry of items) {
          for (const url of getEntityImages(entry)) {
            if (String(url).startsWith("./assets/live-news/")) snapshotLocalCovers.add(url);
          }
        }
        zonaInSnapshot = items.some(item => item?.id?.startsWith("live_zonaenduro_") && item.image?.startsWith("./assets/live-news/"));
        snapshotAvailable = true;
        const signature = JSON.stringify(items);
        if (manual || initialLoad || state.newsSignature !== signature) {
          await addItems(items, publishedNewsFeed ? Infinity : 3);
          if (!initialLoad && !coverRejections.length) state.newsSignature = signature;
        }
      }
    } catch (_) {
      // Keep the current feed visible when its snapshot is unavailable.
    }

    let hiddenOverlayIds = new Set();
    try {
      const overlay = await approvedQueueRequest;
      if (overlay && typeof applyApprovedNewsOverlay === "function") {
        const res = applyApprovedNewsOverlay(overlay, { DATA, existingById, normalizeLiveNewsItem, publishable, add });
        hiddenOverlayIds = res.hiddenIds;
        if (res.changed) overlayChanged = true;
      }
    } catch (_) {}

    function showInitialFeed() {
      initialPublishedNewsPending = false;
      if (state.activeTab === "news" && /^#\/news\/[^/?#]+/.test(window.location.hash)) syncFromHash();
      else if (["news", "home", "search"].includes(state.activeTab)) renderActiveView();
    }

    const allowBrowserLiveFetch = globalThis.ENDURO_ENABLE_BROWSER_LIVE_NEWS === true;
    const isBlockedExternalNewsCover = (url) => /^https:\/\/(?:www\.)?(?:advpulse\.com|dirthub\.co\.uk)\//i.test(String(url || ""));

    if (publishedNewsFeed && initialLoad) {
      try {
        const cached = JSON.parse(localStorage.getItem(publishedNewsCacheKey) || "[]");
        if (Array.isArray(cached)) {
          const stale = cached.filter(item => {
            if (!item || isNewsDigest(item) || hiddenOverlayIds.has(String(item.id || ""))) return false;
            const fresh = existingById.get(item.id);
            if (fresh && upgradeExistingNewsContent(fresh, item)) updatedContent++;
            return !fresh && !(Array.isArray(item.sources) && item.sources.some(src => existingByUrl.has(feedUrl(src?.url))));
          }).map(item => {
            const imgs = getEntityImages(item).filter(url => {
              if (!allowBrowserLiveFetch && isBlockedExternalNewsCover(url)) return false;
              if (snapshotAvailable && !canViewNewsCoverLog() && String(url).startsWith("./assets/live-news/") && !snapshotLocalCovers.has(url)) {
                return false;
              }
              return true;
            });
            return { ...item, images: imgs, image: imgs[0] || "" };
          });
          if (stale.length && snapshotAvailable) showInitialFeed();
          await addItems(stale, Infinity, "Кэш");
        }
      } catch (_) {
        // Storage can be disabled or cleared.
      }
    }

    if (initialLoad) showInitialFeed();
    if (publishedNewsFeed && allowBrowserLiveFetch && (manual || initialLoad || (!document.hidden && Date.now() >= nextPagesNewsCheckAt))) {
      nextPagesNewsCheckAt = Date.now() + 20 * 60 * 1000;
      const sources = pagesNewsSources.filter(source => source.slug !== "zonaenduro" || !zonaInSnapshot);
      const results = await Promise.allSettled(sources.map((source) => fetchPagesNews(source, existingByUrl, checkCover)));
      for (const result of results) {
        if (result.status === "rejected" || result.value.failed) {
          incomplete = true;
          continue;
        }
        checkedSources += 1;
        incomplete ||= result.value.incomplete;
        await addItems(result.value.items, Infinity, "Издатель");
      }
    } else if (!publishedNewsFeed && Array.isArray(DATA.newsIncomingQueue)) {
      const batchSize = manual ? DATA.newsIncomingQueue.length : 2;
      const queued = await Promise.all(DATA.newsIncomingQueue.splice(0, batchSize).map((item) => filterNewsCovers(item, checkCover)));
      for (const item of queued) {
        if (publishable(item)) add(item);
      }
    }

    if (publishedNewsFeed && (initialLoad || addedCount || updatedCovers || updatedText || updatedContent || overlayChanged)) {
      try {
        const recent = getSortedNews().filter((item) => /^live_[a-z0-9_]+$/.test(item.id)).slice(0, 40);
        localStorage.setItem(publishedNewsCacheKey, JSON.stringify(recent));
      } catch (_) {
        // A storage error does not interrupt the live feed.
      }
    }

    state.newsRefreshing = false;
    button?.removeAttribute("aria-busy");
    if (initialLoad) initialPublishedNewsPending = false;
    if (!canViewNewsCoverLog()) coverRejections.length = 0;
    let recordedAuditBatch = false;
    if (coverRejections.length) {
      const hasCover = entry => checkCover.recovered?.(entry) ||
        (entry.articleId && getEntityImages(existingById.get(entry.articleId)).length > 0);
      const entries = coverRejections.map(({ title, source, reason, url, outcome, timeout, ...details }) => ({
        ...details, url: String(url || "").split(/[?#]/)[0].slice(0, 1024),
        outcome: outcome === "failed" && hasCover({ title, source, articleId: details.articleId }) ? "fallback-ok" : outcome,
        title: String(title || "").trim().slice(0, 2048) || "Заголовок не указан",
        source: String(source || "").trim().slice(0, 2048) || "Источник не указан",
        reason,
      }));
      let batch, bytes = 0;
      for (const entry of entries) {
        const size = new TextEncoder().encode(JSON.stringify(entry)).length + 1;
        if (!batch || bytes + size > 480 * 1024 || batch.entries.length >= 512) {
          batch = { id: crypto.randomUUID(), recordedAt: Date.now(), entries: [] };
          adminSession.newsCoverHistory.pending.push(batch);
          bytes = 0;
        }
        batch.entries.push(entry);
        bytes += size;
      }
      recordedAuditBatch = true;
      rememberPendingNewsCoverHistory(adminSession.newsCoverHistory);
      void saveNewsCoverHistory();
    } else if (canViewNewsCoverLog() && (manual || initialLoad || snapshotAvailable || checkedSources) && DATA.news.length) {
      const allNews = getSortedNews();
      const withCover = allNews.filter((item) => getEntityImages(item).length > 0).length;
      const missingList = allNews.filter((item) => getEntityImages(item).length === 0);
      const summaryReason = `Проверено новостей: ${allNews.length} · с обложками: ${withCover} · без обложки: ${missingList.length} · отклонено: 0`;
      const lastBatch = adminSession.newsCoverHistory.batches[0];
      const sameRecentOk = !manual && lastBatch?.entries?.[0]?.outcome === "ok" &&
        lastBatch.entries[0].reason === summaryReason &&
        Date.now() - (lastBatch.recordedAt || 0) < 10 * 60 * 1000;
      if (!sameRecentOk) {
        const entries = [{
          title: manual ? "Ручная проверка обложек ленты" : "Автопроверка обложек ленты",
          source: "Контроль качества (≥640×360)",
          reason: summaryReason,
          outcome: "ok",
          stage: "Лента",
        }];
        for (const item of missingList.slice(0, 8)) {
          entries.push({
            title: String(item.title || "Без заголовка").slice(0, 2048),
            source: item.sources?.map((s) => s?.name).filter(Boolean).join(", ") || "Источник не указан",
            reason: "У публикации отсутствует обложка",
            outcome: "failed",
            stage: "Лента",
            articleId: item.id,
          });
        }
        adminSession.newsCoverHistory.pending.push({
          id: crypto.randomUUID(),
          recordedAt: Date.now(),
          entries,
        });
        recordedAuditBatch = true;
        rememberPendingNewsCoverHistory(adminSession.newsCoverHistory);
        void saveNewsCoverHistory();
      }
    }
    if (initialLoad || addedCount > 0 || updatedCovers > 0 || updatedText || updatedContent > 0 || overlayChanged || ((coverRejections.length || recordedAuditBatch) && state.activeTab === "news")) {
      const refocus = button && document.activeElement === button;
      const keepExpandedId = !manual && state.activeTab === "news" ? state.expandedNewsId : null;
      const prevExpandedEl = keepExpandedId
        ? viewRoot.querySelector(`article.news-card-feed[data-news-id="${CSS.escape(keepExpandedId)}"]`)
        : null;
      const prevExpandedTop = prevExpandedEl ? prevExpandedEl.getBoundingClientRect().top : null;
      if (manual && addedCount > 0 && state.activeTab === "news") {
        state.newsFilter = "all";
        state.newsPage = 1;
      } else if (keepExpandedId) {
        const listForPage = getSortedNews().filter((n) => {
          if (state.newsFilter === "personal") return club.matches(n);
          if (state.newsFilter === "liked") return (state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id));
          return state.newsFilter === "all" || n.category === state.newsFilter;
        });
        const targetIdx = listForPage.findIndex((n) => n.id === keepExpandedId);
        if (targetIdx >= 0) state.newsPage = Math.floor(targetIdx / NEWS_PER_PAGE) + 1;
      }
      const deepLinkMatch = state.activeTab === "news" && !state.expandedNewsId
        ? (window.location.hash || "").match(/^#\/news\/([^/?#]+)/)
        : null;
      let deepLinkId = null;
      if (deepLinkMatch) {
        try { deepLinkId = decodeURIComponent(deepLinkMatch[1]); } catch (_) { deepLinkId = null; }
      }
      if (deepLinkId && DATA.news.some((n) => n.id === deepLinkId)) {
        syncFromHash();
      } else if (["news", "home", "search"].includes(state.activeTab)) {
        renderActiveView();
        if (keepExpandedId) {
          const nextExpandedEl = viewRoot.querySelector(`article.news-card-feed[data-news-id="${CSS.escape(keepExpandedId)}"]`);
          if (nextExpandedEl) {
            if (prevExpandedTop !== null) {
              const delta = nextExpandedEl.getBoundingClientRect().top - prevExpandedTop;
              if (Math.abs(delta) > 1) window.scrollBy(0, delta);
            } else {
              scrollElementIntoTopView(nextExpandedEl, "auto");
            }
          }
        }
      }
      if (refocus) viewRoot.querySelector("[data-refresh-news]")?.focus({ preventScroll: true });
      if ((addedCount || updatedCovers || updatedContent) && (manual || !publishedNewsFeed)) {
        showToast(
          addedCount > 0
            ? "Лента обновлена. Добавлено: " + addedCount
            : updatedContent > 0
              ? "Обновлены тексты новостей: " + updatedContent
              : "Обновлены обложки: " + updatedCovers
        );
      } else if (manual && coverRejections.length) {
        showToast("Записей в журнале обложек: " + coverRejections.length);
      }
    } else {
      syncExpiredNewsBadges();
      if (manual) {
        if (publishedNewsFeed && allowBrowserLiveFetch && (incomplete || !checkedSources)) {
          showToast(checkedSources
            ? "Часть источников недоступна. Из проверенных пока нет новых новостей."
            : "Не удалось проверить RSS. Показана сохранённая лента.");
        } else {
          showToast(snapshotAvailable || checkedSources
            ? "Новых публикаций у источников пока нет"
            : "Не удалось обновить ленту. Попробуйте ещё раз.");
        }
      }
    }
    } finally {
      state.newsRefreshing = false;
      button?.removeAttribute("aria-busy");
      if (initialLoad) initialPublishedNewsPending = false;
    }
    if (adminSession.adminRefreshPending) {
      adminSession.adminRefreshPending = false;
      if (canViewNewsCoverLog()) void refreshNewsFeed(true);
    }
  }

  return {
    get initialPublishedNewsPending() { return initialPublishedNewsPending; }, refreshNewsFeed
  };
};
