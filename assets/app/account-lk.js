"use strict";
globalThis.EnduroModules.accountLk = function createAccountLk({
    DATA, ensureCatalog, state, profileDropdown, getValidFavorites, getCurrentUser, esc,
    iconHeart, iconGear, iconSettingsProfile, renderAvatarInner, renderBannerArtwork, uiIcon,
    canViewNewsCoverLog, formatRentalMinPrice, getLkVisibleKeys, renderBulkBar,
    syncBulkIndeterminate, profileMembershipLabel
  }) {
  function getTotalLikesCount() {
    const newsIds = new Set(DATA.news.map((n) => n.id));
    const validComments = new Set();
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => validComments.add(`${n.id}:${c.id}`));
    });
    const newsCount = (state.session && state.newsMetricsOwner === state.session ? [...(state.newsVerifiedLikes || [])].filter(id => newsIds.has(id)).length : 0);
    const commentCount = state.likedCommentKeys.filter((k) => validComments.has(k)).length;
    const forumIds = new Set(DATA.forumPosts.map((fp) => fp.id));
    const forumCount = state.likedForumPostIds.filter((id) => forumIds.has(id)).length;
    return newsCount + commentCount + forumCount;
  }

  function getTotalFavoritesCount() {
    const vf = getValidFavorites();
    return vf.shops.length + vf.events.length + vf.rentals.length;
  }

  function renderLkPanel() {
    if (!state.lkOpen) return;
    ensureCatalog();
    const user = getCurrentUser();
    if (!user) return;

    if (!state.lkPanelList) {
      const openReportsCount = Number(
        state.adminOpenReportsCount ?? window.EnduroAdminStore?.getOpenReportsCount?.() ?? 0
      );
      const membershipText = profileMembershipLabel(user);
      const lkMembership = membershipText === "Дата регистрации неизвестна" ? "Владелец клуба" : membershipText;
      profileDropdown.innerHTML = `
        <div class="lk-cover">
          <div class="lk-cover-art" aria-hidden="true">${renderBannerArtwork(user)}</div>
          <div class="lk-identity">
            <div class="profile-avatar-lg">${renderAvatarInner(user)}</div>
            <div class="lk-cover-info">
              <div class="lk-nick">${esc(user.nick)} <span class="ep-lk-role-pill">Админ</span></div>
              <div class="lk-membership">${esc(lkMembership)}</div>
            </div>
          </div>
        </div>
        <button class="lk-menu-row" type="button" data-open-profile="${esc(user.nick)}">${iconSettingsProfile()} <span>Мой профиль</span>${uiIcon("chevron")}</button>
        <button class="lk-menu-row" type="button" data-lk-tab="favorites">${uiIcon("bookmark")} <span>Избранное</span><small>${getTotalFavoritesCount()}</small>${uiIcon("chevron")}</button>
        <button class="lk-menu-row" type="button" data-lk-tab="likes">${iconHeart(false)} <span>Понравилось</span><small>${getTotalLikesCount()}</small>${uiIcon("chevron")}</button>
        <button class="lk-menu-row" type="button" data-nav="admin">${uiIcon("layers")} <span>Панель управления</span>${uiIcon("chevron")}</button>
        <button class="lk-menu-row" type="button" data-admin-reports="1">${uiIcon("layers")} <span>Модерация жалоб</span><small id="lkAdminReportsBadge" data-admin-reports-count>${openReportsCount}</small>${uiIcon("chevron")}</button>
        <button class="lk-menu-row" type="button" data-open-settings="1">${iconGear()} <span>Настройки</span>${uiIcon("chevron")}</button>
      `;
      return;
    }

    const likedNews = DATA.news.filter((n) => (state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id)));
    const likedComments = [];
    DATA.news.forEach((n) => {
      (n.comments || []).forEach((c) => {
        const key = `${n.id}:${c.id}`;
        if (state.likedCommentKeys.includes(key)) {
          likedComments.push({ key, newsId: n.id, newsTitle: n.title, comment: c });
        }
      });
    });
    const likedForum = DATA.forumPosts.filter((fp) => state.likedForumPostIds.includes(fp.id));

    const vf = getValidFavorites();
    const favShops = DATA.products.filter((p) => vf.shops.includes(p.id));
    const favEvents = DATA.events.filter((e) => vf.events.includes(e.id));
    const favRentals = DATA.rentals.filter((r) => vf.rentals.includes(r.id));

    const visibleKeys = getLkVisibleKeys();
    const visibleKeySet = new Set(visibleKeys);
    state.lkSelectedKeys.forEach((k) => {
      if (!visibleKeySet.has(k)) state.lkSelectedKeys.delete(k);
    });
    const bulkBarHtml = renderBulkBar("lk", visibleKeys, state.lkSelectedKeys);

    let bodyHtml = "";
    if (state.lkTab === "favorites") {
      let listHtml = "";
      if (state.lkFavCat === "shops") {
        listHtml = favShops.length === 0
          ? `<p style="color:var(--text-muted); font-size:12px; margin:6px 0;">В избранном магазинов пока пусто.</p>`
          : favShops.map((p) => {
              const bk = `fav:shops:${p.id}`;
              return `
                <div class="garage-row">
                  <label class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(p.name)}">
                    <span style="display:block; min-width:0;">
                      <span style="display:block; font-weight:700; font-size:13px;">${esc(p.name)}</span>
                      <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(p.categoryLabel)} · ${esc(p.brand)}</span>
                    </span>
                  </label>
                  <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button class="btn btn-sm" type="button" data-lk-open-shop="${esc(p.id)}">Открыть</button>
                    <button class="btn btn-sm" type="button" data-fav-shop="${esc(p.id)}">✕</button>
                  </div>
                </div>`;
            }).join("");
      } else if (state.lkFavCat === "events") {
        listHtml = favEvents.length === 0
          ? `<p style="color:var(--text-muted); font-size:12px; margin:6px 0;">Избранных прохватов пока нет.</p>`
          : favEvents.map((ev) => {
              const bk = `fav:events:${ev.id}`;
              return `
                <div class="garage-row">
                  <label class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(ev.title)}">
                    <span style="display:block; min-width:0;">
                      <span style="display:block; font-weight:700; font-size:13px;">${esc(ev.title)}</span>
                      <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(ev.day)} ${esc(ev.month)} · ${esc(ev.levelLabel)}</span>
                    </span>
                  </label>
                  <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button class="btn btn-sm" type="button" data-lk-open-event="${esc(ev.id)}">Открыть</button>
                    <button class="btn btn-sm" type="button" data-fav-event="${esc(ev.id)}">✕</button>
                  </div>
                </div>`;
            }).join("");
      } else {
        listHtml = favRentals.length === 0
          ? `<p style="color:var(--text-muted); font-size:12px; margin:6px 0;">Избранных прокатов пока нет.</p>`
          : favRentals.map((r) => {
              const bk = `fav:rentals:${r.id}`;
              return `
                <div class="garage-row">
                  <label class="garage-row-left">
                    <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(r.name)}">
                    <span style="display:block; min-width:0;">
                      <span style="display:block; font-weight:700; font-size:13px;">${esc(r.name)}</span>
                      <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(r.district)} · ${esc(formatRentalMinPrice(r, "all"))}</span>
                    </span>
                  </label>
                  <div style="display:flex; gap:6px; flex-shrink:0;">
                    <button class="btn btn-sm" type="button" data-lk-open-rental="${esc(r.id)}">Открыть</button>
                    <button class="btn btn-sm" type="button" data-fav-rental="${esc(r.id)}">✕</button>
                  </div>
                </div>`;
            }).join("");
      }

      bodyHtml = `
        <div class="lk-subtabs">
          <button class="chip ${state.lkFavCat === "shops" ? "is-active" : ""}" type="button" data-lk-fav-cat="shops">Магазины (${favShops.length})</button>
          <button class="chip ${state.lkFavCat === "events" ? "is-active" : ""}" type="button" data-lk-fav-cat="events">Прохваты и турниры (${favEvents.length})</button>
          <button class="chip ${state.lkFavCat === "rentals" ? "is-active" : ""}" type="button" data-lk-fav-cat="rentals">Прокаты (${favRentals.length})</button>
        </div>
        ${bulkBarHtml}
        <div class="garage-list">${listHtml}</div>
      `;
    } else {
      bodyHtml = `
        ${bulkBarHtml}
        <div style="font-size:11px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:6px;">Понравившиеся новости (${likedNews.length})</div>
        <div class="garage-list" style="margin-bottom:10px;">
          ${likedNews.length === 0
            ? `<p style="color:var(--text-muted); font-size:12px; margin:4px 0;">Пока нет понравившихся новостей.</p>`
            : likedNews.map((n) => `
              <div class="garage-row">
                <div class="garage-row-left">
                  <span style="display:block; min-width:0;">
                    <span style="display:block; font-weight:700; font-size:12.5px;">${esc(n.title)}</span>
                    <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(n.categoryLabel)}</span>
                  </span>
                </div>
                <div style="display:flex; gap:6px; flex-shrink:0;">
                  <button class="btn btn-sm" type="button" data-jump-news="${esc(n.id)}">Открыть</button>
                  <button class="btn btn-sm" type="button" data-like-news="${esc(n.id)}">✕</button>
                </div>
              </div>`).join("")}
        </div>
        <div style="font-size:11px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:6px;">Понравившиеся комментарии и посты (${likedComments.length + likedForum.length})</div>
        <div class="garage-list">
          ${likedComments.length + likedForum.length === 0
            ? `<p style="color:var(--text-muted); font-size:12px; margin:4px 0;">Пока нет понравившихся комментариев.</p>`
            : `${likedComments.map((item) => {
                const bk = `like:comment:${item.key}`;
                return `
                  <div class="garage-row">
                    <label class="garage-row-left">
                      <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать комментарий">
                      <span style="display:block; min-width:0;">
                        <span style="display:block; font-weight:700; font-size:12px;">${esc(item.comment.author)}: «${esc(item.comment.text)}»</span>
                        <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(item.newsTitle)}</span>
                      </span>
                    </label>
                    <div style="display:flex; gap:6px; flex-shrink:0;">
                      <button class="btn btn-sm" type="button" data-jump-news="${esc(item.newsId)}" data-open-comments="1">К ветке</button>
                      <button class="btn btn-sm" type="button" data-like-comment="${esc(item.key)}">✕</button>
                    </div>
                  </div>`;
              }).join("")}${likedForum.map((fp) => {
                const bk = `like:forum:${fp.id}`;
                const fpText = String(fp.text || "");
                const fpPreview = fpText.length > 64 ? fpText.slice(0, 64) + "…" : fpText;
                return `
                  <div class="garage-row">
                    <label class="garage-row-left">
                      <input type="checkbox" class="lk-select-check" data-bulk-item="lk" data-bulk-key="${esc(bk)}" ${state.lkSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать пост форума">
                      <span style="display:block; min-width:0;">
                        <span style="display:block; font-weight:700; font-size:12px;">Форум · ${esc(fp.author)}</span>
                        <span style="display:block; font-size:11px; color:var(--text-muted);">${esc(fpPreview)}</span>
                      </span>
                    </label>
                    <div style="display:flex; gap:6px; flex-shrink:0;">
                      <button class="btn btn-sm" type="button" data-jump-forum="${esc(fp.id)}">Открыть</button>
                      <button class="btn btn-sm" type="button" data-like-forum="${esc(fp.id)}">✕</button>
                    </div>
                  </div>`;
              }).join("")}`}
        </div>
      `;
    }

    profileDropdown.innerHTML = `
      <div class="lk-list-head">
        <button class="lk-back" type="button" data-lk-back>${uiIcon("chevron")} <span>Назад</span></button>
        <h2>${state.lkTab === "favorites" ? "Избранное" : "Понравилось"}</h2>
      </div>
      ${bodyHtml}
    `;
    syncBulkIndeterminate(profileDropdown);
  }

  return { renderLkPanel };
};
