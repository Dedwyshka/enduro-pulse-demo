"use strict";
globalThis.EnduroModules.modalEvents = function installModalEvents({
    catalogStore, ensureCatalog, AVATAR_EMBLEM_PRESETS, BANNER_GFX_PRESETS, state,
    viewRoot, modalBody, normalizePhone, formatRuPhone, isValidEmail, calcPasswordStrength,
    loadAccounts, importDemo, getCurrentUser, getInitials, showToast, iconEye,
    normalizeAvatarPreset, normalizeBannerPreset, renderAvatarPresetVisual, renderAvatarInner,
    renderBannerArtwork, scrollMotion, navigateTo, syncNavActiveState, requireAuth,
    getFilteredRentals, showBikeTooltip, cancelAuth, openModal, closeModal, renderModalContent,
    openLightbox, renderActiveView, toggleFavorite, readImageFile, riderRequest, showRecovery,
    handleModalSubmit
  }) {
  function switchSettingsTab(tabId) {
    state.settingsTab = tabId;
    modalBody.querySelectorAll("[data-settings-tab]").forEach((btn) => {
      const active = btn.dataset.settingsTab === tabId;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    modalBody.querySelectorAll("[data-settings-panel]").forEach((panel) => {
      const active = panel.dataset.settingsPanel === tabId;
      panel.classList.toggle("is-active", active);
      panel.classList.toggle("hidden", !active);
    });
    const body = modalBody.querySelector(".settings-body");
    if (body) body.scrollTop = 0;
  }

  function updateSettingsLivePreview() {
    if (state.modal.type !== "settings") return;
    const user = getCurrentUser();
    if (!user) return;
    const nickInput = document.getElementById("setNick");
    const bikeInput = document.getElementById("setBike");
    const cityInput = document.getElementById("setCity");
    const numInput = document.getElementById("setRiderNumber");
    const nickVal = (nickInput ? nickInput.value.trim() : "") || user.nick;
    const bikeVal = (bikeInput ? bikeInput.value.trim() : "") || "Эндуро райдер";
    const cityVal = cityInput ? cityInput.value.trim() : user.city || "";
    const numVal = numInput ? numInput.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 3) : state.settingsDraftRiderNumber;
    const ringVal = state.settingsDraftAvatarRing || "#F2F4F7";
    const previewUser = {
      nick: nickVal,
      initials: getInitials(nickVal),
      riderNumber: numVal,
      avatarRing: ringVal,
      avatarPreset: normalizeAvatarPreset(state.settingsDraftAvatarPreset || "emblem:visor"),
      avatarUrl: state.settingsDraftAvatarUrl || null,
      avatarCrop: state.settingsDraftCrop.avatar,
      bannerCrop: state.settingsDraftCrop.banner,
      bannerPreset: normalizeBannerPreset(state.settingsDraftBannerPreset || "blank"),
      bannerUrl: state.settingsDraftBannerUrl || null
    };

    const bannerArt = document.getElementById("settingsPreviewBannerArt");
    if (bannerArt) bannerArt.innerHTML = renderBannerArtwork(previewUser);
    const avatarEl = document.getElementById("settingsPreviewAvatar");
    if (avatarEl) {
      avatarEl.innerHTML = renderAvatarInner(previewUser);
      avatarEl.style.setProperty("--avatar-ring", ringVal);
    }
    const nickEl = document.getElementById("settingsPreviewNick");
    if (nickEl) nickEl.textContent = nickVal;
    const numEl = document.getElementById("settingsPreviewNum");
    if (numEl) numEl.textContent = numVal ? `#${numVal}` : "";
    const bikeEl = document.getElementById("settingsPreviewBike");
    if (bikeEl) bikeEl.textContent = [bikeVal, cityVal].filter(Boolean).join(" · ");
  }

  function updatePresetSwatches(attrName, activeVal, fileInputId, fileBtnText) {
    modalBody.querySelectorAll(`[${attrName}]`).forEach((btn) => {
      const isActive = activeVal !== null && btn.getAttribute(attrName) === activeVal;
      btn.classList.toggle("is-active", isActive);
      if (btn.hasAttribute("aria-pressed")) {
        btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      }
    });
    const fileInput = fileInputId ? document.getElementById(fileInputId) : null;
    const labelSpan = fileInput && fileInput.parentElement ? fileInput.parentElement.querySelector("span:not(.settings-upload-icon)") : null;
    if (labelSpan && fileBtnText) labelSpan.textContent = fileBtnText;
  }

  modalBody.addEventListener("click", async (e) => {
    const renew = e.target.closest("[data-renew-recovery]");
    if (renew) {
      const session = state.session;
      const field = modalBody.querySelector("#renewPassword");
      if (!field.value) { field.focus(); return showToast("Введи текущий пароль."); }
      const password = field.value;
      field.value = "";
      renew.disabled = true;
      try {
        const result = await riderRequest("renewRecovery", { password });
        if (session === state.session && renew.isConnected && result?.recovery) showRecovery(result.recovery);
      } finally { renew.disabled = false; }
      return;
    }
    if (e.target.closest("[data-import-demo]")) {
      const session = state.session;
      ensureCatalog();
      await catalogStore.catalogLoading;
      if (session !== state.session || state.modal.type !== "settings") return;
      if (!catalogStore.verifiedCatalog) return showToast("Перенос отложен. Обнови страницу после загрузки каталога.");
      if (importDemo()) { closeModal(true); renderActiveView(); showToast("Данные демоверсии перенесены"); }
      else showToast("Не удалось сохранить перенос. Проверь место в браузере.");
      return;
    }
    const lbTarget = e.target.closest("[data-lightbox-src]");
    if (lbTarget) {
      e.stopPropagation();
      openLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxCaption || lbTarget.getAttribute("alt") || "");
      return;
    }

    const focusMapBtn = e.target.closest("[data-focus-rental-map]");
    if (focusMapBtn) {
      const targetId = focusMapBtn.dataset.focusRentalMap;
      if (targetId !== "all" && !getFilteredRentals().some(r => r.id === targetId)) {
        state.rentalsFilter = { query: "", district: "all", bikeClass: "all", maxBudget: "all", onlyGear: false, onlyGuide: false, onlyFresh: false };
        state.searchQuery = "";
      }
      state.activeTab = "rentals";
      syncNavActiveState();
      if (targetId === "all") {
        state.focusedRentalId = null;
        state.selectedRentalId = null;
        state.selectedFromMap = false;
        closeModal(true);
        if (window.location.hash !== "#/rentals") window.history.replaceState(null, "", "#/rentals");
        renderActiveView({ fitAll: true });
      } else {
        state.focusedRentalId = targetId;
        state.selectedRentalId = targetId;
        state.selectedFromMap = false;
        state.rentalsMobileView = "map";
        closeModal(true);
        if (window.location.hash !== "#/rentals") window.history.replaceState(null, "", "#/rentals");
        renderActiveView({ flyToId: targetId, openPopupId: targetId });
        const mapEl = viewRoot.querySelector(".map-panel");
        if (mapEl && typeof mapEl.scrollIntoView === "function") {
          mapEl.scrollIntoView({ behavior: scrollMotion(), block: "nearest" });
        }
      }
      return;
    }

    const openProfile = e.target.closest("[data-open-profile]");
    if (openProfile) {
      closeModal(true);
      navigateTo(`#/profile/${encodeURIComponent(openProfile.dataset.openProfile)}`);
      return;
    }

    const reportBtn = e.target.closest("button[data-report-key]");
    if (reportBtn) {
      if (requireAuth("Войди, чтобы отправить жалобу.")) openModal("report", reportBtn.dataset.reportKey, reportBtn.dataset.reportLabel);
      return;
    }

    if (e.target.closest("[data-close-modal]")) {
      closeModal();
      return;
    }

    const authTabBtn = e.target.closest("[data-auth-tab]");
    if (authTabBtn) {
      cancelAuth();
      state.authModalTab = authTabBtn.dataset.authTab;
      state.authError = "";
      if (state.authModalTab === "telegram") state.tgStep = 1;
      renderModalContent();
      return;
    }

    const togglePassBtn = e.target.closest("[data-toggle-pass]");
    if (togglePassBtn) {
      const key = togglePassBtn.dataset.togglePass;
      state.showPass[key] = !state.showPass[key];
      const wrap = togglePassBtn.closest(".pass-wrap");
      const inp = wrap ? wrap.querySelector("input") : null;
      if (inp) inp.type = state.showPass[key] ? "text" : "password";
      togglePassBtn.innerHTML = iconEye(state.showPass[key]);
      togglePassBtn.setAttribute("aria-label", state.showPass[key] ? "Скрыть пароль" : "Показать пароль");
      return;
    }

    const ringBtn = e.target.closest("[data-set-avatar-ring]");
    if (ringBtn) {
      state.settingsDraftAvatarRing = ringBtn.dataset.setAvatarRing;
      modalBody.querySelectorAll("[data-set-avatar-ring]").forEach((btn) => {
        const active = btn === ringBtn;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      });
      updateSettingsLivePreview();
      return;
    }

    const settingsTabBtn = e.target.closest("[data-settings-tab]");
    if (settingsTabBtn) {
      switchSettingsTab(settingsTabBtn.dataset.settingsTab);
      return;
    }

    const setAvPreset = e.target.closest("[data-set-avatar-preset]");
    if (setAvPreset) {
      if (!AVATAR_EMBLEM_PRESETS.some(({ id }) => id === setAvPreset.dataset.setAvatarPreset)) return;
      setAvPreset.form.photoEditor.cancel("avatar");
      state.settingsDraftAvatarPreset = setAvPreset.dataset.setAvatarPreset;
      EnduroProfileCrop.cancel(document.getElementById("setAvatarFile"));
      state.settingsDraftCrop.avatar = null;
      state.settingsDraftAvatarUrl = null;
      updatePresetSwatches("data-set-avatar-preset", state.settingsDraftAvatarPreset);
      updateSettingsLivePreview();
      setAvPreset.form.photoEditor.refresh();
      return;
    }

    const setBnPreset = e.target.closest("[data-set-banner-draft]");
    if (setBnPreset) {
      if (setBnPreset.dataset.setBannerDraft !== "blank" && !BANNER_GFX_PRESETS.some(({ id }) => id === setBnPreset.dataset.setBannerDraft)) return;
      setBnPreset.form.photoEditor.cancel("banner");
      state.settingsDraftBannerPreset = setBnPreset.dataset.setBannerDraft;
      EnduroProfileCrop.cancel(document.getElementById("setBannerFile"));
      state.settingsDraftCrop.banner = null;
      state.settingsDraftBannerUrl = null;
      updatePresetSwatches("data-set-banner-draft", state.settingsDraftBannerPreset);
      updateSettingsLivePreview();
      setBnPreset.form.photoEditor.refresh();
      return;
    }

    const bikeChip = e.target.closest("[data-bike-hover]");
    if (bikeChip) {
      e.stopPropagation();
      showBikeTooltip(bikeChip);
      return;
    }

    const favRental = e.target.closest("[data-fav-rental]");
    if (favRental) toggleFavorite("rentals", favRental.dataset.favRental);
  });

  modalBody.addEventListener("change", (e) => {
    if (e.target.id === "privPublic") {
      document.getElementById("privacyOptions").disabled = !e.target.checked;
      return;
    }
    if (e.target.id === "setAvatarFile") {
      readImageFile(e.target, "avatar", url => {
        state.settingsDraftAvatarUrl = url;
        updatePresetSwatches("data-set-avatar-preset", url ? null : state.settingsDraftAvatarPreset);
        updateSettingsLivePreview();
      });
    } else if (e.target.name === "reportReason") {
      const form = e.target.closest("#reportForm");
      if (form) {
        form.querySelectorAll(".alert-option").forEach((lbl) => {
          const inp = lbl.querySelector("input[name='reportReason']");
          lbl.classList.toggle("is-selected", Boolean(inp && inp.checked));
        });
      }
    } else if (e.target.id === "setBannerFile") {
      readImageFile(e.target, "banner", url => {
        state.settingsDraftBannerUrl = url;
        updatePresetSwatches("data-set-banner-draft", url ? null : state.settingsDraftBannerPreset);
        updateSettingsLivePreview();
      });
    }
  });

  modalBody.addEventListener("input", (e) => {
    const id = e.target.id;
    const setInlineFieldError = (errId, msg) => {
      const el = document.getElementById(errId);
      if (!el) return;
      el.textContent = msg || "";
      el.classList.toggle("hidden", !msg);
    };

    if (id === "regPhone" || id === "forgotPhone") {
      const formatted = formatRuPhone(e.target.value);
      e.target.value = formatted;
      state.authDraftPhone = formatted;
      if (id === "regPhone") {
        const digits = normalizePhone(formatted);
        setInlineFieldError("regPhoneError", formatted && digits.length !== 11 ? "Укажите все 11 цифр номера РФ" : "");
      }
      return;
    }

    if (id === "loginIdentifier") {
      state.authDraftPhone = e.target.value;
      document.getElementById("ownerCodeField")?.classList.toggle("hidden", !e.target.value.includes("@"));
    }
    if (id === "regNick") {
      const nick = e.target.value.trim();
      state.authDraftNick = e.target.value;
      if (nick && nick.length < 3) {
        setInlineFieldError("regNickError", "Минимум 3 символа");
      } else if (nick && loadAccounts().some((a) => a.nick.toLowerCase() === nick.toLowerCase())) {
        setInlineFieldError("regNickError", "Этот никнейм уже занят");
      } else {
        setInlineFieldError("regNickError", "");
      }
      return;
    }

    if (id === "regPassword" || id === "regPasswordConfirm") {
      const passEl = document.getElementById("regPassword");
      const confEl = document.getElementById("regPasswordConfirm");
      const pass = passEl ? passEl.value : "";
      const conf = confEl ? confEl.value : "";

      const meter = document.getElementById("regStrengthMeter");
      const fill = document.getElementById("regStrengthFill");
      const label = document.getElementById("regStrengthLabel");
      if (meter && fill && label) {
        const st = calcPasswordStrength(pass);
        meter.classList.toggle("hidden", !pass);
        fill.style.width = `${st.pct}%`;
        fill.style.background = st.color;
        label.textContent = st.label;
      }

      setInlineFieldError("regPassError", pass && (pass.length < 12 || pass.length > 128) ? "Пароль должен содержать от 12 до 128 символов" : "");
      setInlineFieldError("regConfirmError", conf && conf !== pass ? "Пароли не совпадают" : "");
      return;
    }

    if (id === "setStatus") {
      document.getElementById("settingsPreviewStatus").textContent = e.target.value.trim();
      return;
    }

    if (id === "setNick" || id === "setBike" || id === "setCity" || id === "setRiderNumber") {
      const user = getCurrentUser();
      const nickInput = document.getElementById("setNick");
      const bikeInput = document.getElementById("setBike");
      const cityInput = document.getElementById("setCity");
      const numInput = document.getElementById("setRiderNumber");
      const nickVal = (nickInput ? nickInput.value.trim() : "") || (user ? user.nick : "");
      const bikeVal = (bikeInput ? bikeInput.value.trim() : "") || "Эндуро райдер";
      const cityVal = cityInput ? cityInput.value.trim() : (user && user.city) || "";
      if (id === "setRiderNumber" && numInput) {
        const cleanNum = numInput.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 3);
        if (cleanNum !== numInput.value) numInput.value = cleanNum;
        state.settingsDraftRiderNumber = cleanNum;
      }
      const numVal = state.settingsDraftRiderNumber;
      const initials = getInitials(nickVal);
      const nickEl = document.getElementById("settingsPreviewNick");
      if (nickEl) nickEl.textContent = nickVal;
      const numEl = document.getElementById("settingsPreviewNum");
      if (numEl) numEl.textContent = numVal ? `#${numVal}` : "";
      const bikeEl = document.getElementById("settingsPreviewBike");
      if (bikeEl) bikeEl.textContent = [bikeVal, cityVal].filter(Boolean).join(" · ");
      const avatarEl = document.getElementById("settingsPreviewAvatar");
      if (avatarEl && !state.settingsDraftAvatarUrl) {
        avatarEl.innerHTML = renderAvatarPresetVisual(state.settingsDraftAvatarPreset || "emblem:visor", numVal, initials);
      }
      return;
    }

    if (id === "regEmail") {
      const email = e.target.value.trim();
      setInlineFieldError("regEmailError", email && !isValidEmail(email) ? "Некорректный формат email" : "");
    }
  });

  modalBody.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.closest("#accountSettingsForm") && e.target.tagName === "INPUT" && !["file", "range"].includes(e.target.type)) {
      e.preventDefault();
      const form = e.target.closest("#accountSettingsForm");
      const inputs = Array.from(form.querySelectorAll("input:not([type='file']):not([type='checkbox']):not([type='range']):not(.hidden)"));
      const curIdx = inputs.indexOf(e.target);
      if (curIdx !== -1 && curIdx + 1 < inputs.length) inputs[curIdx + 1].focus();
    }
  });

  modalBody.addEventListener("submit", handleModalSubmit);
};
