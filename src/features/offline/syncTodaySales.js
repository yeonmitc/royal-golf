import { replaceTodaySalesCache } from './todaySalesCache';

function todayDateKey() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let _syncTodaySalesInFlight = null;
let _syncTodaySalesDateKey = null;

function toTodaySalesCacheRows(rows) {
  return (rows || [])
    .filter((row) => row && !row._offlinePending && (row.id || row.saleId))
    .map((row) => ({ ...row, id: row.id || row.saleId, sold_at: row.sold_at || row.soldAt }));
}

export async function syncTodaySalesToCache({ onInfo, dateKey = todayDateKey() } = {}) {
  if (_syncTodaySalesInFlight) {
    if (_syncTodaySalesDateKey === dateKey) return _syncTodaySalesInFlight;
    await _syncTodaySalesInFlight;
  }

  _syncTodaySalesDateKey = dateKey;
  _syncTodaySalesInFlight = (async () => {
    try {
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
      _syncTodaySalesDateKey = null;
    }
  })();

  return _syncTodaySalesInFlight;
}
