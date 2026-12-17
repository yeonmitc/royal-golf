import { getPhotoPublicUrl } from '../../db/supabaseRest';
import { getAllCachedProducts, isBrowserOnline } from './offlineDB';
import { syncProductsToCache } from './offlineSync';

export const PHOTO_CACHE_NAME = 'royal-shop-product-photos-v1';

export async function saveProductPhotos(onProgress, { refreshProducts = true } = {}) {
  if (!isBrowserOnline()) throw new Error('OFFLINE');
  if (!('caches' in window)) throw new Error('CACHE_UNAVAILABLE');

  // Refresh photo paths first so newly added products are included.
  if (refreshProducts) await syncProductsToCache();
  const products = await getAllCachedProducts();
  const urls = [...new Set(products.flatMap((product) => {
    if (!product.photo_path) return [];
    return [
      getPhotoPublicUrl(product.photo_path, product.photo_updated_at),
      getPhotoPublicUrl(product.photo_path.replace(/[^/]+$/, 'thumb.webp'), product.photo_updated_at),
    ];
  }))];

  const cache = await caches.open(PHOTO_CACHE_NAME);
  let next = 0;
  let saved = 0;
  let failed = 0;
  let skipped = 0;
  onProgress?.({ total: urls.length, done: 0, saved, failed, skipped });

  async function worker() {
    while (next < urls.length) {
      const url = urls[next++];
      try {
        if (await cache.match(url)) {
          skipped++;
        } else {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`Photo download failed: ${response.status}`);
          await cache.put(url, response);
          saved++;
        }
      } catch (error) {
        console.warn('[photoCache] Could not save product photo:', url, error);
        failed++;
      }
      onProgress?.({ total: urls.length, done: saved + failed + skipped, saved, failed, skipped });
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, urls.length) }, worker));
  return { total: urls.length, saved, failed, skipped };
}
