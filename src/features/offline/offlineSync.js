// src/features/offline/offlineSync.js — barrel re-exports
// All imports from this file are backward-compatible.

export { syncProductsToCache, syncProductsIfStale, getProductsSyncStatus, findCachedProduct } from './syncProducts';
export { syncTodaySalesToCache } from './syncTodaySales';
export { refreshAllData } from './refreshAllData';
export { startScheduledRefresh, stopScheduledRefresh } from './scheduledRefresh';

// Backward-compatible aliases
export { startScheduledRefresh as startBackgroundProductSync, stopScheduledRefresh as stopBackgroundProductSync } from './scheduledRefresh';
export { notifySaleCompleted } from './notifySaleCompleted';

export { syncOfflineSalesToServer, countPendingOfflineSales } from './syncSales';
export { syncOfflineAttendanceToServer } from './syncAttendance';
export { syncOfflineChecklistToServer } from './syncChecklist';
export { syncStockChecksToServer } from './syncStockChecks';
export { syncAllOfflineToServer } from './syncManager';
