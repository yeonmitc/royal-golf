import { db } from './shared';
import { isBrowserOnline } from './networkUtils';
import { sbSelect } from '../../db/supabaseRest';

const QUEUE_KEY = 'pending_sale_edits';
const COMPLETED_KEY = 'completed_sale_edit_tokens';
let syncEditsInFlight = null;

export async function getPendingSaleEdits() {
  const row = await db.table('app_meta').get(QUEUE_KEY);
  return Array.isArray(row?.value) ? row.value : [];
}

export async function queueSaleEdit(kind, payload) {
  const target = kind === 'guide' && payload.scope !== 'item'
    ? payload.saleGroupId : (payload.saleId || payload.saleGroupId);
  const key = `${kind}:${target}`;
  const token = crypto.randomUUID();
  let previousToken;
  await db.transaction('rw', db.table('app_meta'), async () => {
    const pending = await getPendingSaleEdits();
    previousToken = pending.find((change) => change.key === key)?.token;
    await db.table('app_meta').put({
      key: QUEUE_KEY,
      value: [...pending.filter((change) => change.key !== key), { key, token, kind, payload }],
    });
  });
  try {
    const { mirrorSaleEditChange } = await import('./fileDatabase');
    await mirrorSaleEditChange({ key, token, kind, payload }, previousToken);
  } catch (error) {
    console.warn('[guideQueue] Sale edit could not be mirrored to the folder:', error);
  }
  window.dispatchEvent(new Event('offline-sale-edit-queue-updated'));
  return { ok: true, _offlineQueued: true };
}

export function syncPendingSaleEdits() {
  if (syncEditsInFlight) return syncEditsInFlight;
  syncEditsInFlight = runPendingSaleEdits().finally(() => { syncEditsInFlight = null; });
  return syncEditsInFlight;
}

async function runPendingSaleEdits() {
  if (!isBrowserOnline()) return { skipped: true, failed: 0 };
  const pending = await getPendingSaleEdits();
  let success = 0;
  const errors = [];
  for (const change of pending) {
    try {
      let payload = change.payload;
      if (payload.saleId && Number.isNaN(Number(payload.saleId))) {
        const rows = await sbSelect('sales', {
          select: 'id,sale_group_id',
          filters: [{ column: 'offline_sale_id', op: 'eq', value: payload.saleId }],
          limit: 1,
        });
        if (!rows?.[0]) throw new Error('SALE_NOT_SYNCED');
        payload = { ...payload, saleId: rows[0].id, saleGroupId: rows[0].sale_group_id };
      }
      if (payload.saleId) {
        const rows = await sbSelect('sales', {
          select: 'id,sale_group_id',
          filters: [{ column: 'id', op: 'eq', value: payload.saleId }],
          limit: 1,
        });
        if (!rows?.[0]) throw new Error('SALE_NOT_FOUND');
        if (payload.saleGroupId) payload = { ...payload, saleGroupId: rows[0].sale_group_id };
      }
      const salesApi = await import('../sales/salesApiSupabase');
      const handler = {
        guide: salesApi.setSaleGroupGuide,
        gift: salesApi.setSaleFreeGift,
        time: salesApi.setSaleTime,
        color: salesApi.updateSaleItemColor,
        price: salesApi.updateSalePrice,
      }[change.kind];
      if (!handler) throw new Error('UNKNOWN_SALE_EDIT');
      await handler(payload);
      await db.transaction('rw', db.table('app_meta'), async () => {
        const current = await getPendingSaleEdits();
        const completed = (await db.table('app_meta').get(COMPLETED_KEY))?.value || [];
        await db.table('app_meta').put({
          key: COMPLETED_KEY,
          value: completed.includes(change.token) ? completed : [...completed, change.token],
        });
        await db.table('app_meta').put({
          key: QUEUE_KEY,
          value: current.filter((item) => item.key !== change.key || item.token !== change.token),
        });
      });
      try {
        const { removeMirroredSaleEdit } = await import('./fileDatabase');
        await removeMirroredSaleEdit(change.key, change.token);
      } catch (error) {
        console.warn('[guideQueue] Completed edit remains in folder until the next write:', error);
      }
      success += 1;
    } catch (error) {
      errors.push({ key: change.key, error: String(error?.message || error) });
    }
  }
  window.dispatchEvent(new Event('offline-sale-edit-queue-updated'));
  return { success, failed: errors.length, errors };
}
