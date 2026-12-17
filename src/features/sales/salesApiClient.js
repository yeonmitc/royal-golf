import * as local from './salesApi';
import * as supabase from './salesApiSupabase';
import { getTodaySalesCache, isBrowserOnline, getMeta } from '../offline/offlineDB';
import {
  KAKAO_FRIEND_ID,
  MR_MOON_CASH_DISCOUNT_ID,
  PETER_CASH_DISCOUNT_ID,
  NOWTRAVEL_ID,
} from '../guides/guideSelectOptions';

function isOfflineLocalSaleId(saleId) {
  const s = String(saleId ?? '').trim();
  return !!s && Number.isNaN(Number(s));
}

function isNetworkFailure(err) {
  if (!isBrowserOnline()) return true;
  const msg = String(err?.message || '');
  return (
    err?.name === 'TypeError' ||
    err?.name === 'AbortError' ||
    msg.includes('Failed to fetch') ||
    msg.includes('NetworkError') ||
    msg.includes('Load failed') ||
    msg.includes('The user aborted a request') ||
    msg.includes('signal is aborted without reason')
  );
}

async function withOfflineFallback(runSupabase, runLocal) {
  try {
    return await runSupabase();
  } catch (e) {
    if (isNetworkFailure(e)) {
      return runLocal();
    }
    throw e;
  }
}

/**
 * Convert unsynced offline_sales rows to the same normalized format
 * as getSalesHistoryFlatFiltered so SalesTable can render them directly.
 */
function offlineSalesToNormalized(rows) {
  if (!rows || rows.length === 0) return [];
  return rows.map((r) => {
    const qty = Number(r.qty || 0) || 0;
    const price = Number(r.price ?? 0) || 0;
    const listPrice = Number(r.list_price ?? 0) || 0;
    const isFreeGift = Boolean(r.free_gift) || price === 0;
    const isMrMoon = Boolean(r.is_mr_moon_snapshot);
    const isPeter = Boolean(r.is_peter_snapshot);
    const isKakao = Boolean(r.is_kakao_snapshot);
    const guideName = String(r.guide_name_snapshot || '').trim();
    const localGuideName = String(r.local_guide_name_snapshot || '').trim();

    return {
      saleId: r.local_id,
      soldAt: r.sold_at,
      code: String(r.code || '').trim(),
      nameKo: '', // will be filled by attachLocalProductMeta if needed
      sizeDisplay: String(r.size_raw || r.size_std || '').trim(),
      color: String(r.color || '').trim(),
      qty,
      unitPricePhp: price,
      listPricePhp: listPrice,
      discountUnitPricePhp: null,
      freeGift: isFreeGift,
      isRefunded: false,
      refundedAt: null,
      isExchanged: false,
      saleGroupId: r.offline_group_id,
      guideId: r.guide_id || null,
      localGuideName,
      guideName,
      isMrMoon,
      isElla: guideName.toLowerCase().includes('ella'),
      isPeter,
      isKakaoFriend: isKakao,
      commission: Number(r.guide_commission_snapshot || 0),
      // Marker for UI to show "Waiting to sync"
      _offlinePending: true,
    };
  });
}

/**
 * Get today's date key (YYYY-MM-DD) in local time.
 */
/**
 * Merge server rows with unsynced offline_sales, avoiding duplicates.
 * An offline sale is considered duplicate if its offline_group_id matches
 * an existing server sale's saleGroupId.
 */
async function mergeWithOfflineSales(serverResult, fromDate, toDate) {
  try {
    const { getUnsyncedOfflineSales } = await import('../offline/offlineDB');
    const pending = await getUnsyncedOfflineSales();
    if (!pending || pending.length === 0) return serverResult;

    // Filter offline sales to the requested date range
    const fromKey = String(fromDate || '').trim();
    const toKey = String(toDate || '').trim();

    const filtered = pending.filter((r) => {
      const soldAt = String(r.sold_at || '');
      // Extract YYYY-MM-DD from ISO timestamp
      const key = soldAt.length >= 10 ? soldAt.slice(0, 10) : '';
      if (!key) return false;
      if (fromKey && key < fromKey) return false;
      if (toKey && key > toKey) return false;
      return true;
    });

    if (filtered.length === 0) return serverResult;

    // Collect existing sale_group_ids from server rows to avoid duplicates
    const serverGroupIds = new Set(
      (serverResult?.rows || []).map((r) => String(r.saleGroupId || '')).filter(Boolean)
    );

    // Only include offline sales whose group is NOT already on the server
    const uniqueOffline = filtered.filter((r) => {
      const gid = String(r.offline_group_id || '');
      return !gid || !serverGroupIds.has(gid);
    });

    if (uniqueOffline.length === 0) return serverResult;

    const offlineNormalized = offlineSalesToNormalized(uniqueOffline);

    return {
      ...serverResult,
      rows: [...offlineNormalized, ...(serverResult?.rows || [])],
    };
  } catch (e) {
    console.warn('[salesApiClient] mergeWithOfflineSales failed:', e);
    return serverResult;
  }
}

export function checkoutCart(cartItems) {
  // Use a single implementation with integrated offline fallback (IndexedDB queue).
  // Never route through salesApi.local.checkoutCart (Dexie sales/saleItems tables
  // which are legacy and not synced to server).
  return Promise.resolve().then(() => supabase.checkoutCartWithOfflineFallback(cartItems));
}

export function instantSale(payload) {
  return Promise.resolve().then(() => supabase.checkoutCartWithOfflineFallback([payload]));
}

export function getSalesList() {
  return withOfflineFallback(
    () => supabase.getSalesList(),
    () => local.getSalesList()
  );
}

export async function processRefund(payload) {
  const saleId = payload?.saleId;

  // --- Offline-local sale (PENDING) → cancel the row entirely ---
  if (isOfflineLocalSaleId(saleId)) {
    const { removeOfflineSale, getOfflineSaleByLocalId } = await import('../offline/offlineDB');
    const row = await getOfflineSaleByLocalId(saleId);
    if (!row) throw new Error('SALE_NOT_FOUND');
    if (row.sync_status === 'PENDING' || row.sync_status === 'FAILED') {
      await removeOfflineSale(saleId);
      return { ok: true, _offlineCancelled: true };
    }
    // Already synced to server — fall through to normal refund path below
  }

  // --- Server sale, and we are online → normal Supabase path ---
  if (isBrowserOnline()) {
    try {
      return await supabase.processRefund(payload);
    } catch (e) {
      if (!isNetworkFailure(e)) throw e;
      // Network failure → queue offline refund
    }
  }

  // --- Offline: queue refund for later sync ---
  const { addOfflineRefund } = await import('../offline/offlineDB');
  await addOfflineRefund({
    local_id: crypto.randomUUID(),
    sale_id: String(saleId ?? ''),
    reason: String(payload?.reason || '').trim(),
    code: String(payload?.code || '').trim(),
    size: String(payload?.size || '').trim(),
    qty: Number(payload?.qty ?? 0) || 0,
    sync_status: 'PENDING',
  });
  return { ok: true, _offlineQueued: true };
}

export function getSaleItemsBySaleId(saleId) {
  return withOfflineFallback(
    () => supabase.getSaleItemsBySaleId(saleId),
    () => local.getSaleItemsBySaleId(saleId)
  );
}

export async function getSalesHistoryFilteredResult(args) {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  let snapshotPromise;
  const getSnapshot = () => {
    snapshotPromise ||= import('../offline/fileDatabase')
      .then(({ readFileDatabase }) => readFileDatabase())
      .catch(() => null);
    return snapshotPromise;
  };
  const isTodayFile = (snapshot) => snapshot?.todayDate === todayKey && Array.isArray(snapshot?.todaySales);
  const isYesterdayFile = (snapshot) => snapshot?.yesterdayDate === yesterdayKey && Array.isArray(snapshot?.yesterdaySales);
  const readLocalHistory = async () => {
    if (args?.fromDate === todayKey && args?.toDate === todayKey) {
      const snapshot = await getSnapshot();
      const cached = isTodayFile(snapshot) ? snapshot.todaySales : await getTodaySalesCache(todayKey);
      const query = String(args?.query || '').trim().toLowerCase();
      const rows = query ? cached.filter((row) => [row.code, row.nameKo, row.sizeDisplay, row.color]
        .some((value) => String(value || '').toLowerCase().includes(query))) : cached;
      return { hasAnySales: cached.length > 0, rows };
    }
    if (args?.fromDate === yesterdayKey && args?.toDate === yesterdayKey) {
      const snapshot = await getSnapshot();
      const yesterdayRows = isYesterdayFile(snapshot) ? snapshot.yesterdaySales :
        await getMeta('yesterday_sales_cache_date') === yesterdayKey ? await getMeta('yesterday_sales_cache') : null;
      if (Array.isArray(yesterdayRows)) {
        const query = String(args?.query || '').trim().toLowerCase();
        const rows = query ? yesterdayRows.filter((row) => [row.code, row.nameKo, row.sizeDisplay, row.color]
          .some((value) => String(value || '').toLowerCase().includes(query))) : yesterdayRows;
        return { hasAnySales: yesterdayRows.length > 0, rows };
      }
    }
    return local.getSalesHistoryFilteredResult(args);
  };
  const hasLocalDateCache = async () => {
    const todayCache = args?.fromDate === todayKey && args?.toDate === todayKey;
    if (todayCache) {
      if (isTodayFile(await getSnapshot())) return true;
      const cachedDate = await getMeta('today_sales_date', null);
      return cachedDate === todayKey;
    }
    if (args?.fromDate !== yesterdayKey || args?.toDate !== yesterdayKey) return false;
    if (isYesterdayFile(await getSnapshot())) return true;
    return await getMeta('yesterday_sales_cache_date') === yesterdayKey
      && Array.isArray(await getMeta('yesterday_sales_cache'));
  };
  if (!isBrowserOnline()) {
    return mergeWithOfflineSales(await readLocalHistory(), args?.fromDate, args?.toDate);
  }
  if (await hasLocalDateCache()) {
    return mergeWithOfflineSales(await readLocalHistory(), args?.fromDate, args?.toDate);
  }
  const isRecentDateQuery = (args?.fromDate === todayKey && args?.toDate === todayKey)
    || (args?.fromDate === yesterdayKey && args?.toDate === yesterdayKey);
  if (!isRecentDateQuery) {
    const localHistory = await readLocalHistory();
    if (localHistory?.hasAnySales) {
      return mergeWithOfflineSales(localHistory, args?.fromDate, args?.toDate);
    }
  }
  try {
    const result = await supabase.getSalesHistoryFilteredResult(args);
    // Merge unsynced offline sales into server results
    return await mergeWithOfflineSales(result, args?.fromDate, args?.toDate);
  } catch (e) {
    if (isNetworkFailure(e)) {
      // Offline: try local DB, then merge offline sales
      const localResult = await readLocalHistory();
      return await mergeWithOfflineSales(localResult, args?.fromDate, args?.toDate);
    }
    throw e;
  }
}

export function getSalesSummaryRows(args) {
  return withOfflineFallback(
    () => supabase.getSalesSummaryRows(args),
    () => local.getSalesSummaryRows(args)
  );
}

export function getAnalytics(args) {
  return withOfflineFallback(
    () => supabase.getAnalytics(args),
    () => local.getAnalytics(args)
  );
}

export async function setSaleFreeGift(payload) {
  const saleId = payload?.saleId;

  if (isOfflineLocalSaleId(saleId)) {
    const { updateOfflineSaleRow, getOfflineSaleByLocalId, getUnsyncedOfflineSales } = await import('../offline/offlineDB');
    const row = await getOfflineSaleByLocalId(saleId);
    if (!row) throw new Error('SALE_NOT_FOUND');
    const isGift = Boolean(payload?.freeGift);
    const patch = { free_gift: isGift };
    if (isGift) {
      patch.price = 0;
      patch.list_price = Number(row.list_price ?? row.price ?? 0) || 0;
    } else {
      patch.price = Number(row.list_price ?? 0) || Number(row.price ?? 0) || 0;
      patch.list_price = patch.price;
    }
    await updateOfflineSaleRow(saleId, patch);
    return { ok: true, saleId, freeGift: isGift, code: payload?.code, size: payload?.size, _offlineEdited: true };
  }

  return withOfflineFallback(
    () => supabase.setSaleFreeGift(payload),
    () => local.setSaleFreeGift(payload)
  );
}

export async function setSaleGroupGuide(payload) {
  const saleId = payload?.saleId;
  const saleGroupId = payload?.saleGroupId;

  // --- Offline-local sale row(s) → edit guide snapshot in-place ---
  const hasOfflineId = isOfflineLocalSaleId(saleId) || isOfflineLocalSaleId(saleGroupId);
  if (hasOfflineId) {
    const { updateOfflineSaleRow, updateOfflineSalesByGroup, getOfflineSaleByLocalId } = await import('../offline/offlineDB');
    const scope = String(payload?.scope || 'group').toLowerCase();
    const guideId = payload?.guideId || null;
    const localGuideName = String(payload?.localGuideName || '').trim();
    const isKakaoFriend = Boolean(payload?.isKakaoFriend) || localGuideName === KAKAO_FRIEND_ID;

    const isMrMoon = String(guideId) === '7' || localGuideName === MR_MOON_CASH_DISCOUNT_ID;
    const isPeter = String(guideId) === '10' || localGuideName === PETER_CASH_DISCOUNT_ID;
    const isNowtravel = localGuideName === NOWTRAVEL_ID;

    // Collect rows to update
    let rows = [];
    if (scope === 'item' && isOfflineLocalSaleId(saleId)) {
      const row = await getOfflineSaleByLocalId(saleId);
      if (!row) throw new Error('SALE_NOT_FOUND');
      rows = [row];
    } else {
      // group scope: all rows with same offline_group_id
      const gid = isOfflineLocalSaleId(saleId)
        ? (await getOfflineSaleByLocalId(saleId))?.offline_group_id
        : saleGroupId;
      if (!gid) throw new Error('INVALID_SALE_GROUP_ID');
      const { default: db } = await import('../../db/dexieClient');
      const groupRows = await db
        .table('offline_sales')
        .where('offline_group_id')
        .equals(String(gid))
        .toArray();
      rows = groupRows || [];
    }

    if (rows.length === 0) throw new Error('SALE_NOT_FOUND');

    // Update guide snapshot on each row + recalculate price based on guide discount
    for (const r of rows) {
      const base = Number(r.list_price ?? r.price ?? 0) || 0;
      let newPrice = base;

      if (!Boolean(r.free_gift) && base > 1000) {
        if (isPeter) newPrice = Math.ceil((base * 0.8) / 100) * 100;
        else if ((isMrMoon || isKakaoFriend) && base > 1000) newPrice = Math.ceil((base * 0.9) / 100) * 100;
        if (isNowtravel && base > 1000) newPrice = Math.ceil((base * 0.85) / 100) * 100;
      }

      const patch = {
        guide_id: guideId || null,
        local_guide_name_snapshot: guideId ? '' : (localGuideName || ''),
        guide_name_snapshot: '',
        guide_rate_snapshot: 0,
        guide_commission_snapshot: 0,
        is_mr_moon_snapshot: isMrMoon,
        is_peter_snapshot: isPeter,
        is_kakao_snapshot: isKakaoFriend,
        price: newPrice,
        list_price: base || newPrice,
      };
      await updateOfflineSaleRow(r.local_id, patch);
    }

    return { ok: true, _offlineEdited: true };
  }

  // --- Normal online path ---
  return supabase.setSaleGroupGuide(payload);
}

export async function setSaleTime(payload) {
  const saleId = payload?.saleId;
  const saleGroupId = payload?.saleGroupId;

  if (isOfflineLocalSaleId(saleId)) {
    const { updateOfflineSaleRow } = await import('../offline/offlineDB');
    await updateOfflineSaleRow(saleId, { sold_at: String(payload?.soldAt || '').trim() });
    return { ok: true, _offlineEdited: true };
  }
  if (isOfflineLocalSaleId(saleGroupId)) {
    const { updateOfflineSalesByGroup } = await import('../offline/offlineDB');
    await updateOfflineSalesByGroup(saleGroupId, { sold_at: String(payload?.soldAt || '').trim() });
    return { ok: true, _offlineEdited: true };
  }

  return withOfflineFallback(
    () => supabase.setSaleTime(payload),
    () => local.setSaleTime(payload)
  );
}

export async function updateSaleItemColor(payload) {
  const saleId = payload?.saleId;

  if (isOfflineLocalSaleId(saleId)) {
    const { updateOfflineSaleRow } = await import('../offline/offlineDB');
    await updateOfflineSaleRow(saleId, { color: String(payload?.color || '').trim() });
    return { ok: true, _offlineEdited: true };
  }

  return withOfflineFallback(
    () => supabase.updateSaleItemColor(payload),
    () => local.updateSaleItemColor(payload)
  );
}

export async function updateSalePrice(payload) {
  const saleId = payload?.saleId;
  const saleGroupId = payload?.saleGroupId;

  if (isOfflineLocalSaleId(saleId)) {
    const { updateOfflineSaleRow, getOfflineSaleByLocalId } = await import('../offline/offlineDB');
    const p = Number(payload?.price);
    const markExchanged = Boolean(payload?.markExchanged);
    if (!Number.isFinite(p) || (p < 0 && !markExchanged)) throw new Error('INVALID_PRICE');
    const row = await getOfflineSaleByLocalId(saleId);
    if (!row) throw new Error('SALE_NOT_FOUND');
    const base = Number(row.list_price ?? row.price ?? 0) || 0;
    const patch = {
      price: p,
      list_price: base || p,
      free_gift: p === 0,
    };
    await updateOfflineSaleRow(saleId, patch);
    return { ok: true, _offlineEdited: true };
  }

  return withOfflineFallback(
    () => supabase.updateSalePrice(payload),
    () => local.updateSalePrice(payload)
  );
}
