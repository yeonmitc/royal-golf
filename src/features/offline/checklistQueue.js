import { db, mirrorPendingFiles } from './shared';
import { createGetUnsynced, createCountUnsynced, createMarkFailed, createRemove } from './queueHelpers';

const TABLE = 'offline_checklist';

export const getUnsyncedOfflineChecklist = createGetUnsynced(TABLE);
export const countUnsyncedOfflineChecklist = createCountUnsynced(TABLE);
export const markOfflineChecklistFailed = createMarkFailed(TABLE);
export const removeOfflineChecklist = createRemove(TABLE);

export async function saveOfflineChecklistDaily({ checkDate, payload }) {
  const key = `daily||${checkDate}`;
  const row = {
    key, type: 'daily', check_date: String(checkDate),
    payload: payload || {}, sync_status: 'PENDING', sync_error: null,
    created_at: new Date().toISOString(),
  };
  try {
    await db.table(TABLE).put(row);
    await mirrorPendingFiles();
    return row;
  } catch (e) {
    console.error('[offlineDB] saveOfflineChecklistDaily failed:', e);
    throw e;
  }
}

export async function getOfflineChecklistDaily(checkDate) {
  try { const row = await db.table(TABLE).get(`daily||${checkDate}`); return row?.payload || null; } catch { return null; }
}

export async function getOfflineChecklistDailyMonth(year, month) {
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  try {
    const rows = await db.table(TABLE).where('check_date').startsWith(prefix).toArray();
    return (rows || []).map((r) => r.payload).filter(Boolean);
  } catch (e) {
    console.warn('[offlineDB] getOfflineChecklistDailyMonth failed:', e);
    return [];
  }
}
