"use strict";
globalThis.EnduroModules.forum = function createForum({
    DATA, FORUM_TAGS, state, getCurrentUser, getUserProfile, esc, matchesQuery, renderEmptyState,
    iconHeart, iconComment, iconRepost, iconEye, renderAvatarInner, renderAuthorInline,
    renderReportBtn, renderMotifSvg, club
  }) {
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
        out += `<button class="forum-tag-link" type="button" data-forum-filter="${safeTag}">${safeTag}</button>`;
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
    if(state.forumStatus==="error")return '<p class="section-sub" role="alert">Не удалось обновить обсуждения. <button class="link-btn" type="button" data-retry-forum>Повторить запрос</button></p>';
    if(state.forumStatus==="loading")return '<p class="section-sub" role="status">Загружаем обсуждения…</p>';
    return DATA.forumPosts.length ? "" : '<p class="section-sub">Тем пока нет. Создай первую тему и начни обсуждение.</p>';
  }
  function renderForumView() {
    const tabs = [
      { id: "all", label: "Все" },
      { id: "popular", label: "Популярное" },
      ...FORUM_TAGS.map((t) => ({ id: t, label: t }))
    ];

    let posts = DATA.forumPosts.slice();
    if (state.forumFilter === "popular") {
      posts.sort((a, b) => (b.likes || 0) - (a.likes || 0));
    } else if (state.forumFilter !== "all") {
      posts = posts.filter((p) => p.tag === state.forumFilter || String(p.text || "").toLowerCase().includes(state.forumFilter.toLowerCase()));
    }

    posts = posts.filter((p) =>
      matchesQuery([p.author, p.handle, p.tag, p.text, ...(p.replies || []).map((r) => r.text)], state.searchQuery)
    );

    const user = getCurrentUser();

    return `
      <div class="section-head">
        <div>
          <h1>Форум райдеров</h1>
          <p class="section-sub">Быстрые заметки из гаража, вопросы по ремонту, поиск компании и барахолка.</p>
        </div>
      </div>

      <div class="chips-row">
        ${tabs
          .map(
            (t) => `
          <button class="chip ${state.forumFilter === t.id ? "is-active" : ""}" type="button" data-forum-filter="${esc(t.id)}">
            ${esc(t.label)}
          </button>
        `
          )
          .join("")}
      </div>

      <div class="forum-layout">
        <div data-forum-notice aria-live="polite">${forumNotice()}</div>
        <form id="forumComposerForm" class="forum-composer">
          <div style="display:flex; gap:10px; align-items:flex-start;">
            <div class="forum-avatar" style="cursor:default;">${user ? renderAvatarInner(user) : "Г"}</div>
            <div style="flex:1; display:flex; flex-direction:column; gap:8px;">
              <textarea id="forumPostText" rows="3" maxlength="4000" placeholder="Что нового на треке или в гараже? Используйте #теги и @упоминания..." style="width:100%; padding:9px 11px; border-radius:8px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:14px;"></textarea>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <select id="forumPostTag" style="padding:6px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:12.5px;">
                    ${FORUM_TAGS.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}
                  </select>
                  <select id="forumPostMotif" style="padding:6px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:12.5px;">
                    <option value="">Без картинки</option>
                    <option value="bike">Схема байка</option>
                    <option value="gear">Экип / детали</option>
                    <option value="map">Трек / маршрут</option>
                  </select>
                </div>
                <button class="btn btn-primary btn-sm" type="submit">Опубликовать</button>
              </div>
            </div>
          </div>
        </form>

        ${
          posts.length === 0
            ? !DATA.forumPosts.length ? "" : renderEmptyState("Постов по фильтру нет", "Сбросьте тег или поиск, чтобы увидеть всю ленту форума.")
            : posts
                .map((fp) => {
                  const authorProfile = getUserProfile(fp.author);
                  const isLiked = state.likedForumPostIds.includes(fp.id);
                  const threadOpen = state.openForumThreadIds.includes(fp.id);
                  const replyTarget = state.replyingForumTo.postId === fp.id ? state.replyingForumTo : null;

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
                          <span class="pill pill-accent">${esc(fp.tag)}</span>
                        </div>
                        ${renderReportBtn(`forum:${fp.id}`, fp.author)}
                      </div>

                      <div class="forum-post-text">${formatForumText(fp.text)}${fp.edited?" · изменено":""}</div>
                      ${EnduroForum.actions(fp,user,esc)}

                      ${fp.motif ? `<div class="forum-media">${renderMotifSvg(fp.motif, fp.accent)}</div>` : ""}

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

                      ${
                        threadOpen
                          ? `
                        <div class="forum-thread">
                          <div role="log" aria-label="Чат темы" class="forum-chat" data-chat="${esc(fp.id)}">
                          ${
                            (fp.replies || []).length === 0
                              ? `<p style="color:var(--text-muted); font-size:12.5px; margin:0 0 8px;">Ответов пока нет — начните ветку.</p>`
                              : (fp.replies || [])
                                  .map((r) => {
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
                                        <span>${formatForumText(r.text)}${r.edited?" · изменено":""}</span>
                                        ${EnduroForum.actions(r,user,esc)}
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
                                    </div>
                                  `;
                                  })
                                  .join("")
                          }

                          </div>
                          ${
                            replyTarget
                              ? `<div class="reply-banner"><span>Ответ для <strong>@${esc(replyTarget.author)}</strong></span><button class="link-btn" type="button" data-cancel-forum-reply="1">Отмена</button></div>`
                              : ""
                          }

                          <form class="forum-reply-form" data-forum-id="${esc(fp.id)}" style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
                            ${EnduroForum.controls()}
                            <input class="forum-reply-input" aria-label="Ответ в чат" maxlength="4000" type="text" placeholder="${replyTarget ? `Ответить @${esc(replyTarget.author)}...` : `Ответить ${esc(fp.author)}...`}" style="flex:1; min-width:180px; padding:7px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-canvas); font-size:13px;">
                            <button class="btn btn-primary btn-sm" type="submit">Ответить</button>
                          </form>
                        </div>
                      `
                          : ""
                      }
                    </div>
                  </article>
                `;
                })
                .join("")
        }
        ${club.moreButton()}
      </div>
    `;
  }

  return { forumNotice, renderForumView };
};
