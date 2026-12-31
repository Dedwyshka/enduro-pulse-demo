"use strict";
globalThis.EnduroModules.forum = function createForum({
    DATA, FORUM_TAGS, state, getCurrentUser, getUserProfile, esc, matchesQuery, renderEmptyState,
    iconHeart, iconComment, iconRepost, iconEye, renderAvatarInner, renderAuthorInline,
    renderReportBtn, renderMotifSvg, club, renderCardMenuBtn,
    FORUM_MAX_MEDIA, forumSvgIcon, extractForumTags, collectAllForumTags,
    renderForumDraftMedia, renderForumPostMedia
  }) {
  const MAX_MEDIA = FORUM_MAX_MEDIA || 4;
  const parseTags = (text) => (typeof extractForumTags === "function"
    ? extractForumTags(text)
    : [...new Set((String(text || "").match(/#[A-Za-zА-Яа-яЁё0-9_]{1,32}/g) || []).map((t) => t.toLowerCase()))]);
  const allFilterTags = () => {
    if (typeof collectAllForumTags === "function") return collectAllForumTags();
    const seen = new Set();
    const out = [];
    for (const raw of [...(Array.isArray(FORUM_TAGS) ? FORUM_TAGS : []), ...(Array.isArray(state.customForumTags) ? state.customForumTags : [])]) {
      const k = String(raw || "").trim().toLowerCase();
      if (k && !seen.has(k)) { seen.add(k); out.push(k); }
    }
    for (const fp of Array.isArray(DATA.forumPosts) ? DATA.forumPosts : []) {
      for (const t of [...(Array.isArray(fp.tags) ? fp.tags : []), ...(fp.tag ? [fp.tag] : []), ...parseTags(fp.text)]) {
        const k = String(t || "").trim().toLowerCase();
        if (k && !seen.has(k)) { seen.add(k); out.push(k); }
      }
    }
    return out;
  };
  const svgIcon = (name, fallbackPath, size = 15) => (typeof forumSvgIcon === "function"
    ? forumSvgIcon(name, fallbackPath, size)
    : `<svg class="ep-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${fallbackPath}</svg>`);

  // View 6: Forum (Twitter / X style)
  function formatForumText(text) {
    const raw = String(text == null ? "" : text);
    const tokenRe = /(#[A-Za-zА-Яа-яЁё0-9_]+)|((?<![\p{L}\p{N}_@.-])@\p{L}[\p{L}0-9_-]{2,31})(?![\p{L}0-9_-])/gu;
    let out = "";
    let last = 0;
    for (const match of raw.matchAll(tokenRe)) {
      const idx = match.index;
      if (idx > last) out += esc(raw.slice(last, idx));
      if (match[1]) {
        const safeTag = esc(match[1]);
        const filterTag = esc(match[1].toLowerCase());
        out += `<button class="forum-tag-link" type="button" data-forum-filter="${filterTag}">${safeTag}</button>`;
      } else if (match[2]) {
        const safeMention = esc(match[2]);
        const safeNick = esc(match[2].slice(1));
        out += `<button class="forum-mention-link" type="button" data-open-profile="${safeNick}">${safeMention}</button>`;
      }
      last = idx + match[0].length;
    }
    if (last < raw.length) out += esc(raw.slice(last));
    return out;
  }

  function forumNotice() {
    if (state.forumStatus === "error") return '<p class="section-sub" role="alert">Не удалось обновить обсуждения. <button class="link-btn" type="button" data-retry-forum>Повторить запрос</button></p>';
    if (state.forumStatus === "loading") return '<p class="section-sub" role="status">Загружаем обсуждения…</p>';
    return DATA.forumPosts.length ? "" : '<div class="forum-empty-notice"><strong>Тем пока нет</strong><p>Создай первую тему и начни обсуждение.</p></div>';
  }

  function renderForumView() {
    const tabs = [
      { id: "all", label: "Все" },
      { id: "popular", label: "Популярное" },
      ...allFilterTags().map((t) => ({ id: t, label: t }))
    ];

    let posts = DATA.forumPosts.slice();
    if (state.forumFilter === "popular") {
      posts.sort((a, b) => (b.likes || 0) - (a.likes || 0));
    } else if (state.forumFilter !== "all") {
      const fLow = String(state.forumFilter || "").toLowerCase();
      posts = posts.filter((p) => {
        if (String(p.tag || "").toLowerCase() === fLow) return true;
        if (Array.isArray(p.tags) && p.tags.some((t) => String(t).toLowerCase() === fLow)) return true;
        return parseTags(p.text).includes(fLow);
      });
    }

    posts = posts.filter((p) =>
      matchesQuery([p.author, p.handle, p.tag, ...(Array.isArray(p.tags) ? p.tags : []), p.text, ...(p.replies || []).map((r) => r.text)], state.searchQuery)
    );

    const user = getCurrentUser();
    const draftText = typeof state.forumPostDraftText === "string" ? state.forumPostDraftText : "";
    const draftTags = parseTags(draftText);
    const draftAtts = Array.isArray(state.forumDraftAttachments) ? state.forumDraftAttachments : [];
    const activeFilter = String(state.forumFilter || "all").toLowerCase();

    return `
      <div class="section-head">
        <div>
          <h1>Форум райдеров</h1>
          <p class="section-sub">Быстрые заметки из гаража, вопросы по ремонту, поиск компании и барахолка.</p>
        </div>
      </div>

      <div class="chips-row">
        ${tabs.map((t) => `<button class="chip ${activeFilter === t.id.toLowerCase() ? "is-active" : ""}" type="button" data-forum-filter="${esc(t.id)}">${esc(t.label)}</button>`).join("")}
      </div>

      <div class="forum-layout${posts.length === 0 ? " is-empty" : ""}">
        <div data-forum-notice aria-live="polite">${forumNotice()}</div>
        <form id="forumComposerForm" class="forum-composer">
          <div style="display:flex; gap:10px; align-items:flex-start;">
            <div class="forum-avatar" style="cursor:default;">${user ? renderAvatarInner(user) : "Г"}</div>
            <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:8px;">
              <textarea id="forumPostText" rows="3" maxlength="4000" placeholder="Что нового на треке или в гараже? Используйте #теги и @упоминания..." style="width:100%; padding:9px 11px; border-radius:8px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:14px;">${esc(draftText)}</textarea>
              <div id="forumDetectedTags" class="forum-detected-tags${draftTags.length ? "" : " hidden"}">${draftTags.map((t) => `<span class="pill pill-accent">${esc(t)}</span>`).join("")}</div>
              ${typeof renderForumDraftMedia === "function" ? renderForumDraftMedia(draftAtts) : ""}
              ${state.forumUrlInputOpen ? `
                <div class="forum-url-row" id="forumMediaUrlRow">
                  <input id="forumMediaUrlInput" type="url" maxlength="500" placeholder="Ссылка на фото или видео (https://...)" autocomplete="off">
                  <button class="btn btn-sm" type="button" data-forum-add-url="1">Прикрепить</button>
                  <button class="btn btn-sm" type="button" data-forum-toggle-url="0">Отмена</button>
                </div>` : ""}
              <div class="forum-composer-bar">
                <div class="forum-composer-tools">
                  <input id="forumMediaFiles" type="file" accept="image/*,video/*" multiple hidden>
                  <button class="btn btn-sm forum-attach-btn" type="button" data-forum-pick-media="1" ${draftAtts.length >= MAX_MEDIA ? "disabled" : ""}>
                    ${svgIcon("paperclip", '<path d="m20.4 11.4-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.6 1.6 0 0 1-2.3-2.3l7.8-7.8"/>', 15)}
                    <span>Фото / видео</span>
                  </button>
                  <button class="btn btn-sm forum-attach-btn${state.forumUrlInputOpen ? " is-active" : ""}" type="button" data-forum-toggle-url="toggle" ${draftAtts.length >= MAX_MEDIA ? "disabled" : ""}>
                    ${svgIcon("external", '<path d="M14 5h5v5"/><path d="M10 14 19 5"/><path d="M19 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h4"/>', 15)}
                    <span>По ссылке</span>
                  </button>
                  ${draftAtts.length ? `<span class="mono forum-att-counter">${draftAtts.length}/${MAX_MEDIA}</span>` : ""}
                </div>
                <button class="btn btn-primary btn-sm" type="submit">Опубликовать</button>
              </div>
            </div>
          </div>
        </form>

        ${
          posts.length === 0
            ? !DATA.forumPosts.length ? "" : renderEmptyState("Постов по фильтру нет", "Сбросьте тег или поиск, чтобы увидеть всю ленту форума.")
            : posts.map((fp) => {
                const authorProfile = getUserProfile(fp.author);
                const isLiked = state.likedForumPostIds.includes(fp.id);
                const threadOpen = state.openForumThreadIds.includes(fp.id);
                const replyTarget = state.replyingForumTo.postId === fp.id ? state.replyingForumTo : null;
                const postTags = [...new Set([
                  ...(Array.isArray(fp.tags) ? fp.tags : []),
                  ...(fp.tag ? [fp.tag] : [])
                ].map((t) => String(t || "").trim().toLowerCase()).filter((t) => /^#[a-zа-яё0-9_]{1,32}$/i.test(t)))];
                const mediaHtml = typeof renderForumPostMedia === "function"
                  ? renderForumPostMedia(fp)
                  : (fp.motif ? `<div class="forum-media">${renderMotifSvg(fp.motif, fp.accent)}</div>` : "");

                return `
                <article class="forum-post" data-forum-id="${esc(fp.id)}">
                  <button class="forum-avatar" type="button" data-open-profile="${esc(fp.author)}" aria-label="Профиль ${esc(fp.author)}">
                    ${renderAvatarInner(authorProfile)}
                  </button>

                  <div style="min-width:0;">
                    <div class="forum-post-head">
                      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <button class="author-link" type="button" data-open-profile="${esc(fp.author)}">${esc(fp.author)}</button>
                        <span class="mono" style="font-size:11.5px; color:var(--text-muted);">${esc(fp.handle || (fp.author ? "@" + fp.author : ""))} · ${esc(fp.time || "только что")}</span>
                        ${postTags.map((t) => `<button type="button" class="pill pill-accent forum-head-tag" data-forum-filter="${esc(t)}">${esc(t)}</button>`).join("")}
                      </div>
                      <div class="ep-card-tools">
                        ${renderReportBtn(`forum:${fp.id}`, fp.author)}
                        ${typeof renderCardMenuBtn === "function" ? renderCardMenuBtn({ kind: "forum", id: fp.id, title: String(fp.text || "").trim().slice(0, 80) }) : ""}
                      </div>
                    </div>

                    <div class="forum-post-text">${formatForumText(fp.text)}${fp.edited ? " · изменено" : ""}</div>
                    ${EnduroForum.actions(fp, user, esc)}
                    ${mediaHtml}

                    <div class="news-actions-bar" style="padding:8px 0 0; border-top:1px solid var(--border-subtle);">
                      <div class="news-actions-left">
                        <button class="action-stat-btn ${threadOpen ? "is-active" : ""}" type="button" data-toggle-forum-thread="${esc(fp.id)}">
                          ${iconComment()}
                          <span>${(fp.replies || []).length}</span>
                        </button>
                        <button class="action-stat-btn ${state.repostedForumIds.includes(fp.id) ? "is-reposted" : ""}" type="button" data-repost-forum="${esc(fp.id)}">
                          ${iconRepost()}
                          <span>${fp.reposts || 0}</span>
                        </button>
                        <button class="action-stat-btn ${isLiked ? "is-liked" : ""}" type="button" data-like-forum="${esc(fp.id)}">
                          ${iconHeart(isLiked)}
                          <span>${fp.likes || 0}</span>
                        </button>
                      </div>
                      <div class="news-views">
                        ${iconEye()}
                        <span>${fp.views || 0}</span>
                      </div>
                    </div>

                    ${threadOpen ? `
                      <div class="forum-thread">
                        <div role="log" aria-label="Чат темы" class="forum-chat" data-chat="${esc(fp.id)}">
                        ${
                          (fp.replies || []).length === 0
                            ? `<p style="color:var(--text-muted); font-size:12.5px; margin:0 0 8px;">Ответов пока нет — начните ветку.</p>`
                            : (fp.replies || []).map((r) => {
                                const rk = `${fp.id}:${r.id}`;
                                const rLiked = state.likedForumReplyKeys.includes(rk);
                                return `
                                <div class="comment-box">
                                  <div class="comment-head">
                                    ${renderAuthorInline(r.author)}
                                    <span class="mono">${esc(r.time)}</span>
                                  </div>
                                  <div style="font-size:13px; margin:6px 0;">
                                    ${r.replyTo ? `<button class="mention-tag" type="button" data-open-profile="${esc(r.replyTo)}" style="border:0; cursor:pointer;">@${esc(r.replyTo)}</button>` : ""}
                                    ${EnduroForum.sticker(r.sticker)}
                                    <span>${formatForumText(r.text)}${r.edited ? " · изменено" : ""}</span>
                                    ${EnduroForum.actions(r, user, esc)}
                                  </div>
                                  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                                    <div style="display:flex; align-items:center; gap:10px;">
                                      <button class="action-stat-btn ${rLiked ? "is-liked" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-like-forum-reply="${esc(rk)}">
                                        ${iconHeart(rLiked)}
                                        <span>${r.likes || 0}</span>
                                      </button>
                                      <button class="link-btn" type="button" data-reply-forum="${esc(fp.id)}" data-reply-author="${esc(r.author)}">Ответить</button>
                                    </div>
                                    ${renderReportBtn(`freply:${rk}`, r.author)}
                                  </div>
                                </div>`;
                              }).join("")
                        }
                        </div>
                        ${replyTarget ? `<div class="reply-banner"><span>Ответ для <strong>@${esc(replyTarget.author)}</strong></span><button class="link-btn" type="button" data-cancel-forum-reply="1">Отмена</button></div>` : ""}
                        <form class="forum-reply-form" data-forum-id="${esc(fp.id)}" style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
                          ${EnduroForum.controls()}
                          <input class="forum-reply-input" aria-label="Ответ в чат" maxlength="4000" type="text" placeholder="${replyTarget ? `Ответить @${esc(replyTarget.author)}...` : `Ответить ${esc(fp.author)}...`}" style="flex:1; min-width:180px; padding:7px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:13px;">
                          <button class="btn btn-primary btn-sm" type="submit">Ответить</button>
                        </form>
                      </div>` : ""}
                  </div>
                </article>`;
              }).join("")
        }
        ${club.moreButton()}
      </div>
    `;
  }

  return { forumNotice, renderForumView };
};
