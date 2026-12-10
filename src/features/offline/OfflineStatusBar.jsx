// src/features/offline/OfflineStatusBar.jsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { normalizeAppError } from '../../utils/errorHandler';
import {
  countPendingOfflineSales,
  getProductsSyncStatus,
  startBackgroundProductSync,
  syncOfflineSalesToServer,
  syncOfflineAttendanceToServer,
  syncOfflineChecklistToServer,
  syncTodaySalesToCache,
  refreshAllData,
  syncStockChecksToServer,
} from './offlineSync';
import {
  isBrowserOnline,
  countUnsyncedStockChecks,
  countUnsyncedOfflineAttendance,
  countUnsyncedOfflineChecklist,
} from './offlineDB';
import { saveProductPhotos } from './photoCache';
import { recheckStalePhotoCodes } from '../products/stalePhotoCodes';
import { useAdminStore } from '../../store/adminStore';

const STALE_MS = 24 * 60 * 60 * 1000; // 24 hours
const STALE_WARN_MS = 12 * 60 * 60 * 1000; // 12 hours (offline warning threshold)

function formatAgoShort(isoDate) {
  if (!isoDate) return 'never';
  const t = Date.parse(String(isoDate));
  if (!Number.isFinite(t)) return 'never';
  const diff = Date.now() - t;
  if (diff < 0) return 'now';
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

export default function OfflineStatusBar() {
  const { showToast, showToastTyped } = useToast();
  const isAdmin = useAdminStore((s) => s.isAuthorized());
  const [online, setOnline] = useState(() => isBrowserOnline());
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingChecks, setPendingChecks] = useState(0);
  const [pendingAttendance, setPendingAttendance] = useState(0);
  const [pendingChecklist, setPendingChecklist] = useState(0);
  const [syncedAt, setSyncedAt] = useState(null);
  const [syncStatus, setSyncStatus] = useState('unknown');
  const [cachedCount, setCachedCount] = useState(0);
  const [syncingProducts, setSyncingProducts] = useState(false);
  const [savingPhotos, setSavingPhotos] = useState(false);
  const [recheckingPhotos, setRecheckingPhotos] = useState(false);
  const [photoProgress, setPhotoProgress] = useState(null);
  const [syncingSales, setSyncingSales] = useState(false);
  const [syncingChecks, setSyncingChecks] = useState(false);
  const [syncingMisc, setSyncingMisc] = useState(false);
  const firstRun = useRef(true);
  const bgStarted = useRef(false);

  const handleRecheckPhotos = async () => {
    if (!online || !useAdminStore.getState().isAuthorized() || recheckingPhotos) return;
    setRecheckingPhotos(true);
    try {
      await recheckStalePhotoCodes();
      showToast('Product photos rechecked.');
    } catch {
      showToast('Could not recheck product photos.');
    } finally {
      setRecheckingPhotos(false);
    }
  };

  const refreshCounts = useCallback(async () => {
    try {
      const [n, checks, status, att, chk] = await Promise.all([
        countPendingOfflineSales(),
        countUnsyncedStockChecks(),
        getProductsSyncStatus(),
        countUnsyncedOfflineAttendance(),
        countUnsyncedOfflineChecklist(),
      ]);
      setPendingCount(Number(n || 0));
      setPendingChecks(Number(checks || 0));
      setPendingAttendance(Number(att || 0));
      setPendingChecklist(Number(chk || 0));
      setSyncedAt(status.syncedAt);
      setSyncStatus(status.syncStatus || 'unknown');
      setCachedCount(status.cachedCount || 0);
    } catch (e) {
      console.warn('[OfflineStatusBar] refreshCounts failed:', e);
    }
  }, []);

  // Initial load + periodic refresh every 15 sec
  useEffect(() => {
    refreshCounts();
    const t = setInterval(refreshCounts, 15 * 1000);
    return () => clearInterval(t);
  }, [refreshCounts]);

  // Start background 24-hour sync (once)
  useEffect(() => {
    if (bgStarted.current) return;
    bgStarted.current = true;
    try {
      startBackgroundProductSync();
    } catch {
      /* ignore */
    }
  }, []);

  // navigator online/offline events
  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      showToast('Internet connection restored.');
      refreshCounts();
      // Auto-sync attendance & checklist queues in the background.
      (async () => {
        try {
          await syncOfflineAttendanceToServer();
          await syncOfflineChecklistToServer();
        } catch (e) {
          console.warn('[OfflineStatusBar] auto-sync attendance/checklist failed:', e);
        } finally {
          refreshCounts();
        }
      })();
    };
    const onOffline = () => {
      setOnline(false);
      showToast('You can continue selling products while offline.');
      refreshCounts();
    };
    const onDbBlocked = (e) => {
      const msg = e?.detail?.message || 'Please close other shop tabs and refresh this page.';
      console.error('[OfflineStatusBar] DB blocked:', msg);
      showToast(msg);
    };
    const onDbUpdateRequired = (e) => {
      const msg =
        e?.detail?.message ||
        'An app update is ready. Please close other shop tabs and refresh this page.';
      console.warn('[OfflineStatusBar] DB update required:', msg);
      showToast(msg);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('royal-inventory-db-blocked', onDbBlocked);
    window.addEventListener('royal-inventory-db-update-required', onDbUpdateRequired);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('royal-inventory-db-blocked', onDbBlocked);
      window.removeEventListener('royal-inventory-db-update-required', onDbUpdateRequired);
    };
  }, [showToast, refreshCounts]);

  // On first render: auto-sync if cache is empty or stale (>= 24 hours).
  // Also sync today's sales. Does NOT block rendering. Runs async in background.
  useEffect(() => {
    if (!firstRun.current) return;
    firstRun.current = false;
    if (!online) return;
    (async () => {
      // Auto-sync any attendance/checklist records queued while offline.
      try {
        await syncOfflineAttendanceToServer();
        await syncOfflineChecklistToServer();
        await refreshCounts();
      } catch (e) {
        console.warn('[OfflineStatusBar] initial attendance/checklist sync skipped:', e);
      }
      try {
        const status = await getProductsSyncStatus();
        const stamp = status?.syncedAt ? Date.parse(String(status.syncedAt)) : 0;
        const isEmptyCache = (status?.cachedCount || 0) === 0;
        const isStale = !stamp || Date.now() - stamp >= STALE_MS;
        if (isEmptyCache || isStale) {
          setSyncingProducts(true);
          await refreshAllData({
            onInfo: (msg) => {
              console.info('[OfflineStatusBar] initial auto-sync:', msg);
            },
          });
          await refreshCounts();
        } else {
          // Products are fresh, but still sync today's sales
          await syncTodaySalesToCache();
        }
      } catch (e) {
        console.warn('[OfflineStatusBar] initial auto-sync skipped:', e);
      } finally {
        setSyncingProducts(false);
      }
    })();
  }, [online, refreshCounts]);

  const handleRefreshProducts = async () => {
    if (!online) {
      showToast('You are offline. Connect to the internet first to refresh.');
      return;
    }
    if (syncingProducts) return;
    setSyncingProducts(true);
    try {
      showToast('Refreshing data...');
      await refreshAllData({
        onInfo: (msg) => {
          console.info('[OfflineStatusBar] refresh info:', msg);
        },
      });
      await refreshCounts();
      showToast('Data updated successfully.');
    } catch (e) {
      console.error(e);
      showToast('Data could not be updated. Previously saved data will continue to be used.');
    } finally {
      setSyncingProducts(false);
    }
  };

  const handleSavePhotos = async () => {
    if (!online || savingPhotos || syncingProducts) return;
    setSavingPhotos(true);
    setPhotoProgress(null);
    try {
      const result = await saveProductPhotos(setPhotoProgress);
      await refreshCounts();
      showToast(result.failed
        ? `Saved ${result.saved + result.skipped} of ${result.total} photos. ${result.failed} failed; try again.`
        : `${result.total} photos are saved in this browser for offline use.`);
    } catch (error) {
      console.error('[OfflineStatusBar] save photos failed:', error);
      showToast('Photos could not be saved. Check your connection and try again.');
    } finally {
      setSavingPhotos(false);
    }
  };

  const handleSyncSales = async () => {
    if (!online) {
      showToast('You are offline. Connect to the internet first to sync.');
      return;
    }
    if (pendingCount <= 0) {
      showToast('No unsynced sales found.');
      return;
    }
    if (syncingSales) return;
    setSyncingSales(true);
    try {
      const result = await syncOfflineSalesToServer({
        onInfo: (msg) => {
          console.info('[OfflineStatusBar] syncSales info:', msg);
        },
      });
      if (result?.failed > 0 && result?.errors?.length > 0) {
        const uniqueErrors = [...new Set(result.errors.map((e) => e.error))];
        const isStockIssue = uniqueErrors.some(
          (e) =>
            String(e || '')
              .toLowerCase()
              .includes('stock') ||
            String(e || '')
              .toLowerCase()
              .includes('inventory')
        );
        const detail = uniqueErrors[0] || '';
        const shortDetail = detail.length > 80 ? detail.slice(0, 77) + '...' : detail;
        const errorForRaw = result.errors[0]?.error || '';
        const rawCode = errorForRaw.match(/Code:\s*(\S+)/)?.[1] || (isStockIssue ? 'P0001' : null);
        showToastTyped({
          type: 'error',
          code: isStockIssue ? 'OFFLINE_SYNC_STOCK_CONFLICT' : 'OFFLINE_SYNC_FAILED',
          message: isStockIssue
            ? `Insufficient stock during offline sale sync. ${result.success > 0 ? `${result.success} synced. ` : ''}${result.failed} failed. Please restock and try again.`
            : `${result.message || `${result.failed} sale(s) could not be synced.`} ${shortDetail}`,
          rawCode,
        });
      } else {
        showToast(
          result?.message ||
            (result?.failed
              ? `${result.success} synced, ${result.failed} failed.`
              : 'Sales records synced successfully.')
        );
      }
    } catch (e) {
      console.error('[OfflineStatusBar] handleSyncSales:', e);
      const errInfo = normalizeAppError(e, {
        code: 'OFFLINE_SYNC_FAILED',
        fallbackMessage: 'Sync failed. Please try again.',
      });
      showToastTyped({
        type: 'error',
        code: errInfo.appCode,
        message: errInfo.message,
        rawCode: errInfo.rawCode,
      });
    } finally {
      await refreshCounts();
      setSyncingSales(false);
    }
  };

  const handleSyncChecks = async () => {
    if (!online) {
      showToast('You are offline. Connect to the internet first to sync.');
      return;
    }
    if (pendingChecks <= 0) {
      showToast('No unsynced stock checks found.');
      return;
    }
    if (syncingChecks) return;
    setSyncingChecks(true);
    try {
      const result = await syncStockChecksToServer({
        onInfo: (msg) => {
          console.info('[OfflineStatusBar] syncChecks info:', msg);
        },
      });
      showToast(result?.message || 'Stock checks synced successfully.');
    } catch (e) {
      console.error(e);
      showToast(`Sync failed: ${e?.message || String(e).slice(0, 80)}`);
    } finally {
      await refreshCounts();
      setSyncingChecks(false);
    }
  };

  const handleSyncMisc = async () => {
    if (!online) {
      showToast('You are offline. Connect to the internet first to sync.');
      return;
    }
    if (syncingMisc) return;
    setSyncingMisc(true);
    try {
      const att = await syncOfflineAttendanceToServer();
      const chk = await syncOfflineChecklistToServer();
      const failed = Number(att?.failed || 0) + Number(chk?.failed || 0);
      showToast(
        failed > 0
          ? `${failed} record(s) could not be synced. Please try again.`
          : 'Attendance and checklist synced successfully.'
      );
    } catch (e) {
      console.error('[OfflineStatusBar] handleSyncMisc:', e);
      showToast(`Sync failed: ${e?.message || String(e).slice(0, 80)}`);
    } finally {
      await refreshCounts();
      setSyncingMisc(false);
    }
  };

  // Warnings
  const isStale = (() => {
    if (!syncedAt) return true;
    const t = Date.parse(String(syncedAt));
    return !Number.isFinite(t) || Date.now() - t >= STALE_MS;
  })();
  const isLongStale = (() => {
    if (!syncedAt) return true;
    const t = Date.parse(String(syncedAt));
    return !Number.isFinite(t) || Date.now() - t >= 7 * 24 * 60 * 60 * 1000;
  })();

  // Warn immediately when offline + cache older than 12hr
  const isStaleWarnOffline =
    !online &&
    (() => {
      if (!syncedAt) return true;
      const t = Date.parse(String(syncedAt));
      return !Number.isFinite(t) || Date.now() - t >= STALE_WARN_MS;
    })();

  const onlineGreen = '#22c55e';
  const offlineOrange = '#f59e0b';
  const dotColor = online ? onlineGreen : offlineOrange;

  const label = online ? (
    <span style={{ color: onlineGreen, fontWeight: 700 }}>Online</span>
  ) : (
    <span style={{ color: offlineOrange, fontWeight: 700 }}>Offline Sales Mode</span>
  );

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 8,
        padding: '6px 16px 4px 16px',
        borderTop: '1px solid rgba(255,255,255,0.03)',
        fontSize: 12,
        color: 'var(--text-main)',
        background: '#05050a',
        flexWrap: 'wrap',
        rowGap: 6,
      }}
    >
      {/* Row 1: Online/Offline + Products cached */}
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '3px 10px',
          borderRadius: 999,
          border: `1px solid ${dotColor}55`,
          background: `${dotColor}14`,
          fontSize: 12,
          fontWeight: 600,
        }}
        title={online ? 'Online' : 'Offline - sales are saved locally'}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: 999,
            background: dotColor,
            boxShadow: `0 0 6px ${dotColor}`,
            flexShrink: 0,
          }}
        />
        {label}
      </span>

      {cachedCount > 0 ? (
        <span
          style={{
            color: isLongStale
              ? '#ef4444'
              : isStale
                ? '#f59e0b'
                : isStaleWarnOffline
                  ? '#f59e0b'
                  : 'var(--text-muted)',
            fontSize: 12,
          }}
        >
          Products cached: {cachedCount}
          {syncedAt ? ` (${formatAgoShort(syncedAt)})` : ''}
          {(isLongStale || syncStatus === 'failed') && (
            <span style={{ color: isLongStale ? '#ef4444' : '#f59e0b', marginLeft: 4 }}>
              {syncStatus === 'failed' ? ' - last sync failed' : ' - needs sync'}
            </span>
          )}
          {isStaleWarnOffline && !isLongStale && syncStatus !== 'failed' && (
            <span style={{ color: '#f59e0b', marginLeft: 4 }}>- cached prices may be outdated</span>
          )}
        </span>
      ) : (
        <span style={{ color: '#ef4444', fontSize: 12 }}>Product cache: empty</span>
      )}

      {/* Row 2: Unsynced + Buttons */}
      <span style={{ color: pendingCount > 0 ? '#f59e0b' : 'var(--text-muted)', fontSize: 12 }}>
        Unsynced sales:{' '}
        <strong style={{ color: pendingCount > 0 ? '#f59e0b' : 'inherit' }}>{pendingCount}</strong>
      </span>

      {pendingCount === 0 ? (
        <span
          style={{
            color: 'var(--text-muted)',
            fontSize: 12,
            fontStyle: 'italic',
          }}
        >
          All sales are up to date.
        </span>
      ) : (
        <button
          type="button"
          onClick={handleSyncSales}
          disabled={!online || syncingSales}
          style={{
            padding: '4px 12px',
            borderRadius: 999,
            border: '1px solid #f59e0b',
            background: '#3a2a10',
            color: !online || syncingSales ? 'var(--text-muted)' : '#fcd34d',
            cursor: !online || syncingSales ? 'not-allowed' : 'pointer',
            fontSize: 12,
            fontWeight: 700,
            whiteSpace: 'nowrap',
          }}
          title="Sync pending offline sales to the server."
        >
          {syncingSales
            ? 'Syncing...'
            : `Sync ${pendingCount} Sale${pendingCount === 1 ? '' : 's'}`}
        </button>
      )}

      {pendingChecks > 0 && (
        <>
          <span style={{ color: '#f59e0b', fontSize: 12 }}>
            Unsynced checks: <strong>{pendingChecks}</strong>
          </span>
          <button
            type="button"
            onClick={handleSyncChecks}
            disabled={!online || syncingChecks}
            style={{
              padding: '4px 12px',
              borderRadius: 999,
              border: '1px solid #f59e0b',
              background: '#3a2a10',
              color: !online || syncingChecks ? 'var(--text-muted)' : '#fcd34d',
              cursor: !online || syncingChecks ? 'not-allowed' : 'pointer',
              fontSize: 12,
              fontWeight: 700,
              whiteSpace: 'nowrap',
            }}
            title="Sync offline stock checks to server"
          >
            {syncingChecks
              ? 'Syncing...'
              : `Sync ${pendingChecks} Check${pendingChecks === 1 ? '' : 's'}`}
          </button>
        </>
      )}

      {pendingAttendance + pendingChecklist > 0 && (
        <>
          <span style={{ color: '#f59e0b', fontSize: 12 }}>
            Unsynced attendance: <strong>{pendingAttendance}</strong> / checklist:{' '}
            <strong>{pendingChecklist}</strong>
          </span>
          <button
            type="button"
            onClick={handleSyncMisc}
            disabled={!online || syncingMisc}
            style={{
              padding: '4px 12px',
              borderRadius: 999,
              border: '1px solid #f59e0b',
              background: '#3a2a10',
              color: !online || syncingMisc ? 'var(--text-muted)' : '#fcd34d',
              cursor: !online || syncingMisc ? 'not-allowed' : 'pointer',
              fontSize: 12,
              fontWeight: 700,
              whiteSpace: 'nowrap',
            }}
            title="Sync offline attendance and checklist to server"
          >
            {syncingMisc
              ? 'Syncing...'
              : `Sync ${pendingAttendance + pendingChecklist} Record${pendingAttendance + pendingChecklist === 1 ? '' : 's'}`}
          </button>
        </>
      )}

      <button
        type="button"
        onClick={handleRefreshProducts}
        disabled={!online || syncingProducts || savingPhotos}
        style={{
          padding: '4px 12px',
          borderRadius: 999,
          border: '1px solid var(--border-soft)',
          background: '#141420',
          color: !online || syncingProducts ? 'var(--text-muted)' : 'var(--text-main)',
          cursor: !online || syncingProducts ? 'not-allowed' : 'pointer',
          fontSize: 12,
          fontWeight: 600,
          whiteSpace: 'nowrap',
        }}
        title="Refresh product and sales data from server"
      >
        {syncingProducts ? 'Refreshing...' : 'Refresh Data'}
      </button>
      <button
        type="button"
        onClick={handleSavePhotos}
        disabled={!online || syncingProducts || savingPhotos}
        style={{
          padding: '4px 12px',
          borderRadius: 999,
          border: '1px solid var(--border-soft)',
          background: '#141420',
          color: !online || syncingProducts || savingPhotos ? 'var(--text-muted)' : 'var(--text-main)',
          cursor: !online || syncingProducts || savingPhotos ? 'not-allowed' : 'pointer',
          fontSize: 12,
          fontWeight: 600,
          whiteSpace: 'nowrap',
        }}
        title="Save all product photos in this browser for offline use"
      >
        {savingPhotos && photoProgress
          ? `Saving Photos ${photoProgress.done}/${photoProgress.total}`
          : savingPhotos ? 'Saving Photos...' : 'Save Photos'}
      </button>
      {isAdmin && <button
        type="button"
        onClick={handleRecheckPhotos}
        disabled={!online || syncingProducts || savingPhotos || recheckingPhotos}
        style={{
          padding: '4px 12px',
          borderRadius: 999,
          border: '1px solid var(--border-soft)',
          background: '#141420',
          color: !online || syncingProducts || savingPhotos || recheckingPhotos ? 'var(--text-muted)' : 'var(--text-main)',
          cursor: !online || syncingProducts || savingPhotos || recheckingPhotos ? 'not-allowed' : 'pointer',
          fontSize: 12,
          fontWeight: 600,
          whiteSpace: 'nowrap',
        }}
        title="Recheck old sales for Product List photo visibility"
      >
        {recheckingPhotos ? 'Rechecking...' : 'Recheck'}
      </button>}
    </div>
  );
}
