"use strict";
globalThis.EnduroModules.modalSubmit = function createModalSubmit({
    DATA, catalogStore, ensureCatalog, state, logoutPending, finishLogout, modalBody,
    isValidEmail, loadAccounts, saveAccounts, legacyProfile, importDemo, settingsVersion,
    saveChange, getCurrentUser, getInitials, getUserProfile, showToast, navigateTo,
    syncFromHash, updateAuthTopbar, requireAuth, acceptReview, isLinkedOwnerEmail,
    signInAsLinkedOwner, authDialog, closeModal, renderModalContent, renderActiveView,
    completeLogin, club, riderRequest, applyCommunity, publishEntry, showRecovery, refreshCommunity
  }) {
  async function handleModalSubmit(e) {
    if (e.target.querySelector("[data-photo-pending]")) {
      e.preventDefault();
      return showToast("Дождитесь загрузки фото.");
    }
    if (e.target.hasAttribute("data-photo-editing")) {
      e.preventDefault();
      if (e.target.id === "accountSettingsForm" && state.settingsTab !== "appearance") {
        e.target.querySelector('[data-settings-tab="appearance"]')?.click();
      }
      e.target.querySelector("[data-frame-done]")?.focus();
      return showToast("Нажмите «Готово» или отмените кадрирование.");
    }
    if (e.target.id === "rentalReviewForm") {
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы оставить отзыв о прокате.")) return;
      const user = getCurrentUser();
      const rental = DATA.rentals.find((r) => r.id === e.target.dataset.rentalId);
      if (!rental) return;

      const rating = Number(document.getElementById("reviewRating").value);
      const text = document.getElementById("reviewText").value.trim();

      if (!Array.isArray(rental.reviews)) rental.reviews = [];
      const savedReview = await publishEntry(e.target, "rentals", rental.id, text, { rating });
      if (!savedReview) return;
      acceptReview(rental, savedReview, user.nick, rating, text);

      renderModalContent();
      renderActiveView();
      showToast("Отзыв сохранён");
      return;
    }

    const method = {authLoginForm:"login",authRegisterForm:"register",forgotPasswordForm:"recover"}[e.target.id];
    if (method) {
      e.preventDefault();
      const f = e.target, submit = f.querySelector("button[type=submit]");
      if (submit.disabled) return;
      const val = id => document.getElementById(id)?.value || "";
      const nick = (val("loginIdentifier") || val("regNick") || val("recoveryNick")).trim();
      const password = val("loginPassword") || val("regPassword") || val("forgotNewPass");
      if (method === "register" && password !== val("regPasswordConfirm")) return showToast("Пароли не совпадают");
      if (method !== "login" && (password.length < 12 || password.length > 128)) return showToast("Пароль должен содержать от 12 до 128 символов.");
      if (method === "register") {
        const consentEl = document.getElementById("regLegalConsent");
        const consentErr = document.getElementById("regConsentError");
        const consentMsg = "Подтверди согласие на обработку персональных данных, Условия использования и Правила форума.";
        if (!consentEl?.checked) {
          if (consentEl) {
            consentEl.setAttribute?.("aria-invalid", "true");
            consentEl.focus?.();
          }
          if (consentErr) {
            consentErr.textContent = consentMsg;
            consentErr.classList?.remove("hidden");
          }
          return showToast(consentMsg);
        }
        consentEl.removeAttribute?.("aria-invalid");
        if (consentErr) {
          consentErr.textContent = "";
          consentErr.classList?.add("hidden");
        }
      }
      authDialog.pendingAuth?.abort();
      const controller = authDialog.pendingAuth = new AbortController();
      const active = () => f.isConnected && authDialog.pendingAuth === controller && state.modal.type === "auth";
      submit.disabled = true;
      try {
        if (logoutPending() && !await finishLogout()) return showToast("Не удалось завершить предыдущий выход. Проверь связь и доступ к хранилищу.");
        if (!active()) return;
        const owner = method === "login" && await isLinkedOwnerEmail(nick);
        if (!active()) return;
        if (owner) {
          await signInAsLinkedOwner(f, loadAccounts(), nick.toLowerCase(), password);
          if (state.session?.serverOwner) void refreshCommunity();
          return;
        }
        const migrate = method === "register" && document.getElementById("importDemo")?.checked;
        if (migrate && !legacyProfile(nick)?.saved) return showToast("В этом браузере нет демопрофиля с таким ником");
        if (migrate) {
          ensureCatalog();
          await catalogStore.catalogLoading;
          if (!active()) return;
          if (!catalogStore.verifiedCatalog) return showToast("Для переноса нужен каталог. Обнови страницу или перенеси данные позже в настройках.");
        }
        const remember = method === "login" && document.getElementById("loginRemember").checked;
        const result = await riderRequest(method, { nick, password, remember, code: val("forgotCode") }, false, controller.signal);
        if (!active() || !result) return;
        const verify = await riderRequest("load", {}, false, controller.signal);
        if (!active()) return;
        if (result.recovery) showRecovery(result.recovery);
        state.rememberMe = remember;
        if (!verify?.me || verify.me.nick !== result.nick) return showToast("Разреши cookie сайта и войди снова");
        state.authError = "";
        const profile = { ...getUserProfile(result.nick), registeredAt: result.created };
        completeLogin(profile);
        if (migrate) showToast(importDemo() ? "Данные демоверсии перенесены" : "Не удалось сохранить перенос. Проверь место в браузере.");
        applyCommunity(verify);
        renderActiveView();
      } finally {if(authDialog.pendingAuth===controller)authDialog.pendingAuth=null;submit.disabled=false;}
      return;
    }

    if (e.target.id === "accountSettingsForm") {
      e.preventDefault();
      const accounts = loadAccounts();
      const user = getCurrentUser();
      if (!user) return;
      const emailInput = document.getElementById("setEmail");
      const emailVal = emailInput ? emailInput.value.trim() : "";
      if (emailVal && !isValidEmail(emailVal)) {
        state.settingsTab = "profile";
        modalBody.querySelectorAll("[data-settings-tab]").forEach((btn) => {
          const active = btn.dataset.settingsTab === "profile";
          btn.classList.toggle("is-active", active);
          btn.setAttribute("aria-selected", active ? "true" : "false");
        });
        modalBody.querySelectorAll("[data-settings-panel]").forEach((panel) => {
          const active = panel.dataset.settingsPanel === "profile";
          panel.classList.toggle("is-active", active);
          panel.classList.toggle("hidden", !active);
        });
        emailInput.focus();
        showToast("Проверьте формат электронной почты");
        return;
      }
      if (!state.settingsVersion || state.settingsVersion !== settingsVersion()) {
        return showToast("Настройки изменились или недоступны. Открой их заново.");
      }
      const privacy = { profilePublic: document.getElementById("privPublic").checked, showAwards: document.getElementById("privAwards").checked };
      if (privacy.profilePublic !== (user.privacy?.profilePublic !== false) || privacy.showAwards !== (user.privacy?.showAwards !== false)) {
        const session = state.session;
        const isLocalHost = typeof location === "object" && (
          location.protocol === "file:" || ["localhost", "127.0.0.1", "[::1]"].includes(String(location.hostname || "").toLowerCase())
        );
        if (isLocalHost || session?.serverOwner) {
          club.visibility.set(session.nick, privacy);
          if (!isLocalHost) {
            void riderRequest("visibility", { public: privacy.profilePublic, awards: privacy.showAwards }).catch(() => {});
          }
        } else {
          if (!await riderRequest("visibility", { public: privacy.profilePublic, awards: privacy.showAwards }) || session !== state.session) return;
          club.visibility.set(session.nick, privacy);
          if (!e.target.isConnected) return;
        }
      }
      const previous = structuredClone(user);
      const { interests: oldInterests, newsPage, newsFilter, channelsConfig } = state;
      state.channelsConfig = { ...channelsConfig };
      const oldNick = user.nick;
      const newNick = oldNick;

      user.awardStyle = document.getElementById("awardStyle").value;
      const statusInput = document.getElementById("setStatus");
      user.status = statusInput ? statusInput.value.trim() : (user.status || "");
      user.nick = newNick;
      user.initials = getInitials(newNick);
      user.email = emailVal;
      user.phone = document.getElementById("setPhone").value.trim();
      user.birthday = document.getElementById("setBirthday").value;
      user.city = document.getElementById("setCity").value.trim();
      // Pickers assign current IDs explicitly; unrelated saves keep old stored IDs unchanged.
      user.avatarPreset = state.settingsDraftAvatarPreset || user.avatarPreset || "emblem:visor";
      user.avatarUrl = state.settingsDraftAvatarUrl;
      user.bannerPreset = state.settingsDraftBannerPreset || user.bannerPreset || "blank";
      user.bannerUrl = state.settingsDraftBannerUrl;
      user.avatarCrop = user.avatarUrl ? EnduroProfileCrop.normalize(state.settingsDraftCrop.avatar) : null;
      user.bannerCrop = user.bannerUrl ? EnduroProfileCrop.normalize(state.settingsDraftCrop.banner) : null;
      user.avatarRing = state.settingsDraftAvatarRing || user.avatarRing || "#F2F4F7";
      user.privacy = {
        ...privacy,
        showEmail: document.getElementById("privEmail").checked,
        showPhone: document.getElementById("privPhone").checked,
        showBirthday: document.getElementById("privBirthday").checked,
        showLiked: document.getElementById("privLiked").checked
      };
      const topics = document.getElementById("feedInterests").value.split(",").map(topic => topic.trim()).filter(Boolean);
      const interests = [...new Set(topics)].join(", ");
      if (state.interests !== interests) {
        state.interests = interests;
        state.newsPage = 1;
        state.newsFilter = interests ? "personal" : "all";
      }
      modalBody.querySelectorAll("[data-settings-channel]").forEach((input) => {
        state.channelsConfig[input.dataset.settingsChannel] = input.checked;
      });

      DATA.users[oldNick] = user;
      if (!saveChange(() => {
        DATA.users[oldNick] = previous;
        Object.assign(state, { interests: oldInterests, newsPage, newsFilter, channelsConfig });
      })) return;
      const accIdx = accounts.findIndex((a) => a.nick === oldNick);
      if (state.session?.serverOwner) {
        if (accIdx !== -1) accounts[accIdx] = { ...accounts[accIdx], ...user };
        else accounts.push({ ...user });
        saveAccounts(accounts);
      }
      updateAuthTopbar();
      closeModal(true);
      if (state.activeTab === "profile" && state.viewingProfileNick === oldNick) {
        navigateTo(`#/profile/${encodeURIComponent(newNick)}`);
      } else {
        renderActiveView();
      }
      showToast("Настройки профиля сохранены");
      return;
    }

    if (e.target.id === "reportForm") {
      e.preventDefault();
      const key = e.target.dataset.submitReportKey;
      const reasonInput = e.target.querySelector("input[name='reportReason']:checked");
      const reason = reasonInput ? reasonInput.value : "Другое";
      const detailsEl = e.target.querySelector("#reportDetails");
      const details = detailsEl ? detailsEl.value.trim() : "";
      const text = [reason, details].filter(Boolean).join(" — ");
      const localReport = typeof window === "object"
        ? window.EnduroAdminStore?.addReport?.({
            target: key,
            reason,
            details,
            text,
            author: state.session?.nick || ""
          }, DATA)
        : null;
      const isLocal = typeof location === "object" && (
        location.protocol === "file:" || ["localhost", "127.0.0.1", "[::1]"].includes(String(location.hostname || "").toLowerCase())
      );
      if (!isLocal) {
        const sent = await publishEntry(e.target, "report", key, [reason, details].filter(Boolean).join(" "));
        if (!sent && !localReport) return;
      }
      if (key && !state.reportedKeys.includes(key)) {
        const prevReported = state.reportedKeys.slice();
        state.reportedKeys.push(key);
        saveChange(() => { state.reportedKeys = prevReported; });
      }
      if (typeof window === "object") window.EnduroAppBridge?.updateAdminBadge?.();
      closeModal(true);
      if (window.location.hash.startsWith("#/rentals/")) {
        syncFromHash();
      } else {
        renderActiveView();
      }
      showToast("Жалоба отправлена в модерацию");
      return;
    }

    if (e.target.id === "suggestForm") {
      e.preventDefault();
      const getField = (id) => e.target.querySelector?.(`#${id}`) || (typeof document === "object" ? document.getElementById(id) : null);
      const kindEl = getField("suggestKind");
      const titleEl = getField("suggestTitle");
      const urlEl = getField("suggestUrl");
      const detailsEl = getField("suggestDetails");
      const contactEl = getField("suggestContact");
      const errEl = getField("suggestError");
      const rawKind = String(kindEl?.value || "inaccuracy").trim();
      const kind = ["inaccuracy", "rental", "event"].includes(rawKind) ? rawKind : "inaccuracy";
      const title = String(titleEl?.value || "").trim().slice(0, 120);
      const url = String(urlEl?.value || "").trim().slice(0, 240);
      const details = String(detailsEl?.value || "").trim().slice(0, 1000);
      const contact = String(contactEl?.value || "").trim().slice(0, 80);

      const failSuggest = (msg, targetEl) => {
        if (errEl) {
          errEl.textContent = msg;
          errEl.classList?.remove("hidden");
        }
        targetEl?.setAttribute?.("aria-invalid", "true");
        targetEl?.focus?.();
        showToast(msg);
      };
      [titleEl, urlEl, detailsEl].forEach((el) => el?.removeAttribute?.("aria-invalid"));
      if (errEl) {
        errEl.textContent = "";
        errEl.classList?.add("hidden");
      }
      if (!title) return failSuggest("Укажите название объекта, проката или гонки", titleEl);
      if (!details) return failSuggest("Опишите подробности обращения", detailsEl);
      if (url && /^(?:javascript|data|vbscript):/i.test(url)) {
        return failSuggest("Недопустимый формат ссылки", urlEl);
      }

      const kindLabels = {
        inaccuracy: "Неточность на сайте",
        rental: "Предложение проката",
        event: "Предложение гонки"
      };
      const reason = kindLabels[kind];
      const slug = title.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 48) || Date.now().toString(36);
      const target = `suggest:${kind}:${slug}`;
      const author = state.session?.nick || contact || "Гость";
      const text = [title, details, url ? `Ссылка: ${url}` : ""].filter(Boolean).join(" · ");

      if (typeof window === "object") {
        window.EnduroAdminStore?.addReport?.({
          target,
          reason,
          details,
          text,
          author,
          reasonCode: "suggest",
          context: {
            kind: "suggest",
            suggestKind: kind,
            title,
            url,
            contact,
            author,
            text: [details, url ? `Ссылка: ${url}` : ""].filter(Boolean).join("\n")
          }
        }, DATA);
        window.EnduroAppBridge?.updateAdminBadge?.();
      }
      const isLocal = typeof location === "object" && (
        location.protocol === "file:" || ["localhost", "127.0.0.1", "[::1]"].includes(String(location.hostname || "").toLowerCase())
      );
      if (!isLocal && state.session?.nick && typeof publishEntry === "function") {
        try {
          await publishEntry(e.target, "report", target, `${reason}: ${text}`);
        } catch {}
      }
      closeModal(true);
      showToast("Заявка отправлена в модерацию");
    }
  }

  return { handleModalSubmit };
};
