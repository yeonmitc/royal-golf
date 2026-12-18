import { syncOfflineSalesToServer } from './syncSales';
import { syncOfflineRefundsToServer } from './syncRefunds';

let syncAllInFlight = null;

export function syncAllOfflineToServer({ onInfo } = {}) {
  if (syncAllInFlight) return syncAllInFlight;
  syncAllInFlight = syncAllQueues({ onInfo }).finally(() => { syncAllInFlight = null; });
  return syncAllInFlight;
}

async function syncAllQueues({ onInfo } = {}) {
  const results = {};
  try { results.sales = await syncOfflineSalesToServer({ onInfo }); } catch (e) { results.sales = { error: String(e?.message || e) }; }
  try {
    const { syncStockChecksToServer } = await import('./syncStockChecks');
    results.stockChecks = await syncStockChecksToServer({ onInfo });
  } catch (e) { results.stockChecks = { error: String(e?.message || e) }; }
  try {
    const { syncOfflineAttendanceToServer } = await import('./syncAttendance');
    results.attendance = await syncOfflineAttendanceToServer({ onInfo });
  } catch (e) { results.attendance = { error: String(e?.message || e) }; }
  try {
    const { syncOfflineChecklistToServer } = await import('./syncChecklist');
    results.checklist = await syncOfflineChecklistToServer({ onInfo });
  } catch (e) { results.checklist = { error: String(e?.message || e) }; }
  try { results.refunds = await syncOfflineRefundsToServer({ onInfo }); } catch (e) { results.refunds = { error: String(e?.message || e) }; }
  try {
    const { syncPendingSaleEdits } = await import('./guideQueue');
    results.saleEdits = await syncPendingSaleEdits();
  } catch (e) { results.saleEdits = { error: String(e?.message || e) }; }
  return results;
}
