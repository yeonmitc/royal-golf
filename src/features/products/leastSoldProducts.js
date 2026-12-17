import { sbSelect } from '../../db/supabaseRest';
import { getMeta, setMeta, isBrowserOnline } from '../offline/offlineDB';
import { readFileDatabase } from '../offline/fileDatabase';

const SALES_QUANTITIES_CACHE_KEY = 'inventory_sales_quantities';

function sixMonthCutoff() {
  const now = new Date();
  const cutoff = new Date(now);
  cutoff.setDate(1);
  cutoff.setMonth(now.getMonth() - 6);
  const days = new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate();
  cutoff.setDate(Math.min(now.getDate(), days));
  return cutoff;
}

export async function refreshInventorySalesQuantities() {
  const all = new Map();
  const recent = new Map();
  const cutoff = sixMonthCutoff().getTime();
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const rows = await sbSelect('sales', {
      select: 'code,qty,refunded_at,sold_at',
      orders: [{ column: 'sold_at', ascending: false }, { column: 'id', ascending: false }],
      limit: pageSize,
      offset,
    });
    if (!Array.isArray(rows)) throw new Error('Could not read sales.');
    for (const row of rows) {
      const code = String(row.code || '').trim();
      if (!code || row.refunded_at) continue;
      const qty = Math.max(0, Number(row.qty) || 0);
      all.set(code, (all.get(code) || 0) + qty);
      if (Date.parse(row.sold_at) >= cutoff) recent.set(code, (recent.get(code) || 0) + qty);
    }
    if (rows.length < pageSize) break;
  }
  await setMeta(SALES_QUANTITIES_CACHE_KEY, { all: [...all], recent: [...recent] });
  return { all, recent };
}

async function getCachedQuantities(period) {
  const snapshot = await readFileDatabase().catch(() => null);
  if (Array.isArray(snapshot?.salesQuantities?.[period])) {
    return new Map(snapshot.salesQuantities[period]);
  }
  const cache = await getMeta(SALES_QUANTITIES_CACHE_KEY);
  return Array.isArray(cache?.[period]) ? new Map(cache[period]) : null;
}

async function getSalesQuantitiesSince(cutoff) {
  const quantities = new Map();
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const rows = await sbSelect('sales', {
      select: 'code,qty,refunded_at',
      ...(cutoff ? { filters: [{ column: 'sold_at', op: 'gte', value: cutoff.toISOString() }] } : {}),
      orders: [{ column: 'sold_at', ascending: false }, { column: 'id', ascending: false }],
      limit: pageSize,
      offset,
    });
    if (!Array.isArray(rows)) throw new Error('Could not read sales.');
    rows.forEach((row) => {
      const code = String(row.code || '').trim();
      if (!code || row.refunded_at) return;
      quantities.set(code, (quantities.get(code) || 0) + Math.max(0, Number(row.qty) || 0));
    });
    if (rows.length < pageSize) break;
  }
  return quantities;
}

export async function getSalesQuantitiesAllTime() {
  const cached = await getCachedQuantities('all');
  if (cached || !isBrowserOnline()) return cached;
  return getSalesQuantitiesSince(null).then(async (quantities) => {
    const cache = await getMeta(SALES_QUANTITIES_CACHE_KEY, {});
    await setMeta(SALES_QUANTITIES_CACHE_KEY, { ...cache, all: [...quantities] });
    return quantities;
  });
}

export async function getSalesQuantitiesForLastSixMonths() {
  const cached = await getCachedQuantities('recent');
  if (cached || !isBrowserOnline()) return cached;
  const now = new Date();
  const cutoff = new Date(now);
  cutoff.setDate(1);
  cutoff.setMonth(now.getMonth() - 6);
  const daysInCutoffMonth = new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate();
  cutoff.setDate(Math.min(now.getDate(), daysInCutoffMonth));

  const quantities = await getSalesQuantitiesSince(cutoff);
  const cache = await getMeta(SALES_QUANTITIES_CACHE_KEY, {});
  await setMeta(SALES_QUANTITIES_CACHE_KEY, { ...cache, recent: [...quantities] });
  return quantities;
}
