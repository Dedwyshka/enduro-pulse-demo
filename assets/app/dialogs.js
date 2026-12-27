"use strict";
globalThis.EnduroModules.dialogs = function createDialogs({
    state, viewRoot, authOpenBtn, profileBtn, modalOverlay, modalShell, modalBody, modalCloseBtn,
    lightboxOverlay, lightboxImg, lightboxCaption, legacyProfile, settingsVersion, getCurrentUser,
    esc, iconEye, enhanceCustomSelects, hideBikeTooltip, renderRentalModalHtml,
    renderReportModalHtml, renderSettingsModalHtml
  }) {
  function setOverlayState() {
    const imageOpen = Boolean(lightboxOverlay && !lightboxOverlay.classList.contains("hidden"));
    const dialogOpen = Boolean(modalOverlay && !modalOverlay.classList.contains("hidden"));
    document.body.classList.toggle("overlay-open", imageOpen || dialogOpen);
  }

  let modalReturnFocus = null;
  let lightboxReturnFocus = null;
  let authReturnFocus = null;
  let authInertElements = [];

  function focusAuthField() {
    const field = modalBody.querySelector("#loginIdentifier, #regNick, #recoveryNick, #tgHandleInput, #tgBackStepBtn");
    (field || modalCloseBtn).focus({ preventScroll: true });
  }

  function endAuthFocus() {
    for (const element of authInertElements) element.inert = false;
    authInertElements = [];
    const trigger = state.session ? profileBtn : authReturnFocus;
    const target = trigger?.isConnected && trigger.getClientRects?.().length ? trigger : (profileBtn || authOpenBtn);
    target?.focus?.({ preventScroll: true });
    authReturnFocus = null;
  }

  let pendingAuth=null;
  function cancelAuth() {
    pendingAuth?.abort();
    pendingAuth = null;
    Object.assign(state, { authDraftNick: "", authDraftPhone: "", authError: "" });
  }

  function openModal(type, id, meta, trigger = document.activeElement) {
    hideBikeTooltip();
    state.modalWaitPointerMove = true;
    if (state.modal.type === "auth") cancelAuth();
    if (state.modal.type === "auth" && type !== "auth") endAuthFocus();
    state.modal = { type, id: id || null, meta: meta || null };
    if (type === "auth") {
      if (!authReturnFocus) {
        authReturnFocus = trigger instanceof HTMLElement && trigger !== document.body && !modalOverlay.contains(trigger)
          ? trigger
          : authOpenBtn;
      }
      state.authError = "";
      state.tgStep = 1;
      state.showPass = { login: false, reg: false, regConfirm: false, forgot: false };
    } else if (type === "settings") {
      state.settingsVersion = settingsVersion();
      const u = getCurrentUser();
      state.settingsTab = ["avatar", "banner"].includes(meta?.photoKind) ? "appearance" : "profile";
      if (u) {
        state.settingsDraftAvatarPreset = u.avatarPreset || "emblem:visor";
        state.settingsDraftAvatarUrl = u.avatarUrl || null;
        state.settingsDraftBannerPreset = u.bannerPreset || "blank";
        state.settingsDraftBannerUrl = u.bannerUrl || null;
        state.settingsDraftCrop = {
          avatar: EnduroProfileCrop.normalize(u.avatarCrop),
          banner: EnduroProfileCrop.normalize(u.bannerCrop)
        };
        state.settingsDraftRiderNumber = u.riderNumber || "";
        state.settingsDraftAvatarRing = u.avatarRing || "#F2F4F7";
      }
    }
    if (modalShell) {
      modalShell.classList.toggle("is-settings-modal", type === "settings");
      modalShell.classList.toggle("is-rental-modal", type === "rental");
    }
    if (!renderModalContent()) {
      state.modal = { type: null, id: null, meta: null };
      state.modalWaitPointerMove = false;
      if (modalShell) modalShell.classList.remove("is-settings-modal", "is-rental-modal");
      return;
    }
    modalOverlay.classList.remove("hidden");
    if (modalShell) modalShell.scrollTop = 0;
    if (type !== "auth") {
      modalReturnFocus = trigger;
      modalCloseBtn.focus({ preventScroll: true });
    }
    if (type === "auth") {
      authInertElements.push(...Array.from(document.body.children).filter((element) =>
        element instanceof HTMLElement && element !== modalOverlay && !element.inert && !element.matches("script, #toast")
      ));
      for (const element of authInertElements) element.inert = true;
      focusAuthField();
    }
    setOverlayState();
    if (type === "settings" && ["avatar", "banner"].includes(meta?.photoKind)) {
      modalBody.querySelector("#accountSettingsForm")?.photoEditor.open(meta.photoKind);
    }
  }

  function closeModal(skipHashReset) {
    hideBikeTooltip();
    state.modalWaitPointerMove = false;
    const rentalId = state.modal.id;
    const wasRental = state.modal.type === "rental";
    const wasAuth = state.modal.type === "auth";
    state.modal = { type: null, id: null, meta: null };
    if (modalShell) modalShell.classList.remove("is-settings-modal", "is-rental-modal");
    modalOverlay.classList.add("hidden");
    modalBody.innerHTML = "";
    if (wasAuth) { cancelAuth(); endAuthFocus(); }
    state.settingsDraftAvatarUrl = state.settingsDraftBannerUrl = null;
    setOverlayState();
    if (!skipHashReset && wasRental && window.location.hash.startsWith("#/rentals/")) {
      if (state.returnToSearch) window.history.back();
      else window.history.replaceState(null, "", "#/rentals");
    }
    if (wasRental) state.returnToSearch = false;
    if (!wasAuth && !skipHashReset) {
      const trigger = modalReturnFocus?.isConnected ? modalReturnFocus :
        wasRental ? [...viewRoot.querySelectorAll("[data-open-rental]")].find(el => el.dataset.openRental === rentalId && el.getClientRects().length) : null;
      (trigger || viewRoot).focus({ preventScroll: true });
    }
    modalReturnFocus = null;
  }

  function renderAuthModalHtml() {
    const hint = state.modal.meta;
    const tab = state.authModalTab || "login";
    const isLogin = tab === "login";
    const isReg = tab === "register";
    const isForgot = tab === "forgot";
    const titleMap = {
      login: "Вход в ENDURO.PULSE",
      register: "Регистрация райдера",
      forgot: "Восстановление пароля"
    };
    const renderPassField = (inputId, passKey, placeholder, minLen, isRequired, valueAttr) => {
      const visible = Boolean(state.showPass[passKey]);
      return `
        <div class="pass-wrap">
          <input id="${esc(inputId)}" type="${visible ? "text" : "password"}" placeholder="${esc(placeholder)}" ${minLen ? `minlength="${minLen}" maxlength="128"` : ""} ${isRequired ? "required" : ""} ${valueAttr ? `value="${esc(valueAttr)}"` : ""}>
          <button class="pass-toggle-btn" type="button" data-toggle-pass="${esc(passKey)}" aria-label="${visible ? "Скрыть пароль" : "Показать пароль"}" title="${visible ? "Скрыть пароль" : "Показать пароль"}">
            ${iconEye(visible)}
          </button>
        </div>`;
    };

    let bodyAuthHtml = "";
    if (isLogin) {
      bodyAuthHtml = `
        <form id="authLoginForm" class="form-stack" novalidate>
          <div class="field">
            <label for="loginIdentifier">Никнейм или почта владельца</label>
            <input id="loginIdentifier" type="text" value="${esc(state.authDraftPhone || "")}" placeholder="Твой никнейм" autocomplete="username" required>
          </div>
          <div class="field">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <label for="loginPassword">Пароль</label>
              <button class="link-btn" type="button" data-auth-tab="forgot">Забыли пароль?</button>
            </div>
            ${renderPassField("loginPassword", "login", "Введите пароль", 0, true)}
            <label id="ownerCodeField" class="${state.authDraftPhone?.includes("@") ? "" : "hidden"}">Код из приложения, если включён второй фактор
              <input id="ownerCode" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
            </label>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <label class="check-pill" style="border:0; padding:2px 0; background:transparent;">
              <input id="loginRemember" type="checkbox" ${state.rememberMe ? "checked" : ""}>
              <span>Запомнить меня</span>
            </label>
          </div>
          <button class="btn btn-primary" type="submit">Войти</button>
          <p class="field-hint" style="margin:2px 0 0; line-height:1.45;">
            Входя в аккаунт, ты подтверждаешь ознакомление с <a href="./info/privacy/" target="_blank" rel="noopener noreferrer">Политикой конфиденциальности</a> и <a href="./info/terms/" target="_blank" rel="noopener noreferrer">Условиями использования</a>.
          </p>
          ${legacyProfile() ? '<button class="link-btn" type="button" data-auth-tab="register">Перейти из демоверсии с новым паролем</button>' : ""}
        </form>`;
    } else if (isReg) {
      bodyAuthHtml = `
        <form id="authRegisterForm" class="form-stack" novalidate>
          ${legacyProfile() ? '<label class="field"><span><input type="checkbox" id="importDemo"> Перенести данные демоверсии</span><small>Укажи прежний ник и задай новый пароль. На этом устройстве скопируются модель байка, лайки, избранное и желаемое. В демоверсии списки были общими для этого браузера.</small></label>' : ""}
          <div class="form-grid">
            <div class="field">
              <label for="regNick">Никнейм *</label>
              <input id="regNick" type="text" value="${esc(state.authDraftNick || "")}" placeholder="Например, EnduroPro_99" maxlength="32" required>
              <div id="regNickError" class="field-error hidden"></div>
            </div>
          </div>
          <div class="form-grid">
            <div class="field">
              <label for="regPassword">Пароль *</label>
              ${renderPassField("regPassword", "reg", "Минимум 12 символов", 12, true)}
              <div id="regStrengthMeter" class="strength-meter hidden">
                <div class="strength-track"><div id="regStrengthFill" class="strength-fill"></div></div>
                <span id="regStrengthLabel" class="mono" style="font-size:11px; color:var(--text-muted);"></span>
              </div>
              <div id="regPassError" class="field-error hidden"></div>
            </div>
            <div class="field">
              <label for="regPasswordConfirm">Повторите пароль *</label>
              ${renderPassField("regPasswordConfirm", "regConfirm", "Повтор пароля", 12, true)}
              <div id="regConfirmError" class="field-error hidden"></div>
            </div>
          </div>
          <div class="field-hint" role="note" style="padding:9px 11px; border-radius:8px; background:var(--warn-soft); border:1px solid var(--warn); color:var(--text-primary); line-height:1.45;">
            <strong>Важно:</strong> после регистрации покажем одноразовый резервный код восстановления. Обязательно сохрани его — без привязанной почты восстановить доступ к аккаунту иначе не получится.
          </div>
          <div class="field">
            <div style="display:flex; align-items:flex-start; gap:8px;">
              <input id="regLegalConsent" name="legalConsent" type="checkbox" required aria-required="true" aria-describedby="regConsentError" style="margin-top:3px; flex-shrink:0;">
              <label for="regLegalConsent" style="font-size:12.5px; line-height:1.45; color:var(--text-secondary); cursor:pointer;">
                Даю согласие на обработку персональных данных в соответствии с <a href="./info/privacy/" target="_blank" rel="noopener noreferrer">Политикой конфиденциальности</a> (152-ФЗ) и принимаю <a href="./info/terms/" target="_blank" rel="noopener noreferrer">Условия использования</a> и <a href="./info/forum-rules/" target="_blank" rel="noopener noreferrer">Правила форума</a> *
              </label>
            </div>
            <div id="regConsentError" class="field-error hidden" role="alert" aria-live="polite"></div>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-top:4px;">
            <button class="btn btn-primary" type="submit">Зарегистрироваться</button>
          </div>
        </form>`;
    } else if (isForgot) {
      bodyAuthHtml = `
        <form id="forgotPasswordForm" class="form-stack" novalidate>
          <p style="margin:0; font-size:13px; color:var(--text-secondary);">Введи ник и одноразовый резервный код, полученный при регистрации.</p>
          <div class="field"><label for="recoveryNick">Никнейм</label><input id="recoveryNick" required></div>
          <div class="form-grid">
            <div class="field"><label for="forgotCode">Резервный код</label><input id="forgotCode" autocomplete="off" required></div>
            <div class="field">
              <label for="forgotNewPass">Новый пароль</label>
              ${renderPassField("forgotNewPass", "forgot", "Минимум 12 символов", 12, true)}
            </div>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <button class="btn" type="button" data-auth-tab="login">← Ко входу</button>
            <button class="btn btn-primary" type="submit">Сохранить новый пароль</button>
          </div>
        </form>`;
    }

    return `
      <div class="modal-meta-row"><span class="pill pill-accent">ENDURO.PULSE ID</span></div>
      <h2 id="modalTitle" class="modal-title">${esc(titleMap[tab] || "Вход в ENDURO.PULSE")}</h2>
      ${hint ? `<p style="margin:0 0 12px; padding:9px 12px; border-radius:8px; background:var(--accent-soft); border:1px solid rgba(255,90,31,0.3); font-size:13px;">${esc(hint)}</p>` : ""}
      ${isLogin || isReg ? `<div class="auth-tabs">
          <button class="lk-tab-btn ${isLogin ? "is-active" : ""}" type="button" data-auth-tab="login">Вход</button>
          <button class="lk-tab-btn ${isReg ? "is-active" : ""}" type="button" data-auth-tab="register">Регистрация</button>
        </div>` : ""}
      ${state.authError ? `<div id="authErrorBox" class="auth-error-box" style="margin-bottom:12px;">${esc(state.authError)}</div>` : `<div id="authErrorBox" class="auth-error-box hidden" style="margin-bottom:12px;"></div>`}
      ${bodyAuthHtml}
    `;
  }

  function renderSuggestModalHtml() {
    const rawKind = String(state.modal.meta?.kind || "inaccuracy");
    const kind = ["inaccuracy", "rental", "event"].includes(rawKind) ? rawKind : "inaccuracy";
    const user = typeof getCurrentUser === "function" ? getCurrentUser() : null;
    const contactVal = state.session?.nick || user?.nick || "";
    const options = [
      ["inaccuracy", "Сообщить о неточности (цена / адрес / график)"],
      ["rental", "Предложить прокат / базу"],
      ["event", "Предложить прохват / турнир"]
    ];
    return `
      <div class="modal-meta-row"><span class="pill pill-accent">Обратная связь</span></div>
      <h2 id="modalTitle" class="modal-title">Сообщить неточность или предложить</h2>
      <p style="margin:0 0 12px; font-size:13px; color:var(--text-secondary);">Заявка сразу попадёт в очередь модерации. Регистрация не требуется.</p>
      <form id="suggestForm" class="form-stack" novalidate>
        <div class="field">
          <label for="suggestKind">Тип обращения *</label>
          <select id="suggestKind" name="suggestKind">
            ${options.map(([val, label]) => `<option value="${val}"${kind === val ? " selected" : ""}>${esc(label)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="suggestTitle">Название объекта / проката / гонки *</label>
          <input id="suggestTitle" name="title" type="text" maxlength="120" required placeholder="Например, Enduro Park Истра или Гонка в Туле">
        </div>
        <div class="field">
          <label for="suggestUrl">Ссылка на сайт / Telegram / VK (необязательно)</label>
          <input id="suggestUrl" name="url" type="url" maxlength="240" placeholder="https://... или t.me/...">
        </div>
        <div class="field">
          <label for="suggestDetails">Подробности *</label>
          <textarea id="suggestDetails" name="details" rows="4" maxlength="1000" required placeholder="Что именно нужно поправить или добавить: цены, адрес, график, даты..." style="min-height:92px; resize:vertical;"></textarea>
        </div>
        <div class="field">
          <label for="suggestContact">Контакт или ник для обратной связи (необязательно)</label>
          <input id="suggestContact" name="contact" type="text" maxlength="80" value="${esc(contactVal)}" placeholder="@telegram, телефон или ник">
        </div>
        <div id="suggestError" class="field-error hidden" role="alert" aria-live="polite"></div>
        <div style="display:flex; justify-content:flex-end; gap:8px;">
          <button class="btn" type="button" data-close-modal="1">Отмена</button>
          <button class="btn btn-primary" type="submit">Отправить в модерацию</button>
        </div>
      </form>
    `;
  }

  function renderModalContent() {
    if (state.modal.type === "rental") {
      const html = renderRentalModalHtml();
      if (!html) return false;
      modalBody.innerHTML = html;
    } else if (state.modal.type === "auth") {
      modalBody.innerHTML = renderAuthModalHtml();
      if (!modalOverlay.classList.contains("hidden")) focusAuthField();
    } else if (state.modal.type === "settings") {
      const html = renderSettingsModalHtml();
      if (!html) return false;
      modalBody.innerHTML = html;
    } else if (state.modal.type === "report") {
      modalBody.innerHTML = renderReportModalHtml();
    } else if (state.modal.type === "suggest") {
      modalBody.innerHTML = renderSuggestModalHtml();
    } else {
      return false;
    }
    const form = modalBody.querySelector("#accountSettingsForm");
    if (form) form.photoEditor = EnduroProfileCrop.install(form, state.settingsDraftCrop);
    enhanceCustomSelects(modalBody);
    return true;
  }

  function openLightbox(src, caption) {
    if (!lightboxOverlay || !lightboxImg || !src) return;
    lightboxReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lightboxImg.src = src;
    lightboxImg.alt = caption || "";
    if (lightboxCaption) lightboxCaption.textContent = caption || "";
    lightboxOverlay.classList.remove("hidden");
    setOverlayState();
    lightboxOverlay.querySelector("#lightboxClose")?.focus?.({ preventScroll: true });
  }

  function closeLightbox() {
    if (!lightboxOverlay) return;
    lightboxOverlay.classList.add("hidden");
    if (lightboxImg) lightboxImg.src = "";
    if (lightboxCaption) lightboxCaption.textContent = "";
    setOverlayState();
    if (lightboxReturnFocus?.isConnected) {
      lightboxReturnFocus.focus({ preventScroll: true });
    }
    lightboxReturnFocus = null;
  }

  return {
    get pendingAuth() { return pendingAuth; }, set pendingAuth(value) { pendingAuth = value; },
    cancelAuth, openModal, closeModal, renderModalContent, openLightbox, closeLightbox
  };
};
