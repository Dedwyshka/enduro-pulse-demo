"use strict";
globalThis.EnduroModules.newsView = function createNewsView({
    NEWS_PER_PAGE, state, viewRoot, esc, renderEmptyState, iconHeart, iconComment, iconRepost,
    renderAuthorInline, renderReportBtn, getEntityImages, renderEntityCarousel, isNewsItemNew,
    getNewsDateGroupLabel, getSortedNews, newsSource, adminSession,
    canViewNewsCoverLog, buildNewsExpandedViewModel, club, renderCardMenuBtn
  }) {
  // View 2: News (Editorial 2-column + Accordion + Multi-photo Carousel + Pagination)
  function renderNewsCoverLog() {
    const history = adminSession.newsCoverHistory;
    const open = viewRoot.querySelector("[data-news-cover-log]")?.open;
    const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeStyle: "short" });
    const allBatches = [...new Map([...(history.pending || []), ...(history.batches || [])].filter(Boolean).map((b) => [b.id, b])).values()]
      .sort((a, b) => (b.recordedAt || 0) - (a.recordedAt || 0) || (b.sequence || 0) - (a.sequence || 0));
    const currentNews = typeof getSortedNews === "function" ? getSortedNews() : [];
    const withCovers = typeof getEntityImages === "function"
      ? currentNews.filter((item) => getEntityImages(item).length > 0).length
      : 0;
    const withoutCovers = Math.max(0, currentNews.length - withCovers);
    const totalEntries = allBatches.reduce((sum, b) => sum + (Array.isArray(b.entries) ? b.entries.length : 0), 0);
    const outcomeLabels = {
      ok: "Все обложки прошли контроль",
      "retry-ok": "Повтор успешен",
      "fallback-ok": "Есть другая обложка",
      failed: "Нет прошедшей проверку обложки"
    };
    return `
      <details class="news-cover-log" data-news-cover-log${open ? " open" : ""}>
        <summary>Журнал обложек${totalEntries ? ` (${totalEntries})` : currentNews.length ? ` · ${withCovers}/${currentNews.length}` : ""}</summary>
        <div class="news-cover-log-body">
          ${currentNews.length ? `<div class="news-cover-log-summary" style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px; font-size:12.5px; color:var(--text-secondary);">
            <span>В ленте: <strong>${currentNews.length}</strong> · с обложкой: <strong>${withCovers}</strong> · без обложки: <strong>${withoutCovers}</strong></span>
            <button class="btn btn-sm" type="button" data-refresh-news="1">Проверить обложки</button>
          </div>` : ""}
          ${allBatches.map(({ recordedAt, entries }) => {
            const date = new Date(recordedAt);
            const validDate = Number.isFinite(date.getTime());
            return `<section class="news-cover-log-batch">
              <h2>${validDate ? `<time datetime="${date.toISOString()}">${esc(dateFormat.format(date))}</time>` : "Дата неизвестна"}</h2>
              <ul role="list">${(Array.isArray(entries) ? entries : []).map(({ title, source, reason, ...info }) => `
                <li>
                  <div class="news-cover-log-article">
                    <strong>${esc(title)}</strong>
                    <span>${esc(source)}</span>
                  </div>
                  <span class="news-cover-log-reason">${esc(reason)}
                    ${info.outcome ? `<br><strong>${esc(outcomeLabels[info.outcome] || info.outcome)}</strong>
                    ${info.attempts===2 && info.finalReason ? esc(" · "+info.finalReason) : ""}
                    ${info.outcome !== "ok" ? `<br>${esc([info.stage,info.http?"HTTP "+info.http:"",info.attempts?info.attempts+" попыт.":"",info.ms?info.ms+" мс загрузки":"",info.waitMs?"очередь "+info.waitMs+" мс":"",info.width?info.width+"×"+info.height:""].filter(Boolean).join(" · "))}` : ""}
                    ${info.url ? `<br><span style="overflow-wrap:anywhere">${esc(info.url)}</span>` : ""}` : ""}
                  </span>
                </li>
              `).join("")}</ul>
            </section>`;
          }).join("")}
          ${!allBatches.length && !history.reading ? `<p>${currentNews.length ? "Отклонённых обложек нет — нажмите «Проверить обложки», чтобы записать свежий аудит." : "В журнале пока нет записей."}</p>` : ""}
          ${history.reading ? '<p role="status">Загружаем историю…</p>' : ""}
          ${history.readError ? '<p class="news-cover-log-error" role="status">Не удалось загрузить историю.</p>' : ""}
          ${!history.reading && (history.nextBefore || history.readError) ? `
            <button class="btn" type="button" data-cover-history-action="${history.nextBefore ? "older" : "load"}">${history.readError ? "Повторить загрузку" : "Ещё обновления"}</button>` : ""}
          ${history.writing ? '<p role="status">Сохраняем отклонения…</p>' : ""}
          ${history.writeError ? '<p class="news-cover-log-error" role="status">Есть записи, которые пока не сохранились.</p><button class="btn" type="button" data-cover-history-action="save">Повторить сохранение</button>' : ""}
        </div>
      </details>`;
  }

  function renderNewsView() {
    if (newsSource.initialPublishedNewsPending) {
      return '<div class="section-head"><div><h1>Новости</h1><p class="section-sub" role="status">Загружаем свежие новости…</p></div></div>';
    }
    const chips = [
      { id: "all", label: "Все" },
      ...(state.interests?[{id:"personal",label:"По интересам"}]:[]),
      { id: "new_bikes", label: "Новые байки" },
      { id: "gear_parts", label: "Экип и запчасти" },
      { id: "tournaments", label: "Турниры" },
      { id: "ru_scene", label: "РФ-сцена" },
      { id: "adv_tour", label: "Турэндуро" },
      { id: "liked", label: `Понравившиеся (${state.session && state.newsMetricsOwner === state.session ? state.newsVerifiedLikes?.size || 0 : 0})` }
    ];
    const activeFilter = chips.some((c) => c.id === state.newsFilter) ? state.newsFilter : "all";
    if (state.newsFilter !== activeFilter) state.newsFilter = activeFilter;

    const filtered = getSortedNews().filter((n) => {
      if(activeFilter==="personal")return club.matches(n);
      if (activeFilter === "liked") {
        if (!(state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id))) return false;
      } else if (activeFilter !== "all" && n.category !== activeFilter) {
        return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / NEWS_PER_PAGE));
    const currentPage = Math.min(Math.max(1, state.newsPage || 1), totalPages);
    state.newsPage = currentPage;
    const startIdx = (currentPage - 1) * NEWS_PER_PAGE;
    const endIdx = Math.min(startIdx + NEWS_PER_PAGE, filtered.length);
    const pageItems = filtered.slice(startIdx, endIdx);

    const paginationHtml =
      filtered.length > NEWS_PER_PAGE
        ? `
      <nav class="pagination-bar" aria-label="Страницы новостей">
        <div class="pagination-controls">
          <button class="pagination-btn" type="button" data-news-page="${currentPage - 1}" ${currentPage <= 1 ? "disabled" : ""}>← Назад</button>
          ${Array.from({ length: totalPages }, (_, idx) => {
            const p = idx + 1;
            return `<button class="pagination-btn ${p === currentPage ? "is-active" : ""}" type="button" data-news-page="${p}" ${p === currentPage ? 'aria-current="page"' : ""}>${p}</button>`;
          }).join("")}
          <button class="pagination-btn" type="button" data-news-page="${currentPage + 1}" ${currentPage >= totalPages ? "disabled" : ""}>Вперёд →</button>
        </div>
        <div class="pagination-info">Страница ${currentPage} из ${totalPages} · показано ${startIdx + 1}–${endIdx} из ${filtered.length}</div>
      </nav>
    `
        : "";

    return `
      <div class="section-head">
        <div>
          <h1>Новости</h1>
          <p class="section-sub">Ключевые факты, автопополнение ленты и прямые ссылки на первоисточники.</p>
        </div>
        <button class="btn btn-sm" type="button" data-refresh-news="1">↻ Обновить ленту</button>
      </div>

      <div class="chips-row news-filter-chips" role="group" aria-label="Категории новостей">
        ${chips
          .map(
            (c) => {
              const active = activeFilter === c.id;
              return `
          <button class="chip${active ? " is-active" : ""}" type="button" data-news-chip="${esc(c.id)}" aria-pressed="${active ? "true" : "false"}">
            ${esc(c.label)}
          </button>
        `;
            }
          )
          .join("")}
      </div>

      ${
        filtered.length === 0
          ? renderEmptyState(
              state.newsFilter === "liked" ? "Понравившихся новостей пока нет" : "Новости не найдены",
              state.newsFilter === "liked"
                ? "Ставьте сердечко на интересные новости, чтобы быстро возвращаться к ним позже."
                : "Попробуйте выбрать другую категорию."
            )
          : `
      <div class="news-feed">
        ${(() => {
          const newsRenderNow = Date.now();
          let lastDateGroup = "";
          return pageItems
            .map((n) => {
              const isExpanded = state.expandedNewsId === n.id;
              const commentsOpen = state.openCommentsNewsIds.includes(n.id);
              const isLiked = Boolean(state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id));
              const counters = state.newsCounters?.get(n.id);
              const replyTarget = state.replyingTo.newsId === n.id ? state.replyingTo : null;
              const validMediaUrls = getEntityImages(n).filter((url) => {
                const s = String(url || "").trim();
                return Boolean(s) && !s.includes("..") && (/^(?:\.\/assets\/|https:\/\/)/i.test(s));
              });
              const hasMedia = validMediaUrls.length > 0;
              const dateGroup = getNewsDateGroupLabel(n);
              const dateDividerHtml =
                dateGroup !== lastDateGroup
                  ? `<div class="news-date-divider" role="heading" aria-level="2"><span>${esc(dateGroup)}</span></div>`
                  : "";
              lastDateGroup = dateGroup;

              const expandedVm = buildNewsExpandedViewModel(n);
              const comments = Array.isArray(n.comments) ? n.comments : [];

              return `
            ${dateDividerHtml}
            <article class="news-card-feed ${isExpanded ? "is-expanded" : ""} ${hasMedia ? "" : "is-no-media"}" data-news-id="${esc(n.id)}">
              <div class="news-vk-head">
                <div class="news-kicker">${esc(n.categoryLabel)} <span>· ${esc(n.region)}</span>${isNewsItemNew(n, newsRenderNow) ? ` <span class="pill pill-ok" data-news-new-badge="${esc(n.id)}" style="margin-left:6px;">Новое</span>` : ""}</div>
                <div class="news-meta">
                  <span>${esc(n.published)}</span>
                  ${typeof renderCardMenuBtn === "function" ? renderCardMenuBtn({ kind: "news", id: n.id, title: n.title }) : ""}
                </div>
              </div>

              <div class="news-vk-body">
                <h2 class="news-title" data-toggle-news-expand="${esc(n.id)}">${esc(n.title)}</h2>
                ${
                  isExpanded
                    ? `
                  ${
                    expandedVm.bullets.length >= 2
                      ? `
                    <div class="news-key-points">
                      <div class="news-section-label">Главное</div>
                      <ul class="news-excerpt-list">
                        ${expandedVm.bullets.map((bullet) => `<li>${esc(bullet)}</li>`).join("")}
                      </ul>
                    </div>
                  `
                      : ""
                  }
                  <div class="news-expanded-panel${expandedVm.isShortNote || expandedVm.isStubOnly ? " is-brief-note" : ""}">
                    ${
                      expandedVm.primarySource || n.published
                        ? `
                      <div class="news-article-meta">
                        ${expandedVm.primarySource ? `<span class="news-article-meta-item"><strong>${esc(expandedVm.primarySource.name)}</strong></span>` : ""}
                        ${n.published ? `<span class="news-article-meta-item">${esc(n.published)}</span>` : ""}
                      </div>
                    `
                        : ""
                    }
                    ${
                      expandedVm.paragraphs.length
                        ? `
                      <div class="news-article-body">
                        ${expandedVm.paragraphs.map((para) => `<p>${esc(para)}</p>`).join("")}
                      </div>
                    `
                        : ""
                    }
                    ${expandedVm.metaNote ? `<div class="news-brief-callout">${esc(expandedVm.metaNote)}</div>` : ""}
                    <div class="news-expanded-footer">
                      <div class="sources-row">
                        ${expandedVm.sources
                          .map((s, idx) => {
                            const isProminent = idx === 0 && (expandedVm.isShortNote || expandedVm.isStubOnly);
                            const srcName = s.name || "Источник";
                            const label = isProminent
                              ? `Читать полностью в источнике (${srcName}) ↗`
                              : `${srcName} ↗`;
                            return `<a class="source-link${isProminent ? " source-link-primary" : ""}" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" data-news-source-link="${esc(n.id)}">${esc(label)}</a>`;
                          })
                          .join("")}
                      </div>
                      <button class="btn btn-sm" type="button" data-toggle-news-expand="${esc(n.id)}">Свернуть ↑</button>
                    </div>
                  </div>
                `
                    : `
                  <p class="news-excerpt">${esc(expandedVm.previewText)}</p>
                  <div><button class="link-btn" type="button" data-toggle-news-expand="${esc(n.id)}">Читать полностью</button></div>
                `
                }
              </div>

              ${
                hasMedia
                  ? `<div class="news-vk-media" data-toggle-news-expand="${esc(n.id)}" data-swipe-kind="news" data-swipe-id="${esc(n.id)}" role="group" aria-label="Медиа · ${esc(n.title)}">
                ${renderEntityCarousel("news", { ...n, images: validMediaUrls, image: validMediaUrls[0] }, "news-photo", "", `data-fallback-news="${esc(n.id)}"`)}
              </div>`
                  : ""
              }

              <div class="news-actions-bar">
                <div class="news-actions-left">
                  <button class="action-stat-btn ${isLiked ? "is-liked" : ""}" type="button" data-like-news="${esc(n.id)}" aria-label="${isLiked ? "Снять лайк" : "Поставить лайк"} · ${counters?.likes ?? 0}" aria-pressed="${isLiked}">
                    ${iconHeart(isLiked)}
                    <span data-news-like-count${counters ? "" : ' title="Число лайков ещё не получено"'}>${counters?.likes ?? 0}</span>
                  </button>
                  <button class="action-stat-btn ${commentsOpen ? "is-active" : ""}" type="button" data-toggle-comments="${esc(n.id)}" aria-label="Комментарии · ${comments.length}">
                    ${iconComment()}
                    <span>${comments.length}</span>
                  </button>
                  <button class="action-stat-btn" type="button" data-repost-news="${esc(n.id)}" aria-label="Репост" title="Поделиться новостью">
                    ${iconRepost()}
                  </button>
                </div>
              </div>

              ${
                commentsOpen
                  ? `
                <div id="news-comments-${esc(n.id)}" class="news-comments-drawer">
                  <div class="comments-scroll">
                    ${
                      comments.length === 0
                        ? `<p style="color:var(--text-muted); font-size:13px; margin:0 0 8px;">Комментариев пока нет — оставьте первый.</p>`
                        : comments
                            .map((c) => {
                              const cKey = `${n.id}:${c.id}`;
                              const cLiked = state.likedCommentKeys.includes(cKey);
                              return `
                              <div class="comment-box" data-comment-id="${esc(c.id)}">
                                <div class="comment-head">
                                  ${renderAuthorInline(c.author)}
                                  <span class="mono">${esc(c.time)}</span>
                                </div>
                                <div style="font-size:13.5px; margin:6px 0;">
                                  ${c.replyTo ? `<button class="mention-tag" type="button" data-open-profile="${esc(c.replyTo)}" style="border:0; cursor:pointer;">@${esc(c.replyTo)}</button>` : ""}
                                  <span>${esc(c.text)}</span>
                                </div>
                                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                                  <div style="display:flex; align-items:center; gap:10px;">
                                    <button class="action-stat-btn ${cLiked ? "is-liked" : ""}" style="height:24px; padding:0 8px; font-size:11px;" type="button" data-like-comment="${esc(cKey)}">
                                      ${iconHeart(cLiked)}
                                      <span>${c.likes || 0}</span>
                                    </button>
                                    <button class="link-btn" type="button" data-reply-comment="${esc(c.id)}" data-reply-news="${esc(n.id)}" data-reply-author="${esc(c.author)}">Ответить</button>
                                  </div>
                                  ${renderReportBtn(`comment:${cKey}`, c.author)}
                                </div>
                              </div>
                            `;
                            })
                            .join("")
                    }
                  </div>

                  ${
                    replyTarget
                      ? `
                    <div class="reply-banner">
                      <span>Ответ для <strong>@${esc(replyTarget.author)}</strong></span>
                      <button class="link-btn" type="button" data-cancel-reply="1">Отмена</button>
                    </div>
                  `
                      : ""
                  }

                  <form class="news-comment-form form-stack" data-news-id="${esc(n.id)}">
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                      <input class="comment-text-input" type="text" value="${esc(state.commentDrafts?.get(n.id)||"")}" placeholder="${replyTarget ? `Ответить @${esc(replyTarget.author)}...` : "Напишите комментарий..."}" style="flex:1; min-width:200px; padding:8px 10px; border-radius:7px; border:1px solid var(--border-subtle); background:var(--bg-surface); font-size:13px;" required>
                      <button class="btn btn-primary" type="submit">Отправить</button>
                    </div>
                  </form>
                </div>
              `
                  : ""
              }
            </article>
          `;
            })
            .join("");
        })()}
      </div>
      ${paginationHtml}
      `
      }
    `;
  }

  return { renderNewsCoverLog, renderNewsView };
};
