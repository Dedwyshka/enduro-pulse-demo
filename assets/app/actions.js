"use strict";
globalThis.EnduroModules.actions = function createActions({
    DATA, state, clearPrivateView, switchPrefs, viewRoot, globalSearchInput, saveSession,
    saveUserData, saveChange, showToast, navigateTo, updateAuthTopbar, requireAuth, toggleLkPanel,
    renderLkPanel, markNewsAsRead, dedicatedNewsAdmin, adminSession, clearSiteAdminSession,
    disconnectSiteAdminBrowser, closeModal, renderModalContent, renderActiveView, club, riderRequest
  }) {
  // Toggle Actions (guarded by Auth!)
  // Public totals come only from the Worker; legacy local likes never seed it.
  const LOCAL_NEWS_LIKES_KEY = "ep_local_news_likes_v1";
  let newsMetricsFlight = null;
  let lastNewsMetrics = "";
  let lastNewsMetricsAt = 0;
  let newsMetricsRevision = 0;
  const newsLikePending = new Set();
  function readLocalNewsLikes() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LOCAL_NEWS_LIKES_KEY) || "[]");
      return new Set(Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string" && x) : []);
    } catch { return new Set(); }
  }
  function saveLocalNewsLike(newsId, active) {
    try {
      const set = readLocalNewsLikes();
      if (active) set.add(newsId); else set.delete(newsId);
      localStorage.setItem(LOCAL_NEWS_LIKES_KEY, JSON.stringify([...set]));
    } catch {}
  }
  function hydrateLocalNewsLikes(session) {
    if (!session?.serverOwner) return;
    const saved = readLocalNewsLikes();
    if (!saved.size) return;
    for (const id of saved) {
      const prev = state.newsCounters?.get(id)?.likes || 0;
      putNewsCounters({ article: id, likes: Math.max(1, prev), liked: true }, session);
    }
  }
  function putNewsCounters(row, session) {
    if (!row || typeof row.article !== "string" ||
        !Number.isSafeInteger(row.likes) || row.likes < 0) return;
    if (!state.newsCounters) state.newsCounters = new Map();
    if (state.newsMetricsOwner !== session) {
      state.newsMetricsOwner = session;
      state.newsVerifiedLikes = new Set();
    }
    state.newsCounters.set(row.article, {likes:row.likes});
    if (session && row.liked === true) state.newsVerifiedLikes.add(row.article);
    else state.newsVerifiedLikes.delete(row.article);
  }

  function paintNewsCounters() {
    const likedTab=viewRoot.querySelector('[data-news-chip="liked"]');
    if(likedTab) likedTab.textContent="Понравившиеся ("+
      (state.session && state.newsMetricsOwner === state.session ? state.newsVerifiedLikes?.size || 0 : 0)+")";
    for (const card of viewRoot.querySelectorAll(".news-card-feed[data-news-id]")) {
      const row = state.newsCounters?.get(card.dataset.newsId);
      const like = card.querySelector("[data-like-news]");
      const liked = Boolean(state.session && state.newsMetricsOwner === state.session &&
        state.newsVerifiedLikes?.has(card.dataset.newsId));
      if (like) {
        like.classList.toggle("is-liked", liked);
        like.setAttribute("aria-pressed", String(liked));
        like.setAttribute("aria-label", (liked ? "Снять лайк" : "Поставить лайк")+" · "+(row?.likes??0));
        const label = like.querySelector("[data-news-like-count]");
        if (label) {
          label.textContent = String(row?.likes ?? 0);
          if(row) label.removeAttribute("title");
          else label.title = "Число лайков ещё не получено";
        }
      }
    }
  }

  function newsMetricIds() {
    return [...new Set(DATA.news.map(n => n.id).filter(id => /^[A-Za-z0-9_-]{1,120}$/.test(id)))];
  }

  function queueNewsMetrics(force = false) {
    if (document.hidden || !["news","profile"].includes(state.activeTab) && !state.lkOpen) return;
    const session = state.session;
    const articles = newsMetricIds();
    if (!articles.length) return;
    const key = articles.join(",");
    if (newsMetricsFlight) return;
    hydrateLocalNewsLikes(session);
    if (!force && state.newsMetricsOwner === session && key === lastNewsMetrics &&
        Date.now() - lastNewsMetricsAt < 45000) return;
    const revision = newsMetricsRevision;
    // Keep requests bounded even when a browser has an archive.
    const groups = [];
    for (let i=0;i<articles.length;i+=80) groups.push(articles.slice(i,i+80));
    newsMetricsFlight = Promise.all(groups.map(articles => riderRequest("newsStats", {articles}, true)))
      .then(results => {
        if (state.session !== session || newsMetricsRevision !== revision ||
            results.some(result=>!Array.isArray(result?.stats))) return;
        const old = state.newsMetricsOwner === session ? [...(state.newsVerifiedLikes || [])].sort().join(",") : "";
        for(const row of results.flatMap(result=>result.stats))putNewsCounters(row, session);
        const changed = old !== [...(state.newsVerifiedLikes || [])].sort().join(",");
        lastNewsMetrics = key;
        lastNewsMetricsAt = Date.now();
        paintNewsCounters();
        const typing=[...viewRoot.querySelectorAll("textarea,input[type=text]")].some(el=>el.value||el.matches(":focus"));
        if (changed && !typing && (state.activeTab === "news" && state.newsFilter === "liked" ||
            state.activeTab === "profile" && state.profileTab === "liked")) renderActiveView();
        if (state.lkOpen && changed) renderLkPanel();
      }).finally(() => {
        newsMetricsFlight = null;
        // The live feed may replace the initial articles while their counters are loading.
        if (state.session !== session || newsMetricsRevision !== revision ||
            newsMetricIds().join(",") !== key) queueNewsMetrics();
      });
  }

  async function toggleNewsLike(newsId) {
    if (!requireAuth("Войдите, чтобы ставить лайки новостям.")) return;
    if (!DATA.news.some(n => n.id === newsId) || newsLikePending.has(newsId)) return;
    const session = state.session;
    newsLikePending.add(newsId);
    try {
      const offlineOwner = Boolean(
        session?.serverOwner &&
        (adminSession?.isLocalOrigin?.() || (!adminSession?.newsAdminToken && !dedicatedNewsAdmin))
      );
      let stat = null;
      if (!offlineOwner) {
        if (state.newsMetricsOwner !== session || !state.newsCounters?.has(newsId)) {
          const response = await riderRequest("newsStats", {articles:[newsId]}, Boolean(session?.serverOwner));
          if (response?.stats?.[0] && state.session === session) putNewsCounters(response.stats[0], session);
        }
        const active = !state.newsVerifiedLikes?.has(newsId);
        const result = await riderRequest("newsLike", {article:newsId, active}, Boolean(session?.serverOwner));
        if (result?.stat) stat = result.stat;
      }
      if (!stat && session?.serverOwner) {
        const active = !state.newsVerifiedLikes?.has(newsId);
        const prevLikes = state.newsCounters?.get(newsId)?.likes || 0;
        stat = { article: newsId, likes: Math.max(0, prevLikes + (active ? 1 : -1)), liked: active };
        saveLocalNewsLike(newsId, active);
      }
      if (!stat || state.session !== session) return;
      newsMetricsRevision++;
      putNewsCounters(stat, session);
      if (state.activeTab === "news" && state.newsFilter === "liked" || state.activeTab === "profile") renderActiveView();
      else paintNewsCounters();
      renderLkPanel();
    } finally { newsLikePending.delete(newsId); }
  }

  async function shareUrl(hash, ariaLabel, shareTitle) {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = hash;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share(shareTitle ? { title: shareTitle, url: url.href } : { url: url.href });
        return;
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url.href);
      showToast("Ссылка скопирована");
    } catch {
      const dialog = document.createElement("dialog");
      dialog.className = "club-dialog";
      const title = document.createElement("h2");
      title.textContent = "Скопируй ссылку";
      const field = document.createElement("input");
      field.value = url.href;
      field.readOnly = true;
      field.setAttribute("aria-label", ariaLabel || "Ссылка");
      const close = document.createElement("button");
      close.className = "btn btn-primary";
      close.textContent = "Закрыть";
      close.onclick = () => dialog.close();
      dialog.onclose = () => dialog.remove();
      dialog.append(title, field, close);
      document.body.append(dialog);
      dialog.showModal();
      field.focus();
      field.select();
    }
  }

  async function shareNews(article) {
    if (!DATA.news.some(n => n.id === article)) return;
    return shareUrl("#/news/" + encodeURIComponent(article), "Ссылка на новость");
  }

  async function shareEntity(kind, id) {
    if (!id) return;
    if (kind === "news") return shareNews(id);
    if (kind === "rental") {
      const item = DATA.rentals?.find((r) => r.id === id);
      if (!item) return;
      return shareUrl("#/rentals/" + encodeURIComponent(id), "Ссылка на прокат", item.name);
    }
    if (kind === "event") {
      const item = DATA.events?.find((ev) => ev.id === id);
      if (!item) return;
      return shareUrl("#/events/" + encodeURIComponent(id), "Ссылка на событие", item.title);
    }
    if (kind === "shop") {
      const item = DATA.products?.find((p) => p.id === id);
      if (!item) return;
      return shareUrl("#/shops/item/" + encodeURIComponent(id), "Ссылка на товар", item.name);
    }
    if (kind === "forum") {
      const item = DATA.forumPosts?.find((fp) => fp.id === id);
      if (!item) return;
      return shareUrl("#/forum/" + encodeURIComponent(id), "Ссылка на пост форума", String(item.text || "").slice(0, 72));
    }
  }

  function toggleCommentLike(commentKey) {
    if (!requireAuth("Войдите, чтобы оценивать комментарии.")) return;
    const [newsId, commentId] = commentKey.split(":");
    const item = DATA.news.find((n) => n.id === newsId);
    const comment = item && item.comments ? item.comments.find((c) => c.id === commentId) : null;
    if (!comment) return;

    const previous=state.likedCommentKeys.slice(), likes=comment.likes;
    const idx = state.likedCommentKeys.indexOf(commentKey);
    if (idx === -1) {
      state.likedCommentKeys.push(commentKey);
      comment.likes = (comment.likes || 0) + 1;
    } else {
      state.likedCommentKeys.splice(idx, 1);
      comment.likes = Math.max(0, (comment.likes || 1) - 1);
    }
    if(!saveChange(()=>{state.likedCommentKeys=previous;comment.likes=likes;}))return;
    if(idx===-1)showToast("Добавлено в понравившиеся");
    renderActiveView();
    renderLkPanel();
  }

  function toggleForumLike(postId) {
    if (!requireAuth("Войдите, чтобы оценивать посты на форуме.")) return;
    const fp = DATA.forumPosts.find((p) => p.id === postId);
    if (!fp) return;
    const previous=state.likedForumPostIds.slice(), likes=fp.likes;
    const idx = state.likedForumPostIds.indexOf(postId);
    if (idx === -1) {
      state.likedForumPostIds.push(postId);
      fp.likes = (Number(fp.likes) || 0) + 1;
    } else {
      state.likedForumPostIds.splice(idx, 1);
      fp.likes = Math.max(0, (Number(fp.likes) || 1) - 1);
    }
    if(!saveChange(()=>{state.likedForumPostIds=previous;fp.likes=likes;}))return;
    renderActiveView();
    renderLkPanel();
  }

  function toggleForumReplyLike(replyKey) {
    if (!requireAuth("Войдите, чтобы оценивать ответы на форуме.")) return;
    const [postId, replyId] = replyKey.split(":");
    const fp = DATA.forumPosts.find((p) => p.id === postId);
    const rep = fp && fp.replies ? fp.replies.find((r) => r.id === replyId) : null;
    if (!rep) return;

    const previous=state.likedForumReplyKeys.slice(), likes=rep.likes;
    const idx = state.likedForumReplyKeys.indexOf(replyKey);
    if (idx === -1) {
      state.likedForumReplyKeys.push(replyKey);
      rep.likes = (rep.likes || 0) + 1;
    } else {
      state.likedForumReplyKeys.splice(idx, 1);
      rep.likes = Math.max(0, (rep.likes || 1) - 1);
    }
    if(!saveChange(()=>{state.likedForumReplyKeys=previous;rep.likes=likes;}))return;
    renderActiveView();
  }

  function toggleReviewLike(reviewKey) {
    if (!requireAuth("Войдите, чтобы оценивать отзывы.")) return;
    const [kind, parentId, reviewId] = reviewKey.split(":");
    const list = kind === "shop" ? DATA.products : DATA.events;
    const entity = list.find((x) => x.id === parentId);
    const rev = entity && entity.reviews ? entity.reviews.find((r) => r.id === reviewId) : null;
    if (!rev) return;

    const previous=state.likedReviewKeys.slice(), likes=rev.likes;
    const idx = state.likedReviewKeys.indexOf(reviewKey);
    if (idx === -1) {
      state.likedReviewKeys.push(reviewKey);
      rev.likes = (rev.likes || 0) + 1;
    } else {
      state.likedReviewKeys.splice(idx, 1);
      rev.likes = Math.max(0, (rev.likes || 1) - 1);
    }
    if(!saveChange(()=>{state.likedReviewKeys=previous;rev.likes=likes;}))return;
    renderActiveView();
  }

  function toggleFavorite(kind, id) {
    if (!requireAuth("Войдите, чтобы сохранять объекты в избранное.")) return;
    const arr = state.favorites[kind];
    if (!arr) return;
    const idx = arr.indexOf(id);
    const previous=arr.slice();
    if(idx===-1)arr.push(id);
    else arr.splice(idx,1);
    if(!saveChange(()=>state.favorites[kind]=previous))return;
    if(kind==="events")club.evaluate();
    showToast(idx===-1?"Добавлено в избранное":"Убрано из избранного");
    renderActiveView();
    renderModalContent();
    renderLkPanel();
  }

  function jumpToLikedTarget(opts) {
    toggleLkPanel(false);
    state.searchQuery = "";
    if (globalSearchInput) globalSearchInput.value = "";
    if (opts.kind === "news" && opts.id) {
      state.newsFilter = "all";
      state.expandedNewsId = opts.id;
      markNewsAsRead(opts.id);
      if (opts.openComments && !state.openCommentsNewsIds.includes(opts.id)) {
        state.openCommentsNewsIds.push(opts.id);
      }
      state.pendingScrollSelector = opts.openComments
        ? `#news-comments-${CSS.escape(opts.id)}`
        : `article.news-card-feed[data-news-id="${CSS.escape(opts.id)}"]`;
      navigateTo(`#/news/${encodeURIComponent(opts.id)}`);
    } else if (opts.kind === "forum" && opts.id) {
      state.forumFilter = "all";
      if (!state.openForumThreadIds.includes(opts.id)) {
        state.openForumThreadIds.push(opts.id);
      }
      state.pendingScrollSelector = `[data-forum-id="${CSS.escape(opts.id)}"]`;
      navigateTo(`#/forum/${encodeURIComponent(opts.id)}`);
    }
  }

  function completeLogin(userProfile, toastMsg, serverOwner = false) {
    if (!serverOwner) {
      if (typeof dedicatedNewsAdmin === "undefined" || !dedicatedNewsAdmin) disconnectSiteAdminBrowser();
      clearSiteAdminSession(false);
    }
    if(state.session&&state.session.nick!==userProfile.nick)clearPrivateView();
    DATA.users[userProfile.nick] = userProfile;
    state.session = serverOwner ? { nick: userProfile.nick, serverOwner: true } : { nick: userProfile.nick };
    saveSession();
    if(typeof switchPrefs==="function") switchPrefs();
    if(serverOwner && userProfile.email && DATA.users[userProfile.nick]) DATA.users[userProfile.nick].email = userProfile.email;
    const persisted = saveUserData();
    adminSession?.syncOwnerUi?.();
    updateAuthTopbar();
    closeModal(true);
    if (!serverOwner && state.activeTab === "admin") navigateTo("#/home");
    else renderActiveView();
    if (persisted === false && userProfile.avatarUrl) return showToast("Вход выполнен, но фото не сохранилось. Освободи место в браузере и повтори загрузку в настройках.");
    if (toastMsg !== null) showToast(toastMsg || `Добро пожаловать, ${userProfile.nick}`);
  }

  function readImageFile(input, kind, callback) {
    return EnduroProfileCrop.upload(input, kind, url => {
      const form = input.form;
      const draft=state.settingsDraftCrop;
      const urlKey=kind==="banner"?"settingsDraftBannerUrl":"settingsDraftAvatarUrl";
      const previous = draft[kind], previousUrl = state[urlKey];
      draft[kind] = EnduroProfileCrop.normalize(null);
      callback(url);
      form.photoEditor.begin(kind, {previous, restore: () => callback(previousUrl)});
    }, showToast);
  }

  return {
    queueNewsMetrics, toggleNewsLike, shareNews, shareEntity, toggleCommentLike, toggleForumLike,
    toggleForumReplyLike, toggleReviewLike, toggleFavorite, jumpToLikedTarget, completeLogin,
    readImageFile
  };
};
