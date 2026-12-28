import { getMeta, setMeta } from './metaStore';
import { isBrowserOnline } from './networkUtils';

let _scheduleIntervalId = null;
let _scheduledRefreshInFlight = null;
let _folderWarningShown = false;
let _folderUnavailable = false;

function warnFolderUnavailable() {
  _folderUnavailable = true;
  if (_folderWarningShown) return;
  _folderWarningShown = true;
  window.dispatchEvent(new Event('royal-offline-folder-unavailable'));
}

async function refreshBrowserCache(scheduled) {
  const key = 'last_scheduled_refresh_at';
  if (Date.parse(await getMeta(key, null)) >= scheduled) return;
  const { syncBrowserDatabase } = await import('./databaseSync');
  await syncBrowserDatabase();
  await setMeta(key, new Date().toISOString());
}

function getLastScheduledTimeMs() {
  const now = new Date();
  const scheduled = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9).getTime();
  return Date.now() >= scheduled ? scheduled : 0;
}

async function runScheduledRefresh() {
  if (!isBrowserOnline()) return;
  if (_scheduledRefreshInFlight) return _scheduledRefreshInFlight;
  const refresh = navigator.locks
    ? navigator.locks.request('proshop-daily-sync', { ifAvailable: true }, (lock) => lock && runScheduledRefreshOnce())
    : runScheduledRefreshOnce();
  _scheduledRefreshInFlight = refresh.finally(() => { _scheduledRefreshInFlight = null; });
  return _scheduledRefreshInFlight;
}

async function runScheduledRefreshOnce() {
  try {
    const scheduled = getLastScheduledTimeMs();
    if (!scheduled) return;
    const { getDatabaseFolder, hasDatabaseFolderPermission } = await import('./fileDatabase');
    const folder = await getDatabaseFolder();
    const key = folder ? 'last_folder_refresh_at' : 'last_scheduled_refresh_at';
    if (Date.parse(await getMeta(key, null)) >= scheduled) return;
    if (_folderUnavailable) {
      await refreshBrowserCache(scheduled);
      return;
    }
    if (folder && !await hasDatabaseFolderPermission()) {
      warnFolderUnavailable();
      await refreshBrowserCache(scheduled);
      return;
    }
    if (folder) await folder.keys().next();
    console.info('[offlineSync] Scheduled refresh triggered');
    const { syncAllOfflineToServer } = await import('./syncManager');
    const syncResults = await syncAllOfflineToServer();
    if (Object.values(syncResults).some((result) => result?.error || result?.failed > 0)) {
      throw new Error('PENDING_QUEUE_SYNC_FAILED');
    }
    if (folder) {
      const { syncFileDatabase } = await import('./databaseSync');
      const comparison = await syncFileDatabase({ scheduledFolder: folder });
      window.dispatchEvent(new CustomEvent('offline-database-updated', { detail: { comparison } }));
    } else {
      const { syncBrowserDatabase } = await import('./databaseSync');
      await syncBrowserDatabase();
    }
    await setMeta(key, new Date().toISOString());
  } catch (e) {
    console.warn('[offlineSync] Scheduled refresh failed (non-fatal):', e);
    if (e?.name === 'NotFoundError') {
      warnFolderUnavailable();
      await refreshBrowserCache(getLastScheduledTimeMs()).catch((error) => console.warn('[offlineSync] Browser cache refresh failed:', error));
    }
  }
}

function onReachability(event) {
  if (event.detail === true) runScheduledRefresh();
}

function onFolderSelected() {
  _folderUnavailable = false;
  _folderWarningShown = false;
  void runScheduledRefresh().then(() => runScheduledRefresh());
}

export function startScheduledRefresh() {
  if (_scheduleIntervalId) return;
  if (typeof window === 'undefined') return;
  window.addEventListener('royal-backend-reachability', onReachability);
  window.addEventListener('royal-offline-folder-selected', onFolderSelected);
  runScheduledRefresh();
  _scheduleIntervalId = setInterval(() => runScheduledRefresh(), 60 * 1000);
}

export function stopScheduledRefresh() {
  if (_scheduleIntervalId) {
    window.removeEventListener('royal-backend-reachability', onReachability);
    window.removeEventListener('royal-offline-folder-selected', onFolderSelected);
    clearInterval(_scheduleIntervalId);
    _scheduleIntervalId = null;
  }
}
