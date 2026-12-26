"use strict";
(function (root) {
  const ICONS = Object.freeze({
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
    flag: '<path d="M5 21V4"/><path d="M5 5c4.5-3 9.5 3 14 0v9c-4.5 3-9.5-3-14 0"/>',
    eye: '<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.75"/>',
    "eye-off": '<path d="M10.6 5.6A10.6 10.6 0 0 1 12 5.5c6.2 0 10 6.5 10 6.5a18.2 18.2 0 0 1-3.1 3.9"/><path d="M6.6 7.5A17.7 17.7 0 0 0 2 12s3.8 6.5 10 6.5a10.4 10.4 0 0 0 4.6-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M3 3l18 18"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="m19 6-.9 13.1a1.5 1.5 0 0 1-1.5 1.4H7.4a1.5 1.5 0 0 1-1.5-1.4L5 6"/><path d="M10 11v5M14 11v5"/>',
    star: '<path d="m12 2.8 2.85 5.77 6.37.93-4.61 4.5 1.09 6.35L12 17.35l-5.7 3 1.09-6.35-4.61-4.5 6.37-.93Z"/>',
    "star-filled": '<path d="m12 2.8 2.85 5.77 6.37.93-4.61 4.5 1.09 6.35L12 17.35l-5.7 3 1.09-6.35-4.61-4.5 6.37-.93Z" fill="currentColor"/>',
    pin: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    moto: '<circle cx="5" cy="16" r="3.5"/><circle cx="19" cy="16" r="3.5"/><path d="m19 16-3.8-10.5H12M5 16l4.8-6.8h5.7l-4.5 6.8H5m6 0-4.8-6.8H2.5"/>',
    fire: '<path d="M12.5 2.8c.5 3.2-1.8 5.2-1.8 7.4a2.8 2.8 0 0 0 5.1 1.5c1.5 1.4 2.2 3.1 2.2 4.8A6 6 0 0 1 6 16.5c0-3.7 2.8-6.3 4.2-9.1.7-1.4 1.3-3 2.3-4.6Z"/>',
    comment: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9.5L5 20v-4H5.5A1.5 1.5 0 0 1 4 14.5Z"/>',
    bell: '<path d="M15 17H5.5c-.83 0-1.3-.95-.8-1.6L6 13.7V10a6 6 0 1 1 12 0v3.7l1.3 1.7c.5.65.03 1.6-.8 1.6H15Zm0 0v1a3 3 0 1 1-6 0v-1"/>',
    camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.4-2h5.8l1.4 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5Z"/><circle cx="12" cy="13" r="3.2"/>',
    video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3Z"/>',
    target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    trophy: '<path d="M8 21h8M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0Z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/>',
    alert: '<path d="M12 3.5 21 19.5H3Z"/><path d="M12 9.5v4.5"/><circle cx="12" cy="16.8" r=".7" fill="currentColor"/>',
    shield: '<path d="M12 3 5 6v6c0 4.5 3 7.6 7 9 4-1.4 7-4.5 7-9V6Z"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    "chevron-down": '<path d="m6 9 6 6 6-6"/>',
    "chevron-right": '<path d="m9 6 6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
    external: '<path d="M14 5h5v5"/><path d="M10 14 19 5"/><path d="M19 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h4"/>',
    paperclip: '<path d="m20.4 11.4-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.6 1.6 0 0 1-2.3-2.3l7.8-7.8"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
    heart: '<path d="M12 20.5 3.6 12.1A5.2 5.2 0 0 1 11 4.8l1 1 1-1a5.2 5.2 0 0 1 7.4 7.3Z"/>',
    bookmark: '<path d="M6 4h12v17l-6-4-6 4Z"/>'
  });

  function renderIcon(name, opts) {
    const key = Object.hasOwn(ICONS, name) ? name : "alert";
    const size = Number(opts?.size) > 0 ? Number(opts.size) : 15;
    const cls = opts?.className ? `ep-icon ${opts.className}` : "ep-icon";
    const aria = opts?.label
      ? `role="img" aria-label="${String(opts.label).replace(/"/g, "&quot;")}"`
      : 'aria-hidden="true"';
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" ${aria}>${ICONS[key]}</svg>`;
  }

  const api = Object.freeze({
    names: Object.freeze(Object.keys(ICONS)),
    paths: ICONS,
    render: renderIcon,
    icon: renderIcon
  });

  root.EP_ICONS = api;
  if (typeof window !== "undefined") window.EP_ICONS = api;
  root.EnduroModules = root.EnduroModules || {};
  root.EnduroModules.icons = function createIcons() {
    return { epIcon: renderIcon, EP_ICONS: api };
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
