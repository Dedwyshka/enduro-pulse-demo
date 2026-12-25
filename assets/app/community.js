"use strict";
globalThis.EnduroModules.community = function createCommunity({
    DATA, state, expireRider, logoutPending, finishLogout, logoutProfile, switchPrefs, viewRoot,
    getUserProfile, esc, showToast, syncFromHash, updateAuthTopbar, updateStarPickerVisual,
    closeAllCustomSelects, populateSelectMenu, setActiveSearchPreview, dedicatedNewsAdmin,
    refreshOpenRide, forumNotice, authDialog, renderModalContent, renderActiveView, queueNewsMetrics,
    riderRequest, applyCommunity, showRecovery
  }) {
  // Delegated handlers for Star Rating Picker, Price Stepper, Search Spotlight & Custom Monochrome Selects
  document.addEventListener("click", (e) => {
    const searchFilterBtn = e.target.closest("[data-search-filter]");
    if (searchFilterBtn) {
      state.searchSectionFilter = searchFilterBtn.dataset.searchFilter || "all";
      renderActiveView();
      return;
    }

    const priceStep = e.target.closest("[data-price-step]");
    if (priceStep) {
      const wrap = priceStep.closest("[data-threshold-field]");
      const inp = wrap && wrap.querySelector("#inlineAlertPrice");
      if (inp) {
        const cur = Number(inp.value) || 0;
        const next = Math.max(1, Math.round(cur + Number(priceStep.dataset.priceStep)));
        inp.value = String(next);
        wrap.querySelectorAll(".price-preset-btn").forEach((b) => {
          b.classList.toggle("is-active", Number(b.dataset.pricePreset) === next);
        });
      }
      return;
    }

    const pricePreset = e.target.closest("[data-price-preset]");
    if (pricePreset) {
      const wrap = pricePreset.closest("[data-threshold-field]");
      const inp = wrap && wrap.querySelector("#inlineAlertPrice");
      if (inp) {
        const next = Number(pricePreset.dataset.pricePreset);
        inp.value = String(next);
        wrap.querySelectorAll(".price-preset-btn").forEach((b) => {
          b.classList.toggle("is-active", b === pricePreset);
        });
      }
      return;
    }

    const starBtn = e.target.closest(".star-btn[data-star-val]");
    if (starBtn) {
      const picker = starBtn.closest("[data-star-picker]");
      updateStarPickerVisual(picker, Number(starBtn.dataset.starVal), true);
      return;
    }

    const cTrigger = e.target.closest(".cselect-trigger");
    if (cTrigger) {
      const wrap = cTrigger.closest(".cselect-wrap");
      const willOpen = !wrap.classList.contains("is-open");
      closeAllCustomSelects(wrap);
      wrap.classList.toggle("is-open", willOpen);
      cTrigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
      if (willOpen) {
        const menu = wrap.querySelector(".cselect-menu");
        if (menu) {
          populateSelectMenu(wrap.querySelector("select"), menu);
          menu.style.left = "0";
          menu.style.right = "auto";
          const rect = menu.getBoundingClientRect();
          if (rect.right > window.innerWidth - 12) {
            menu.style.left = "auto";
            menu.style.right = "0";
          }
        }
      }
      return;
    }

    const cOpt = e.target.closest(".cselect-opt");
    if (cOpt) {
      const wrap = cOpt.closest(".cselect-wrap");
      const sel = wrap && wrap.querySelector("select.cselect-native");
      if (sel) {
        const val = cOpt.dataset.cselectValue;
        const changed = sel.value !== val;
        sel.value = val;
        const valSpan = wrap.querySelector(".cselect-value");
        const labelSpan = cOpt.querySelector("span");
        if (valSpan && labelSpan) valSpan.textContent = labelSpan.textContent;
        wrap.querySelectorAll(".cselect-opt").forEach((o) => {
          const isSel = o === cOpt;
          o.classList.toggle("is-selected", isSel);
          o.setAttribute("aria-selected", isSel ? "true" : "false");
        });
        closeAllCustomSelects();
        const trig = wrap.querySelector(".cselect-trigger");
        if (trig) {
          const label = wrap.querySelector(".cselect-menu").getAttribute("aria-label");
          if (label) trig.setAttribute("aria-label", label + " · " + valSpan.textContent);
          trig.focus({preventScroll:true});
        }
        if (changed) sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return;
    }

    if (!e.target.closest(".cselect-wrap")) {
      closeAllCustomSelects();
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target && e.target.id === "inlineAlertPrice") {
      const wrap = e.target.closest("[data-threshold-field]");
      const val = Number(e.target.value);
      if (wrap) {
        wrap.querySelectorAll(".price-preset-btn").forEach((b) => {
          b.classList.toggle("is-active", Number(b.dataset.pricePreset) === val);
        });
      }
    }
  });

  document.addEventListener("mouseover", (e) => {
    const searchRow = e.target.closest(".search-feed-row[data-search-idx]");
    if (searchRow) {
      setActiveSearchPreview(Number(searchRow.dataset.searchIdx));
      return;
    }

    const starBtn = e.target.closest(".star-btn[data-star-val]");
    if (!starBtn) return;
    const picker = starBtn.closest("[data-star-picker]");
    updateStarPickerVisual(picker, Number(starBtn.dataset.starVal), false);
  });

  document.addEventListener("focusin", (e) => {
    const searchRow = e.target.closest(".search-feed-row[data-search-idx]");
    if (searchRow) {
      setActiveSearchPreview(Number(searchRow.dataset.searchIdx));
    }
  });

  document.addEventListener("mouseout", (e) => {
    const row = e.target.closest(".star-picker-row");
    if (!row) return;
    if (e.relatedTarget && row.contains(e.relatedTarget)) return;
    const picker = row.closest("[data-star-picker]");
    if (picker) updateStarPickerVisual(picker, Number(picker.dataset.value) || 5, false);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllCustomSelects();
      return;
    }
    const starBtn = e.target.closest(".star-btn[data-star-val]");
    if (starBtn) {
      const picker = starBtn.closest("[data-star-picker]");
      const cur = Number(picker?.dataset.value) || 5;
      let next = null;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(5, cur + 1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(1, cur - 1);
      else if (/^[1-5]$/.test(e.key)) next = Number(e.key);
      if (next !== null) {
        e.preventDefault();
        updateStarPickerVisual(picker, next, true);
        const nextBtn = picker.querySelector(`.star-btn[data-star-val="${next}"]`);
        if (nextBtn) nextBtn.focus();
      }
    }
  });

  function isLocalOfflineOrigin() {
    if (dedicatedNewsAdmin) return false;
    try {
      const host = String(location?.hostname || "").toLowerCase();
      return location?.protocol === "file:" || host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    } catch {
      return false;
    }
  }

  async function refreshCommunity(initial=false){
    const session=state.session;
    if (isLocalOfflineOrigin()) {
      state.forumStatus = "ready";
      window.EnduroAdminStore?.applyToData?.(DATA, state);
      window.EnduroEditor?.apply?.(DATA);
      const notice = viewRoot.querySelector("[data-forum-notice]");
      if (notice) notice.innerHTML = forumNotice();
      return;
    }
    const result=await riderRequest("load",{},true);
    if(!Array.isArray(result?.entries)){
      if(session!==state.session)return;
      state.forumStatus="ready";
      window.EnduroAdminStore?.applyToData?.(DATA, state);
      window.EnduroEditor?.apply?.(DATA);
      const notice=viewRoot.querySelector("[data-forum-notice]");
      if(notice)notice.innerHTML=forumNotice();
      return;
    }
    if(session!==state.session)return;
    queueNewsMetrics();
    state.telegramEnabled=false;
    const statusChanged=state.forumStatus!=="ready";
    state.forumStatus="ready";
    const editsChanged=window.EnduroEditor.apply(DATA,result.corrections||[]);
    window.EnduroAdminStore?.applyToData?.(DATA, state);
    const forumChanged=state.forumRevision!==result.revision;
    state.forumRevision=result.revision;
    const removed=applyCommunity(result);
    const notice=viewRoot.querySelector("[data-forum-notice]");
    if(notice)notice.innerHTML=forumNotice();
    if(state.activeTab==="forum"){
      if(initial||forumChanged||statusChanged||removed||result.revision==null)EnduroForum.redraw(viewRoot,renderActiveView);
      return;
    }
    if (state.activeTab === "ride") {
      window.EnduroRidePlanner?.setAccount?.(viewRoot.querySelector(".ep-ride"),state.session?.nick);
      if (editsChanged) refreshOpenRide();
      return;
    }
    if (state.activeTab === "admin") return;
    if(![...viewRoot.querySelectorAll("textarea,input[type=text]")].some(el=>el.value||el.matches(":focus")) &&
       (initial || statusChanged || editsChanged || removed || state.activeTab==="forum" && !viewRoot.querySelector("details[open]")))renderActiveView();
  }
  window.addEventListener("online",()=>{if(logoutPending())void finishLogout();});
  viewRoot.addEventListener("click",event=>{
    if(!event.target.closest("[data-retry-forum]"))return;
    state.forumStatus="loading";
    event.target.disabled=true;
    void refreshCommunity();
  });
  document.addEventListener("click",async event=>{
    const button=event.target.closest("[data-edit-review]");
    if(!button)return;
    const target=button.dataset.editReview;
    const session=state.session;
    const review=[...DATA.products,...DATA.rentals,...DATA.events].flatMap(x=>x.reviews||[]).find(x=>x.id===target);
    if(!review||!session||review.author!==session.nick)return;
    const dialog=document.createElement("dialog");
    dialog.className="club-dialog";
    dialog.innerHTML=`<form><h2>Изменить отзыв</h2><label>Оценка от 1 до 5 <input name="rating" type="number" required min="1" max="5" value="${esc(review.rating)}"></label><label>Текст <textarea name="body" maxlength="4000">${esc(review.text)}</textarea></label><button class="btn btn-primary">Сохранить</button> <button type="button" class="btn">Отмена</button></form>`;
    dialog.querySelector('[type=button]').onclick=()=>dialog.close();
    dialog.onclose=()=>{dialog.remove();button.focus()};
    dialog.onsubmit=async e=>{
      e.preventDefault();
      if(session!==state.session)return dialog.close();
      const form=e.target;
      const rating=Number(form.elements.rating.value),text=form.elements.body.value.trim();
      form.querySelector("button").disabled=true;
      const saved=await riderRequest("editReview",{target,rating,text});
      form.querySelector("button").disabled=false;
      if(!saved||session!==state.session)return;
      Object.assign(review,{rating,text});
      dialog.close();
      await refreshCommunity();
      renderActiveView();
      if(state.modal.type)renderModalContent();
    };
    document.body.append(dialog);dialog.showModal();
  });
  async function finishTelegram(){}

  return { refreshCommunity, finishTelegram };
};
