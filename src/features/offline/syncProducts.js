import { sbSelect } from '../../db/supabaseRest';
import {
  getAllCachedProducts,
  getCachedProductByCode,
  replaceCachedProducts,
} from './productCache';
import { getMeta, setMeta } from './metaStore';
import { isBrowserOnline } from './networkUtils';

// ---------------------------------------------------------------------------
// Product cache sync — duplicate-safe guard
// ---------------------------------------------------------------------------

let _syncProductsInFlight = null;

export async function syncProductsToCache({ onInfo, force: _force = false } = {}) {
  if (_syncProductsInFlight) {
    if (onInfo) onInfo('Sync already in progress, waiting...');
    return _syncProductsInFlight;
  }

  _syncProductsInFlight = (async () => {
    try {
      if (onInfo) onInfo('Fetching product list from server...');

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

      if (products?.length && !inventories?.length) {
        throw new Error('INVENTORY_SYNC_EMPTY');
      }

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
      try { await setMeta('products_last_synced_at', result.syncedAt); } catch { /* ignore */ }
      try { await setMeta('products_sync_status', 'ok'); } catch { /* ignore */ }

      if (onInfo) onInfo(`Product data updated successfully. (${result.count} items)`);
      return result;
    } catch (e) {
      console.error('[offlineSync] syncProductsToCache failed:', e);
      try { await setMeta('products_sync_status', 'failed'); } catch { /* ignore */ }
      const msg = e?.message || String(e);
      if (onInfo) onInfo(`Product data could not be updated. Previously saved data will continue to be used. (${msg.slice(0, 80)})`);
      throw e;
    } finally {
      _syncProductsInFlight = null;
    }
  })();

  return _syncProductsInFlight;
}

export async function syncProductsIfStale() {
  const { shouldSyncProducts } = await import('./networkUtils');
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
  return { syncedAt, syncStatus, cachedCount: cached.length };
}

export async function findCachedProduct(code) {
  return getCachedProductByCode(code);
}
