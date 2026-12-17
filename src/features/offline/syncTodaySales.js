import { replaceTodaySalesCache } from './todaySalesCache';

function todayDateKey() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let _syncTodaySalesInFlight = null;

function toTodaySalesCacheRows(rows) {
  return (rows || [])
    .filter((row) => row && !row._offlinePending && (row.id || row.saleId))
    .map((row) => ({ ...row, id: row.id || row.saleId, sold_at: row.sold_at || row.soldAt }));
}

export async function syncTodaySalesToCache({ onInfo } = {}) {
  if (_syncTodaySalesInFlight) return _syncTodaySalesInFlight;

  _syncTodaySalesInFlight = (async () => {
    try {
      const dateKey = todayDateKey();

      // If React Query already has fresh data, reuse it
      let cachedRows = null;
      try {
        const { default: queryClient } = await import('../../providers/queryClient');
        const queryKey = ['sales', 'historyFlat', { fromDate: dateKey, toDate: dateKey, query: '' }];
        const state = queryClient.getQueryState(queryKey);
        const isFresh = state?.status === 'success' && !state.isInvalidated && state.fetchStatus === 'idle' && state.dataUpdatedAt && Date.now() - state.dataUpdatedAt < 15_000;
        if (isFresh && Array.isArray(state?.data?.rows)) cachedRows = state.data.rows;
      } catch { /* Query client unavailable */ }

      if (cachedRows) {
        const count = await replaceTodaySalesCache(toTodaySalesCacheRows(cachedRows), dateKey);
        if (onInfo) onInfo(`Today's sales cached from query cache: ${count} records`);
        return { count, dateKey };
      }

      const { getSalesHistoryFilteredResult } = await import('../sales/salesApiSupabase');
      const result = await getSalesHistoryFilteredResult({ fromDate: dateKey, toDate: dateKey });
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
