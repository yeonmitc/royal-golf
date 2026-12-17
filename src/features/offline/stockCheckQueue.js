import { db, mirrorPendingFiles } from './shared';
import { createGetUnsynced, createCountUnsynced } from './queueHelpers';

const TABLE = 'stock_checks';

export const getUnsyncedStockChecks = createGetUnsynced(TABLE);
export const countUnsyncedStockChecks = createCountUnsynced(TABLE);

export async function saveOfflineStockChecks(checkDate, changes, memos = {}) {
  if (!changes || Object.keys(changes).length === 0) return 0;
  const now = new Date().toISOString();
  const rows = Object.entries(changes)
    .filter(([, status]) => status === 'checked' || status === 'error')
    .map(([code, status]) => ({
      check_date: checkDate, code: String(code).trim(),
      check_status: status, has_error: status === 'error',
      memo: status === 'error' ? String(memos[code] || '').trim() : '',
      checked_at: now, sync_status: 'PENDING',
    }));
  if (rows.length === 0) return 0;
  try {
    await db.table(TABLE).bulkPut(rows);
    await mirrorPendingFiles();
    return rows.length;
  } catch (e) {
    console.error('[offlineDB] saveOfflineStockChecks failed:', e);
    throw e;
  }
}

export async function getOfflineStockChecksByDate(checkDate) {
  try { return await db.table(TABLE).where('check_date').equals(checkDate).toArray(); } catch { return []; }
}

export async function getOfflineStockChecksMap(checkDate) {
  const rows = await getOfflineStockChecksByDate(checkDate);
  const map = {};
  for (const r of rows) { map[r.code] = r; }
  return map;
}

export async function removeStockCheck(checkDate, code) {
  try { await db.table(TABLE).delete([checkDate, code]); await mirrorPendingFiles(); } catch (e) {
    console.warn('[offlineDB] removeStockCheck failed:', e);
  }
}

export async function removeStockChecks(records) {
  if (!records || records.length === 0) return;
  try {
    const keys = records.map((r) => [r.check_date, r.code]);
    await db.table(TABLE).bulkDelete(keys);
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] removeStockChecks failed:', e);
  }
}
