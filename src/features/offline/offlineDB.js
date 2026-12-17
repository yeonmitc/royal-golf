// src/features/offline/offlineDB.js — barrel re-exports
// All imports from this file are backward-compatible.

export { getMeta, setMeta } from './metaStore';
export { getAllCachedProducts, getOfflineAvailableInventoryMap, buildOfflineInventoryList, getCachedProductByCode, replaceCachedProducts } from './productCache';
export { addOfflineSales, getUnsyncedOfflineSales, countUnsyncedOfflineSales, markOfflineSaleFailed, removeOfflineSale, getAllOfflineSales, getOfflineSaleByLocalId, updateOfflineSaleRow, updateOfflineSalesByGroup } from './salesQueue';
export { replaceTodaySalesCache, getTodaySalesCache, addTodaySaleToCache, removeTodaySalesFromCache } from './todaySalesCache';
export { saveOfflineStockChecks, getOfflineStockChecksByDate, getOfflineStockChecksMap, countUnsyncedStockChecks, getUnsyncedStockChecks, removeStockCheck, removeStockChecks } from './stockCheckQueue';
export { addOfflineAttendance, getUnsyncedOfflineAttendance, countUnsyncedOfflineAttendance, removeOfflineAttendance, markOfflineAttendanceFailed, getOfflineAttendanceInRange } from './attendanceQueue';
export { saveOfflineChecklistDaily, getUnsyncedOfflineChecklist, countUnsyncedOfflineChecklist, removeOfflineChecklist, markOfflineChecklistFailed, getOfflineChecklistDaily, getOfflineChecklistDailyMonth } from './checklistQueue';
export { addOfflineRefund, getUnsyncedOfflineRefunds, countUnsyncedOfflineRefunds, removeOfflineRefund, markOfflineRefundFailed } from './refundQueue';
export { isBrowserOnline, PRODUCTS_SYNC_INTERVAL_MS, shouldSyncProducts } from './networkUtils';
