"use strict";
globalThis.EnduroModules.wishlist = function installWishlist({
    DATA, state, wishlistPopoverRoot, saveChange, showToast, requireAuth, closeWishlistPopover,
    renderActiveView, club
  }) {
  // Floating Wishlist Popover Events (body-level #wishlistPopoverRoot)
  if (wishlistPopoverRoot) {
    wishlistPopoverRoot.addEventListener("keydown",event=>{
      if(event.key!=="Tab")return;
      const fields=[...wishlistPopoverRoot.querySelectorAll("input,button")].filter(x=>!x.disabled&&x.getClientRects().length);
      if(event.shiftKey&&event.target===fields[0]){event.preventDefault();fields.at(-1)?.focus();}
      else if(!event.shiftKey&&event.target===fields.at(-1)){event.preventDefault();fields[0]?.focus();}
    });
    wishlistPopoverRoot.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target.closest("[data-close-alert-menu]")) {
        closeWishlistPopover();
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
      }
    });

    wishlistPopoverRoot.addEventListener("change", (e) => {
      if (e.target.name === "alertMode") {
        state.alertDraftMode = e.target.value;
        const form = e.target.closest("form");
        if (form) {
          form.querySelectorAll(".alert-option").forEach((lbl) => {
            const inp = lbl.querySelector("input[name='alertMode']");
            lbl.classList.toggle("is-selected", Boolean(inp && inp.checked));
          });
          const field = form.querySelector("[data-threshold-field]");
          if (field) {
            const active=state.alertDraftMode==="below";
            field.classList.toggle("hidden",!active);
            const input=field.querySelector("input");
            input.disabled=!active;
            input.required=active;
          }
        }
      }
    });

    wishlistPopoverRoot.addEventListener("submit", (e) => {
      if (!e.target.classList.contains("shop-alert-inline-form")) return;
      e.preventDefault();
      if (!requireAuth("Войдите, чтобы добавлять товары в список желаемого.")) return;
      const productId = e.target.dataset.productId;
      const variantLabel = e.target.dataset.variantLabel;
      const product = DATA.products.find((p) => p.id === productId);
      if (!product) return;

      const modeInput = e.target.querySelector("input[name='alertMode']:checked");
      const mode = modeInput ? modeInput.value : "discount";
      const priceInput = e.target.querySelector("#inlineAlertPrice");
      const targetPrice = mode === "below" && priceInput ? Number(priceInput.value) : null;
      if (mode === "below" && (!Number.isInteger(targetPrice) || targetPrice < 1)) {
        return showToast("Укажите корректный порог цены в ₽");
      }

      const previousWishlist=structuredClone(state.wishlist);
      const existing = state.wishlist.find((w) => w.productId === product.id && w.variantLabel === variantLabel);
      if (existing) {
        existing.mode = mode;
        existing.targetPrice = targetPrice;
      } else {
        state.wishlist.unshift({
          id: "wl-" + Date.now(),
          productId: product.id,
          productName: product.name,
          variantLabel,
          mode,
          targetPrice,
          createdAt: "Только что"
        });
      }

      if(!saveChange(()=>state.wishlist=previousWishlist))return;
      closeWishlistPopover();
      renderActiveView();
      club.evaluate();
      showToast("Добавлено в список желаемого");
    });
  }
};
