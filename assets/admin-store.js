"use strict";
// Thin entrypoint composing EnduroAdminStore from modular assets/admin/store-*.js factories.
(function (root) {
  const mods = root.EnduroAdminModules || (typeof window !== "undefined" && window.EnduroAdminModules) || {};
  const required = ["storeConstants", "storePersistence", "storeResolver", "storeReports", "storeSync", "storeCrud"];
  for (const name of required) {
    if (typeof mods[name] !== "function") {
      throw new Error(`EnduroAdminStore: missing module EnduroAdminModules.${name}`);
    }
  }

  const constants = mods.storeConstants();
  const persistence = mods.storePersistence({ constants });
  const resolver = mods.storeResolver({ constants, persistence });
  const reports = mods.storeReports({ constants, persistence, resolver });
  const sync = mods.storeSync({ constants, persistence, resolver });
  const crud = mods.storeCrud({ constants, persistence, resolver, sync });

  const storeApi = {
    STORAGE_KEY: constants.STORAGE_KEY,
    KIND_META: constants.KIND_META,
    NEWS_CATEGORIES: constants.NEWS_CATEGORIES,
    EVENT_LEVELS: constants.EVENT_LEVELS,
    EVENT_TYPES: constants.EVENT_TYPES,
    RENTAL_CLASSES: constants.RENTAL_CLASSES,
    SHOP_CATEGORIES: constants.SHOP_CATEGORIES,
    SHOP_SUBCATEGORIES: constants.SHOP_SUBCATEGORIES,
    SHOP_CATEGORY_SUBCATEGORIES: constants.SHOP_CATEGORY_SUBCATEGORIES,
    ENTITY_STATUSES: constants.ENTITY_STATUSES,
    REPORT_STATUSES: constants.REPORT_STATUSES,
    REASON_META: constants.REASON_META,
    DECISION_LABELS: constants.DECISION_LABELS,
    FIELD_LABELS: constants.FIELD_LABELS,
    loadStore: persistence.loadStore,
    saveStore: persistence.saveStore,
    mutateStore: persistence.mutateStore,
    resetStore: persistence.resetStore,
    hasStorageWriteError: persistence.hasStorageWriteError,
    isValidHttpsUrl: constants.isValidHttpsUrl,
    isValidImageUrl: constants.isValidImageUrl,
    isBlockedImageUrl: constants.isBlockedImageUrl,
    getSafeImageUrl: constants.getSafeImageUrl,
    getReviewId: constants.getReviewId,
    formatTime: constants.formatTime,
    parseBodyText: constants.parseBodyText,
    classifyReason: constants.classifyReason,
    getDecisionLabel: constants.getDecisionLabel,
    getStatusMeta: constants.getStatusMeta,
    getFieldLabel: constants.getFieldLabel,
    formatFieldValue: constants.formatFieldValue,
    getAllItems: resolver.getAllItems,
    getQueueItems: resolver.getQueueItems,
    getItemTitle: resolver.getItemTitle,
    getItemSubtitle: resolver.getItemSubtitle,
    getItemHash: resolver.getItemHash,
    resolveEntity: resolver.resolveEntity,
    formatReport: reports.formatReport,
    formatDecision: reports.formatDecision,
    addReport: reports.addReport,
    getOpenReportsCount: reports.getOpenReportsCount,
    getMergedReports: reports.getMergedReports,
    getMergedDecisions: reports.getMergedDecisions,
    updateReportState: reports.updateReportState,
    undoDeleteEntry: reports.undoDeleteEntry,
    deleteReport: reports.deleteReport,
    recordChange: crud.recordChange,
    saveEntity: crud.saveEntity,
    duplicateEntity: crud.duplicateEntity,
    setEntityStatus: crud.setEntityStatus,
    deleteEntity: crud.deleteEntity,
    restoreDeletedEntity: crud.restoreDeletedEntity,
    publishFromQueue: crud.publishFromQueue,
    undoChange: crud.undoChange,
    getAllCommentsAndReviews: sync.getAllCommentsAndReviews,
    updateCommentItem: sync.updateCommentItem,
    saveSettings: sync.saveSettings,
    exportJson: persistence.exportJson,
    importJson: sync.importJson,
    setServerCorrections: sync.setServerCorrections,
    getServerCorrections: sync.getServerCorrections,
    pruneExternalEntries: persistence.pruneExternalEntries,
    applyToData: sync.applyToData
  };

  root.EnduroAdminStore = storeApi;
  if (typeof window !== "undefined" && window !== root) {
    window.EnduroAdminStore = storeApi;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
