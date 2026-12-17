import { getMeta } from './metaStore';

let backendReachable = null;

export function setBackendReachable(reachable) {
  if (backendReachable === reachable) return;
  backendReachable = reachable;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('royal-backend-reachability', { detail: reachable }));
  }
}

export function isBackendReachabilityKnown() {
  return backendReachable !== null;
}

export function isBrowserOnline() {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false && backendReachable !== false;
}

export const PRODUCTS_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

export async function shouldSyncProducts() {
  const last = await getMeta('products_last_synced_at', null);
  if (!last) return true;
  const t = Date.parse(String(last));
  if (!Number.isFinite(t)) return true;
  return Date.now() - t >= PRODUCTS_SYNC_INTERVAL_MS;
}
