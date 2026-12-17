// src/features/offline/offlineDB.js
import db from '../../db/dexieClient';
import { getSizeOptionsByCode } from '../../utils/sizeMapper';

const STOCK_COLUMNS = { S: 's', M: 'm', L: 'l', XL: 'xl', '2XL': '2xl', '3XL': '3xl', '4XL': '4xl', '5XL': '5xl', '6XL': '6xl', '7XL': '7xl', '8XL': '8xl', Free: 'free' };

async function mirrorPendingFiles() {
  try {
    const { mirrorPendingTables } = await import('./fileDatabase');
    await mirrorPendingTables();
  } catch (error) {
    console.warn('[offlineDB] Pending JSON files could not be updated:', error);
  }
}

/**
 * Lightweight offline data helpers for:
 *   - Offline product cache (IndexedDB product_cache)
 *   - Offline sales queue    (IndexedDB offline_sales)
 *   - Meta keys           (IndexedDB app_meta)
 *
 * Uses existing Dexie instance from src/db/dexieClient.js (royalInventoryDB
 * version 6
 */

// ---------------------------------------------------------------------------
// Meta (app_meta helpers
// ---------------------------------------------------------------------------

export async function getMeta(key, fallback = null) {
  try {
    const row = await db.table('app_meta').get(String(key || ''));
    if (!row) return fallback;
    return row.value ?? fallback;
  } catch {
    return fallback;
  }
}

export async function setMeta(key, value) {
  const k = String(key || '');
  try {
    await db
      .table('app_meta')
      .put({ key: k, value: value === undefined ? null : value });
  } catch (e) {
    console.warn('[offlineDB] setMeta failed:', e);
  }
}

// ---------------------------------------------------------------------------
// Product cache
// ---------------------------------------------------------------------------

export async function getAllCachedProducts() {
  try {
    if (!isBrowserOnline()) {
      try {
        const { readFileDatabase } = await import('./fileDatabase');
        const snapshot = await readFileDatabase();
        if (snapshot?.products) return snapshot.products;
      } catch (error) {
        console.warn('[offlineDB] File database unavailable; using IndexedDB:', error);
      }
    }
    return await db.table('product_cache').toArray();
  } catch (e) {
    console.warn('[offlineDB] getAllCachedProducts failed:', e);
    return [];
  }
}

/**
 * Option B: Derive offline available inventory WITHOUT mutating product_cache.
 * Returns a Map<productCode, Map<sizeStd, availableQty>>.
 *
 * availableQty = product_cache qty − UNSYNCED offline_sales qty for same SKU.
 */
export async function getOfflineAvailableInventoryMap() {
  try {
    const [products, unsold] = await Promise.all([
      getAllCachedProducts(),
      db
        .table('offline_sales')
        .where('sync_status')
        .anyOf(['PENDING', 'FAILED'])
        .toArray(),
    ]);

    // Build deduction map: code|size → total unsynced qty
    const deduction = new Map(); // key: `${code}||${size}`
    for (const r of unsold || []) {
      const key = `${String(r.code || '').trim()}||${String(r.size_std || 'Free').trim() || 'Free'}`;
      deduction.set(key, (deduction.get(key) || 0) + (Number(r.qty) || 0));
    }

    // Build available map: code → { size → qty }
    const result = new Map();
    for (const p of products || []) {
      const code = String(p.code || '').trim();
      if (!code || !p.sizes_json) continue;
      let sizesObj;
      try {
        sizesObj = typeof p.sizes_json === 'string' ? JSON.parse(p.sizes_json) : p.sizes_json;
      } catch {
        continue;
      }
      if (!sizesObj || typeof sizesObj !== 'object') continue;

      const sizeMap = new Map();
      for (const { key: sizeKey } of getSizeOptionsByCode(code)) {
        const cached = Number(sizesObj[STOCK_COLUMNS[sizeKey]] ?? 0) || 0;
        const dedKey = `${code}||${sizeKey}`;
        const deducted = deduction.get(dedKey) || 0;
        sizeMap.set(sizeKey, Math.max(0, cached - deducted));
      }
      result.set(code, sizeMap);
    }
    return result;
  } catch (e) {
    console.warn('[offlineDB] getOfflineAvailableInventoryMap failed:', e);
    return new Map();
  }
}

/**
 * Convert the available inventory map to the same shape as getProductInventoryList()
 * so SellPage stockMap works identically for offline/online.
 */
export async function buildOfflineInventoryList() {
  const products = await getAllCachedProducts();
  const availMap = await getOfflineAvailableInventoryMap();
  return products
    .filter((p) => String(p.code || '').trim() && p.sizes_json)
    .map((p) => {
      const code = String(p.code).trim();
      const sizeMap = availMap.get(code) || new Map();
      const sizes = [];
      for (const [sizeKey, qty] of sizeMap.entries()) {
        sizes.push({ size: sizeKey, stockQty: qty, display: sizeKey });
      }
      return {
        code,
        name: p.name || '',
        categoryCode: code[0] || '',
        genderCode: code[1] || '',
        typeCode: code.split('-')[1] || '',
        totalStock: sizes.reduce((sum, s) => sum + (Number(s.stockQty) || 0), 0),
        sizes,
        salePrice: p.sale_price || 0,
        free_gift: p.free_gift || false,
        mixColors: Array.isArray(p.mix_colors) ? p.mix_colors : [],
        photoPath: p.photo_path ?? null,
        photoUpdatedAt: p.photo_updated_at ?? null,
        check_status: p.check_status || 'unchecked',
        check_updated_at: p.check_updated_at || null,
        error_memo: p.error_memo || '',
        _source: 'offline_cache',
      };
    });
}

export async function getCachedProductByCode(code) {
  try {
    if (!isBrowserOnline()) {
      const products = await getAllCachedProducts();
      return products.find((row) => row.code === String(code || '').trim()) || null;
    }
    return await db.table('product_cache').get(String(code || '').trim());
  } catch {
    return null;
  }
}

/**
 * Reconcile the product cache with the server snapshot.
 * Rows: [{code, name, sale_price, free_gift, brand, color, sizes_json, updated_at}]
 */
export async function replaceCachedProducts(rows, updatedAtIso) {
  const stamp = updatedAtIso || new Date().toISOString();
  const clean = (rows || [])
    .filter((r) => r && String(r.code || '').trim())
    .map((r) => ({
      code: String(r.code).trim(),
      name: String(r.name || '').trim(),
      sale_price: Number(r.sale_price ?? r.salePricePhp ?? 0) || 0,
      free_gift: Boolean(r.free_gift ?? false),
      brand: r.brand ?? null,
      color: r.color ?? null,
      photo_path: r.photo_path ?? null,
      photo_updated_at: r.photo_updated_at ?? null,
      check_status: r.check_status ?? 'unchecked',
      check_updated_at: r.check_updated_at ?? null,
      error_memo: r.error_memo ?? '',
      sizes_json: r.sizes_json ?? null,
      updated_at: stamp,
    }));

  try {
    await db.transaction('rw', db.table('product_cache'), async () => {
      const table = db.table('product_cache');
      const existing = await table.toArray();
      const byCode = new Map(existing.map((row) => [row.code, row]));
      const incomingCodes = new Set(clean.map((row) => row.code));
      const changed = clean.filter((row) => {
        const previous = byCode.get(row.code);
        if (!previous) return true;
        return Object.keys(row).some((key) => key !== 'updated_at' &&
          JSON.stringify(previous[key] ?? null) !== JSON.stringify(row[key] ?? null));
      });
      const removed = existing.filter((row) => !incomingCodes.has(row.code)).map((row) => row.code);
      if (changed.length) await table.bulkPut(changed);
      if (removed.length) await table.bulkDelete(removed);
    });
    await setMeta('products_last_synced_at', stamp);
    return { count: clean.length, syncedAt: stamp };
  } catch (e) {
    console.error('[offlineDB] replaceCachedProducts failed:', e);
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Offline sales queue
// ---------------------------------------------------------------------------

/**
 * Insert a batch of offline sale rows.
 * Each row is one product (flat line item per sale):
 *   local_id, offline_group_id, sync_status, sold_at,
 * code, size_raw, size_std, color, qty, list_price, price, free_gift,
 * guide_id, local_guide_name_snapshot,
 * guide_name_snapshot, guide_rate_snapshot, guide_commission_snapshot,
 * is_mr_moon_snapshot, is_peter_snapshot, is_kakao_snapshot,
 * subtotal_snapshot, sale_group_total_snapshot,
 * sync_error (null initially), created_at
 */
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
    await db.table('offline_sales').bulkAdd(toInsert);
    await mirrorPendingFiles();
    return toInsert;
  } catch (e) {
    console.error('[offlineDB] addOfflineSales failed:', e);
    throw e;
  }
}

export async function getUnsyncedOfflineSales() {
  try {
    const rows = await db
      .table('offline_sales')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .sortBy('created_at');
    return rows || [];
  } catch (e) {
    console.warn('[offlineDB] getUnsyncedOfflineSales failed:', e);
    return [];
  }
}

export async function countUnsyncedOfflineSales() {
  try {
    const rows = await db
      .table('offline_sales')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .count();
    return Number(rows || 0);
  } catch {
    return 0;
  }
}

export async function markOfflineSaleFailed(localId, errorMessage) {
  try {
    await db
      .table('offline_sales')
      .update(String(localId || ''), {
        sync_status: 'FAILED',
        sync_error: String(errorMessage || 'Unknown error').slice(0, 500),
      });
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] markOfflineSaleFailed failed:', e);
  }
}

export async function removeOfflineSale(localId) {
  try {
    await db.table('offline_sales').delete(String(localId || ''));
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] removeOfflineSale failed:', e);
  }
}

export async function getAllOfflineSales() {
  try {
    return await db.table('offline_sales').toArray();
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Network / online helpers
// ---------------------------------------------------------------------------

export function isBrowserOnline() {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

export const PRODUCTS_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

export async function shouldSyncProducts() {
  const last = await getMeta('products_last_synced_at', null);
  if (!last) return true;
  const t = Date.parse(String(last));
  if (!Number.isFinite(t)) return true;
  return Date.now() - t >= PRODUCTS_SYNC_INTERVAL_MS;
}

// ---------------------------------------------------------------------------
// Today's sales cache
// ---------------------------------------------------------------------------

/**
 * Replace the entire today_sales cache with fresh rows from server.
 * Each row: { id, sale_date, sold_at, ... (any extra fields from server) }
 */
export async function replaceTodaySalesCache(sales, dateKey) {
  const clean = (sales || []).filter((r) => r && r.id);
  try {
    await db.transaction('rw', db.table('today_sales'), async () => {
      await db.table('today_sales').clear();
      if (clean.length) {
        const rows = clean.map((r) => ({ ...r, sale_date: dateKey }));
        await db.table('today_sales').bulkPut(rows);
      }
    });
    await setMeta('today_sales_date', dateKey);
    await setMeta('today_sales_synced_at', new Date().toISOString());
    return clean.length;
  } catch (e) {
    console.error('[offlineDB] replaceTodaySalesCache failed:', e);
    throw e;
  }
}

/**
 * Get all cached today's sales for a given date key.
 * Returns [] if the cache is for a different date.
 */
export async function getTodaySalesCache(dateKey) {
  try {
    if (!isBrowserOnline()) {
      const { readFileDatabase } = await import('./fileDatabase');
      const snapshot = await readFileDatabase();
      if (snapshot?.todayDate === dateKey) return snapshot.todaySales || [];
    }
    const cachedDate = await getMeta('today_sales_date', null);
    if (cachedDate !== dateKey) return [];
    return await db.table('today_sales').where('sale_date').equals(dateKey).toArray();
  } catch {
    return [];
  }
}

/**
 * Add a single sale to today's cache (for immediate update after sale completion).
 * If the cache date doesn't match, this is a no-op.
 */
export async function addTodaySaleToCache(sale, dateKey) {
  if (!sale || !sale.id) return;
  try {
    const cachedDate = await getMeta('today_sales_date', null);
    if (cachedDate !== dateKey) return; // cache is for a different day
    await db.table('today_sales').put({ ...sale, sale_date: dateKey });
  } catch (e) {
    console.warn('[offlineDB] addTodaySaleToCache failed:', e);
  }
}

/**
 * Remove specific sales from today's cache (after sync dedup).
 */
export async function removeTodaySalesFromCache(ids) {
  if (!ids || ids.length === 0) return;
  try {
    await db.table('today_sales').bulkDelete(ids);
  } catch (e) {
    console.warn('[offlineDB] removeTodaySalesFromCache failed:', e);
  }
}

// ---------------------------------------------------------------------------
// Offline stock checks (check_date + code compound key)
// ---------------------------------------------------------------------------

/**
 * Save a batch of stock check results to IndexedDB.
 * Each record: { check_date, code, check_status, has_error, memo, checked_at, sync_status }
 * Same (check_date + code) = latest record replaces previous.
 */
export async function saveOfflineStockChecks(checkDate, changes, memos = {}) {
  if (!changes || Object.keys(changes).length === 0) return 0;
  const now = new Date().toISOString();
  const rows = Object.entries(changes)
    .filter(([, status]) => status === 'checked' || status === 'error')
    .map(([code, status]) => ({
      check_date: checkDate,
      code: String(code).trim(),
      check_status: status,
      has_error: status === 'error',
      memo: status === 'error' ? String(memos[code] || '').trim() : '',
      checked_at: now,
      sync_status: 'PENDING',
    }));
  if (rows.length === 0) return 0;
  try {
    await db.table('stock_checks').bulkPut(rows);
    await mirrorPendingFiles();
    return rows.length;
  } catch (e) {
    console.error('[offlineDB] saveOfflineStockChecks failed:', e);
    throw e;
  }
}

/**
 * Get all offline stock checks for a given date.
 */
export async function getOfflineStockChecksByDate(checkDate) {
  try {
    return await db.table('stock_checks').where('check_date').equals(checkDate).toArray();
  } catch {
    return [];
  }
}

/**
 * Get offline stock checks as a map { code: record } for a given date.
 * IDB records take priority over DB values.
 */
export async function getOfflineStockChecksMap(checkDate) {
  const rows = await getOfflineStockChecksByDate(checkDate);
  const map = {};
  for (const r of rows) {
    map[r.code] = r;
  }
  return map;
}

/**
 * Count unsynced stock checks (PENDING or FAILED).
 */
export async function countUnsyncedStockChecks() {
  try {
    return await db
      .table('stock_checks')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .count();
  } catch {
    return 0;
  }
}

/**
 * Get all unsynced stock checks.
 */
export async function getUnsyncedStockChecks() {
  try {
    return await db
      .table('stock_checks')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .toArray();
  } catch {
    return [];
  }
}

/**
 * Mark a stock check as synced (remove from IDB).
 */
export async function removeStockCheck(checkDate, code) {
  try {
    await db.table('stock_checks').delete([checkDate, code]);
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] removeStockCheck failed:', e);
  }
}

/**
 * Bulk remove stock checks after successful sync.
 */
export async function removeStockChecks(records) {
  if (!records || records.length === 0) return;
  try {
    const keys = records.map((r) => [r.check_date, r.code]);
    await db.table('stock_checks').bulkDelete(keys);
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] removeStockChecks failed:', e);
  }
}

// ---------------------------------------------------------------------------
// Offline attendance queue
// ---------------------------------------------------------------------------

/**
 * Queue an attendance record for later sync.
 * Record: { local_id, employee_name, shift_type, location, is_tardy,
 *           attendance_time, sync_status, sync_error, created_at }
 */
export async function addOfflineAttendance(record) {
  const now = new Date().toISOString();
  const row = {
    ...record,
    local_id: String(record?.local_id || crypto.randomUUID()),
    sync_status: record?.sync_status || 'PENDING',
    sync_error: record?.sync_error || null,
    created_at: record?.created_at || now,
  };
  try {
    await db.table('offline_attendance').put(row);
    await mirrorPendingFiles();
    return row;
  } catch (e) {
    console.error('[offlineDB] addOfflineAttendance failed:', e);
    throw e;
  }
}

export async function getUnsyncedOfflineAttendance() {
  try {
    return await db
      .table('offline_attendance')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .sortBy('created_at');
  } catch (e) {
    console.warn('[offlineDB] getUnsyncedOfflineAttendance failed:', e);
    return [];
  }
}

export async function countUnsyncedOfflineAttendance() {
  try {
    return await db
      .table('offline_attendance')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .count();
  } catch {
    return 0;
  }
}

export async function removeOfflineAttendance(localId) {
  try {
    await db.table('offline_attendance').delete(String(localId || ''));
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] removeOfflineAttendance failed:', e);
  }
}

export async function markOfflineAttendanceFailed(localId, errorMessage) {
  try {
    await db.table('offline_attendance').update(String(localId || ''), {
      sync_status: 'FAILED',
      sync_error: String(errorMessage || 'Unknown error').slice(0, 500),
    });
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] markOfflineAttendanceFailed failed:', e);
  }
}

/**
 * Get queued attendance records whose attendance_time is within [startIso, endIso].
 * Returns records shaped like server rows (with id = local_id) for UI display.
 */
export async function getOfflineAttendanceInRange(startIso, endIso) {
  try {
    const rows = await db
      .table('offline_attendance')
      .where('attendance_time')
      .between(String(startIso || ''), String(endIso || ''), true, true)
      .toArray();
    return (rows || []).map((r) => ({
      id: r.local_id,
      employee_name: r.employee_name,
      shift_type: r.shift_type,
      location: r.location || {},
      is_tardy: Boolean(r.is_tardy),
      attendance_time: r.attendance_time,
      _offline: true,
    }));
  } catch (e) {
    console.warn('[offlineDB] getOfflineAttendanceInRange failed:', e);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Offline checklist queue (daily upsert keyed by check_date)
// ---------------------------------------------------------------------------

export async function saveOfflineChecklistDaily({ checkDate, payload }) {
  const key = `daily||${checkDate}`;
  const row = {
    key,
    type: 'daily',
    check_date: String(checkDate),
    payload: payload || {},
    sync_status: 'PENDING',
    sync_error: null,
    created_at: new Date().toISOString(),
  };
  try {
    await db.table('offline_checklist').put(row);
    await mirrorPendingFiles();
    return row;
  } catch (e) {
    console.error('[offlineDB] saveOfflineChecklistDaily failed:', e);
    throw e;
  }
}

export async function getUnsyncedOfflineChecklist() {
  try {
    return await db
      .table('offline_checklist')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .sortBy('created_at');
  } catch (e) {
    console.warn('[offlineDB] getUnsyncedOfflineChecklist failed:', e);
    return [];
  }
}

export async function countUnsyncedOfflineChecklist() {
  try {
    return await db
      .table('offline_checklist')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .count();
  } catch {
    return 0;
  }
}

export async function removeOfflineChecklist(key) {
  try {
    await db.table('offline_checklist').delete(String(key || ''));
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] removeOfflineChecklist failed:', e);
  }
}

export async function markOfflineChecklistFailed(key, errorMessage) {
  try {
    await db.table('offline_checklist').update(String(key || ''), {
      sync_status: 'FAILED',
      sync_error: String(errorMessage || 'Unknown error').slice(0, 500),
    });
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] markOfflineChecklistFailed failed:', e);
  }
}

/**
 * Get the queued daily checklist payload for a date (if any).
 */
export async function getOfflineChecklistDaily(checkDate) {
  try {
    const row = await db.table('offline_checklist').get(`daily||${checkDate}`);
    return row?.payload || null;
  } catch {
    return null;
  }
}

/**
 * Get queued daily checklist payloads for a month (YYYY-MM prefix).
 */
export async function getOfflineChecklistDailyMonth(year, month) {
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  try {
    const rows = await db
      .table('offline_checklist')
      .where('check_date')
      .startsWith(prefix)
      .toArray();
    return (rows || []).map((r) => r.payload).filter(Boolean);
  } catch (e) {
    console.warn('[offlineDB] getOfflineChecklistDailyMonth failed:', e);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Offline sale row helpers (for editing pending offline sales in-place)
// ---------------------------------------------------------------------------

export async function getOfflineSaleByLocalId(localId) {
  try {
    return await db.table('offline_sales').get(String(localId || ''));
  } catch {
    return null;
  }
}

export async function updateOfflineSaleRow(localId, patch) {
  try {
    await db.table('offline_sales').update(String(localId || ''), patch);
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] updateOfflineSaleRow failed:', e);
  }
}

export async function updateOfflineSalesByGroup(groupId, patch) {
  try {
    const rows = await db
      .table('offline_sales')
      .where('offline_group_id')
      .equals(String(groupId || ''))
      .toArray();
    for (const r of rows) {
      await db.table('offline_sales').update(String(r.local_id || ''), patch);
    }
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] updateOfflineSalesByGroup failed:', e);
  }
}

// ---------------------------------------------------------------------------
// Offline refund queue
// ---------------------------------------------------------------------------

export async function addOfflineRefund(record) {
  const now = new Date().toISOString();
  const row = {
    ...record,
    local_id: String(record?.local_id || crypto.randomUUID()),
    sync_status: record?.sync_status || 'PENDING',
    sync_error: record?.sync_error || null,
    created_at: record?.created_at || now,
  };
  try {
    await db.table('offline_refunds').put(row);
    await mirrorPendingFiles();
    return row;
  } catch (e) {
    console.error('[offlineDB] addOfflineRefund failed:', e);
    throw e;
  }
}

export async function getUnsyncedOfflineRefunds() {
  try {
    return await db
      .table('offline_refunds')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .sortBy('created_at');
  } catch (e) {
    console.warn('[offlineDB] getUnsyncedOfflineRefunds failed:', e);
    return [];
  }
}

export async function countUnsyncedOfflineRefunds() {
  try {
    return await db
      .table('offline_refunds')
      .where('sync_status')
      .anyOf(['PENDING', 'FAILED'])
      .count();
  } catch {
    return 0;
  }
}

export async function removeOfflineRefund(localId) {
  try {
    await db.table('offline_refunds').delete(String(localId || ''));
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] removeOfflineRefund failed:', e);
  }
}

export async function markOfflineRefundFailed(localId, errorMessage) {
  try {
    await db.table('offline_refunds').update(String(localId || ''), {
      sync_status: 'FAILED',
      sync_error: String(errorMessage || 'Unknown error').slice(0, 500),
    });
    await mirrorPendingFiles();
  } catch (e) {
    console.warn('[offlineDB] markOfflineRefundFailed failed:', e);
  }
}
