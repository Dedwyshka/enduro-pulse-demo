"use strict";
globalThis.EnduroModules.dialogsSettings = function createDialogsSettings({
    AVATAR_RINGS, state, legacyProfile, getCurrentUser, getInitials, esc, iconBell,
    iconSettingsProfile, iconSettingsAppearance, iconSettingsPrivacy, renderProfilePhotoPencil,
    normalizeAvatarPreset, normalizeBannerPreset, renderAvatarInner, renderBannerArtwork,
    renderStudioBannerTiles, renderStudioAvatarTiles, uiIcon, club
  }) {
  function renderSettingsModalHtml() {
    const user = getCurrentUser();
    if (!user) return "";
    const priv = user.privacy || { profilePublic: true, showEmail: false, showPhone: false, showBirthday: false, showLiked: true };
    const activeSettingsTab = state.settingsTab || "profile";
    const draftAvPreset = normalizeAvatarPreset(state.settingsDraftAvatarPreset || user.avatarPreset || "emblem:visor");
    const draftBnPreset = normalizeBannerPreset(state.settingsDraftBannerPreset || user.bannerPreset || "blank");
    const draftNum = state.settingsDraftRiderNumber;
    const draftRing = state.settingsDraftAvatarRing || user.avatarRing || "#F2F4F7";
    const previewUser = {
      nick: user.nick,
      initials: getInitials(user.nick),
      riderNumber: draftNum,
      avatarRing: draftRing,
      avatarPreset: draftAvPreset,
      avatarUrl: state.settingsDraftAvatarUrl || null,
      avatarCrop: state.settingsDraftCrop.avatar,
      bannerCrop: state.settingsDraftCrop.banner,
      bannerPreset: draftBnPreset,
      bannerUrl: state.settingsDraftBannerUrl || null
    };
    return `
      <form id="accountSettingsForm" class="settings-modal" novalidate>
        <aside class="settings-sidebar" aria-label="Разделы настроек">
          <div class="settings-sidebar-head">
            <span class="settings-kicker">Аккаунт</span>
            <h2 id="modalTitle" class="settings-sidebar-title">Настройки</h2>
          </div>
          <nav class="settings-nav" role="tablist" aria-label="Разделы настроек профиля">
            <button type="button" role="tab" class="settings-nav-btn ${activeSettingsTab === "profile" ? "is-active" : ""}"
              data-settings-tab="profile" aria-selected="${activeSettingsTab === "profile" ? "true" : "false"}" aria-controls="settingsPanel-profile">
              ${iconSettingsProfile()}<span>Профиль</span>
            </button>
            <button type="button" role="tab" class="settings-nav-btn ${activeSettingsTab === "appearance" ? "is-active" : ""}"
              data-settings-tab="appearance" aria-selected="${activeSettingsTab === "appearance" ? "true" : "false"}" aria-controls="settingsPanel-appearance">
              ${iconSettingsAppearance()}<span>Внешний вид</span>
            </button>
            <button type="button" role="tab" class="settings-nav-btn ${activeSettingsTab === "privacy" ? "is-active" : ""}"
              data-settings-tab="privacy" aria-selected="${activeSettingsTab === "privacy" ? "true" : "false"}" aria-controls="settingsPanel-privacy">
              ${iconSettingsPrivacy()}<span>Приватность</span>
            </button>
            <button type="button" role="tab" class="settings-nav-btn ${activeSettingsTab === "notifications" ? "is-active" : ""}"
              data-settings-tab="notifications" aria-selected="${activeSettingsTab === "notifications"}" aria-controls="settingsPanel-notifications">
              ${iconBell()}<span>Уведомления</span>
            </button>
            <button type="button" role="tab" data-settings-tab="feed" aria-controls="settingsPanel-feed"
              class="settings-nav-btn ${activeSettingsTab === "feed" ? "is-active" : ""}" aria-selected="${activeSettingsTab === "feed"}">
              ${uiIcon("layers")}<span>Моя лента</span>
            </button>
          </nav>
        </aside>

        <div class="settings-main">
          <div class="settings-body">
            <section id="settingsPanel-profile" class="settings-panel ${activeSettingsTab === "profile" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="profile">
              <p class="form-hint">Контакты, дата рождения, фото, гараж, избранное и подписки хранятся в этом браузере отдельно для каждого профиля. Модель и год в поле «Мотоцикл» участвуют в подборе товаров. При очистке данных сайта они могут пропасть.</p>
              ${!state.session?.serverOwner ? `<button type="button" class="btn" data-logout-all>Выйти на всех устройствах</button>
              ${state.telegramEnabled ? '<button class="btn" type="button" data-telegram="link">Привязать Telegram</button>' : ""}
              <details class="field"><summary>Заменить резервный код</summary>
                <p>Старый код перестанет действовать. Если ответ потеряется, войди с действующим паролем и запроси новый код.</p>
                <label for="renewPassword">Текущий пароль</label>
                <input type="password" id="renewPassword" autocomplete="current-password" maxlength="128">
                <button type="button" class="btn" data-renew-recovery>Получить новый код</button></details>` : ""}
              ${!state.session?.serverOwner && legacyProfile(user.nick)?.saved ? '<div class="field"><small>Списки демоверсии были общими для этого браузера. Перенос объединит их с твоими и скопирует модель байка.</small><button type="button" class="btn" data-import-demo>Перенести избранное, лайки и желаемое</button></div>' : ""}
              <div class="settings-panel-head">
                <h3 class="settings-panel-title">Профиль</h3>
                <p class="settings-panel-desc">Основные данные райдера, контакты и техника</p>
              </div>

              <div class="settings-fields-grid">
                <div class="field">
                  <label for="setNick">Никнейм</label>
                  <input id="setNick" readonly type="text" value="${esc(user.nick)}" maxlength="32" required>
                </div>
                <div class="field">
                  <label for="setCity">Город</label>
                  <input id="setCity" type="text" value="${esc(user.city || "")}" placeholder="Москва / МО">
                </div>
                <div class="field">
                  <label for="setBike">Мотоцикл</label>
                  <input id="setBike" type="text" value="${esc(user.bike || "")}" placeholder="Например, KTM 250 EXC-F 2010">
                </div>
                <div class="field">
                  <label for="setEmail">Почта</label>
                  <input id="setEmail" type="email" value="${esc(user.email || "")}" placeholder="rider@enduro.ru"${state.session?.serverOwner ? " readonly" : ""}>
                </div>
                <div class="field">
                  <label for="setPhone">Номер телефона</label>
                  <input id="setPhone" type="tel" value="${esc(user.phone || "")}" placeholder="+7 916 000-00-00">
                </div>
                <div class="field">
                  <label for="setBirthday">Дата рождения</label>
                  <input id="setBirthday" class="settings-date-input" type="date" value="${esc(user.birthday || "")}">
                </div>
                <div class="field">
                  <label for="setStatus">Тег под ником</label>
                  <input id="setStatus" type="text" value="${esc(user.status || "")}" placeholder="Например, Катаю хард-эндуро">
                </div>
                <div class="field">
                  <label for="setRiderNumber">Личный номер</label>
                  <div class="rider-tag-input"><span aria-hidden="true">#</span><input id="setRiderNumber" type="text" maxlength="3" value="${esc(draftNum)}" aria-describedby="riderTagHint" autocomplete="off"></div>
                  <small id="riderTagHint">Не показывается рядом с ником</small>
                </div>
              </div>
            </section>

            <section id="settingsPanel-appearance" class="settings-panel ${activeSettingsTab === "appearance" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="appearance">
              <div class="field award-choice">
                <label for="awardStyle">Достижения в шапке профиля</label>
                <select id="awardStyle">
                  ${[["patch", "Нашивки"], ["compact", "Компактные значки"], ["progress", "Прогресс"]].map(([id, title]) => `<option value="${id}" ${club.awardStyle(user) === id ? "selected" : ""}>${title}</option>`).join("")}
                </select>
              </div>
              <div class="settings-panel-head">
                <h3 class="settings-panel-title">Внешний вид</h3>
                <p class="settings-panel-desc">Аватар и баннер в шапке вашего профиля</p>
              </div>

              <div class="settings-preview-card" id="settingsPreviewCard">
                <div class="settings-preview-banner">
                  <div class="settings-preview-banner-art" id="settingsPreviewBannerArt" data-frame-target="banner">${renderBannerArtwork(previewUser)}</div>
                  ${renderProfilePhotoPencil("banner")}
                </div>
                <div class="settings-preview-identity">
                  <div class="profile-photo-anchor">
                    <div class="settings-preview-avatar" id="settingsPreviewAvatar" data-frame-target="avatar" style="--avatar-ring:${esc(draftRing)};">${renderAvatarInner(previewUser)}</div>
                    ${renderProfilePhotoPencil("avatar")}
                  </div>
                  <div class="settings-preview-meta">
                    <div class="settings-preview-nick-row">
                      <strong class="settings-preview-nick" id="settingsPreviewNick">${esc(user.nick)}</strong>
                    </div>
                    <span class="settings-preview-status" id="settingsPreviewStatus">${esc(user.status || "")}</span>
                    <span class="settings-preview-bike" id="settingsPreviewBike">${esc([user.bike || "Эндуро райдер", user.city].filter(Boolean).join(" · "))}</span>
                  </div>
                </div>
              </div>

              <input id="setBannerFile" type="file" accept="image/*" hidden>
              <input id="setAvatarFile" type="file" accept="image/*" hidden>
              <div data-photo-editor hidden></div>
              <div class="settings-group">
                <div class="settings-group-head">
                  <strong class="settings-group-label" id="studioBannerLabel">Бесплатные обложки</strong><button type="button" class="link-btn" data-set-banner-draft="blank" aria-pressed="${draftBnPreset === "blank" && !state.settingsDraftBannerUrl}">Без фона</button>
                </div>
                <div class="settings-banner-grid" role="group" aria-labelledby="studioBannerLabel">
                  ${renderStudioBannerTiles(draftBnPreset, Boolean(state.settingsDraftBannerUrl))}
                </div>
              </div>

              <div class="settings-group">
                <div class="settings-group-head">
                  <div class="studio-controls-row">
                    <strong class="settings-group-label" id="studioAvatarLabel">Шевроны для аватара</strong>
                    <div class="studio-ring-dots" role="group" aria-label="Цвет ободка аватара">
                      <span class="studio-ring-label">Ободок</span>
                      ${AVATAR_RINGS.map((color) =>
                        `<button type="button" class="studio-ring-dot ${draftRing.toLowerCase() === color.toLowerCase() ? "is-active" : ""}" data-set-avatar-ring="${esc(color)}" style="background:${esc(color)};" aria-label="Цвет ободка ${esc(color)}" aria-pressed="${draftRing.toLowerCase() === color.toLowerCase() ? "true" : "false"}"></button>`
                      ).join("")}
                    </div>
                  </div>
                </div>
                <div class="settings-avatar-grid is-grouped" role="group" aria-labelledby="studioAvatarLabel">
                  ${renderStudioAvatarTiles(draftAvPreset, Boolean(state.settingsDraftAvatarUrl), draftNum, previewUser.initials)}
                </div>
              </div>
            </section>

            <section id="settingsPanel-privacy" class="settings-panel ${activeSettingsTab === "privacy" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="privacy">
              <div class="settings-panel-head">
                <h3 class="settings-panel-title">Приватность</h3>
                <p class="settings-panel-desc">Видимость профиля, контактов и активности для участников клуба</p>
              </div>

              <div class="settings-privacy-list">
                <label class="settings-privacy-row" for="privPublic">
                  <span class="settings-privacy-copy">
                    <span class="settings-privacy-title">Публичный профиль</span>
                    <span class="settings-privacy-sub">Профиль виден другим участникам клуба</span>
                  </span>
                  <input id="privPublic" class="settings-switch" type="checkbox" ${priv.profilePublic !== false ? "checked" : ""}>
                </label>
                <fieldset class="privacy-options" id="privacyOptions" aria-label="Видимость данных профиля" ${priv.profilePublic === false ? "disabled" : ""}>
                <label class="settings-privacy-row" for="privEmail">
                  <span class="settings-privacy-copy">
                    <span class="settings-privacy-title">Показывать почту</span>
                    <span class="settings-privacy-sub">Отображать email в карточке профиля</span>
                  </span>
                  <input id="privEmail" class="settings-switch" type="checkbox" ${priv.showEmail ? "checked" : ""}>
                </label>
                <label class="settings-privacy-row" for="privPhone">
                  <span class="settings-privacy-copy">
                    <span class="settings-privacy-title">Показывать номер телефона</span>
                    <span class="settings-privacy-sub">Сделать телефон видимым для связи по прохватам</span>
                  </span>
                  <input id="privPhone" class="settings-switch" type="checkbox" ${priv.showPhone ? "checked" : ""}>
                </label>
                <label class="settings-privacy-row" for="privBirthday">
                  <span class="settings-privacy-copy">
                    <span class="settings-privacy-title">Показывать дату рождения</span>
                    <span class="settings-privacy-sub">Отображать дату рождения на странице профиля</span>
                  </span>
                  <input id="privBirthday" class="settings-switch" type="checkbox" ${priv.showBirthday ? "checked" : ""}>
                </label>
                <label class="settings-privacy-row" for="privAwards">
                  <span class="settings-privacy-copy"><span class="settings-privacy-title">Показывать достижения другим</span></span>
                  <input id="privAwards" class="settings-switch" type="checkbox" ${priv.showAwards !== false ? "checked" : ""}>
                </label>
                <label class="settings-privacy-row" for="privLiked">
                  <span class="settings-privacy-copy">
                    <span class="settings-privacy-title">Понравившиеся и избранное</span>
                    <span class="settings-privacy-sub">Показывать другим ваши лайки и избранные позиции</span>
                  </span>
                  <input id="privLiked" class="settings-switch" type="checkbox" ${priv.showLiked !== false ? "checked" : ""}>
                </label>
                </fieldset>
                <p class="privacy-hint">Доступно при публичном профиле</p>
              </div>
            </section>
            <section id="settingsPanel-feed" class="settings-panel ${activeSettingsTab === "feed" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="feed">
              <div class="settings-panel-head"><h3 class="settings-panel-title">Моя лента</h3></div>
              <div class="field">
                <label for="feedInterests">Марки, дисциплины и регионы</label>
                <input id="feedInterests" type="text" maxlength="120" value="${esc(state.interests)}" placeholder="KTM, ралли, Москва" aria-describedby="feedHint">
                <p id="feedHint" class="field-hint">Раздели темы запятыми. В новостях нажми «По интересам», чтобы увидеть материалы хотя бы по одной теме. Очисти поле и сохрани настройки, чтобы убрать подборку.</p>
              </div>
            </section>
            <section id="settingsPanel-notifications" class="settings-panel ${activeSettingsTab === "notifications" ? "is-active" : "hidden"}" role="tabpanel" data-settings-panel="notifications">
              <div class="settings-panel-head">
                <h3 class="settings-panel-title">Уведомления</h3>
              </div>
              <div class="settings-privacy-list">
                ${[["site", "На сайте"]].map(([key, label]) => `
                  <label class="settings-privacy-row">
                    <span class="settings-privacy-title">${label}</span>
                    <input class="settings-switch" type="checkbox" data-settings-channel="${key}" ${state.channelsConfig[key] ? "checked" : ""}>
                  </label>`).join("")}
              </div>
            </section>
          </div>

          <div class="settings-footer">
            <button class="btn" type="button" data-close-modal="1">Отмена</button>
            <button class="btn btn-primary" type="submit">Сохранить</button>
          </div>
        </div>
      </form>
    `;
  }

  return { renderSettingsModalHtml };
};
