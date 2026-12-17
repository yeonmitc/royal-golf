import { db, mirrorPendingFiles } from './shared';

// ── CRUD factories for any sync-queue table ──

export function createAddSingle(tableName) {
  return async (record) => {
    const now = new Date().toISOString();
    const row = {
      ...record,
      local_id: String(record?.local_id || crypto.randomUUID()),
      sync_status: record?.sync_status || 'PENDING',
      sync_error: record?.sync_error || null,
      created_at: record?.created_at || now,
    };
    try {
      await db.table(tableName).put(row);
      await mirrorPendingFiles();
      return row;
    } catch (e) {
      console.error(`[offlineDB] add ${tableName} failed:`, e);
      throw e;
    }
  };
}

export function createGetUnsynced(tableName) {
  return async () => {
    try {
      return await db.table(tableName).where('sync_status').anyOf(['PENDING', 'FAILED']).sortBy('created_at');
    } catch (e) {
      console.warn(`[offlineDB] getUnsynced ${tableName} failed:`, e);
      return [];
    }
  };
}

export function createCountUnsynced(tableName) {
  return async () => {
    try { return await db.table(tableName).where('sync_status').anyOf(['PENDING', 'FAILED']).count(); } catch { return 0; }
  };
}

const strKey = (id) => String(id || '');
export function createMarkFailed(tableName, keyFn = strKey) {
  return async (id, errorMessage) => {
    try {
      await db.table(tableName).update(keyFn(id), {
        sync_status: 'FAILED',
        sync_error: String(errorMessage || 'Unknown error').slice(0, 500),
      });
      await mirrorPendingFiles();
    } catch (e) {
      console.warn(`[offlineDB] markFailed ${tableName} failed:`, e);
    }
  };
}

export function createRemove(tableName, keyFn = strKey) {
  return async (id) => {
    try {
      await db.table(tableName).delete(keyFn(id));
      await mirrorPendingFiles();
    } catch (e) {
      console.warn(`[offlineDB] remove ${tableName} failed:`, e);
    }
  };
}

// ── Sync-loop factory for simple sequential sync ──

export function createSyncLoop({ queueName, getPending, removeItem, markFailed, processItem, verifyItem }) {
  return async ({ onInfo } = {}) => {
    const pending = await getPending();
    if (!pending || pending.length === 0) return { ok: true, total: 0, success: 0, failed: 0 };
    if (onInfo) onInfo(`Syncing ${queueName}... (${pending.length} items)`);

    let success = 0, failed = 0;
    for (const item of pending) {
      try {
        await processItem(item);
        if (verifyItem) await verifyItem(item);
        await removeItem(item);
        success++;
      } catch (e) {
        const msg = String(e?.message || 'Unknown error');
        console.error(`[offlineSync] ${queueName} sync failed:`, e);
        await markFailed(item, msg);
        failed++;
      }
    }
    return { ok: failed === 0, total: pending.length, success, failed };
  };
}
