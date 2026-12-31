"use strict";
(function (root) {
  const mods = (root && root.EnduroAdminModules)
    || (typeof window !== "undefined" && window.EnduroAdminModules)
    || {};

  const required = [
    "uiShared",
    "uiActions",
    "uiModerationView",
    "uiModeration",
    "uiOwnerBar",
    "uiMapPicker",
    "uiFormsRender",
    "uiFormsParse",
    "uiDrawerEditor",
    "uiDrawer",
    "uiNewsQueue",
    "uiStudioLists",
    "uiStudioSections",
    "uiStudioEvents",
    "uiStudio"
  ];
  for (const name of required) {
    if (typeof mods[name] !== "function") {
      throw new Error(`EnduroEditor: missing admin UI module "${name}". Load assets/admin/ui-*.js before assets/editor.js.`);
    }
  }

  // Late-bound cross-module hooks to prevent circular init issues
  const hooks = {
    scheduleDecorate: null,
    decorateCards: null,
    syncOwnerBarRouteState: null,
    rerenderStudio: null,
    open: null
  };

  const shared = mods.uiShared();
  const actions = mods.uiActions({ shared, hooks });
  const moderationView = mods.uiModerationView({ shared, actions });
  const moderation = mods.uiModeration({ shared, actions, hooks });
  const ownerBar = mods.uiOwnerBar({ shared, actions, moderation, hooks });
  const mapPicker = mods.uiMapPicker();
  const formsRender = mods.uiFormsRender({ shared });
  const formsParse = mods.uiFormsParse({ shared, mapPicker });
  const drawerEditor = mods.uiDrawerEditor({ shared, actions, formsRender, formsParse });
  const drawer = mods.uiDrawer({ shared, actions, moderationView, moderation, drawerEditor });
  const newsQueue = mods.uiNewsQueue({ shared });
  const studioLists = mods.uiStudioLists({ shared, formsRender, newsQueue });
  const studioSections = mods.uiStudioSections({ shared, actions });
  const studioEvents = mods.uiStudioEvents({ shared, actions, moderation, formsParse, newsQueue, hooks });
  const studio = mods.uiStudio({
    shared,
    actions,
    moderationView,
    studioLists,
    studioSections,
    studioEvents,
    newsQueue
  });

  hooks.scheduleDecorate = ownerBar.scheduleDecorate;
  hooks.decorateCards = ownerBar.decorateCards;
  hooks.syncOwnerBarRouteState = ownerBar.syncOwnerBarRouteState;
  hooks.rerenderStudio = studio.rerenderStudio;
  hooks.open = drawer.open;

  const api = {
    apply: actions.apply,
    open: drawer.open,
    mountOwner: ownerBar.mountOwner,
    unmountOwner: ownerBar.unmountOwner,
    refreshReports: actions.refreshReports,
    decorateCards: ownerBar.decorateCards,
    renderAdminPage: studio.renderAdminPage,
    countOpenReports: actions.countOpenReports,
    getFormattedReports: actions.getFormattedReports,
    syncBadges: actions.updateOwnerBarCounts,
    parseMapLink: mapPicker.parseMapLink
  };

  if (typeof window !== "undefined") window.EnduroEditor = api;
  if (root) root.EnduroEditor = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
