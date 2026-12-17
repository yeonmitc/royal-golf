import { sbInsert, sbRpc, sbSelect } from '../../db/supabaseRest';
import { MR_MOON_DISCOUNT_GUIDE_ID, PETER_DISCOUNT_GUIDE_ID } from '../guides/guideSelectOptions';
import {
  getUnsyncedOfflineSales,
  markOfflineSaleFailed,
  removeOfflineSale,
  countUnsyncedOfflineSales,
} from './salesQueue';
import { syncTodaySalesToCache } from './syncTodaySales';

export async function syncOfflineSalesToServer({ onInfo } = {}) {
  const pending = await getUnsyncedOfflineSales();
  if (!pending || pending.length === 0) {
    if (onInfo) onInfo('No unsynced sales found.');
    return { ok: true, total: 0, success: 0, failed: 0, skippedDuplicate: 0, message: 'No unsynced sales found.' };
  }

  if (onInfo) {
    onInfo(`Syncing sales records... (${pending.length} items)`);
    onInfo('Do not close this page while syncing.');
  }

  // Group by offline_group_id
  const byGroup = new Map();
  for (const row of pending) {
    const gid = String(row.offline_group_id || '');
    if (!byGroup.has(gid)) {
      byGroup.set(gid, { rows: [], guide_id: null, local_guide_name: '', guide_rate: 0, guide_commission: 0, sold_at: null, subtotal: 0, total: 0 });
    }
    const g = byGroup.get(gid);
    g.rows.push(row);
    if (!g.sold_at) g.sold_at = row.sold_at;
    if (g.guide_id === null) g.guide_id = row.guide_id || null;
    if (!g.local_guide_name && row.local_guide_name_snapshot) g.local_guide_name = String(row.local_guide_name_snapshot || '').trim();
    if (!g.guide_rate) g.guide_rate = Number(row.guide_rate_snapshot ?? 0) || 0;
    const lineTotal = Number(row.price ?? 0) * Number(row.qty ?? 0);
    g.subtotal += lineTotal;
    g.total += lineTotal;
  }

  for (const [, g] of byGroup.entries()) {
    const isCashDiscount = [MR_MOON_DISCOUNT_GUIDE_ID, PETER_DISCOUNT_GUIDE_ID].includes(String(g.guide_id));
    if (isCashDiscount) { g.guide_rate = 0; g.guide_commission = 0; continue; }
    const lineCommSum = g.rows.reduce((acc, r) => acc + (Number(r.guide_commission_snapshot ?? 0) || 0), 0);
    g.guide_commission = lineCommSum > 0 ? lineCommSum : Math.round(g.subtotal * (g.guide_rate || 0));
  }

  let successCount = 0;
  let failCount = 0;
  let duplicateCount = 0;
  const errors = [];

  for (const [groupId, g] of byGroup.entries()) {
    let groupFailCount = 0;
    const groupErrors = [];

    // Insert or skip sale_groups
    let groupDbId = null;
    try {
      if (groupId) {
        const found = await sbSelect('sale_groups', {
          select: 'id,offline_group_id',
          filters: [{ column: 'offline_group_id', op: 'eq', value: groupId }],
          limit: 1,
        });
        if (found && found.length && found[0].id) groupDbId = found[0].id;
      }
      if (!groupDbId) {
        const insertRow = {
          id: groupId || crypto.randomUUID(),
          offline_group_id: groupId || null,
          guide_id: g.guide_id || null,
          local_guide_name: g.local_guide_name || null,
          sold_at: g.sold_at || new Date().toISOString(),
          subtotal: g.subtotal, total: g.total,
          guide_rate: g.guide_rate, guide_commission: g.guide_commission,
        };
        const result = await sbInsert('sale_groups', [insertRow], { returning: 'representation' });
        groupDbId = result?.[0]?.id ?? insertRow.id;
      }
    } catch (e) {
      const msg = String(e?.message || '').toLowerCase();
      if (msg.includes('duplicate') && msg.includes('offline_group')) {
        try {
          const found = await sbSelect('sale_groups', { select: 'id', filters: [{ column: 'offline_group_id', op: 'eq', value: groupId }], limit: 1 });
          groupDbId = found?.[0]?.id ?? null;
        } catch { groupDbId = null; }
      }
      if (!groupDbId) {
        const errMsg = `Group insert failed: ${e?.message || e}`;
        console.error('[offlineSync] sale_groups INSERT failed:', { groupId, error: e?.message || String(e), guideId: g.guide_id, guideName: g.local_guide_name, rowCount: g.rows.length });
        for (const r of g.rows) {
          await markOfflineSaleFailed(r.local_id, errMsg);
          failCount += 1; groupFailCount += 1;
          errors.push({ local_id: r.local_id, error: errMsg });
          groupErrors.push({ local_id: r.local_id, code: r.code, error: errMsg });
        }
        continue;
      }
    }

    // Insert each line into sales table
    for (const r of g.rows) {
      try {
        const saleRow = {
          offline_sale_id: r.local_id, sold_at: r.sold_at,
          code: String(r.code || '').trim(),
          size_raw: r.size_raw, size_std: r.size_std, color: r.color || null,
          qty: Number(r.qty || 0) || 0,
          list_price: Number(r.list_price ?? r.price ?? 0) || 0,
          price: Number(r.price ?? 0) || 0,
          free_gift: Boolean(r.free_gift ?? false),
          sale_group_id: groupDbId,
        };
        try {
          await sbInsert('sales', [saleRow], { returning: 'minimal' });
        } catch (insertErr) {
          const msg = String(insertErr?.message || '').toLowerCase();
          if ((msg.includes('duplicate') || msg.includes('unique')) && (msg.includes('offline_sale_id') || msg.includes('sales_offline_sale_id'))) {
            duplicateCount += 1;
            if (onInfo) onInfo(`This sale has already been synced (${String(r.code || '').slice(0, 20)}).`);
          } else { throw insertErr; }
        }
        const confirmed = await sbSelect('sales', { select: 'id,offline_sale_id,sale_group_id', filters: [{ column: 'offline_sale_id', op: 'eq', value: r.local_id }], limit: 1 });
        if (String(confirmed?.[0]?.sale_group_id || '') !== String(groupDbId)) throw new Error('Sale could not be verified on the server.');
        successCount += 1;
      } catch (e) {
        const errMsg = String(e?.message || 'Unknown error');
        console.error('[offlineSync] sales INSERT failed:', { localId: r.local_id, code: r.code, size: r.size_std, qty: r.qty, price: r.price, groupId, groupDbId, error: errMsg });
        await markOfflineSaleFailed(r.local_id, errMsg);
        failCount += 1; groupFailCount += 1;
        errors.push({ local_id: r.local_id, error: errMsg });
        groupErrors.push({ local_id: r.local_id, code: r.code, error: errMsg });
      }
    }

    // Finalize group
    if (groupFailCount === 0) {
      try {
        await sbRpc('finalize_offline_sale_group', { p_group_id: groupDbId, p_offline_group_id: groupId });
        const confirmed = await sbSelect('sales', { select: 'offline_sale_id', filters: [{ column: 'sale_group_id', op: 'eq', value: groupDbId }], limit: Math.max(g.rows.length, 1000) });
        const savedIds = new Set((confirmed || []).map((row) => row.offline_sale_id));
        if (!g.rows.every((row) => savedIds.has(row.local_id))) throw new Error('Sale group verification failed.');
        for (const row of g.rows) await removeOfflineSale(row.local_id);
      } catch (finalizeErr) {
        console.warn('[offlineSync] Sale group kept pending:', finalizeErr);
        for (const row of g.rows) await markOfflineSaleFailed(row.local_id, finalizeErr?.message || 'Sale group verification failed.');
        failCount += g.rows.length; successCount -= g.rows.length;
      }
    } else {
      for (const row of g.rows) await markOfflineSaleFailed(row.local_id, 'Sale group is incomplete; retrying the whole group.');
      successCount -= g.rows.length - groupFailCount;
      failCount += g.rows.length - groupFailCount;
      console.warn(`[offlineSync] Group ${groupId} had ${groupFailCount} failure(s), skipping finalize.`, groupErrors);
    }
  }

  const stillLeft = await countUnsyncedOfflineSales();
  let message = '';
  if (failCount === 0 && duplicateCount === 0) message = 'Sales records synced successfully.';
  else if (duplicateCount && failCount === 0) message = `${successCount} sales synced successfully.`;
  else if (failCount > 0 && successCount > 0) message = `${successCount} sales synced successfully. ${failCount} sale could not be synced. Please try again.`;
  else if (failCount > 0 && successCount === 0) message = `${failCount} sale could not be synced. Please try again.`;
  if (onInfo && message) onInfo(message);

  if (failCount > 0) {
    const uniqueErrors = [...new Set(errors.map((e) => e.error))];
    console.error('[offlineSync] Sync failures summary:', { total: pending.length, success: successCount, failed: failCount, duplicate: duplicateCount, remaining: stillLeft, uniqueErrors, errors });
  }

  if (successCount > 0) {
    try { await syncTodaySalesToCache(); } catch { /* non-fatal */ }
  }

  return { ok: failCount === 0, total: pending.length, success: successCount, failed: failCount, skippedDuplicate: duplicateCount, remaining: stillLeft, errors, message };
}

export async function countPendingOfflineSales() {
  return countUnsyncedOfflineSales();
}
