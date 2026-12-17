import { db, mirrorPendingFiles } from './shared';
import { createGetUnsynced, createCountUnsynced, createMarkFailed, createRemove } from './queueHelpers';

const TABLE = 'offline_sales';

export const markOfflineSaleFailed = createMarkFailed(TABLE);
export const removeOfflineSale = createRemove(TABLE);

/** Insert a batch of offline sale rows. */
export async function addOfflineSales(rows) {
  const arr = Array.isArray(rows) ? rows : [rows];
  if (arr.length === 0) return [];
  const now = new Date().toISOString();
  const toInsert = arr.map((r) => ({
    ...r,
    sync_status: r.sync_status || 'PENDING',
    sync_error: r.sync_error || null,
    created_at: r.created_at || now,
  }));
  try {
    await db.table(TABLE).bulkAdd(toInsert);
    await mirrorPendingFiles();
    return toInsert;
  } catch (e) {
    console.error('[offlineDB] addOfflineSales failed:', e);
    throw e;
  }
}

export const getUnsyncedOfflineSales = createGetUnsynced(TABLE);
export const countUnsyncedOfflineSales = createCountUnsynced(TABLE);

export async function getAllOfflineSales() {
  try { return await db.table(TABLE).toArray(); } catch { return []; }
}

// ---- Method A: edit helpers ----

export async function getOfflineSaleByLocalId(localId) {
  try { return await db.table(TABLE).get(String(localId || '')); } catch { return null; }
}

export async function updateOfflineSaleRow(localId, patch) {
  try {
    await db.table(TABLE).update(String(localId || ''), patch);
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] updateOfflineSaleRow failed:', e);
  }
}

export async function updateOfflineSalesByGroup(groupId, patch) {
  try {
    const rows = await db.table(TABLE).where('offline_group_id').equals(String(groupId || '')).toArray();
    for (const r of rows) {
      await db.table(TABLE).update(String(r.local_id || ''), patch);
    }
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] updateOfflineSalesByGroup failed:', e);
  }
}
