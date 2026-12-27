"use strict";
globalThis.EnduroModules.ui = function createUi({
    THEME_STORAGE_KEY, state, themeIconSun, themeIconMoon, modalOverlay, toastEl, getUserProfile,
    renderAvatarInner, epIcon
  }) {
  const icon = epIcon || ((name, opts) => globalThis.EP_ICONS?.render(name, opts) || "");
  let toastTimer = null;

  function applyTheme(theme) {
    state.theme = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    const themeMeta = typeof document.querySelector === "function" ? document.querySelector('meta[name="theme-color"]') : null;
    if (themeMeta) themeMeta.setAttribute("content", state.theme === "light" ? "#f7f5f4" : "#101010");
    if (state.theme === "dark") {
      themeIconSun.classList.remove("hidden");
      themeIconMoon.classList.add("hidden");
    } else {
      themeIconSun.classList.add("hidden");
      themeIconMoon.classList.remove("hidden");
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, state.theme);
    } catch (_) {
      // ignore
    }
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add("hidden");
    }, 2800);
  }

  function renderEmptyState(title, subtitle) {
    return `
      <div class="empty-state">
        <p style="margin:0 0 6px; font-weight:700; font-size:16px;">${esc(title)}</p>
        <p style="margin:0 0 14px; color:var(--text-secondary); font-size:13px;">${esc(subtitle)}</p>
        <button class="btn btn-primary" type="button" data-action="reset-filters">Сбросить фильтры</button>
      </div>
    `;
  }

  function ratingLabel(rating,count) {
    if(!count||!rating)return "Пока нет оценок";
    const word={one:"отзыв",few:"отзыва",many:"отзывов"}[new Intl.PluralRules("ru").select(count)]||"отзывов";
    return Number(rating).toLocaleString("ru-RU")+" · "+count+" "+word;
  }
  function partialReviews(parent) {
    const shown=parent.reviews?.length||0,total=parent.reviewsCount||0;
    return total>shown?`<p class="section-sub">Загружено отзывов: ${shown} из ${total}. Средняя оценка учитывает все доступные отзывы сайта, включая архив.</p>`:"";
  }
  function renderStars(rating, reviewsCount) {
    if(!rating||reviewsCount===0)return '<small class="section-sub">Пока нет оценок</small>';
    const rounded = Math.round(Number(rating) || 0);
    let starsHtml = "";
    for (let i = 1; i <= 5; i += 1) {
      const filled = i <= rounded;
      starsHtml += `<span class="star-glyph ${filled ? "is-filled" : ""}" aria-hidden="true">${icon(filled ? "star-filled" : "star", { size: 13 })}</span>`;
    }
    return `
      <span class="star-rating" aria-label="Рейтинг ${Number(rating).toFixed(1)} из 5">
        <span class="stars-row">${starsHtml}</span>
        <span>${typeof reviewsCount==="number"?ratingLabel(rating,reviewsCount):Number(rating).toLocaleString("ru-RU")}</span>
      </span>
    `;
  }

  function renderAuthorInline(nick) {
    const profile = getUserProfile(nick);
    return `
      <button class="author-link" type="button" data-open-profile="${esc(profile.nick)}">
        <span class="avatar-sm">${renderAvatarInner(profile)}</span>
        <span>${esc(profile.nick)}</span>
      </button>
    `;
  }

  function reviewKey(kind,parent,review){
    if(review.id)return "review:"+kind+":"+parent+":"+review.id;
    // Local demo reviews predate server IDs. Never identify them by list position.
    let hash=2166136261;
    for(const ch of JSON.stringify([review.author,review.text,review.rating,review.time])){
      hash=Math.imul(hash^ch.charCodeAt(0),16777619);
    }
    return "review:"+kind+":"+parent+":demo-"+(hash>>>0).toString(16);
  }

  function renderReportBtn(reportKey, targetLabel) {
    const reported = state.reportedKeys.includes(reportKey);
    return `
      ${reportKey.startsWith("review:") && state.session?.nick===targetLabel ? `<button class="link-btn" type="button" data-edit-review="${esc(reportKey.split(":").at(-1))}">Изменить отзыв</button>` : ""}
      <button class="report-btn ${reported ? "is-reported" : ""}" type="button" data-report-key="${esc(reportKey)}" data-report-label="${esc(targetLabel)}" ${reported ? "disabled" : ""} title="${reported ? "Жалоба отправлена" : "Пожаловаться"}">
        <svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 21V4m0 1c5-5 9 4 15 0v10c-6 4-10-5-15 0"/></svg>
        <span>${reported ? "Жалоба отправлена" : "Пожаловаться"}</span>
      </button>
    `;
  }

  // Hash Routing & Browser History
  function getStickyHeaderOffset() {
    const header = document.querySelector(".topbar");
    if (!header) return 16;
    const pos = window.getComputedStyle(header).position;
    if (pos === "sticky" || pos === "fixed") {
      return Math.ceil(header.getBoundingClientRect().height) + 16;
    }
    return 16;
  }

  function scrollMotion(){
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches?"instant":"smooth";
  }
  function scrollElementIntoTopView(el, behavior = "auto") {
    if(behavior==="smooth")behavior=scrollMotion();
    if (!el) return;
    if (modalOverlay && modalOverlay.contains(el)) {
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior, block: "start" });
      }
      return;
    }
    const offset = getStickyHeaderOffset();
    const targetTop = Math.max(0, Math.round(window.scrollY + el.getBoundingClientRect().top - offset));
    window.scrollTo({ top: targetTop, behavior });
  }

  function flashElement(el, opts = {}) {
    if (!el) return;
    scrollElementIntoTopView(el, opts.behavior || "auto");
    el.classList.remove("is-flash-target");
    void el.offsetWidth;
    el.classList.add("is-flash-target");
    setTimeout(() => {
      el.classList.remove("is-flash-target");
    }, 2000);
  }

  function renderStarRatingField({ id = "", inputClass = "", labels = {}, value = 5 } = {}) {
    const defLabels = {
      1: labels[1] || "1 — Плохо",
      2: labels[2] || "2 — Слабо",
      3: labels[3] || "3 — Нормально",
      4: labels[4] || "4 — Хорошо",
      5: labels[5] || "5 — Отлично"
    };
    const safeVal = Math.min(5, Math.max(1, Number(value) || 5));
    const idAttr = id ? ` id="${esc(id)}"` : "";
    const clsAttr = inputClass ? ` class="${esc(inputClass)}"` : "";
    return `
      <div class="star-picker" data-star-picker="1" data-value="${safeVal}" data-labels="${esc(JSON.stringify(defLabels))}">
        <input type="hidden"${idAttr}${clsAttr} value="${safeVal}">
        <div class="star-picker-row" role="radiogroup" aria-label="Оценка от 1 до 5">
          ${[1, 2, 3, 4, 5]
            .map(
              (n) => `
              <button type="button" class="star-btn ${n <= safeVal ? "is-lit" : ""}" data-star-val="${n}" role="radio" aria-checked="${n === safeVal ? "true" : "false"}" aria-label="${esc(defLabels[n])}" title="${esc(defLabels[n])}">
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.3l2.35 4.76 5.25.76-3.8 3.7.9 5.23L10 14.28 5.3 16.75l.9-5.23-3.8-3.7 5.25-.76L10 2.3z"/></svg>
              </button>`
            )
            .join("")}
        </div>
        <span class="star-picker-label" data-star-label="1">${esc(defLabels[safeVal])}</span>
      </div>
    `;
  }

  function updateStarPickerVisual(picker, shownVal, commitVal) {
    if (!picker) return;
    let labels = {};
    try {
      labels = JSON.parse(picker.dataset.labels || "{}");
    } catch (_) {
      labels = {};
    }
    const target = Math.min(5, Math.max(1, Number(shownVal) || 5));
    if (commitVal) {
      picker.dataset.value = String(target);
      const hidden = picker.querySelector('input[type="hidden"]');
      if (hidden) hidden.value = String(target);
      if (hidden?.id === "shopReviewRating") hidden.dispatchEvent(new Event("input", {bubbles:true}));
    }
    const committed = Math.min(5, Math.max(1, Number(picker.dataset.value) || 5));
    picker.querySelectorAll(".star-btn").forEach((btn) => {
      const n = Number(btn.dataset.starVal);
      btn.classList.toggle("is-lit", n <= target);
      btn.setAttribute("aria-checked", n === committed ? "true" : "false");
    });
    const lbl = picker.querySelector("[data-star-label]");
    if (lbl) lbl.textContent = labels[target] || `${target} / 5`;
  }

  function acceptReview(parent,saved,author,rating,text){
    if(!Array.isArray(parent.reviews))parent.reviews=[];
    if(parent.reviews.some(r=>r.id===saved.id))return;
    parent.reviews.unshift({id:saved.id,author,rating,text,likes:0,time:"Только что"});
    // Старый Worker отдавал только id. Не выдаём частичный список за полную сводку.
    const count=parent.reviewsCount||0;
    parent.reviewsCount=saved.summary?.total||count+1;
    const points=saved.summary?.points??((parent.rating||0)*count+rating);
    parent.rating=Math.round(points*10/parent.reviewsCount)/10;
  }

  function uiIcon(name) {
    return `<svg class="ui-icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  }

  function renderCardMenuBtn({ kind, id, title = "", glass = false } = {}) {
    if (!kind || !id) return "";
    const k = esc(kind);
    const itemId = esc(id);
    const label = esc(title);
    return `
      <div class="ep-card-menu" data-card-menu="1">
        <button class="ep-card-menu-btn${glass ? " is-glass" : ""}" type="button" data-card-menu-toggle="1" aria-haspopup="menu" aria-expanded="false" aria-label="Действия с карточкой" title="Ещё">
          <svg class="ep-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>
        </button>
        <div class="ep-card-menu-pop hidden" role="menu">
          <button class="ep-card-menu-item" type="button" role="menuitem" data-share-kind="${k}" data-share-id="${itemId}">
            <svg class="ep-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>
            <span>Поделиться ссылкой</span>
          </button>
          <button class="ep-card-menu-item" type="button" role="menuitem" data-open-inaccuracy="1" data-inaccuracy-kind="${k}" data-inaccuracy-id="${itemId}" data-inaccuracy-title="${label}">
            <svg class="ep-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><circle cx="12" cy="16.2" r=".8" fill="currentColor" stroke="none"/></svg>
            <span>Сообщить неточность</span>
          </button>
        </div>
      </div>`;
  }

  return {
    applyTheme, esc, showToast, renderEmptyState, ratingLabel,
    partialReviews, renderStars, renderAuthorInline, reviewKey, renderReportBtn,
    getStickyHeaderOffset, scrollMotion, scrollElementIntoTopView, flashElement,
    renderStarRatingField, updateStarPickerVisual, acceptReview, uiIcon, renderCardMenuBtn
  };
};
