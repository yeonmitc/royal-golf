import { createAddSingle, createGetUnsynced, createCountUnsynced, createMarkFailed, createRemove } from './queueHelpers';

const TABLE = 'offline_refunds';

export const addOfflineRefund = createAddSingle(TABLE);
export const getUnsyncedOfflineRefunds = createGetUnsynced(TABLE);
export const countUnsyncedOfflineRefunds = createCountUnsynced(TABLE);
export const markOfflineRefundFailed = createMarkFailed(TABLE);
export const removeOfflineRefund = createRemove(TABLE);
