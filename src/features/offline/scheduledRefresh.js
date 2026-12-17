import { getMeta, setMeta } from './metaStore';
import { isBrowserOnline } from './networkUtils';

let _scheduleIntervalId = null;
let _scheduledRefreshInFlight = null;

function getLastScheduledTimeMs() {
  const now = new Date();
  const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9).getTime();
  return Date.now() >= scheduled ? scheduled : 0;
}

async function shouldRunScheduledRefresh() {
  const lastScheduledMs = getLastScheduledTimeMs();
  if (!lastScheduledMs) return false;
  const lastRun = await getMeta('last_scheduled_refresh_at', null);
  const lastRunMs = lastRun ? Date.parse(String(lastRun)) : 0;
  return lastRunMs < lastScheduledMs;
}

async function runScheduledRefresh() {
  if (!isBrowserOnline()) return;
  if (_scheduledRefreshInFlight) return _scheduledRefreshInFlight;
  _scheduledRefreshInFlight = runScheduledRefreshOnce().finally(() => { _scheduledRefreshInFlight = null; });
  return _scheduledRefreshInFlight;
}

async function runScheduledRefreshOnce() {
  try {
    const needed = await shouldRunScheduledRefresh();
    if (!needed) return;
    console.info('[offlineSync] Scheduled refresh triggered');
    const { syncAllOfflineToServer } = await import('./syncManager');
    const syncResults = await syncAllOfflineToServer();
    if (Object.values(syncResults).some((result) => result?.error || result?.failed > 0)) {
      throw new Error('PENDING_QUEUE_SYNC_FAILED');
    }
    const { getDatabaseFolder, hasDatabaseFolderPermission } = await import('./fileDatabase');
    if (await getDatabaseFolder()) {
      if (!await hasDatabaseFolderPermission()) return;
      const { syncFileDatabase } = await import('./databaseSync');
      await syncFileDatabase();
      window.dispatchEvent(new Event('offline-database-updated'));
    } else {
      const { syncBrowserDatabase } = await import('./databaseSync');
      await syncBrowserDatabase();
    }
    await setMeta('last_scheduled_refresh_at', new Date().toISOString());
  } catch (e) {
    console.warn('[offlineSync] Scheduled refresh failed (non-fatal):', e);
  }
}

export function startScheduledRefresh() {
  if (_scheduleIntervalId) return;
  if (typeof window === 'undefined') return;
  setTimeout(() => runScheduledRefresh(), 30 * 1000);
  _scheduleIntervalId = setInterval(() => runScheduledRefresh(), 60 * 1000);
}

export function stopScheduledRefresh() {
  if (_scheduleIntervalId) {
    clearInterval(_scheduleIntervalId);
    _scheduleIntervalId = null;
  }
}
