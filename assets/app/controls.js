"use strict";
globalThis.EnduroModules.controls = function createControls({
    esc, resetMenuPosition, positionFloatingMenu, closeAllComboboxes, enhanceComboboxes, handleComboboxKeydown
  }) {
  const STATUS_CLASSES = ["is-published", "is-draft", "is-hidden", "is-invalid"];
  const noop = () => {};
  const resetPos = resetMenuPosition || noop;
  const placeMenu = positionFloatingMenu || noop;
  const closeCombos = closeAllComboboxes || noop;
  const upgradeCombos = enhanceComboboxes || noop;

  function closeAllCustomSelects(exceptWrap) {
    if (typeof document === "undefined") return;
    document.querySelectorAll(".cselect-wrap.is-open").forEach((w) => {
      if (w === exceptWrap) return;
      w.classList.remove("is-open");
      const trig = w.querySelector(".cselect-trigger");
      if (trig) trig.setAttribute("aria-expanded", "false");
      resetPos(w.querySelector(".cselect-menu"));
    });
    if (!exceptWrap || !exceptWrap.classList?.contains?.("ep-combobox-wrap")) {
      closeCombos(exceptWrap);
    }
  }

  function restoreFilterFocus(id) {
    const field = document.getElementById(id);
    (field?.matches(".cselect-native") ? field.nextElementSibling : field)?.focus({ preventScroll: true });
  }

  function optionSignature(sel) {
    return Array.from(sel.options || [])
      .map((o, i) => `${i}\x1f${o.value}\x1f${o.textContent}\x1f${o.disabled ? 1 : 0}\x1f${o.selected ? 1 : 0}`)
      .join("\x1e");
  }

  function buildSelectMenu(sel, menu) {
    const sig = optionSignature(sel);
    if (menu.dataset.optSig === sig && menu.childElementCount) return;
    menu.innerHTML = "";
    menu.dataset.optSig = sig;
    Array.from(sel.options || []).forEach((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cselect-opt${opt.selected ? " is-selected" : ""}`;
      btn.dataset.cselectValue = opt.value;
      btn.disabled = opt.disabled;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", opt.selected ? "true" : "false");
      btn.innerHTML = `
        <span>${esc(opt.textContent)}</span>
        <svg class="cselect-check" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2.3 6.2L4.9 8.7L9.7 3.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      `;
      menu.appendChild(btn);
    });
  }

  function populateSelectMenu(sel, menu) {
    if (!sel || !menu) return;
    const wrap = menu.closest?.(".cselect-wrap");
    if (sel.disabled) {
      if (wrap) {
        wrap.classList.remove("is-open");
        wrap.querySelector(".cselect-trigger")?.setAttribute("aria-expanded", "false");
      }
      return;
    }
    buildSelectMenu(sel, menu);
    const trigger = wrap?.querySelector(".cselect-trigger");
    if (trigger) {
      const place = () => {
        if (wrap?.classList.contains("is-open")) placeMenu(trigger, menu);
      };
      if (typeof queueMicrotask === "function") queueMicrotask(place);
      else place();
    }
  }

  function syncSelect(sel) {
    const wrap = sel?.closest?.(".cselect-wrap");
    if (!wrap) return;
    const trigger = wrap.querySelector(".cselect-trigger");
    const valSpan = wrap.querySelector(".cselect-value");
    const menu = wrap.querySelector(".cselect-menu");
    const currentOpt = sel.options?.[sel.selectedIndex] || sel.options?.[0];
    const currentText = currentOpt ? currentOpt.textContent : "";

    if (valSpan) valSpan.textContent = currentText;
    const disabled = Boolean(sel.disabled);
    wrap.classList.toggle("is-disabled", disabled);
    if (trigger) {
      trigger.disabled = disabled;
      const baseLabel = trigger.dataset.cselectBaseLabel;
      if (baseLabel) trigger.setAttribute("aria-label", baseLabel + " · " + currentText);
    }
    for (const cls of STATUS_CLASSES) {
      wrap.classList.toggle(cls, sel.classList.contains(cls));
    }
    if (disabled && wrap.classList.contains("is-open")) {
      wrap.classList.remove("is-open");
      trigger?.setAttribute("aria-expanded", "false");
      resetPos(menu);
    }
    if (menu) {
      const sig = optionSignature(sel);
      if (menu.dataset.optSig !== sig) {
        menu.innerHTML = "";
        delete menu.dataset.optSig;
        if (wrap.classList.contains("is-open")) buildSelectMenu(sel, menu);
      }
    }
  }

  function enhanceCustomSelects(root) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll("select:not(.cselect-native):not([data-ride-native])").forEach((sel) => {
      if (sel.closest(".cselect-wrap")) return;
      if (typeof document !== "undefined" && document.activeElement === sel) {
        if (!sel.dataset.cselectDeferBlur) {
          sel.dataset.cselectDeferBlur = "1";
          sel.addEventListener("blur", () => {
            delete sel.dataset.cselectDeferBlur;
            if (sel.isConnected) enhanceCustomSelects(sel.parentElement || document);
          }, { once: true });
        }
        return;
      }
      const wrap = document.createElement("div");
      const mods = ["cselect-wrap"];
      if (sel.classList.contains("ep-adm-status-select")) mods.push("cselect-status");
      else if (sel.classList.contains("ep-adm-select")) mods.push("cselect-compact");
      if (sel.closest(".ride-home-fields")) mods.push("cselect-ride-home");
      else if (sel.closest(".ep-ride")) mods.push("cselect-ride");
      wrap.className = mods.join(" ");

      sel.parentNode.insertBefore(wrap, sel);
      wrap.appendChild(sel);
      sel.classList.add("cselect-native");
      sel.tabIndex = -1;
      sel.setAttribute("aria-hidden", "true");

      const currentOpt = sel.options[sel.selectedIndex] || sel.options[0];
      const currentText = currentOpt ? currentOpt.textContent : "";

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "cselect-trigger";
      const label = sel.getAttribute("aria-label") || sel.labels?.[0]?.firstChild?.textContent?.trim();
      if (label) {
        trigger.dataset.cselectBaseLabel = label;
        trigger.setAttribute("aria-label", label + " · " + currentText);
      }
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-expanded", "false");
      trigger.innerHTML = `
        <span class="cselect-value">${esc(currentText)}</span>
        <svg class="cselect-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      `;

      const menu = document.createElement("div");
      menu.className = "cselect-menu";
      menu.setAttribute("role", "listbox");
      if (label) menu.setAttribute("aria-label", label);
      wrap.appendChild(trigger);
      wrap.appendChild(menu);
      syncSelect(sel);
    });
    upgradeCombos(root, closeAllCustomSelects);
  }

  function repositionOpenMenus() {
    if (typeof document === "undefined") return;
    document.querySelectorAll(".cselect-wrap.is-open, .ep-combobox-wrap.is-open").forEach((wrap) => {
      const anchor = wrap.classList.contains("ep-combobox-wrap") ? wrap : wrap.querySelector(".cselect-trigger");
      const menu = wrap.querySelector(".cselect-menu");
      if (!anchor || !menu) return;
      const r = anchor.getBoundingClientRect();
      if (r.bottom < 0 || r.top > (window.innerHeight || 800)) closeAllCustomSelects();
      else placeMenu(anchor, menu);
    });
  }

  if (typeof document !== "undefined") {
    document.addEventListener("keydown", (event) => {
      if (handleComboboxKeydown?.(event, closeAllCustomSelects)) return;
      const wrap = event.target.closest?.(".cselect-wrap");
      if (!wrap || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const trigger = wrap.querySelector(".cselect-trigger");
      if (trigger?.disabled) return;
      if (!wrap.classList.contains("is-open")) trigger?.click();
      const options = [...wrap.querySelectorAll(".cselect-opt:not(:disabled)")];
      if (!options.length) return;
      const current = options.indexOf(event.target);
      let next = current < 0 ? options.findIndex((opt) => opt.classList.contains("is-selected"))
        : current + (event.key === "ArrowDown" ? 1 : -1);
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = options.length - 1;
      options[Math.min(options.length - 1, Math.max(0, next))].focus();
    });

    document.addEventListener("change", (event) => {
      if (event.target?.matches?.("select.cselect-native")) syncSelect(event.target);
    });

    document.addEventListener("click", (event) => {
      if (!event.target.closest?.(".ep-combobox-wrap")) closeCombos();
    });

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("scroll", (event) => {
        if (event.target instanceof Element && event.target.closest(".cselect-menu")) return;
        repositionOpenMenus();
      }, true);
      window.addEventListener("resize", repositionOpenMenus);
    }

    if (typeof MutationObserver === "function" && document.body) {
      let pendingRoots = new Set();
      let pendingSync = new Set();
      let scheduled = false;
      const flush = () => {
        scheduled = false;
        const roots = [...pendingRoots];
        const selects = [...pendingSync];
        pendingRoots.clear();
        pendingSync.clear();
        for (const node of roots) {
          if (!node.isConnected) continue;
          if (node.matches?.("select, input[list]")) enhanceCustomSelects(node.parentElement || document.body);
          else enhanceCustomSelects(node);
        }
        for (const sel of selects) {
          if (sel.isConnected) syncSelect(sel);
        }
      };
      const schedule = () => {
        if (scheduled) return;
        scheduled = true;
        if (typeof queueMicrotask === "function") queueMicrotask(flush);
        else setTimeout(flush, 0);
      };
      const observer = new MutationObserver((records) => {
        for (const rec of records) {
          if (rec.type === "attributes" && rec.target?.matches?.("select.cselect-native")) {
            pendingSync.add(rec.target);
            schedule();
          } else if (rec.type === "childList") {
            if (rec.target?.matches?.("select.cselect-native")) {
              pendingSync.add(rec.target);
              schedule();
            } else if (rec.addedNodes.length) {
              for (const n of rec.addedNodes) {
                if (n.nodeType !== 1) continue;
                if (n.classList?.contains("cselect-wrap") || n.classList?.contains("ep-combobox-wrap")) continue;
                if (n.matches?.("select, input[list]") || n.querySelector?.("select:not(.cselect-native):not([data-ride-native]), input[list]:not([data-ep-combobox])")) {
                  pendingRoots.add(n);
                  schedule();
                }
              }
            }
          }
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "class"] });
      enhanceCustomSelects(document.body);
    }
  }

  const publicApi = {
    enhanceSelects: enhanceCustomSelects,
    enhanceComboboxes: (root) => upgradeCombos(root, closeAllCustomSelects),
    syncSelect,
    closeAll: closeAllCustomSelects,
    positionFloatingMenu: placeMenu
  };
  if (typeof window !== "undefined") window.EP_CONTROLS = publicApi;
  if (typeof globalThis !== "undefined") globalThis.EP_CONTROLS = publicApi;

  return { closeAllCustomSelects, restoreFilterFocus, populateSelectMenu, enhanceCustomSelects, syncSelect };
};
