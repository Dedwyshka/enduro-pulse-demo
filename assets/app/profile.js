"use strict";
globalThis.EnduroModules.profile = function createProfile({
    DATA, state, getValidFavorites, getUserProfile, esc, renderEmptyState, renderStars, iconComment,
    renderProfilePhotoPencil, renderAvatarInner, renderBannerArtwork, getProfileLikedVisibleKeys,
    renderBulkBar, profileMembershipLabel, uiIcon, club, adminSession
  }) {
  // View 7: Full User Profile Page (#/profile/<nick>)
  function collectUserReviews(nick) {
    const out = [];
    DATA.rentals.forEach((r) => {
      (r.reviews || []).forEach((rv) => {
        if (rv.author === nick) {
          out.push({ kind: "Прокат", title: r.name, rating: rv.rating, text: rv.text, hash: `#/rentals/${encodeURIComponent(r.id)}` });
        }
      });
    });
    DATA.products.forEach((p) => {
      (p.reviews || []).forEach((rv) => {
        if (rv.author === nick) {
          out.push({ kind: "Магазин", title: p.name, rating: rv.rating, text: rv.text, hash: `#/shops/item/${encodeURIComponent(p.id)}` });
        }
      });
    });
    DATA.events.forEach((ev) => {
      (ev.reviews || []).forEach((rv) => {
        if (rv.author === nick) {
          out.push({ kind: "Прохват", title: ev.title, rating: rv.rating, text: rv.text, hash: `#/events/${encodeURIComponent(ev.id)}` });
        }
      });
    });
    return out;
  }

  function renderProfileView() {
    const nick = state.viewingProfileNick || (state.session && state.session.nick) || "";
    const profile = getUserProfile(nick);
    const isOwn = Boolean(state.session && state.session.nick === profile.nick);
    if(!isOwn&&!club.hasProfile(nick)&&!Object.hasOwn(DATA.users,nick)&&!DATA.forumPosts.some(p=>p.author===nick||p.replies?.some(r=>r.author===nick))&&
        !DATA.news.some(n=>n.comments?.some(c=>c.author===nick))&&!collectUserReviews(nick).length){
      return renderEmptyState("Профиль не найден","Проверь ник или загрузи более ранние публикации на форуме.");
    }
    const priv = {...profile.privacy,...club.visibility.get(nick)};

    if (!isOwn && priv.profilePublic === false) {
      return `
        <div class="profile-page">
          <div><button class="btn btn-sm" type="button" data-history-back="1">← Назад</button></div>
          <div class="empty-state">
            <p style="margin:0 0 6px; font-weight:800; font-size:18px;">${esc(profile.nick)}</p>
            <p style="margin:0; color:var(--text-secondary);">Пользователь ограничил доступ к своему профилю в настройках конфиденциальности.</p>
          </div>
        </div>
      `;
    }

    const older=club.moreButton();
    const userPosts = DATA.forumPosts.filter((fp) => fp.author === profile.nick);
    const userReviews = collectUserReviews(profile.nick);

    const activeTab = ["posts", "reviews", "liked"].includes(state.profileTab) ? state.profileTab : "liked";
    let tabBody = "";
    if (activeTab === "posts") {
      tabBody =
        userPosts.length === 0
          ? `<div class="rider-empty">${iconComment()}<h3>${older?"Нет постов в загруженной части архива":"Постов пока нет"}</h3><a href="#/forum">Перейти на форум →</a></div>`
          : `
        <div class="garage-list">
          ${userPosts
            .map(
              (fp) => `
            <div class="garage-row" style="align-items:flex-start;">
              <div style="min-width:0;">
                <div style="display:flex; gap:6px; align-items:center; margin-bottom:4px; flex-wrap:wrap;">
                  ${[...new Set([...(Array.isArray(fp.tags) ? fp.tags : []), ...(fp.tag ? [fp.tag] : [])].filter(Boolean))].map((t) => `<span class="pill pill-accent">${esc(t)}</span>`).join("")}
                  <span class="mono" style="font-size:11px; color:var(--text-muted);">${esc(fp.time)}</span>
                </div>
                <div style="font-size:13.5px;">${esc(fp.text)}</div>
              </div>
              <button class="btn btn-sm" type="button" data-jump-forum="${esc(fp.id)}" style="flex-shrink:0;">К посту →</button>
            </div>
          `
            )
            .join("")}
        </div>
      `;
    } else if (activeTab === "reviews") {
      tabBody =
        userReviews.length === 0
          ? `<div class="rider-empty">${iconComment()}<h3>${older?"Нет отзывов в загруженной части архива":"Отзывов пока нет"}</h3></div>`
          : `
        <div class="garage-list">
          ${userReviews
            .map(
              (rv) => `
            <div class="garage-row" style="align-items:flex-start;">
              <div style="min-width:0;">
                <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
                  <span class="pill pill-neutral">${esc(rv.kind)}</span>
                  <strong>${esc(rv.title)}</strong>
                  ${renderStars(rv.rating)}
                </div>
                ${rv.text ? `<div style="font-size:13px; color:var(--text-secondary);">${esc(rv.text)}</div>` : ""}
              </div>
              <a class="btn btn-sm" href="${esc(rv.hash)}" style="flex-shrink:0;">Открыть</a>
            </div>
          `
            )
            .join("")}
        </div>
      `;
    } else {
      if (!isOwn && priv.showLiked === false) {
        tabBody = `<p style="color:var(--text-muted); font-size:13px;">Пользователь скрыл понравившиеся и избранное в настройках приватности.</p>`;
      } else if (isOwn) {
        const likedNews = DATA.news.filter((n) => (state.session && state.newsMetricsOwner === state.session && state.newsVerifiedLikes?.has(n.id)));
        const vf = getValidFavorites();
        const favShops = DATA.products.filter((p) => vf.shops.includes(p.id));
        const favEvents = DATA.events.filter((e) => vf.events.includes(e.id));
        const favRentals = DATA.rentals.filter((r) => vf.rentals.includes(r.id));
        const profVisKeys = getProfileLikedVisibleKeys();
        const profVisSet = new Set(profVisKeys);
        state.profileSelectedKeys.forEach((k) => {
          if (!profVisSet.has(k)) state.profileSelectedKeys.delete(k);
        });
        const profBulkBar = renderBulkBar("profile", profVisKeys, state.profileSelectedKeys);
        tabBody = profVisKeys.length === 0 && likedNews.length === 0 ? `<div class="rider-empty">${uiIcon("bookmark")}<h3>Здесь появится избранное</h3><p>Сохраняй интересные материалы, чтобы вернуться к ним позже.</p><a href="#/news">Посмотреть новости →</a></div>` : `
          ${profBulkBar}
          <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:6px;">Понравившиеся новости (${likedNews.length})</div>
          <div class="garage-list" style="margin-bottom:12px;">
            ${
              likedNews.length === 0
                ? `<p style="color:var(--text-muted); font-size:12.5px;">Нет понравившихся новостей.</p>`
                : likedNews
                    .map((n) => {
                      return `<div class="garage-row"><div class="garage-row-left"><span>${esc(n.title)}</span></div><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-jump-news="${esc(n.id)}">Открыть</button><button class="btn btn-sm" type="button" data-like-news="${esc(n.id)}">✕</button></div></div>`;
                    })
                    .join("")
            }
          </div>
          <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:6px;">В избранном (${favShops.length + favEvents.length + favRentals.length})</div>
          <div class="garage-list">
            ${
              favShops.length + favEvents.length + favRentals.length === 0
                ? `<p style="color:var(--text-muted); font-size:12.5px;">В избранном пока пусто.</p>`
                : [
                    ...favShops.map((p) => {
                      const bk = `fav:shops:${p.id}`;
                      return `<div class="garage-row"><label class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(p.name)}"><span>${esc(p.name)}</span></label><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-open-shop-product="${esc(p.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-shop="${esc(p.id)}">✕</button></div></div>`;
                    }),
                    ...favEvents.map((ev) => {
                      const bk = `fav:events:${ev.id}`;
                      return `<div class="garage-row"><label class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(ev.title)}"><span>${esc(ev.title)}</span></label><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-lk-open-event="${esc(ev.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-event="${esc(ev.id)}">✕</button></div></div>`;
                    }),
                    ...favRentals.map((r) => {
                      const bk = `fav:rentals:${r.id}`;
                      return `<div class="garage-row"><label class="garage-row-left"><input type="checkbox" class="lk-select-check" data-bulk-item="profile" data-bulk-key="${esc(bk)}" ${state.profileSelectedKeys.has(bk) ? "checked" : ""} aria-label="Выбрать ${esc(r.name)}"><span>${esc(r.name)}</span></label><div style="display:flex; gap:6px; flex-shrink:0;"><button class="btn btn-sm" type="button" data-open-rental="${esc(r.id)}">Открыть</button><button class="btn btn-sm" type="button" data-fav-rental="${esc(r.id)}">✕</button></div></div>`;
                    })
                  ].join("")
            }
          </div>
        `;
      } else {
        const pl = (n, forms) => `${n} ${forms[new Intl.PluralRules("ru").select(n)] || forms.many}`;
        tabBody = `<p style="color:var(--text-secondary); font-size:13px;">Публичная активность открыта: ${pl(userPosts.length, { one: "пост", few: "поста", many: "постов" })} и ${pl(userReviews.length, { one: "отзыв", few: "отзыва", many: "отзывов" })} в клубе.</p>`;
      }
    }

    const safeRing = /^#[0-9a-f]{3,8}$/i.test(String(profile.avatarRing || "").trim()) ? String(profile.avatarRing).trim() : "";
    const membership = profileMembershipLabel(profile);
    const garageSummary = isOwn && Array.isArray(state.garage) && state.garage.length
      ? state.garage.map((b) => `${b.model} ${b.year}`).join(", ")
      : "";
    const bikeLabel = garageSummary || profile.bike || "Эндуро";
    return `
      <div class="rider-page">
        <div><button class="btn btn-sm" type="button" data-history-back="1">← Назад</button></div>
        <div class="rider-layout">
          <section class="profile-card rider-card">
            <div class="profile-banner">
              ${renderBannerArtwork(profile)}${isOwn ? renderProfilePhotoPencil("banner", true) : ""}
            </div>
            <div class="rider-details">
              <div class="profile-photo-anchor">
                <div class="profile-avatar-xl" style="${safeRing ? `border-color:${esc(safeRing)}` : ""}">${renderAvatarInner(profile)}</div>
                ${isOwn ? renderProfilePhotoPencil("avatar", true) : ""}
              </div>
              <h1>${esc(profile.nick)}</h1>
              ${club.achievements(profile,isOwn)}
              ${profile.status ? `<p class="rider-status">${esc(profile.status)}</p>` : ""}
              <div class="rider-facts">
                ${profile.city?`<div>${uiIcon("pin")} ${esc(profile.city)}</div>`:""}
                <div>${uiIcon("mountain")} ${esc(bikeLabel)}</div>
                ${membership.startsWith("С нами") ? `<div>${esc(membership)}</div>` : ""}
                ${priv.showEmail && profile.email ? `<div>${esc(profile.email)}</div>` : ""}
                ${priv.showPhone && profile.phone ? `<div>${esc(profile.phone)}</div>` : ""}
                ${priv.showBirthday && profile.birthday ? `<div>День рождения · ${esc(profile.birthday)}</div>` : ""}
              </div>
              ${isOwn && state.session?.serverOwner && adminSession && !adminSession.isLocalOrigin() && !adminSession.deviceVerified() ? `
                <details class="owner-device">
                  <summary>Подтвердить устройство</summary>
                  <form data-owner-device method="post" autocomplete="on">
                    <p>Для доступа к серверным данным подтверди профиль Dedwyshka в этом браузере.</p>
                    <input type="hidden" autocomplete="username" value="Dedwyshka">
                    <label>Пароль профиля<input type="password" autocomplete="current-password" maxlength="128" required></label>
                    <label>Код, если включена 2FA<input type="text" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6"></label>
                    <button class="btn" type="submit">Подтвердить</button>
                    <span role="status"></span>
                  </form>
                </details>` : ""}
              ${isOwn ? `<button class="btn btn-primary rider-edit" type="button" data-open-settings="1">Редактировать профиль</button><button class="btn rider-edit" type="button" data-logout="1" style="margin-top:8px;">Выйти из аккаунта</button>` : club.respectButton(profile.nick)}
            </div>
          </section>
          <section class="rider-activity">
            <h2>Активность</h2>
            <div class="rider-tabs">
              ${[["posts", "Посты", userPosts.length], ["reviews", "Отзывы", userReviews.length], ["liked", "Избранное", null]].map(([id, label, count]) =>
                `<button type="button" data-profile-tab="${id}" aria-pressed="${activeTab === id}">${label}${count === null ? "" : ` <span>${count}</span>`}</button>`
              ).join("")}
            </div>
            <div class="rider-content">${tabBody}${activeTab!=="liked"&&older?'<p>Счётчики относятся к загруженным записям.</p>'+older:""}</div>
          </section>
        </div>
      </div>
    `;
  }

  return { renderProfileView };
};
