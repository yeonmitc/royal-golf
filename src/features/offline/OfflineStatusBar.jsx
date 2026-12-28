// src/features/offline/OfflineStatusBar.jsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import Button from '../../components/common/Button';
import Modal from '../../components/common/Modal';
import { chooseDatabaseFolder } from './fileDatabase';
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
  syncAllOfflineToServer,
} from './offlineSync';
import {
  countUnsyncedStockChecks,
  countUnsyncedOfflineAttendance,
  countUnsyncedOfflineChecklist,
} from './offlineDB';
import { checkSupabaseConnection } from '../../db/supabaseRest';
import queryClient from '../../providers/queryClient';
import { setBackendReachable } from './networkUtils';
import { getPendingSaleEdits, syncPendingSaleEdits } from './guideQueue';
import { countUnsyncedOfflineRefunds } from './refundQueue';
import { syncOfflineRefundsToServer } from './syncRefunds';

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

function salesSyncFailureReason(result) {
  const details = [result?.error, ...(result?.errors || []).map((item) => item.error)]
    .filter(Boolean).join(' ').toLowerCase();
  if (/stock|inventory|p0001/.test(details)) return 'Insufficient stock for an offline sale.';
  if (/network|fetch|abort|timeout|offline|unreachable/.test(details)) return 'The server connection was interrupted.';
  if (/permission|unauthorized|forbidden|jwt|401|403/.test(details)) return 'Server access was denied.';
  if (/verif/.test(details)) return 'The saved sale could not be verified on the server.';
  if (/group/.test(details)) return 'The sale group could not be saved on the server.';
  return 'The server could not save an offline sale.';
}

function queuedChangeFailureReason(result) {
  const details = [result?.error, ...(result?.errors || []).map((item) => item.error || item)]
    .filter(Boolean).join(' ').toLowerCase();
  if (/sale_not_synced/.test(details)) return 'The sale has not synced to the server yet.';
  if (/network|fetch|abort|timeout|offline|unreachable/.test(details)) return 'The server connection was interrupted.';
  if (/permission|unauthorized|forbidden|jwt|401|403/.test(details)) return 'Server access was denied.';
  if (/stock|inventory|p0001/.test(details)) return 'There is not enough stock.';
  if (/sale_not_found/.test(details)) return 'The sale could not be found on the server.';
  return 'The server could not save this change.';
}

export default function OfflineStatusBar() {
  const { showToast, showToastTyped } = useToast();
  const [online, setOnline] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingEdits, setPendingEdits] = useState(0);
  const [pendingRefunds, setPendingRefunds] = useState(0);
  const [pendingChecks, setPendingChecks] = useState(0);
  const [pendingAttendance, setPendingAttendance] = useState(0);
  const [pendingChecklist, setPendingChecklist] = useState(0);
  const [syncedAt, setSyncedAt] = useState(null);
  const [syncStatus, setSyncStatus] = useState('unknown');
  const [cachedCount, setCachedCount] = useState(0);
  const [syncingSales, setSyncingSales] = useState(false);
  const [syncingChecks, setSyncingChecks] = useState(false);
  const [syncingMisc, setSyncingMisc] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [folderPickerBusy, setFolderPickerBusy] = useState(false);
  const [folderPickerError, setFolderPickerError] = useState('');
  const firstRun = useRef(true);
  const wasOnline = useRef(false);
  const bgStarted = useRef(false);

  const refreshCounts = useCallback(async () => {
    try {
      const [n, checks, status, att, chk, edits, refunds] = await Promise.all([
        countPendingOfflineSales(),
        countUnsyncedStockChecks(),
        getProductsSyncStatus(),
        countUnsyncedOfflineAttendance(),
        countUnsyncedOfflineChecklist(),
        getPendingSaleEdits(),
        countUnsyncedOfflineRefunds(),
      ]);
      setPendingCount(Number(n || 0));
      setPendingEdits(edits.length);
      setPendingRefunds(Number(refunds || 0));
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
    window.addEventListener('offline-sale-edit-queue-updated', refreshCounts);
    return () => {
      clearInterval(t);
      window.removeEventListener('offline-sale-edit-queue-updated', refreshCounts);
    };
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

  // Show Online only after the database endpoint actually responds.
  useEffect(() => {
    let active = true;
    const checkConnection = async () => {
      if (navigator.onLine === false) { if (active) setOnline(false); return; }
      try {
        setBackendReachable(null);
        await checkSupabaseConnection();
        setBackendReachable(true);
        if (active) setOnline(true);
      } catch {
        setBackendReachable(false);
        if (active) setOnline(false);
      }
    };
    const onOnline = () => { setBackendReachable(null); checkConnection(); refreshCounts(); };
    const onOffline = () => {
      setBackendReachable(false);
      setOnline(false);
      showToast('You can continue selling products while offline.');
      refreshCounts();
    };
    const onBackendReachability = (event) => setOnline(event.detail === true && navigator.onLine !== false);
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
    checkConnection();
    const onDatabaseUpdated = () => showToast('offline database updated.');
    const onFolderUnavailable = () => {
      setFolderPickerError('');
      setFolderPickerOpen(true);
    };
    window.addEventListener('offline-database-updated', onDatabaseUpdated);
    window.addEventListener('royal-offline-folder-unavailable', onFolderUnavailable);
    window.addEventListener('offline', onOffline);
    window.addEventListener('royal-backend-reachability', onBackendReachability);
    window.addEventListener('royal-inventory-db-blocked', onDbBlocked);
    window.addEventListener('royal-inventory-db-update-required', onDbUpdateRequired);
    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline-database-updated', onDatabaseUpdated);
      window.removeEventListener('royal-offline-folder-unavailable', onFolderUnavailable);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('royal-backend-reachability', onBackendReachability);
      window.removeEventListener('royal-inventory-db-blocked', onDbBlocked);
      window.removeEventListener('royal-inventory-db-update-required', onDbUpdateRequired);
    };
  }, [showToast, refreshCounts]);

  const reconnectFolder = async () => {
    if (folderPickerBusy) return;
    setFolderPickerBusy(true);
    setFolderPickerError('');
    try {
      await chooseDatabaseFolder();
      setFolderPickerOpen(false);
      showToast('PC folder connected. Local data refresh will retry automatically.');
    } catch (error) {
      if (error?.name !== 'AbortError') {
        setFolderPickerError('Could not open this folder. Select proshop-offline or its data folder.');
      }
    } finally {
      setFolderPickerBusy(false);
    }
  };

  // Mobile browsers may miss the online event or fire it before the server responds.
  // Retry while the status is offline, even when there are no pending changes.
  useEffect(() => {
    if (online) return;
    const retryConnection = async () => {
      if (navigator.onLine === false) return;
      try {
        setBackendReachable(null);
        await checkSupabaseConnection();
        setBackendReachable(true);
        setOnline(true);
      } catch {
        setBackendReachable(false);
      }
    };
    const timer = setInterval(retryConnection, 15 * 1000);
    const onVisible = () => { if (document.visibilityState === 'visible') retryConnection(); };
    document.addEventListener('visibilitychange', onVisible);
    retryConnection();
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [online]);

  useEffect(() => {
    if (!online) { wasOnline.current = false; return; }
    if (wasOnline.current) return;
    wasOnline.current = true;
    syncAllOfflineToServer()
      .then((results) => {
        if (results?.sales?.failed > 0 || results?.sales?.error) {
          const failed = Number(results.sales.failed || 0);
          showToastTyped({
            type: 'error',
            code: 'OFFLINE_SYNC_FAILED',
            message: `Auto sync failed${failed ? ` for ${failed} sale(s)` : ''}. ${salesSyncFailureReason(results.sales)} Use Sync to retry.`,
          });
        }
        if (results?.saleEdits?.failed > 0 || results?.saleEdits?.error) {
          showToastTyped({
            type: 'error',
            code: 'SALE_UPDATE_FAILED',
            message: `Offline sale changes could not sync. ${queuedChangeFailureReason(results.saleEdits)} Use Sync to retry.`,
          });
        }
        if (results?.refunds?.failed > 0 || results?.refunds?.error) {
          showToastTyped({ type: 'error', code: 'OFFLINE_REFUND_SYNC_FAILED',
            message: `Offline refund could not sync. ${queuedChangeFailureReason(results.refunds)} Use Sync to retry.` });
        }
      })
      .catch((error) => {
        console.warn('[OfflineStatusBar] pending sync failed:', error);
        showToastTyped({
          type: 'error',
          code: 'OFFLINE_SYNC_FAILED',
          message: `Auto sync failed. ${salesSyncFailureReason({ error: error?.message })} Use Sync to retry.`,
        });
      })
      .finally(() => {
        queryClient.invalidateQueries({ queryKey: ['sales'] });
        queryClient.invalidateQueries({ queryKey: ['inventory'] });
        refreshCounts();
      });
  }, [online, refreshCounts, showToastTyped]);

  // On first render: refresh stale product cache and today's sales.
  // Pending offline queues are handled by the online-transition effect above.
  useEffect(() => {
    if (!online) return;
    if (!firstRun.current) return;
    firstRun.current = false;
    (async () => {
      try {
        const status = await getProductsSyncStatus();
        const stamp = status?.syncedAt ? Date.parse(String(status.syncedAt)) : 0;
        const isEmptyCache = (status?.cachedCount || 0) === 0;
        const isStale = !stamp || Date.now() - stamp >= STALE_MS;
        if (isEmptyCache || isStale) {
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
      }
    })();
  }, [online, refreshCounts]);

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

  const handleSyncEdits = async () => {
    if (!online || syncingSales) return;
    setSyncingSales(true);
    try {
      const result = await syncPendingSaleEdits();
      if (result.failed) {
        showToastTyped({ type: 'error', code: 'SALE_UPDATE_FAILED', message: `${result.failed} sale change(s) could not sync. ${queuedChangeFailureReason(result)} Try Sync again.` });
      } else {
        showToast('Sale changes synced.');
      }
      queryClient.invalidateQueries({ queryKey: ['sales'] });
    } catch {
      showToastTyped({ type: 'error', code: 'SALE_UPDATE_FAILED', message: 'Sale changes could not sync. Try Sync again.' });
    } finally {
      await refreshCounts();
      setSyncingSales(false);
    }
  };

  const handleSyncRefunds = async () => {
    if (!online || syncingSales) return;
    setSyncingSales(true);
    try {
      const result = await syncOfflineRefundsToServer();
      if (result.failed) showToastTyped({ type: 'error', code: 'OFFLINE_REFUND_SYNC_FAILED',
        message: `${result.failed} refund(s) could not sync. ${queuedChangeFailureReason(result)} Try Sync again.` });
      else showToast('Refunds synced.');
      queryClient.invalidateQueries({ queryKey: ['sales'] });
    } catch {
      showToastTyped({ type: 'error', code: 'OFFLINE_REFUND_SYNC_FAILED',
        message: 'Refunds could not sync. Try Sync again.' });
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

      {pendingCount > 0 && (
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

      {pendingEdits > 0 && (
        <button type="button" onClick={handleSyncEdits} disabled={!online || syncingSales}
          style={{ padding: '4px 12px', borderRadius: 999, border: '1px solid #f59e0b', background: '#3a2a10', color: '#fcd34d', fontSize: 12, fontWeight: 700 }}>
          {syncingSales ? 'Syncing...' : `Sync ${pendingEdits} Change${pendingEdits === 1 ? '' : 's'}`}
        </button>
      )}

      {pendingRefunds > 0 && (
        <button type="button" onClick={handleSyncRefunds} disabled={!online || syncingSales}
          style={{ padding: '4px 12px', borderRadius: 999, border: '1px solid #f59e0b', background: '#3a2a10', color: '#fcd34d', fontSize: 12, fontWeight: 700 }}>
          {syncingSales ? 'Syncing...' : `Sync ${pendingRefunds} Refund${pendingRefunds === 1 ? '' : 's'}`}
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

      <Modal
        open={folderPickerOpen}
        title="Reconnect offline data folder"
        size="content"
        onClose={() => setFolderPickerOpen(false)}
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setFolderPickerOpen(false)} disabled={folderPickerBusy}>Later</Button>
            <Button variant="primary" size="sm" onClick={reconnectFolder} loading={folderPickerBusy}>Choose folder</Button>
          </>
        }
      >
        <p>The saved PC folder cannot be opened. Online data is still available. Choose the same proshop-offline folder or its data folder to resume automatic local saving.</p>
        {folderPickerError && <p role="alert" style={{ color: '#ef4444' }}>{folderPickerError}</p>}
      </Modal>

    </div>
  );
}
