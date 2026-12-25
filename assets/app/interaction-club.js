"use strict";
globalThis.EnduroModules.interactionClub = function createInteractionClub({
    DATA, state, viewRoot, saveUserData, saveChange, showToast, requireAuth, renderActiveView,
    toggleForumLike, toggleForumReplyLike
  }) {
  async function handleClubClick(e) {
    const dateBtn = e.target.closest("[data-day], [data-month], [data-calendar-reset]");
    if (dateBtn) {
      history.replaceState(null, "", "#/events");
      state.expandedEventId = null;
      state.eventDay = dateBtn.dataset.day || null;
      state.eventMonth = dateBtn.dataset.month || state.eventDay?.slice(0, 7) || null;
      if (dateBtn.hasAttribute("data-calendar-reset")) {
        state.eventsFilter = { level: "all", type: "all" };
        state.searchQuery = "";
      }
      const prev = dateBtn.matches(".race-switch button:first-child");
      renderActiveView();
      if (dateBtn.dataset.month) {
        viewRoot.querySelector(prev ? ".race-switch button:first-child" : ".race-switch button:last-child")?.focus({ preventScroll: true });
      } else if (state.eventDay && window.matchMedia("(max-width: 860px)").matches) {
        const agenda = viewRoot.querySelector(".race-agenda");
        if (agenda) {
          agenda.focus({ preventScroll: true });
          agenda.scrollIntoView({ block: "start" });
        }
      } else {
        viewRoot.querySelector('.race-day[aria-pressed="true"]')?.focus({ preventScroll: true });
      }
      return true;
    }

    const toggleEvExpand = e.target.closest("[data-toggle-event-expand]");
    if (toggleEvExpand) {
      if (Date.now() - state.justSwipedAt < 250) return true;
      const evId = toggleEvExpand.dataset.toggleEventExpand;
      state.eventDay = viewRoot.querySelector('.race-day[aria-pressed="true"]')?.dataset.day || null;
      state.expandedEventId = state.expandedEventId === evId ? null : evId;
      history.replaceState(null, "", state.expandedEventId ? "#/events/" + encodeURIComponent(evId) : "#/events");
      if (!state.expandedEventId) state.openEventReviewsIds = state.openEventReviewsIds.filter(id => id !== evId);
      renderActiveView();
      return true;
    }

    const toggleEvReviews = e.target.closest("[data-toggle-event-reviews]");
    if (toggleEvReviews) {
      const evId = toggleEvReviews.dataset.toggleEventReviews;
      const idx = state.openEventReviewsIds.indexOf(evId);
      if (idx === -1) state.openEventReviewsIds.push(evId);
      else state.openEventReviewsIds.splice(idx, 1);
      renderActiveView();
      return true;
    }

    const forumFilterBtn = e.target.closest("[data-forum-filter]");
    if (forumFilterBtn) {
      state.forumFilter = forumFilterBtn.dataset.forumFilter;
      renderActiveView();
      return true;
    }

    const toggleForumThread = e.target.closest("[data-toggle-forum-thread]");
    if (toggleForumThread) {
      const fpId = toggleForumThread.dataset.toggleForumThread;
      const idx = state.openForumThreadIds.indexOf(fpId);
      if (idx === -1) state.openForumThreadIds.push(fpId);
      else state.openForumThreadIds.splice(idx, 1);
      renderActiveView();
      return true;
    }

    const likeForumBtn = e.target.closest("[data-like-forum]");
    if (likeForumBtn) {
      toggleForumLike(likeForumBtn.dataset.likeForum);
      return true;
    }

    const likeForumReplyBtn = e.target.closest("[data-like-forum-reply]");
    if (likeForumReplyBtn) {
      toggleForumReplyLike(likeForumReplyBtn.dataset.likeForumReply);
      return true;
    }

    const repostForumBtn = e.target.closest("[data-repost-forum]");
    if (repostForumBtn) {
      const fp = DATA.forumPosts.find((p) => p.id === repostForumBtn.dataset.repostForum);
      if (fp) {
        const prevReposts = state.repostedForumIds.slice();
        const prevCount = fp.reposts;
        const persist = (undo) => (typeof saveChange === "function" ? saveChange(undo) : (saveUserData(), true));
        const idx = state.repostedForumIds.indexOf(fp.id);
        if (idx === -1) {
          state.repostedForumIds.push(fp.id);
          fp.reposts = (Number(fp.reposts) || 0) + 1;
          if (!persist(() => { state.repostedForumIds = prevReposts; fp.reposts = prevCount; })) return true;
          let copied = false;
          try {
            await navigator.clipboard.writeText(`${window.location.href.split("#")[0]}#/forum/${encodeURIComponent(fp.id)}`);
            copied = true;
          } catch {}
          renderActiveView();
          showToast(copied ? "Ссылка на пост скопирована" : "Не удалось скопировать ссылку");
        } else {
          state.repostedForumIds.splice(idx, 1);
          fp.reposts = Math.max(0, (Number(fp.reposts) || 1) - 1);
          if (!persist(() => { state.repostedForumIds = prevReposts; fp.reposts = prevCount; })) return true;
          renderActiveView();
          showToast("Репост отменён");
        }
      }
      return true;
    }

    const replyForumBtn = e.target.closest("[data-reply-forum]");
    if (replyForumBtn) {
      if (!requireAuth("Войдите, чтобы отвечать на посты форума.")) return true;
      state.replyingForumTo = {
        postId: replyForumBtn.dataset.replyForum,
        author: replyForumBtn.dataset.replyAuthor
      };
      renderActiveView();
      const postEl = viewRoot.querySelector(`[data-forum-id="${CSS.escape(state.replyingForumTo.postId)}"]`);
      const input = postEl && postEl.querySelector(".forum-reply-input");
      if (input) {
        input.value = `@${state.replyingForumTo.author} `;
        input.focus();
      }
      return true;
    }

    if (e.target.closest("[data-cancel-forum-reply]")) {
      state.replyingForumTo = { postId: null, author: null };
      renderActiveView();
      return true;
    }

    return false;
  }

  return { handleClubClick };
};
