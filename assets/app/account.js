"use strict";
globalThis.EnduroModules.account = function createAccount({
    DATA, state, globalSearchInput, notifToggle, notifBadge, notifDropdown, notifList,
    authOpenBtn, profileBtn, topbarAvatar, topbarNick, profileDropdown, saveUserData,
    getCurrentUser, esc, renderAvatarInner, navigateTo, closeGlobalSearchDropdown,
    openModal, renderActiveView, queueNewsMetrics, renderLkPanel
  }) {
  function updateAuthTopbar() {
    const user = getCurrentUser();
    const isOwner = Boolean(state.session?.serverOwner);
    const adminNavBtn = typeof document !== "undefined" ? document.querySelector?.('#sectionNav [data-nav="admin"]') : null;
    if (adminNavBtn) adminNavBtn.classList.toggle("hidden", !isOwner);
    const siteEditorBtn = typeof document !== "undefined" ? document.getElementById?.("siteEditor") : null;
    if (siteEditorBtn) siteEditorBtn.hidden = !isOwner;
    if (!user) {
      if (authOpenBtn) authOpenBtn.classList.remove("hidden");
      if (profileBtn) profileBtn.classList.add("hidden");
      toggleLkPanel(false);
    } else {
      if (authOpenBtn) authOpenBtn.classList.add("hidden");
      if (profileBtn) {
        profileBtn.classList.remove("hidden");
        topbarAvatar.innerHTML = renderAvatarInner(user);
        topbarAvatar.style.borderColor = user.avatarRing || "";
        topbarNick.textContent = user.nick;
        profileBtn.title = user.nick;
        profileBtn.setAttribute("aria-label", "Профиль " + user.nick);
      }
    }
    renderNotifications();
  }

  function requireAuth(hintText) {
    if (state.session) return true;
    state.authModalTab = "login";
    openModal("auth", null, hintText || "Войдите или зарегистрируйтесь, чтобы сохранять, лайкать и писать сообщения.");
    return false;
  }

  function resetActiveFilters() {
    state.searchQuery = "";
    state.globalSearchDraft = "";
    if (globalSearchInput) globalSearchInput.value = "";
    closeGlobalSearchDropdown();
    if (state.activeTab === "search") {
      navigateTo("#/home");
      return;
    }
    if (state.activeTab === "news") {
      state.newsFilter = "all";
      state.newsPage = 1;
    } else if (state.activeTab === "rentals") {
      state.rentalsFilter = {
        district: "all", bikeClass: "all", maxBudget: "all", query: "",
        onlyGear: false, onlyGuide: false, onlyFresh: false
      };
      state.selectedRentalId = null;
      state.focusedRentalId = null;
      state.selectedFromMap = false;
    } else if (state.activeTab === "shops") {
      Object.assign(state.shopsFilter, {
        category: "all", subcategory: "all", brand: "", size: "", maxPrice: "", query: "", sort: "default",
        productId: DATA.products[0] ? DATA.products[0].id : null, variantIdx: 0, galleryIdx: 0
      });
      state.shopsSelectedId = null;
      state.shopVisibleCounts?.clear?.();
    } else if (state.activeTab === "events") {
      state.eventsFilter = { level: "all", type: "all", region: "all" };
    } else if (state.activeTab === "forum") {
      state.forumFilter = "all";
    }
    renderActiveView();
  }

  function renderNotifications() {
    if (!state.session) {
      notifBadge.textContent = "0";
      notifBadge.classList.add("hidden");
      notifList.innerHTML = `<div style="padding:20px 16px; text-align:center; color:var(--text-muted); font-size:13px;">Войдите в аккаунт, чтобы видеть уведомления</div>`;
      return;
    }
    const visibleNotifications = (state.notifications || []).filter(n => !/^nf[1-6]$/.test(n.id));
    const unreadCount = visibleNotifications.filter((n) => n.unread).length;
    notifBadge.textContent = String(unreadCount);
    notifBadge.classList.toggle("hidden", unreadCount === 0);

    if (visibleNotifications.length === 0) {
      notifList.innerHTML = `<div style="padding:20px 16px; text-align:center; color:var(--text-muted); font-size:13px;">Уведомлений пока нет</div>`;
      return;
    }

    notifList.innerHTML = visibleNotifications
      .map(
        (item) => `
          <div class="notif-item ${item.unread ? "is-unread" : ""}" data-notif-id="${esc(item.id)}" role="button" tabindex="0">
            <div class="notif-item-body">
              <div class="notif-item-title">${esc(item.title)}</div>
              <div class="notif-item-meta">${esc(item.meta)}</div>
              <div class="notif-item-time">${esc(item.time)}</div>
            </div>
            <button class="notif-delete" type="button" data-delete-notif="${esc(item.id)}" aria-label="Удалить уведомление" title="Удалить">✕</button>
          </div>
        `
      )
      .join("");
  }

  function toggleNotifDropdown(forceOpen) {
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : notifDropdown.classList.contains("hidden");
    if (shouldOpen) toggleLkPanel(false);
    notifDropdown.classList.toggle("hidden", !shouldOpen);
    notifToggle.setAttribute("aria-expanded", String(shouldOpen));
  }

  function toggleLkPanel(forceOpen) {
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : !state.lkOpen;
    if (shouldOpen) {
      if (!state.session) return;
      toggleNotifDropdown(false);
    } else {
      state.lkSelectedKeys.clear();
      state.lkPanelList = false;
    }
    state.lkOpen = shouldOpen;
    profileDropdown.classList.toggle("hidden", !shouldOpen);
    profileBtn.setAttribute("aria-expanded", String(shouldOpen));
    if (shouldOpen) {
      renderLkPanel();
      if (typeof queueNewsMetrics === "function") queueNewsMetrics();
    }
  }

  function profileMembershipLabel(user, now = Date.now()) {
    const format = new Intl.NumberFormat("ru", { style: "unit", unit: "month", unitDisplay: "long" });
    const current = new Date(now);
    if (!Number.isFinite(user.registeredAt) || user.registeredAt <= 0 || user.registeredAt > now) {
      const months = "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split(" ");
      const legacy = /^([а-яё]+)\s+(\d{4})(?:\s|$)/i.exec(user.joinedAt || "");
      const month = legacy ? months.indexOf(legacy[1].toLowerCase()) : -1;
      const elapsed = legacy ? (current.getFullYear() - Number(legacy[2])) * 12 + current.getMonth() - month : -1;
      if (month < 0 || elapsed < 0) return "Дата регистрации неизвестна";
      if (!elapsed) return "С нами меньше месяца";
      return "С нами около " + new Intl.NumberFormat("ru").format(elapsed)
        + (elapsed % 10 === 1 && elapsed % 100 !== 11 ? " месяца" : " месяцев");
    }

    const joined = new Date(user.registeredAt);
    let months = (current.getFullYear() - joined.getFullYear()) * 12 + current.getMonth() - joined.getMonth();
    const lastDay = new Date(current.getFullYear(), current.getMonth() + 1, 0).getDate();
    if (current.getDate() < Math.min(joined.getDate(), lastDay)) months--;
    const days = Math.floor((now - user.registeredAt) / 86400000);
    if (days < 1) return "С нами меньше дня";
    if (months >= 12) {
      const years = new Intl.NumberFormat("ru", { style: "unit", unit: "year", unitDisplay: "long" });
      return "С нами " + years.format(Math.floor(months / 12));
    }
    if (months > 0) return "С нами " + format.format(months);
    const dayFormat = new Intl.NumberFormat("ru", { style: "unit", unit: "day", unitDisplay: "long" });
    return "С нами " + dayFormat.format(days);
  }

  return {
    updateAuthTopbar, requireAuth, resetActiveFilters, renderNotifications, toggleNotifDropdown,
    toggleLkPanel, profileMembershipLabel
  };
};
