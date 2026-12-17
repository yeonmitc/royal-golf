// src/features/offline/offlineSync.js
import { sbInsert, sbRpc, sbSelect, sbUpsert } from '../../db/supabaseRest';
import { getGuides } from '../guides/guideApi';
import { MR_MOON_DISCOUNT_GUIDE_ID, PETER_DISCOUNT_GUIDE_ID } from '../guides/guideSelectOptions';
import { refreshInventorySalesQuantities } from '../products/leastSoldProducts';
import {
  countUnsyncedOfflineSales,
  getAllCachedProducts,
  getCachedProductByCode,
  getMeta,
  getUnsyncedOfflineSales,
  markOfflineSaleFailed,
  removeOfflineSale,
  replaceCachedProducts,
  replaceTodaySalesCache,
  setMeta,
  isBrowserOnline,
  getUnsyncedOfflineRefunds,
  removeOfflineRefund,
  markOfflineRefundFailed,
  countUnsyncedOfflineRefunds,
} from './offlineDB';

// ---------------------------------------------------------------------------
// Product cache sync — duplicate-safe guard
// ---------------------------------------------------------------------------

let _syncProductsInFlight = null;

/**
 * Fetch products from the server (minimum fields for selling)
 * and fully replace the IndexedDB cache.
 * Duplicate-safe: if a sync is already running, returns the same promise.
 */
export async function syncProductsToCache({ onInfo, force: _force = false } = {}) {
  if (_syncProductsInFlight) {
    if (onInfo) onInfo('Sync already in progress, waiting...');
    return _syncProductsInFlight;
  }

  _syncProductsInFlight = (async () => {
    try {
      if (onInfo) onInfo('Fetching product list from server...');

      // We need code, name, sale_price, free_gift, brand label, color label.
      // Also fetch inventories sizes with stock for offline display.
      const [products, inventories, errorStocks] = await Promise.all([
        sbSelect('products', {
          select: 'code,name,sale_price,free_gift,no,mix_colors,photo_path,photo_updated_at',
          limit: 5000,
        }),
        sbSelect('inventories', {
          select: 'code,s,m,l,xl,2xl,3xl,4xl,5xl,6xl,7xl,8xl,free,total_qty,check_status,check_updated_at',
          limit: 5000,
        }),
        sbSelect('erro_stock', {
          select: 'code,memo,checked_at',
          filters: [{ column: 'checked_at', op: 'is', value: 'null' }],
          limit: 5000,
        }),
      ]);

      const invByCode = new Map((inventories || []).map((r) => [String(r?.code || '').trim(), r]));
      const errorByCode = new Map((errorStocks || []).map((r) => [String(r?.code || '').trim(), r]));

      const rows = (products || []).map((p) => {
        const code = String(p.code || '').trim();
        const inv = invByCode.get(code) || null;
        const error = errorByCode.get(code);
        return {
          code,
          name: String(p.name || '').trim(),
          sale_price: Number(p.sale_price ?? 0) || 0,
          free_gift: Boolean(p.free_gift ?? false),
          mix_colors: Array.isArray(p.mix_colors) ? p.mix_colors : [],
          photo_path: p.photo_path ?? null,
          photo_updated_at: p.photo_updated_at ?? null,
          brand: null,
          color: null,
          sizes_json: inv ? JSON.stringify(inv) : null,
          check_status: error?.memo ? 'error' : inv?.check_status || 'unchecked',
          check_updated_at: inv?.check_updated_at || null,
          error_memo: error?.memo || '',
          updated_at: new Date().toISOString(),
        };
      });

      const result = await replaceCachedProducts(rows);
      // Mark successful sync timestamp
      try {
        await setMeta('products_last_synced_at', result.syncedAt);
      } catch {
        /* ignore */
      }
      try {
        await setMeta('products_sync_status', 'ok');
      } catch {
        /* ignore */
      }

      if (onInfo) {
        onInfo(`Product data updated successfully. (${result.count} items)`);
      }
      return result;
    } catch (e) {
      console.error('[offlineSync] syncProductsToCache failed:', e);
      // Do NOT delete existing cache on failure!
      try {
        await setMeta('products_sync_status', 'failed');
      } catch {
        /* ignore */
      }
      const msg = e?.message || String(e);
      if (onInfo) {
        onInfo(
          `Product data could not be updated. Previously saved data will continue to be used. (${msg.slice(0, 80)})`
        );
      }
      throw e;
    } finally {
      _syncProductsInFlight = null;
    }
  })();

  return _syncProductsInFlight;
}

/**
 * Sync only if the cache is stale (>= 24 hours) or missing.
 * Returns { skipped, reason?, count?, syncedAt? }
 */
export async function syncProductsIfStale() {
  const { shouldSyncProducts } = await import('./offlineDB');
  const needed = await shouldSyncProducts();
  if (!needed) return { skipped: true, reason: 'fresh' };
  if (!isBrowserOnline()) return { skipped: true, reason: 'offline' };
  try {
    const res = await syncProductsToCache();
    return { skipped: false, ...res };
  } catch (e) {
    return { skipped: false, error: String(e?.message || e) };
  }
}

export async function getProductsSyncStatus() {
  const syncedAt = await getMeta('products_last_synced_at', null);
  const syncStatus = await getMeta('products_sync_status', 'unknown');
  const cached = await getAllCachedProducts();
  return {
    syncedAt,
    syncStatus,
    cachedCount: cached.length,
  };
}

// ---------------------------------------------------------------------------
// Today's sales cache sync
// ---------------------------------------------------------------------------

function todayDateKey() {
  const d = new Date();
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

let _syncTodaySalesInFlight = null;

function toTodaySalesCacheRows(rows) {
  return (rows || [])
    .filter((row) => row && !row._offlinePending && (row.id || row.saleId))
    .map((row) => ({
      ...row,
      id: row.id || row.saleId,
      sold_at: row.sold_at || row.soldAt,
    }));
}

/**
 * Fetch today's sales from server and cache in IndexedDB.
 * Uses getSalesHistoryFilteredResult with today's date range.
 * Duplicate-safe: if a sync is already running, returns the same promise.
 */
export async function syncTodaySalesToCache({ onInfo } = {}) {
  if (_syncTodaySalesInFlight) return _syncTodaySalesInFlight;

  _syncTodaySalesInFlight = (async () => {
    try {
      const dateKey = todayDateKey();

      // If React Query already has fresh data for today, reuse it instead of re-fetching.
      let cachedRows = null;
      try {
        const { default: queryClient } = await import('../../providers/queryClient');
        const queryKey = [
          'sales',
          'historyFlat',
          { fromDate: dateKey, toDate: dateKey, query: '' },
        ];
        const state = queryClient.getQueryState(queryKey);
        const isFresh =
          state?.status === 'success' &&
          !state.isInvalidated &&
          state.fetchStatus === 'idle' &&
          state.dataUpdatedAt &&
          Date.now() - state.dataUpdatedAt < 15_000;
        if (isFresh && Array.isArray(state?.data?.rows)) cachedRows = state.data.rows;
      } catch {
        // Query client unavailable — fall through to direct fetch.
      }
      if (cachedRows) {
        const count = await replaceTodaySalesCache(toTodaySalesCacheRows(cachedRows), dateKey);
        if (onInfo) onInfo(`Today's sales cached from query cache: ${count} records`);
        return { count, dateKey };
      }

      const { getSalesHistoryFilteredResult } = await import('../sales/salesApiSupabase');
      const result = await getSalesHistoryFilteredResult({
        fromDate: dateKey,
        toDate: dateKey,
      });
      const count = await replaceTodaySalesCache(toTodaySalesCacheRows(result?.rows), dateKey);
      if (onInfo) onInfo(`Today's sales cached: ${count} records`);
      return { count, dateKey };
    } catch (e) {
      console.error('[offlineSync] syncTodaySalesToCache failed:', e);
      if (onInfo) onInfo("Could not refresh today's sales.");
      return { count: 0, error: String(e?.message || e) };
    } finally {
      _syncTodaySalesInFlight = null;
    }
  })();

  return _syncTodaySalesInFlight;
}

/**
 * Refresh both products and today's sales.
 * Called by manual "Refresh Data" button and scheduled auto-refresh.
 */
export async function refreshAllData({ onInfo } = {}) {
  const results = { products: null, guides: null, todaySales: null };

  // Products
  try {
    results.products = await syncProductsToCache({ onInfo, force: true });
  } catch (e) {
    results.products = { error: String(e?.message || e) };
  }

  try {
    results.guides = await getGuides({ refresh: true });
  } catch (e) {
    results.guides = { error: String(e?.message || e) };
  }

  // Today's sales
  try {
    results.todaySales = await syncTodaySalesToCache({ onInfo });
  } catch (e) {
    results.todaySales = { error: String(e?.message || e) };
  }

  return results;
}

// ---------------------------------------------------------------------------
// Scheduled auto-refresh (9:00 local time)
// ---------------------------------------------------------------------------

let _scheduleIntervalId = null;
let _scheduledRefreshInFlight = null;

/**
 * Get the most recent scheduled refresh time (in ms) that should have fired.
 * Returns 0 if no schedule applies.
 */
function getLastScheduledTimeMs() {
  const now = new Date();
  const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9).getTime();
  return Date.now() >= scheduled ? scheduled : 0;
}

/**
 * Check if we should run a scheduled refresh.
 * Returns true if the last scheduled time is newer than our last recorded refresh.
 */
async function shouldRunScheduledRefresh() {
  const lastScheduledMs = getLastScheduledTimeMs();
  if (!lastScheduledMs) return false; // before first scheduled time today

  const lastRun = await getMeta('last_scheduled_refresh_at', null);
  const lastRunMs = lastRun ? Date.parse(String(lastRun)) : 0;

  // If we haven't run since the last scheduled time, we should refresh
  return lastRunMs < lastScheduledMs;
}

async function runScheduledRefresh() {
  if (!isBrowserOnline()) return;
  if (_scheduledRefreshInFlight) return _scheduledRefreshInFlight;
  _scheduledRefreshInFlight = runScheduledRefreshOnce().finally(() => { _scheduledRefreshInFlight = null; });
  return _scheduledRefreshInFlight;
}

async function runScheduledRefreshOnce() {
  try {
    const needed = await shouldRunScheduledRefresh();
    if (!needed) return;
    console.info('[offlineSync] Scheduled refresh triggered');
    await syncAllOfflineToServer();
    const { getDatabaseFolder, hasDatabaseFolderPermission } = await import('./fileDatabase');
    if (await getDatabaseFolder()) {
      if (!await hasDatabaseFolderPermission()) return;
      const { syncFileDatabase } = await import('./databaseSync');
      await syncFileDatabase();
      window.dispatchEvent(new Event('offline-database-updated'));
    } else {
      const { syncBrowserDatabase } = await import('./databaseSync');
      await syncBrowserDatabase();
    }
    await setMeta('last_scheduled_refresh_at', new Date().toISOString());
  } catch (e) {
    console.warn('[offlineSync] Scheduled refresh failed (non-fatal):', e);
  }
}

/**
 * Start the scheduled auto-refresh system.
 * Checks every 60 seconds if a scheduled time has been missed.
 * On first call, also checks if a past schedule was missed (app opened late).
 * Safe to call multiple times; only one interval will be active.
 */
export function startScheduledRefresh() {
  if (_scheduleIntervalId) return;
  if (typeof window === 'undefined') return;

  // First check after 30 seconds (missed schedule recovery)
  setTimeout(() => runScheduledRefresh(), 30 * 1000);

  // Check every 60 seconds for scheduled times
  _scheduleIntervalId = setInterval(() => runScheduledRefresh(), 60 * 1000);
}

export function stopScheduledRefresh() {
  if (_scheduleIntervalId) {
    clearInterval(_scheduleIntervalId);
    _scheduleIntervalId = null;
  }
}

// Keep backward-compatible alias
export const startBackgroundProductSync = startScheduledRefresh;
export const stopBackgroundProductSync = stopScheduledRefresh;

/**
 * Notify that a sale was completed (online or offline).
 * Refreshes affected local read caches in background (non-blocking).
 * Call this after finalize_sale_group or after saving an offline sale.
 */
export function notifySaleCompleted() {
  if (!isBrowserOnline()) return;
  Promise.all([
    syncProductsToCache({ force: true }),
    syncTodaySalesToCache(),
    refreshInventorySalesQuantities(),
  ]).then(async ([products, todaySales]) => {
    if (products?.error || todaySales?.error) return;
    const { refreshSaleFilesFromCache } = await import('./fileDatabase');
    await refreshSaleFilesFromCache();
  }).catch((e) => {
    console.warn('[offlineSync] notifySaleCompleted background refresh failed:', e);
  });
}

export async function findCachedProduct(code) {
  return getCachedProductByCode(code);
}

// ---------------------------------------------------------------------------
// Offline sales -> server sync
// ---------------------------------------------------------------------------

/**
 * Sync unsynced offline sales (PENDING or FAILED) to Supabase sales table.
 *
 * Critical rules:
 *  - Use local_id (UUID) as sales.offline_sale_id for idempotency (UNIQUE).
 *  - Use offline_group_id as sale_groups.offline_group_id.
 *  - Snapshot values (sale price, commission rate, commission amount) are
 *    used as-is, never recomputed on the server.
 *  - success → delete from offline_sales
 *  - failure → mark sync_status = FAILED, keep in IndexedDB
 *  - unique violation (offline_sale_id already in DB) → treat as success,
 *    because it means an earlier sync already processed this row.
 */
export async function syncOfflineSalesToServer({ onInfo } = {}) {
  const pending = await getUnsyncedOfflineSales();
  if (!pending || pending.length === 0) {
    if (onInfo) onInfo('No unsynced sales found.');
    return {
      ok: true,
      total: 0,
      success: 0,
      failed: 0,
      skippedDuplicate: 0,
      message: 'No unsynced sales found.',
    };
  }

  if (onInfo) {
    onInfo(`Syncing sales records... (${pending.length} items)`);
    onInfo('Do not close this page while syncing.');
  }

  // Group pending rows by offline_group_id so we can:
  //   1) insert one sale_groups row per group, 2) insert sales lines.
  const byGroup = new Map();
  for (const row of pending) {
    const gid = String(row.offline_group_id || '');
    if (!byGroup.has(gid)) {
      byGroup.set(gid, {
        rows: [],
        guide_id: null,
        local_guide_name: '',
        guide_rate: 0,
        guide_commission: 0,
        sold_at: null,
        subtotal: 0,
        total: 0,
      });
    }
    const g = byGroup.get(gid);
    g.rows.push(row);
    if (!g.sold_at) g.sold_at = row.sold_at;
    if (g.guide_id === null) g.guide_id = row.guide_id || null;
    if (!g.local_guide_name && row.local_guide_name_snapshot) {
      g.local_guide_name = String(row.local_guide_name_snapshot || '').trim();
    }
    if (!g.guide_rate) g.guide_rate = Number(row.guide_rate_snapshot ?? 0) || 0;
    const lineTotal = Number(row.price ?? 0) * Number(row.qty ?? 0);
    g.subtotal += lineTotal;
    g.total += lineTotal;
  }

  // Compute guide_commission per group from snapshot rows (sum lines commission)
  // If individual rows have guide_commission_snapshot per line, sum them.
  // Otherwise fall back to subtotal * guide_rate.
  for (const [, g] of byGroup.entries()) {
    const isCashDiscount = [MR_MOON_DISCOUNT_GUIDE_ID, PETER_DISCOUNT_GUIDE_ID].includes(
      String(g.guide_id)
    );
    if (isCashDiscount) {
      g.guide_rate = 0;
      g.guide_commission = 0;
      continue;
    }
    const lineCommSum = g.rows.reduce(
      (acc, r) => acc + (Number(r.guide_commission_snapshot ?? 0) || 0),
      0
    );
    g.guide_commission =
      lineCommSum > 0 ? lineCommSum : Math.round(g.subtotal * (g.guide_rate || 0));
  }

  let successCount = 0;
  let failCount = 0;
  let duplicateCount = 0;
  const errors = [];

  for (const [groupId, g] of byGroup.entries()) {
    // Track per-group failures so finalize only runs when ALL rows in a group succeed.
    let groupFailCount = 0;
    const groupErrors = [];

    // First: insert or skip the sale_groups row for this transaction group.
    let groupDbId = null;
    try {
      // Check if this offline group was already synced (unique check).
      if (groupId) {
        const found = await sbSelect('sale_groups', {
          select: 'id,offline_group_id',
          filters: [{ column: 'offline_group_id', op: 'eq', value: groupId }],
          limit: 1,
        });
        if (found && found.length && found[0].id) {
          groupDbId = found[0].id;
        }
      }
      if (!groupDbId) {
        const insertRow = {
          id: groupId || crypto.randomUUID(),
          offline_group_id: groupId || null,
          guide_id: g.guide_id || null,
          local_guide_name: g.local_guide_name || null,
          sold_at: g.sold_at || new Date().toISOString(),
          subtotal: g.subtotal,
          total: g.total,
          guide_rate: g.guide_rate,
          guide_commission: g.guide_commission,
        };
        const result = await sbInsert('sale_groups', [insertRow], {
          returning: 'representation',
        });
        groupDbId = result?.[0]?.id ?? insertRow.id;
      }
    } catch (e) {
      // Unique violation on offline_group_id means already synced → safe.
      const msg = String(e?.message || '').toLowerCase();
      if (msg.includes('duplicate') && msg.includes('offline_group')) {
        // Try one more lookup to find the existing group id.
        try {
          const found = await sbSelect('sale_groups', {
            select: 'id',
            filters: [{ column: 'offline_group_id', op: 'eq', value: groupId }],
            limit: 1,
          });
          groupDbId = found?.[0]?.id ?? null;
        } catch {
          groupDbId = null;
        }
      }
      if (!groupDbId) {
        // Group insert failed completely → mark all rows as FAILED.
        const errMsg = `Group insert failed: ${e?.message || e}`;
        console.error('[offlineSync] sale_groups INSERT failed:', {
          groupId,
          error: e?.message || String(e),
          guideId: g.guide_id,
          guideName: g.local_guide_name,
          rowCount: g.rows.length,
        });
        for (const r of g.rows) {
          await markOfflineSaleFailed(r.local_id, errMsg);
          failCount += 1;
          groupFailCount += 1;
          errors.push({ local_id: r.local_id, error: errMsg });
          groupErrors.push({ local_id: r.local_id, code: r.code, error: errMsg });
        }
        continue;
      }
    }

    // Now insert each line of this group into `sales` table.
    for (const r of g.rows) {
      try {
        const saleRow = {
          offline_sale_id: r.local_id,
          sold_at: r.sold_at,
          code: String(r.code || '').trim(),
          size_raw: r.size_raw,
          size_std: r.size_std,
          color: r.color || null,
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
          const isDupOffline =
            (msg.includes('duplicate') || msg.includes('unique')) &&
            (msg.includes('offline_sale_id') || msg.includes('sales_offline_sale_id'));
          if (!isDupOffline) throw insertErr;
          // Already exists in sales → treat as successful sync, just remove from queue.
          duplicateCount += 1;
          if (onInfo) {
            onInfo(`This sale has already been synced (${String(r.code || '').slice(0, 20)}).`);
          }
        }
        const confirmed = await sbSelect('sales', {
          select: 'id,offline_sale_id,sale_group_id',
          filters: [{ column: 'offline_sale_id', op: 'eq', value: r.local_id }],
          limit: 1,
        });
        if (String(confirmed?.[0]?.sale_group_id || '') !== String(groupDbId)) {
          throw new Error('Sale could not be verified on the server.');
        }
        successCount += 1;
      } catch (e) {
        const errMsg = String(e?.message || 'Unknown error');
        console.error('[offlineSync] sales INSERT failed:', {
          localId: r.local_id,
          code: r.code,
          size: r.size_std,
          qty: r.qty,
          price: r.price,
          groupId,
          groupDbId,
          error: errMsg,
        });
        await markOfflineSaleFailed(r.local_id, errMsg);
        failCount += 1;
        groupFailCount += 1;
        errors.push({ local_id: r.local_id, error: errMsg });
        groupErrors.push({ local_id: r.local_id, code: r.code, error: errMsg });
      }
    }

    // After all sales rows: finalize the group via dedicated RPC (snapshot overwrite).
    // Called once per group, only when ALL rows in this group succeeded.
    if (groupFailCount === 0) {
      try {
        await sbRpc('finalize_offline_sale_group', {
          p_group_id: groupDbId,
          p_offline_group_id: groupId,
        });
        const confirmed = await sbSelect('sales', {
          select: 'offline_sale_id',
          filters: [{ column: 'sale_group_id', op: 'eq', value: groupDbId }],
          limit: Math.max(g.rows.length, 1000),
        });
        const savedIds = new Set((confirmed || []).map((row) => row.offline_sale_id));
        if (!g.rows.every((row) => savedIds.has(row.local_id))) throw new Error('Sale group verification failed.');
        for (const row of g.rows) await removeOfflineSale(row.local_id);
      } catch (finalizeErr) {
        console.warn('[offlineSync] Sale group kept pending:', finalizeErr);
        for (const row of g.rows) await markOfflineSaleFailed(row.local_id, finalizeErr?.message || 'Sale group verification failed.');
        failCount += g.rows.length;
        successCount -= g.rows.length;
      }
    } else {
      for (const row of g.rows) await markOfflineSaleFailed(row.local_id, 'Sale group is incomplete; retrying the whole group.');
      successCount -= g.rows.length - groupFailCount;
      failCount += g.rows.length - groupFailCount;
      console.warn(
        `[offlineSync] Group ${groupId} had ${groupFailCount} failure(s), skipping finalize.`,
        groupErrors
      );
    }
  }

  const stillLeft = await countUnsyncedOfflineSales();
  let message = '';
  if (failCount === 0 && duplicateCount === 0) {
    message = `Sales records synced successfully.`;
  } else if (duplicateCount && failCount === 0) {
    message = `${successCount} sales synced successfully.`;
  } else if (failCount > 0 && successCount > 0) {
    message = `${successCount} sales synced successfully. ${failCount} sale could not be synced. Please try again.`;
  } else if (failCount > 0 && successCount === 0) {
    message = `${failCount} sale could not be synced. Please try again.`;
  }
  if (onInfo && message) onInfo(message);

  // Log detailed error summary for debugging
  if (failCount > 0) {
    const uniqueErrors = [...new Set(errors.map((e) => e.error))];
    const isStockIssue = uniqueErrors.some(
      (e) => e.toLowerCase().includes('stock') || e.toLowerCase().includes('inventory')
    );
    console.error('[offlineSync] Sync failures summary:', {
      total: pending.length,
      success: successCount,
      failed: failCount,
      duplicate: duplicateCount,
      remaining: stillLeft,
      uniqueErrors,
      isStockIssue,
      errors,
    });
  }

  // After successful sync, refresh today's sales cache
  if (successCount > 0) {
    try {
      await syncTodaySalesToCache();
    } catch {
      /* non-fatal */
    }
  }

  return {
    ok: failCount === 0,
    total: pending.length,
    success: successCount,
    failed: failCount,
    skippedDuplicate: duplicateCount,
    remaining: stillLeft,
    errors,
    message,
  };
}

export async function countPendingOfflineSales() {
  return countUnsyncedOfflineSales();
}

// ---------------------------------------------------------------------------
// Offline stock checks -> server sync
// ---------------------------------------------------------------------------

/**
 * Sync unsynced stock checks from IndexedDB to Supabase.
 * For each record:
 *   - 'checked' status → inventories.check_status='checked' + resolve any existing erro_stock
 *   - 'error' status   → inventories.check_status='error' + upsert erro_stock with memo
 * On success → remove from IndexedDB.
 * On failure → keep in IndexedDB with FAILED status.
 */
export async function syncStockChecksToServer({ onInfo } = {}) {
  const { getUnsyncedStockChecks, removeStockChecks } = await import('./offlineDB');

  const pending = await getUnsyncedStockChecks();
  if (!pending || pending.length === 0) {
    if (onInfo) onInfo('No unsynced stock checks found.');
    return {
      ok: true,
      total: 0,
      success: 0,
      failed: 0,
      message: 'No unsynced stock checks found.',
    };
  }

  if (onInfo) {
    onInfo(`Syncing stock checks... (${pending.length} items)`);
  }

  const { batchUpdateInventoryStatus, upsertErroStock } = await import('../products/productApi');
  const { sbUpdate } = await import('../../db/supabaseRest');

  let successCount = 0;
  let failCount = 0;
  const succeeded = [];

  const checkedRows = pending.filter((r) => r.check_status === 'checked');
  const errorRows = pending.filter((r) => r.check_status === 'error');

  // --- Checked items: inventories.check_status='checked' + resolve any old erro_stock ---
  if (checkedRows.length > 0) {
    try {
      const changes = {};
      for (const r of checkedRows) {
        changes[r.code] = 'checked';
      }
      await batchUpdateInventoryStatus(changes);

      // Resolve any existing erro_stock records for these codes (stamp checked_at).
      // Same logic as deleteErroStock's erro_stock part, but without setting inventories to unchecked.
      const now = new Date().toISOString();
      await Promise.all(
        checkedRows.map((r) =>
          sbUpdate(
            'erro_stock',
            { checked_at: now, updated_at: now },
            { filters: [{ column: 'code', op: 'eq', value: r.code }], returning: 'minimal' }
          ).catch(() => {})
        )
      );

      for (const row of checkedRows) {
        const [inventory, unresolved] = await Promise.all([
          sbSelect('inventories', { select: 'check_status', filters: [{ column: 'code', op: 'eq', value: row.code }], limit: 1 }),
          sbSelect('erro_stock', { select: 'id', filters: [{ column: 'code', op: 'eq', value: row.code }, { column: 'checked_at', op: 'is', value: 'null' }], limit: 1 }),
        ]);
        if (inventory?.[0]?.check_status === 'checked' && !unresolved?.length) {
          successCount += 1;
          succeeded.push(row);
        } else failCount += 1;
      }
    } catch (e) {
      console.error('[offlineSync] stock check sync (checked) failed:', e);
      failCount += checkedRows.length - succeeded.length;
    }
  }

  // --- Error items: inventories.check_status='error' + upsert erro_stock with memo ---
  for (const r of errorRows) {
    try {
      // 1. Update inventories.check_status to 'error'
      await batchUpdateInventoryStatus({ [r.code]: 'error' });
      // 2. Upsert erro_stock with code + memo
      await upsertErroStock({ code: r.code, memo: r.memo || '' });
      const [inventory, unresolved] = await Promise.all([
        sbSelect('inventories', { select: 'check_status', filters: [{ column: 'code', op: 'eq', value: r.code }], limit: 1 }),
        sbSelect('erro_stock', { select: 'memo', filters: [{ column: 'code', op: 'eq', value: r.code }, { column: 'checked_at', op: 'is', value: 'null' }], limit: 1 }),
      ]);
      if (inventory?.[0]?.check_status !== 'error' || String(unresolved?.[0]?.memo || '') !== String(r.memo || '')) {
        throw new Error('Stock check could not be verified on the server.');
      }
      successCount += 1;
      succeeded.push(r);
    } catch (e) {
      console.error('[offlineSync] stock check sync (error) failed:', e);
      failCount += 1;
    }
  }

  // Remove successfully synced from IndexedDB
  if (succeeded.length > 0) {
    await removeStockChecks(succeeded);
  }

  let message = '';
  if (failCount === 0) {
    message = 'Stock checks synced successfully.';
  } else if (successCount > 0) {
    message = `${successCount} checks synced, ${failCount} failed. Please try again.`;
  } else {
    message = `${failCount} checks could not be synced.`;
  }
  if (onInfo) onInfo(message);

  return {
    ok: failCount === 0,
    total: pending.length,
    success: successCount,
    failed: failCount,
    message,
  };
}

// ---------------------------------------------------------------------------
// Offline attendance -> server sync
// ---------------------------------------------------------------------------

export async function syncOfflineAttendanceToServer({ onInfo } = {}) {
  const { getUnsyncedOfflineAttendance, removeOfflineAttendance, markOfflineAttendanceFailed } =
    await import('./offlineDB');

  const pending = await getUnsyncedOfflineAttendance();
  if (!pending || pending.length === 0) {
    return { ok: true, total: 0, success: 0, failed: 0 };
  }

  if (onInfo) onInfo(`Syncing attendance records... (${pending.length} items)`);

  let successCount = 0;
  let failCount = 0;

  for (const r of pending) {
    try {
      const filters = [
        { column: 'employee_name', op: 'eq', value: r.employee_name },
        { column: 'attendance_time', op: 'eq', value: r.attendance_time },
      ];
      const existing = await sbSelect('attendance_logs', { select: 'id', filters, limit: 1 });
      if (!existing?.length) {
      await sbInsert(
        'attendance_logs',
        [
          {
            employee_name: r.employee_name,
            shift_type: r.shift_type,
            location: r.location || {},
            is_tardy: Boolean(r.is_tardy),
            attendance_time: r.attendance_time,
          },
        ],
        { returning: 'minimal' }
      );
      }
      const confirmed = await sbSelect('attendance_logs', { select: 'id', filters, limit: 1 });
      if (!confirmed?.length) throw new Error('Attendance could not be verified on the server.');
      await removeOfflineAttendance(r.local_id);
      successCount += 1;
    } catch (e) {
      const errMsg = String(e?.message || 'Unknown error');
      console.error('[offlineSync] attendance INSERT failed:', {
        localId: r.local_id,
        error: errMsg,
      });
      await markOfflineAttendanceFailed(r.local_id, errMsg);
      failCount += 1;
    }
  }

  return { ok: failCount === 0, total: pending.length, success: successCount, failed: failCount };
}

// ---------------------------------------------------------------------------
// Offline checklist -> server sync
// ---------------------------------------------------------------------------

export async function syncOfflineChecklistToServer({ onInfo } = {}) {
  const { getUnsyncedOfflineChecklist, removeOfflineChecklist, markOfflineChecklistFailed } =
    await import('./offlineDB');

  const pending = await getUnsyncedOfflineChecklist();
  if (!pending || pending.length === 0) {
    return { ok: true, total: 0, success: 0, failed: 0 };
  }

  if (onInfo) onInfo(`Syncing checklists... (${pending.length} items)`);

  let successCount = 0;
  let failCount = 0;
  const stableJson = (value) => JSON.stringify(value, (_, current) =>
    current && !Array.isArray(current) && typeof current === 'object'
      ? Object.fromEntries(Object.entries(current).sort(([left], [right]) => left.localeCompare(right)))
      : current);

  for (const r of pending) {
    try {
      if (r.type === 'daily') {
        await sbUpsert('checklist_daily', [r.payload], {
          onConflict: 'check_date',
          returning: 'minimal',
        });
        const confirmed = await sbSelect('checklist_daily', {
          select: 'check_date,total_count,employees',
          filters: [{ column: 'check_date', op: 'eq', value: r.payload.check_date }],
          limit: 1,
        });
        if (!confirmed?.length || Number(confirmed[0].total_count) !== Number(r.payload.total_count)
          || stableJson(confirmed[0].employees) !== stableJson(r.payload.employees)) {
          throw new Error('Checklist could not be verified on the server.');
        }
      } else {
        throw new Error('Unsupported offline checklist type.');
      }
      await removeOfflineChecklist(r.key);
      successCount += 1;
    } catch (e) {
      const errMsg = String(e?.message || 'Unknown error');
      console.error('[offlineSync] checklist UPSERT failed:', { key: r.key, error: errMsg });
      await markOfflineChecklistFailed(r.key, errMsg);
      failCount += 1;
    }
  }

  return { ok: failCount === 0, total: pending.length, success: successCount, failed: failCount };
}

/**
 * Sync all offline queues (sales, stock checks, attendance, checklist).
 */
let syncAllInFlight = null;

export function syncAllOfflineToServer({ onInfo } = {}) {
  if (syncAllInFlight) return syncAllInFlight;
  syncAllInFlight = syncAllQueues({ onInfo }).finally(() => { syncAllInFlight = null; });
  return syncAllInFlight;
}

async function syncAllQueues({ onInfo } = {}) {
  const results = {};
  try {
    results.sales = await syncOfflineSalesToServer({ onInfo });
  } catch (e) {
    results.sales = { error: String(e?.message || e) };
  }
  try {
    results.stockChecks = await syncStockChecksToServer({ onInfo });
  } catch (e) {
    results.stockChecks = { error: String(e?.message || e) };
  }
  try {
    results.attendance = await syncOfflineAttendanceToServer({ onInfo });
  } catch (e) {
    results.attendance = { error: String(e?.message || e) };
  }
  try {
    results.checklist = await syncOfflineChecklistToServer({ onInfo });
  } catch (e) {
    results.checklist = { error: String(e?.message || e) };
  }
  try {
    results.refunds = await syncOfflineRefundsToServer({ onInfo });
  } catch (e) {
    results.refunds = { error: String(e?.message || e) };
  }
  return results;
}

// ---------------------------------------------------------------------------
// Offline refund sync — replay pending refunds to server
// ---------------------------------------------------------------------------

async function syncOfflineRefundsToServer({ onInfo } = {}) {
  if (!isBrowserOnline()) return { skipped: true, reason: 'Browser offline' };

  const pending = await getUnsyncedOfflineRefunds();
  if (pending.length === 0) {
    onInfo?.('오프라인 환불 대기열: 0건');
    return { synced: 0 };
  }

  onInfo?.(`오프라인 환불 동기화: ${pending.length}건`);

  let synced = 0;
  let failed = 0;

  for (const record of pending) {
    try {
      const { processRefund } = await import('../sales/salesApiSupabase');
      await processRefund({
        saleId: record.sale_id,
        reason: record.reason,
        qty: record.qty,
        code: record.code,
        size: record.size,
      });
      await removeOfflineRefund(record.local_id);
      synced++;
    } catch (e) {
      const msg = String(e?.message || e || 'Unknown error').slice(0, 500);
      await markOfflineRefundFailed(record.local_id, msg);
      failed++;
      onInfo?.(`환불 실패 (sale_id=${record.sale_id}): ${msg}`);
    }
  }

  // Refresh inventory quantities after refunds
  try {
    const { refreshInventorySalesQuantities } = await import('../products/leastSoldProducts');
    await refreshInventorySalesQuantities();
  } catch { /* non-fatal */ }

  const remaining = await countUnsyncedOfflineRefunds();
  onInfo?.(`오프라인 환불 완료: 성공 ${synced}건, 실패 ${failed}건, 남은 ${remaining}건`);
  return { synced, failed, remaining };
}
