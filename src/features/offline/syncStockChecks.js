import { sbSelect, sbUpdate } from '../../db/supabaseRest';

export async function syncStockChecksToServer({ onInfo } = {}) {
  const { getUnsyncedStockChecks, removeStockChecks } = await import('./stockCheckQueue');

  const pending = await getUnsyncedStockChecks();
  if (!pending || pending.length === 0) {
    if (onInfo) onInfo('No unsynced stock checks found.');
    return { ok: true, total: 0, success: 0, failed: 0, message: 'No unsynced stock checks found.' };
  }

  if (onInfo) onInfo(`Syncing stock checks... (${pending.length} items)`);

  const { batchUpdateInventoryStatus, upsertErroStock } = await import('../products/productApi');

  let successCount = 0;
  let failCount = 0;
  const succeeded = [];

  const checkedRows = pending.filter((r) => r.check_status === 'checked');
  const errorRows = pending.filter((r) => r.check_status === 'error');

  // Checked items
  if (checkedRows.length > 0) {
    try {
      const changes = {};
      for (const r of checkedRows) changes[r.code] = 'checked';
      await batchUpdateInventoryStatus(changes);

      const now = new Date().toISOString();
      await Promise.all(
        checkedRows.map((r) =>
          sbUpdate('erro_stock', { checked_at: now, updated_at: now }, { filters: [{ column: 'code', op: 'eq', value: r.code }], returning: 'minimal' }).catch(() => {})
        )
      );

      for (const row of checkedRows) {
        const [inventory, unresolved] = await Promise.all([
          sbSelect('inventories', { select: 'check_status', filters: [{ column: 'code', op: 'eq', value: row.code }], limit: 1 }),
          sbSelect('erro_stock', { select: 'id', filters: [{ column: 'code', op: 'eq', value: row.code }, { column: 'checked_at', op: 'is', value: 'null' }], limit: 1 }),
        ]);
        if (inventory?.[0]?.check_status === 'checked' && !unresolved?.length) {
          successCount += 1; succeeded.push(row);
        } else failCount += 1;
      }
    } catch (e) {
      console.error('[offlineSync] stock check sync (checked) failed:', e);
      failCount += checkedRows.length - succeeded.length;
    }
  }

  // Error items
  for (const r of errorRows) {
    try {
      await batchUpdateInventoryStatus({ [r.code]: 'error' });
      await upsertErroStock({ code: r.code, memo: r.memo || '' });
      const [inventory, unresolved] = await Promise.all([
        sbSelect('inventories', { select: 'check_status', filters: [{ column: 'code', op: 'eq', value: r.code }], limit: 1 }),
        sbSelect('erro_stock', { select: 'memo', filters: [{ column: 'code', op: 'eq', value: r.code }, { column: 'checked_at', op: 'is', value: 'null' }], limit: 1 }),
      ]);
      if (inventory?.[0]?.check_status !== 'error' || String(unresolved?.[0]?.memo || '') !== String(r.memo || '')) {
        throw new Error('Stock check could not be verified on the server.');
      }
      successCount += 1; succeeded.push(r);
    } catch (e) {
      console.error('[offlineSync] stock check sync (error) failed:', e);
      failCount += 1;
    }
  }

  if (succeeded.length > 0) await removeStockChecks(succeeded);

  let message = '';
  if (failCount === 0) message = 'Stock checks synced successfully.';
  else if (successCount > 0) message = `${successCount} checks synced, ${failed} failed. Please try again.`;
  else message = `${failCount} checks could not be synced.`;
  if (onInfo) onInfo(message);

  return { ok: failCount === 0, total: pending.length, success: successCount, failed: failCount, message };
}
