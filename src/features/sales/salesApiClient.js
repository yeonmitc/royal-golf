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
  if (!isBrowserOnline()) return runLocal();
  try {
    return await runSupabase();
  } catch (e) {
    if (isNetworkFailure(e)) {
      return runLocal();
    }
    throw e;
  }
}

async function runOrQueueSaleEdit(kind, payload, runSupabase) {
  const { queueSaleEdit } = await import('../offline/guideQueue');
  if (!isBrowserOnline()) return queueSaleEdit(kind, payload);
  try {
    let effectivePayload = payload;
    if (isOfflineLocalSaleId(payload?.saleId)) {
      const { sbSelect } = await import('../../db/supabaseRest');
      const rows = await sbSelect('sales', {
        select: 'id,sale_group_id',
        filters: [{ column: 'offline_sale_id', op: 'eq', value: payload.saleId }],
        limit: 1,
      });
      if (!rows?.[0]) return queueSaleEdit(kind, payload);
      effectivePayload = { ...payload, saleId: rows[0].id, saleGroupId: rows[0].sale_group_id };
    }
    return await runSupabase(effectivePayload);
  } catch (error) {
    if (isNetworkFailure(error)) return queueSaleEdit(kind, payload);
    throw error;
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

async function mergeWithPendingChanges(result, fromDate, toDate) {
  const merged = await mergeWithOfflineSales(result, fromDate, toDate);
  const { getUnsyncedOfflineRefunds } = await import('../offline/offlineDB');
  const { getPendingSaleEdits } = await import('../offline/guideQueue');
  const [pendingRefunds, pendingEdits] = await Promise.all([getUnsyncedOfflineRefunds(), getPendingSaleEdits()]);
  if (!pendingRefunds.length && !pendingEdits.length) return merged;
  const refundsBySaleId = new Map(pendingRefunds.map((refund) => [String(refund.sale_id), refund]));
  return {
    ...merged,
    rows: (merged?.rows || []).map((row) => {
      const refund = refundsBySaleId.get(String(row.saleId));
      let next = refund ? {
        ...row,
        isRefunded: true,
        refundedAt: refund.created_at,
        refundReason: refund.reason,
        _offlineRefundPending: true,
      } : row;
      for (const edit of pendingEdits) {
        const payload = edit.payload;
        const applies = edit.kind === 'guide' && payload.scope !== 'item'
          ? String(row.saleGroupId) === String(payload.saleGroupId)
          : String(row.saleId) === String(payload.saleId);
        if (!applies) continue;
        if (edit.kind === 'guide') next = { ...next, guideId: payload.guideId || null,
          localGuideName: payload.localGuideName || '', guideName: payload.guideName || '', _offlineEditPending: true };
        if (edit.kind === 'gift') next = { ...next, freeGift: Boolean(payload.freeGift), _offlineEditPending: true };
        if (edit.kind === 'time') next = { ...next, soldAt: payload.soldAt, _offlineEditPending: true };
        if (edit.kind === 'color') next = { ...next, color: payload.color, _offlineEditPending: true };
        if (edit.kind === 'price') next = { ...next, unitPricePhp: Number(payload.price), _offlineEditPending: true };
      }
      return next;
    }),
  };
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
    if (row && (row.sync_status === 'PENDING' || row.sync_status === 'FAILED')) {
      await removeOfflineSale(saleId);
      return { ok: true, _offlineCancelled: true };
    }
    // A sale with this local ID may already have synced. Resolve it before refunding.
  }

  // --- Server sale, and we are online → normal Supabase path ---
  if (isBrowserOnline()) {
    try {
      let effectivePayload = payload;
      if (isOfflineLocalSaleId(saleId)) {
        const { sbSelect } = await import('../../db/supabaseRest');
        const rows = await sbSelect('sales', {
          select: 'id', filters: [{ column: 'offline_sale_id', op: 'eq', value: saleId }], limit: 1,
        });
        if (rows?.[0]) effectivePayload = { ...payload, saleId: rows[0].id };
        else effectivePayload = null;
      }
      if (effectivePayload) return await supabase.processRefund(effectivePayload);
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
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return mergeWithPendingChanges(await readLocalHistory(), args?.fromDate, args?.toDate);
  }
  try {
    const result = await supabase.getSalesHistoryFilteredResult(args);
    // Merge unsynced offline sales into server results
    return await mergeWithPendingChanges(result, args?.fromDate, args?.toDate);
  } catch (e) {
    if (isNetworkFailure(e)) {
      // Offline: try local DB, then merge offline sales
      const localResult = await readLocalHistory();
      return await mergeWithPendingChanges(localResult, args?.fromDate, args?.toDate);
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
    const { updateOfflineSaleRow, getOfflineSaleByLocalId } = await import('../offline/offlineDB');
    const row = await getOfflineSaleByLocalId(saleId);
    if (!row) return runOrQueueSaleEdit('gift', payload, (effective) => supabase.setSaleFreeGift(effective));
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

  return runOrQueueSaleEdit('gift', payload, (effective) => supabase.setSaleFreeGift(effective));
}

export async function setSaleGroupGuide(payload) {
  const saleId = payload?.saleId;

  // --- Offline-local sale row(s) → edit guide snapshot in-place ---
  const hasOfflineId = isOfflineLocalSaleId(saleId);
  if (hasOfflineId) {
    const { updateOfflineSaleRow, getOfflineSaleByLocalId } = await import('../offline/offlineDB');
    const scope = String(payload?.scope || 'group').toLowerCase();
    const guideId = payload?.guideId || null;
    const localGuideName = String(payload?.localGuideName || '').trim();
    const isKakaoFriend = Boolean(payload?.isKakaoFriend) || localGuideName === KAKAO_FRIEND_ID;

    const isMrMoon = String(guideId) === '7' || localGuideName === MR_MOON_CASH_DISCOUNT_ID;
    const isPeter = String(guideId) === '10' || localGuideName === PETER_CASH_DISCOUNT_ID;
    const isNowtravel = localGuideName === NOWTRAVEL_ID;

    // Collect rows to update
    let rows = [];
    if (scope === 'item') {
      const row = await getOfflineSaleByLocalId(saleId);
      if (!row) return runOrQueueSaleEdit('guide', payload, (effective) => supabase.setSaleGroupGuide(effective));
      rows = [row];
    } else {
      // group scope: all rows with same offline_group_id
      const gid = (await getOfflineSaleByLocalId(saleId))?.offline_group_id;
      if (!gid) return runOrQueueSaleEdit('guide', payload, (effective) => supabase.setSaleGroupGuide(effective));
      const { default: db } = await import('../../db/dexieClient');
      const groupRows = await db
        .table('offline_sales')
        .where('offline_group_id')
        .equals(String(gid))
        .toArray();
      rows = groupRows || [];
    }

    if (rows.length === 0) return runOrQueueSaleEdit('guide', payload, (effective) => supabase.setSaleGroupGuide(effective));

    // Update guide snapshot on each row + recalculate price based on guide discount
    for (const r of rows) {
      const base = Number(r.list_price ?? r.price ?? 0) || 0;
      let newPrice = base;

      if (!r.free_gift && base > 1000) {
        if (isPeter) newPrice = Math.ceil((base * 0.8) / 100) * 100;
        else if ((isMrMoon || isKakaoFriend) && base > 1000) newPrice = Math.ceil((base * 0.9) / 100) * 100;
        if (isNowtravel) newPrice = Math.ceil((base * 0.85) / 100) * 100;
      }

      const patch = {
        guide_id: guideId || null,
        local_guide_name_snapshot: guideId ? '' : (localGuideName || ''),
        guide_name_snapshot: String(payload?.guideName || '').trim(),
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

  // Server sales can still be edited while offline; send the saved change on reconnect.
  return runOrQueueSaleEdit('guide', payload, (effective) => supabase.setSaleGroupGuide(effective));
}

export async function setSaleTime(payload) {
  const saleId = payload?.saleId;

  if (isOfflineLocalSaleId(saleId)) {
    const { updateOfflineSaleRow, updateOfflineSalesByGroup, getOfflineSaleByLocalId } = await import('../offline/offlineDB');
    if (await getOfflineSaleByLocalId(saleId)) {
      const patch = { sold_at: String(payload?.soldAt || '').trim() };
      if (payload?.saleGroupId) await updateOfflineSalesByGroup(payload.saleGroupId, patch);
      else await updateOfflineSaleRow(saleId, patch);
      return { ok: true, _offlineEdited: true };
    }
  }
  return runOrQueueSaleEdit('time', payload, (effective) => supabase.setSaleTime(effective));
}

export async function updateSaleItemColor(payload) {
  const saleId = payload?.saleId;

  if (isOfflineLocalSaleId(saleId)) {
    const { updateOfflineSaleRow, getOfflineSaleByLocalId } = await import('../offline/offlineDB');
    if (await getOfflineSaleByLocalId(saleId)) {
      await updateOfflineSaleRow(saleId, { color: String(payload?.color || '').trim() });
      return { ok: true, _offlineEdited: true };
    }
  }

  return runOrQueueSaleEdit('color', payload, (effective) => supabase.updateSaleItemColor(effective));
}

export async function updateSalePrice(payload) {
  const saleId = payload?.saleId;

  if (isOfflineLocalSaleId(saleId)) {
    const { updateOfflineSaleRow, getOfflineSaleByLocalId } = await import('../offline/offlineDB');
    const p = Number(payload?.price);
    const markExchanged = Boolean(payload?.markExchanged);
    if (!Number.isFinite(p) || (p < 0 && !markExchanged)) throw new Error('INVALID_PRICE');
    const row = await getOfflineSaleByLocalId(saleId);
    if (!row) return runOrQueueSaleEdit('price', payload, (effective) => supabase.updateSalePrice(effective));
    const base = Number(row.list_price ?? row.price ?? 0) || 0;
    const patch = {
      price: p,
      list_price: base || p,
      free_gift: p === 0,
    };
    await updateOfflineSaleRow(saleId, patch);
    return { ok: true, _offlineEdited: true };
  }

  return runOrQueueSaleEdit('price', payload, (effective) => supabase.updateSalePrice(effective));
}
