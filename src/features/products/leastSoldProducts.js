import { sbSelect } from '../../db/supabaseRest';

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

export function getSalesQuantitiesAllTime() {
  return getSalesQuantitiesSince(null);
}

export async function getSalesQuantitiesForLastSixMonths() {
  const now = new Date();
  const cutoff = new Date(now);
  cutoff.setDate(1);
  cutoff.setMonth(now.getMonth() - 6);
  const daysInCutoffMonth = new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate();
  cutoff.setDate(Math.min(now.getDate(), daysInCutoffMonth));

  return getSalesQuantitiesSince(cutoff);
}
