"use strict";
globalThis.EnduroModules.controlsCombobox = function createControlsCombobox({ esc }) {
  const MAX_COMBO_ITEMS = 60;

  function resetMenuPosition(menu) {
    if (!menu?.style) return;
    menu.classList?.remove?.("is-dropup");
    menu.style.position = "";
    menu.style.top = "";
    menu.style.bottom = "";
    menu.style.left = "";
    menu.style.right = "";
    menu.style.minWidth = "";
    menu.style.maxWidth = "";
    menu.style.maxHeight = "";
  }

  function positionFloatingMenu(anchor, menu) {
    if (!anchor || !menu || typeof anchor.getBoundingClientRect !== "function" || typeof window === "undefined") return;
    const rect = anchor.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const margin = 10;
    const gap = 5;
    const maxW = Math.max(160, Math.min(360, vw - margin * 2));

    menu.style.position = "fixed";
    menu.style.minWidth = `${Math.min(Math.round(rect.width), maxW)}px`;
    menu.style.maxWidth = `${maxW}px`;

    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
    menu.classList.toggle("is-dropup", openUp);

    const availH = Math.max(110, Math.min(280, openUp ? spaceAbove : spaceBelow));
    menu.style.maxHeight = `${Math.round(availH)}px`;
    if (openUp) {
      menu.style.top = "auto";
      menu.style.bottom = `${Math.round(vh - rect.top + gap)}px`;
    } else {
      menu.style.bottom = "auto";
      menu.style.top = `${Math.round(rect.bottom + gap)}px`;
    }

    const mRect = typeof menu.getBoundingClientRect === "function" ? menu.getBoundingClientRect() : null;
    const mWidth = Math.min(maxW, Math.max(rect.width, mRect?.width || rect.width));
    let left = rect.left;
    if (left + mWidth > vw - margin) left = vw - mWidth - margin;
    if (left < margin) left = margin;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = "auto";
  }

  function closeAllComboboxes(exceptWrap) {
    if (typeof document === "undefined") return;
    document.querySelectorAll(".ep-combobox-wrap.is-open").forEach((w) => {
      if (w === exceptWrap) return;
      w.classList.remove("is-open");
      const inp = w.querySelector("input[data-ep-combobox]");
      if (inp) inp.setAttribute("aria-expanded", "false");
      resetMenuPosition(w.querySelector(".ep-combobox-menu"));
    });
  }

  function renderComboboxOptions(wrap, input, menu) {
    const listId = input.dataset.epCombobox;
    const datalist = listId ? document.getElementById(listId) : null;
    const rawOpts = datalist
      ? Array.from(datalist.querySelectorAll("option")).map((o) => String(o.value || o.textContent || "").trim()).filter(Boolean)
      : [];
    const query = input.value.trim().toLowerCase();
    const tokens = query ? query.split(/\s+/).filter(Boolean) : [];

    let matches = rawOpts;
    if (tokens.length) {
      const starts = [];
      const contains = [];
      for (const item of rawOpts) {
        const lower = item.toLowerCase();
        if (!tokens.every((t) => lower.includes(t))) continue;
        if (lower.startsWith(query)) starts.push(item);
        else contains.push(item);
      }
      matches = [...starts, ...contains];
    }

    const total = matches.length;
    const shown = matches.slice(0, MAX_COMBO_ITEMS);

    if (!shown.length) {
      menu.innerHTML = `<div class="ep-combobox-hint">${rawOpts.length ? "Ничего не найдено — можно ввести свою модель" : "Список моделей загружается…"}</div>`;
    } else {
      const itemsHtml = shown.map((val) => {
        const selected = query && val.toLowerCase() === query;
        return `<button type="button" class="cselect-opt ep-combobox-opt${selected ? " is-selected" : ""}" role="option" aria-selected="${selected ? "true" : "false"}" data-combo-value="${esc(val)}">
          <span>${esc(val)}</span>
          <svg class="cselect-check" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M2.3 6.2L4.9 8.7L9.7 3.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>`;
      }).join("");
      const moreHtml = total > MAX_COMBO_ITEMS
        ? `<div class="ep-combobox-hint">Показаны ${MAX_COMBO_ITEMS} из ${total} — начни вводить марку или модель</div>`
        : "";
      menu.innerHTML = itemsHtml + moreHtml;
    }
    positionFloatingMenu(wrap, menu);
  }

  function openCombobox(wrap, onBeforeOpen) {
    const input = wrap.querySelector("input[data-ep-combobox]");
    const menu = wrap.querySelector(".ep-combobox-menu");
    if (!input || !menu || input.disabled) return;
    if (typeof onBeforeOpen === "function") onBeforeOpen(wrap);
    closeAllComboboxes(wrap);
    wrap.classList.add("is-open");
    input.setAttribute("aria-expanded", "true");
    renderComboboxOptions(wrap, input, menu);
  }

  function enhanceComboboxes(root, onBeforeOpen) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll("input[list]:not([data-ep-combobox])").forEach((input) => {
      if (input.closest(".ep-combobox-wrap")) return;
      const listId = input.getAttribute("list");
      if (!listId) return;
      input.dataset.epCombobox = listId;
      input.removeAttribute("list");
      input.setAttribute("autocomplete", "off");
      input.setAttribute("role", "combobox");
      input.setAttribute("aria-autocomplete", "list");
      input.setAttribute("aria-expanded", "false");

      const wrap = document.createElement("div");
      wrap.className = "ep-combobox-wrap";
      input.parentNode.insertBefore(wrap, input);
      wrap.appendChild(input);

      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "ep-combobox-toggle";
      toggle.tabIndex = -1;
      toggle.setAttribute("aria-label", "Показать список моделей");
      toggle.innerHTML = `<svg class="cselect-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

      const menu = document.createElement("div");
      menu.className = "cselect-menu ep-combobox-menu";
      menu.setAttribute("role", "listbox");
      const label = input.getAttribute("aria-label");
      if (label) menu.setAttribute("aria-label", label);
      wrap.appendChild(toggle);
      wrap.appendChild(menu);

      let suppressOpen = false;
      input.addEventListener("focus", () => {
        if (suppressOpen) return;
        openCombobox(wrap, onBeforeOpen);
      });
      input.addEventListener("click", () => {
        if (suppressOpen) return;
        if (!wrap.classList.contains("is-open")) openCombobox(wrap, onBeforeOpen);
      });
      input.addEventListener("input", () => {
        if (suppressOpen) return;
        if (!wrap.classList.contains("is-open")) openCombobox(wrap, onBeforeOpen);
        else renderComboboxOptions(wrap, input, menu);
      });
      toggle.addEventListener("mousedown", (e) => e.preventDefault());
      toggle.addEventListener("click", (e) => {
        e.stopPropagation();
        if (wrap.classList.contains("is-open")) closeAllComboboxes();
        else {
          suppressOpen = true;
          input.focus({ preventScroll: true });
          suppressOpen = false;
          openCombobox(wrap, onBeforeOpen);
        }
      });
      menu.addEventListener("mousedown", (e) => e.preventDefault());
      menu.addEventListener("click", (e) => {
        const opt = e.target.closest(".ep-combobox-opt");
        if (!opt) return;
        input.value = opt.dataset.comboValue || "";
        closeAllComboboxes();
        suppressOpen = true;
        try {
          input.focus({ preventScroll: true });
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        } finally {
          suppressOpen = false;
        }
      });
    });
  }

  function handleComboboxKeydown(event, onBeforeOpen) {
    const combo = event.target.closest?.(".ep-combobox-wrap");
    if (!combo) return false;
    const menu = combo.querySelector(".ep-combobox-menu");
    const input = combo.querySelector("input[data-ep-combobox]");
    if (event.key === "Escape" || event.key === "Tab") {
      closeAllComboboxes();
      return true;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!combo.classList.contains("is-open")) openCombobox(combo, onBeforeOpen);
      const opts = [...(menu?.querySelectorAll(".ep-combobox-opt") || [])];
      if (!opts.length) return true;
      const idx = opts.findIndex((o) => o.classList.contains("is-active"));
      const next = idx < 0
        ? (event.key === "ArrowDown" ? 0 : opts.length - 1)
        : (idx + (event.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length;
      opts.forEach((o, i) => o.classList.toggle("is-active", i === next));
      opts[next].scrollIntoView({ block: "nearest" });
      return true;
    }
    if (event.key === "Enter" && combo.classList.contains("is-open")) {
      const active = menu?.querySelector(".ep-combobox-opt.is-active");
      if (active) {
        event.preventDefault();
        active.click();
        input?.focus({ preventScroll: true });
      }
      return true;
    }
    return true;
  }

  return { resetMenuPosition, positionFloatingMenu, closeAllComboboxes, enhanceComboboxes, handleComboboxKeydown };
};
