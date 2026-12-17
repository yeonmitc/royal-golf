import { createAddSingle, createGetUnsynced, createCountUnsynced, createMarkFailed } from './queueHelpers';
import { db, mirrorPendingFiles } from './shared';

const TABLE = 'offline_refunds';

export const addOfflineRefund = createAddSingle(TABLE);
export const getUnsyncedOfflineRefunds = createGetUnsynced(TABLE);
export const countUnsyncedOfflineRefunds = createCountUnsynced(TABLE);
export const markOfflineRefundFailed = createMarkFailed(TABLE);
export async function removeOfflineRefund(localId) {
  await db.table(TABLE).delete(String(localId || ''));
  await mirrorPendingFiles();
}
