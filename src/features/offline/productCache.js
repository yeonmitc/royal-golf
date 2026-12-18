import { db, STOCK_COLUMNS, mirrorPendingFiles } from './shared';
import { setMeta } from './metaStore';
import { isBrowserOnline } from './networkUtils';
import { getSizeOptionsByCode } from '../../utils/sizeMapper';

export async function getAllCachedProducts() {
  try {
    try {
      const { readFileDatabase } = await import('./fileDatabase');
      const snapshot = await readFileDatabase();
      if (snapshot) return Array.isArray(snapshot.products) ? snapshot.products : [];
    } catch (error) {
      console.warn('[offlineDB] File database unavailable; using IndexedDB:', error);
    }
    return await db.table('product_cache').toArray();
  } catch (e) {
    console.warn('[offlineDB] getAllCachedProducts failed:', e);
    return [];
  }
}

export async function getOfflineAvailableInventoryMap() {
  try {
    const [products, unsold] = await Promise.all([
      getAllCachedProducts(),
      db.table('offline_sales').where('sync_status').anyOf(['PENDING', 'FAILED']).toArray(),
    ]);

    const deduction = new Map();
    for (const r of unsold || []) {
      const key = `${String(r.code || '').trim()}||${String(r.size_std || 'Free').trim() || 'Free'}`;
      deduction.set(key, (deduction.get(key) || 0) + (Number(r.qty) || 0));
    }

    const result = new Map();
    for (const p of products || []) {
      const code = String(p.code || '').trim();
      if (!code || !p.sizes_json) continue;
      let sizesObj;
      try {
        sizesObj = typeof p.sizes_json === 'string' ? JSON.parse(p.sizes_json) : p.sizes_json;
      } catch { continue; }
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

export async function buildOfflineInventoryList() {
  const products = await getAllCachedProducts();
  const availMap = await getOfflineAvailableInventoryMap();
  return products
    .filter((p) => String(p.code || '').trim())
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
        nameKo: p.name || '',
        categoryCode: code[0] || '',
        genderCode: code[1] || '',
        typeCode: code.split('-')[1] || '',
        totalStock: sizes.reduce((sum, s) => sum + (Number(s.stockQty) || 0), 0),
        sizes,
        salePrice: p.sale_price || 0,
        salePricePhp: p.sale_price || 0,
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
    const { getDatabaseFolder } = await import('./fileDatabase');
    if (!isBrowserOnline() || await getDatabaseFolder().catch(() => null)) {
      const products = await getAllCachedProducts();
      return products.find((row) => row.code === String(code || '').trim()) || null;
    }
    return await db.table('product_cache').get(String(code || '').trim());
  } catch {
    return null;
  }
}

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
      mix_colors: Array.isArray(r.mix_colors) ? r.mix_colors : [],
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

export async function updateCachedProduct(code, changes) {
  const productCode = String(code || '').trim();
  if (!productCode) return;
  const table = db.table('product_cache');
  const previous = await getCachedProductByCode(productCode);
  if (!previous) return;
  const next = { ...previous, ...changes, code: productCode, updated_at: new Date().toISOString() };
  await table.put(next);
  const { updateProductFiles } = await import('./fileDatabase');
  try {
    await updateProductFiles(productCode, changes);
  } catch (error) {
    console.warn('[offlineDB] Product files could not be refreshed:', error);
  }
}
