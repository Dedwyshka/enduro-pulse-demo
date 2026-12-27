"use strict";
globalThis.EnduroModules.forms = function installForms({
    DATA, state, adminSession, viewRoot, modalBody, saveChange, getCurrentUser, showToast, requireAuth,
    getProfileLikedVisibleKeys, acceptReview, restoreFilterFocus, showBikeTooltip, hideBikeTooltip,
    getProductMinInStock, openWishlistPopover, renderActiveView, publishEntry,
    extractForumTags, rememberForumTags, submitForumMediaModeration, bindForumComposerControls
  }) {
  const parseForumTags = (txt) => (typeof extractForumTags === "function"
    ? extractForumTags(txt)
    : [...new Set((String(txt || "").match(/#[A-Za-zА-Яа-яЁё0-9_]{1,32}/g) || []).map((t) => t.toLowerCase()))]);
  bindForumComposerControls?.({ viewRoot, showToast, renderActiveView });
  // Bike hover preview in viewRoot & modalBody
  modalBody.addEventListener("pointermove", () => {
    state.modalWaitPointerMove = false;
  });
  modalBody.addEventListener("change", (e) => {
    if (e.target.id !== "regLegalConsent") return;
    const errEl = document.getElementById("regConsentError");
    if (e.target.checked) {
      e.target.removeAttribute("aria-invalid");
      if (errEl) {
        errEl.textContent = "";
        errEl.classList.add("hidden");
      }
    }
  });
  [viewRoot, modalBody].forEach((container) => {
    container.addEventListener("mouseover", (e) => {
      if (container === modalBody && state.modalWaitPointerMove) return;
      const chip = e.target.closest("[data-bike-hover]");
      if (chip) showBikeTooltip(chip);
    });
    container.addEventListener("mouseout", (e) => {
      const chip = e.target.closest("[data-bike-hover]");
      if (chip && (!e.relatedTarget || !chip.contains(e.relatedTarget))) hideBikeTooltip();
    });
    container.addEventListener("focusin", (e) => {
      const chip = e.target.closest("[data-bike-hover]");
      if (chip) showBikeTooltip(chip);
    });
    container.addEventListener("focusout", (e) => {
      const chip = e.target.closest("[data-bike-hover]");
      if (chip) hideBikeTooltip();
    });
  });

  // viewRoot change events (filters, wishlist mode, profile file uploads, profile bulk checkboxes)
  viewRoot.addEventListener("change", (e) => {
    if (e.target.matches("[data-shop-sort]")) {
      state.shopsFilter.sort = e.target.value;
      state.shopVisibleCounts.clear();
      renderActiveView();
      viewRoot.querySelector("[data-shop-sort]")?.nextElementSibling?.focus({ preventScroll: true });
      return;
    }

    const profToggleAll = e.target.closest("[data-bulk-toggle-all='profile']");
    if (profToggleAll) {
      const visible = getProfileLikedVisibleKeys();
      if (profToggleAll.checked) {
        visible.forEach((k) => state.profileSelectedKeys.add(k));
      } else {
        visible.forEach((k) => state.profileSelectedKeys.delete(k));
      }
      renderActiveView();
      viewRoot.querySelector("[data-bulk-toggle-all]")?.focus({ preventScroll: true });
      return;
    }
    const profItemChk = e.target.closest("[data-bulk-item='profile']");
    if (profItemChk) {
      const key = profItemChk.dataset.bulkKey;
      if (profItemChk.checked) state.profileSelectedKeys.add(key);
      else state.profileSelectedKeys.delete(key);
      renderActiveView();
      viewRoot.querySelector(`[data-bulk-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
      return;
    }
    const id = e.target.id;
    if (e.target.matches("[data-calendar-filter]")) {
      const key = e.target.dataset.calendarFilter;
      state.eventsFilter[key] = e.target.value;
      history.replaceState(null,"","#/events");
      state.eventMonth = state.eventDay = state.expandedEventId = null;
      renderActiveView();
      viewRoot.querySelector('[data-calendar-filter="' + key + '"]')?.nextElementSibling?.focus({preventScroll:true});
      return;
    }
    if (id === "rentalDistrict") {
      state.rentalsFilter.district = e.target.value;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalClass") {
      state.rentalsFilter.bikeClass = e.target.value;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalBudget") {
      state.rentalsFilter.maxBudget = e.target.value;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalOnlyGear") {
      state.rentalsFilter.onlyGear = e.target.checked;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalOnlyGuide") {
      state.rentalsFilter.onlyGuide = e.target.checked;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (id === "rentalOnlyFresh") {
      state.rentalsFilter.onlyFresh = e.target.checked;
      state.focusedRentalId = null;
      renderActiveView({ fitAll: true });
      restoreFilterFocus(id);
    } else if (e.target.classList.contains("wishlist-mode-select")) {
      const wl = state.wishlist.find((w) => w.id === e.target.dataset.wlModeId);
      if (wl) {
        const previous=wl.mode;
        if(e.target.value==="below"){
          e.target.value=previous;
          const product=DATA.products.find(p=>p.id===wl.productId);
          if(!product)return showToast("Товар временно недоступен");
          state.alertDraftMode="below";
          openWishlistPopover(e.target,product,wl.variantLabel,"wish:"+wl.id,getProductMinInStock(product,wl.variantLabel));
          return;
        }
        wl.mode = e.target.value;
        if(!saveChange(()=>{wl.mode=previous;e.target.value=previous;}))return;
        renderActiveView();
        showToast("Условие оповещения обновлено");
      }
    }
  });

  // viewRoot submit events (News comment, Wishlist save, Shop review, Event review, Forum post, Forum reply)
  viewRoot.addEventListener("submit", async (e) => {
    if (e.target.matches("[data-owner-device]")) {
      e.preventDefault();
      const f = e.target, button = f.querySelector("button"), status = f.querySelector("[role=status]");
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = "Проверяем…";
      try {
        const ok = await adminSession.verifyOwnerDevice(
          f.querySelector("[type=password]").value, f.querySelector("[autocomplete=one-time-code]").value
        );
        if (!ok) { status.textContent = "Не удалось подтвердить устройство. Проверь пароль и код."; return; }
        f.reset();
        showToast("Устройство подтверждено");
        renderActiveView();
        void window.EnduroEditor?.refreshReports?.();
      } catch { status.textContent = "Сервер недоступен. Попробуй позже."; }
      finally { button.disabled = false; }
      return;
    }
    if (e.target.matches("[data-shop-search-form], [data-shop-filter-form]")) {
      e.preventDefault();
      const form = new FormData(e.target);
      if (form.has("query")) {
        state.shopsFilter.query = form.get("query").trim();
      } else {
        for (const name of ["brand", "size", "maxPrice"]) state.shopsFilter[name] = form.get(name);
        state.shopsFiltersOpen = false;
      }
      state.shopVisibleCounts.clear();
      renderActiveView();
      viewRoot.querySelector("[data-shop-search-form] input")?.focus({ preventScroll: true });
      return;
    }

    if (e.target.classList.contains("news-comment-form")) {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставлять комментарии к новостям.")) return;
      const user = getCurrentUser();
      const newsId = e.target.dataset.newsId;
      const item = DATA.news.find((n) => n.id === newsId);
      if (!item) return;

      const input = e.target.querySelector(".comment-text-input");
      let text = input ? input.value.trim() : "";
      const replyAuthor = state.replyingTo.newsId === newsId ? state.replyingTo.author : null;
      if (replyAuthor && text.startsWith(`@${replyAuthor}`)) text = text.slice(replyAuthor.length + 1).trim();
      if (!text) return showToast("Введите текст комментария");

      if (!await publishEntry(e.target,"comment",newsId,text,{replyTo:replyAuthor})) return;
      state.commentDrafts.delete(newsId);
      state.replyingTo = { newsId: null, commentId: null, author: null };
      renderActiveView();
      showToast("Комментарий опубликован");
      return;
    }

    if (e.target.id === "shopReviewForm") {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставить отзыв о товаре.")) return;
      const user = getCurrentUser();
      const product = DATA.products.find((p) => p.id === e.target.dataset.productId);
      if (!product) return;

      const rating = Number(document.getElementById("shopReviewRating").value);
      const text = document.getElementById("shopReviewText").value.trim();

      const draft = state.shopReviewDrafts.get(product.id);
      const savedReview=await publishEntry(e.target,"products",product.id,text,{rating});
      if(!savedReview)return;
      acceptReview(product,savedReview,user.nick,rating,text);
      if (state.shopReviewDrafts.get(product.id) === draft) state.shopReviewDrafts.delete(product.id);

      renderActiveView();
      showToast(`Отзыв сохранён`);
      return;
    }

    if (e.target.classList.contains("event-review-form")) {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставить отзыв о прохвате.")) return;
      const user = getCurrentUser();
      const ev = DATA.events.find((x) => x.id === e.target.dataset.eventId);
      if (!ev) return;

      const rating = Number(e.target.querySelector(".event-review-rating").value);
      const text = e.target.querySelector(".event-review-text").value.trim();

      const savedReview=await publishEntry(e.target,"events",ev.id,text,{rating});
      if(!savedReview)return;
      acceptReview(ev,savedReview,user.nick,rating,text);

      renderActiveView();
      showToast(`Отзыв сохранён`);
      return;
    }

    if (e.target.id === "forumComposerForm") {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы публиковать посты на форуме.")) return;
      const textEl = document.getElementById("forumPostText");
      const text = textEl ? textEl.value.trim() : "";
      const attachments = Array.isArray(state.forumDraftAttachments)
        ? state.forumDraftAttachments.map((a) => ({ ...a, status: "pending" }))
        : [];
      if (!text && !attachments.length) return showToast("Напишите текст поста или прикрепите фото/видео");
      const tags = parseForumTags(text);
      const tag = tags[0] || "";

      const user = getCurrentUser();
      const store = typeof window === "object" ? window.EnduroAdminStore : null;
      const isLocal = typeof location === "object" && (
        location.protocol === "file:" || ["localhost", "127.0.0.1", "[::1]"].includes(String(location.hostname || "").toLowerCase())
      ) && document.querySelector?.('meta[name="enduro-admin"]')?.content !== "1";

      let published = false;
      let createdPostId = "";
      if (!isLocal) {
        const res = await publishEntry(
          e.target, "post", "", text || "Медиавложение",
          { tag, tags, attachments },
          Boolean(store?.saveEntity && state.session?.serverOwner)
        );
        if (res) {
          published = true;
          createdPostId = res.id || "";
          if (attachments.length && createdPostId) {
            const livePost = DATA.forumPosts.find((p) => p.id === createdPostId);
            if (livePost) { livePost.tags = tags; livePost.attachments = attachments; }
          }
        }
      }
      if (!published && store?.saveEntity && (isLocal || state.session?.serverOwner)) {
        const saved = store.saveEntity("forumPosts", {
          kind: "post",
          author: user.nick,
          handle: "@" + user.nick,
          tag,
          tags,
          attachments,
          mediaHidden: false,
          text,
          time: new Date().toLocaleString("ru-RU"),
          created: Date.now(),
          likes: 0,
          reposts: 0,
          views: 0,
          replies: [],
          accent: "#ff493e",
          status: "published"
        }, DATA, user.nick);
        createdPostId = saved?.id || "";
        store.applyToData?.(DATA, state);
        published = true;
      }
      if (!published) return;
      rememberForumTags?.(tags);
      submitForumMediaModeration?.({ store, createdPostId, user, text, attachments });
      state.forumDraftAttachments = [];
      state.forumPostDraftText = "";
      state.forumUrlInputOpen = false;
      if (textEl) textEl.value = "";
      renderActiveView();
      showToast(attachments.length ? "Пост опубликован, медиа отправлены в модерацию" : "Пост опубликован на форуме");
      return;
    }

    if (e.target.classList.contains("forum-reply-form")) {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы отвечать на форуме.")) return;
      const fpId = e.target.dataset.forumId;
      const fp = DATA.forumPosts.find((p) => p.id === fpId);
      if (!fp) return;

      const input = e.target.querySelector(".forum-reply-input");
      let text = input ? input.value.trim() : "";
      const replyAuthor = state.replyingForumTo.postId === fpId ? state.replyingForumTo.author : null;
      if (replyAuthor && text.startsWith(`@${replyAuthor}`)) text = text.slice(replyAuthor.length + 1).trim();
      const sticker=e.target.dataset.sticker||"";
      if(!text)text=EnduroForum.caption(sticker);
      if (!text) return showToast("Введи текст ответа или выбери стикер");

      const user = getCurrentUser();
      const store = typeof window === "object" ? window.EnduroAdminStore : null;
      const isLocal = String(fpId).startsWith("fp-adm-") || (typeof location === "object" && (
        location.protocol === "file:" || ["localhost", "127.0.0.1", "[::1]"].includes(String(location.hostname || "").toLowerCase())
      ) && document.querySelector?.('meta[name="enduro-admin"]')?.content !== "1");

      let published = false;
      if (!isLocal) {
        published = Boolean(await publishEntry(e.target, "reply", fpId, text, { replyTo: replyAuthor, sticker }, Boolean(store?.saveEntity && state.session?.serverOwner)));
      }
      if (!published && (isLocal || state.session?.serverOwner)) {
        const reply = {
          id: `fr-adm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "reply",
          target: fpId,
          author: user.nick,
          text,
          replyTo: replyAuthor || "",
          sticker,
          time: new Date().toLocaleString("ru-RU"),
          created: Date.now(),
          likes: 0
        };
        const nextReplies = [...(Array.isArray(fp.replies) ? fp.replies : []), reply];
        fp.replies = nextReplies;
        if (store?.saveEntity && String(fpId).startsWith("fp-adm-")) {
          store.saveEntity("forumPosts", { ...fp, replies: nextReplies }, DATA, user.nick);
          store.applyToData?.(DATA, state);
        }
        published = true;
      }
      if (!published) return;
      if (input) input.value = "";
      e.target.dataset.sticker = "";
      state.replyingForumTo = { postId: null, author: null };
      renderActiveView();
      showToast("Ответ добавлен");
    }
  });
};
