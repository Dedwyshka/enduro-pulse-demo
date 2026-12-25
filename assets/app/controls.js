"use strict";
globalThis.EnduroModules.controls = function createControls({ esc }) {
  function closeAllCustomSelects(exceptWrap) {
    document.querySelectorAll(".cselect-wrap.is-open").forEach((w) => {
      if (w === exceptWrap) return;
      w.classList.remove("is-open");
      const trig = w.querySelector(".cselect-trigger");
      if (trig) trig.setAttribute("aria-expanded", "false");
    });
  }

  function restoreFilterFocus(id){
    const field=document.getElementById(id);
    (field?.matches(".cselect-native")?field.nextElementSibling:field)?.focus({preventScroll:true});
  }
  document.addEventListener("keydown", event => {
    const wrap = event.target.closest?.(".cselect-wrap");
    if (!wrap || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const trigger = wrap.querySelector(".cselect-trigger");
    if (!wrap.classList.contains("is-open")) trigger?.click();
    const options = [...wrap.querySelectorAll(".cselect-opt:not(:disabled)")];
    if (!options.length) return;
    const current = options.indexOf(event.target);
    let next = current < 0 ? options.findIndex(opt => opt.classList.contains("is-selected"))
      : current + (event.key === "ArrowDown" ? 1 : -1);
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = options.length - 1;
    options[Math.min(options.length - 1, Math.max(0, next))].focus();
  });
  function populateSelectMenu(sel, menu) {
      if (menu.childElementCount) return;
      Array.from(sel.options).forEach((opt) => {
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

  function enhanceCustomSelects(root) {
    if (!root) return;
    root.querySelectorAll("select:not(.cselect-native):not([data-ride-native])").forEach((sel) => {
      if (sel.closest(".cselect-wrap")) return;
      const wrap = document.createElement("div");
      wrap.className = "cselect-wrap";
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
      if (label) trigger.setAttribute("aria-label", label + " · " + currentText);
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
    });
  }

  return { closeAllCustomSelects, restoreFilterFocus, populateSelectMenu, enhanceCustomSelects };
};
