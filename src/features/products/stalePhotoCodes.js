import { sbSelect } from '../../db/supabaseRest';
import { getProductInventoryList } from './productApi';

const STORAGE_KEY = 'royal_product_stale_photo_codes_v2';
const LEGACY_STORAGE_KEY = 'royal_product_stale_photo_codes_v1';
export const STALE_PHOTO_CODES_UPDATED_EVENT = 'product-stale-photo-codes-updated';

export function readStalePhotoData() {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    const records = Array.isArray(saved.records)
      ? saved.records.filter((record) => record && typeof record.code === 'string')
      : Array.isArray(saved.codes) ? saved.codes.map((code) => ({ code, soldAt: '' })) : [];
    return {
      records,
    };
  } catch {
    return { records: [] };
  }
}

export async function recheckStalePhotoCodes() {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  const products = await getProductInventoryList();
  const recentlySoldCodes = new Set();
  const pageSize = 1000;

  for (let offset = 0; ; offset += pageSize) {
    const rows = await sbSelect('sales', {
      select: 'code',
      filters: [{ column: 'sold_at', op: 'gte', value: cutoff.toISOString() }],
      orders: [{ column: 'sold_at', ascending: false }, { column: 'id', ascending: false }],
      limit: pageSize,
      offset,
    });
    if (!Array.isArray(rows)) throw new Error('Could not read sales history.');
    rows.forEach((row) => {
      const code = String(row.code || '').trim();
      if (code) recentlySoldCodes.add(code);
    });
    if (rows.length < pageSize) break;
  }

  const records = (products || [])
    .filter((product) => product.code && Number(product.totalStock || 0) <= 0 && !recentlySoldCodes.has(product.code))
    .map((product) => ({ code: product.code }));
  const checkedAt = new Date().toISOString();
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    checkedAt,
    records,
  }));
  localStorage.removeItem(LEGACY_STORAGE_KEY);
  window.dispatchEvent(new Event(STALE_PHOTO_CODES_UPDATED_EVENT));
  return new Set(records.map((record) => record.code));
}
