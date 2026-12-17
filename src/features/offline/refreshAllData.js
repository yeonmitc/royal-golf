import { syncProductsToCache } from './syncProducts';
import { syncTodaySalesToCache } from './syncTodaySales';
import { getGuides } from '../guides/guideApi';

export async function refreshAllData({ onInfo, salesDateKey } = {}) {
  const results = { products: null, guides: null, todaySales: null };

  try { results.products = await syncProductsToCache({ onInfo, force: true }); } catch (e) { results.products = { error: String(e?.message || e) }; }
  try { results.guides = await getGuides({ refresh: true }); } catch (e) { results.guides = { error: String(e?.message || e) }; }
  try { results.todaySales = await syncTodaySalesToCache({ onInfo, dateKey: salesDateKey }); } catch (e) { results.todaySales = { error: String(e?.message || e) }; }

  return results;
}
