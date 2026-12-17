import { isBrowserOnline } from './networkUtils';

export { notifySaleCompleted };

async function notifySaleCompleted() {
  if (!isBrowserOnline()) return;
  try {
    const [{ syncProductsToCache }, { syncTodaySalesToCache }] = await Promise.all([
      import('./syncProducts'),
      import('./syncTodaySales'),
    ]);
    const { refreshInventorySalesQuantities } = await import('../products/leastSoldProducts');
    const [products, todaySales] = await Promise.all([
      syncProductsToCache({ force: true }),
      syncTodaySalesToCache(),
      refreshInventorySalesQuantities(),
    ]);
    if (products?.error || todaySales?.error) return;
    const { refreshSaleFilesFromCache } = await import('./fileDatabase');
    await refreshSaleFilesFromCache();
  } catch (e) {
    console.warn('[offlineSync] notifySaleCompleted background refresh failed:', e);
  }
}
