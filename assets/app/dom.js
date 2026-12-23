"use strict";
globalThis.EnduroModules.dom = function createDom() {
  // DOM refs
  const viewRoot = document.getElementById("viewRoot");
  const globalSearchInput = document.getElementById("globalSearch");
  const globalSearchDropdown = document.getElementById("globalSearchDropdown");
  const notifToggle = document.getElementById("notifToggle");
  const notifBadge = document.getElementById("notifBadge");
  const notifDropdown = document.getElementById("notifDropdown");
  const notifList = document.getElementById("notifList");
  const markAllReadBtn = document.getElementById("markAllRead");
  const clearAllNotifsBtn = document.getElementById("clearAllNotifs");
  const themeToggleBtn = document.getElementById("themeToggle");
  const themeIconSun = document.getElementById("themeIconSun");
  const themeIconMoon = document.getElementById("themeIconMoon");
  const authOpenBtn = document.getElementById("authOpenBtn");
  const profileBtn = document.getElementById("profileBtn");
  const topbarAvatar = document.getElementById("topbarAvatar");
  const topbarNick = document.getElementById("topbarNick");
  const profileDropdown = document.getElementById("profileDropdown");
  const modalOverlay = document.getElementById("modalOverlay");
  const modalShell = modalOverlay ? modalOverlay.querySelector(".modal-shell") : null;
  const modalBody = document.getElementById("modalBody");
  const modalCloseBtn = document.getElementById("modalClose");
  const wishlistPopoverRoot = document.getElementById("wishlistPopoverRoot");
  const lightboxOverlay = document.getElementById("lightboxOverlay");
  const lightboxImg = document.getElementById("lightboxImg");
  const lightboxCaption = document.getElementById("lightboxCaption");
  const lightboxCloseBtn = document.getElementById("lightboxClose");
  const bikeTooltip = document.getElementById("bikeTooltip");
  const toastEl = document.getElementById("toast");
  const bulkUndo = document.getElementById("bulkUndo");
  const bulkUndoStatus = document.getElementById("bulkUndoStatus");
  const bulkUndoButton = document.getElementById("bulkUndoButton");

  return {
    viewRoot, globalSearchInput, globalSearchDropdown, notifToggle, notifBadge, notifDropdown,
    notifList, markAllReadBtn, clearAllNotifsBtn, themeToggleBtn, themeIconSun, themeIconMoon,
    authOpenBtn, profileBtn, topbarAvatar, topbarNick, profileDropdown, modalOverlay, modalShell,
    modalBody, modalCloseBtn, wishlistPopoverRoot, lightboxOverlay, lightboxImg, lightboxCaption,
    lightboxCloseBtn, bikeTooltip, toastEl, bulkUndo, bulkUndoStatus, bulkUndoButton
  };
};
