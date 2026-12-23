import { useEffect, useState } from 'react';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import { useToast } from '../context/ToastContext';
import {
  getDatabaseComparison,
  syncBrowserDatabase,
  syncMismatchedFileDatabase,
} from '../features/offline/databaseSync';
import {
  chooseDatabaseFolder,
  DEFAULT_DATABASE_PATH,
  getDatabaseFolder,
  getDatabaseFolderPath,
  importFolderDatabase,
  readFileDatabase,
  saveDatabaseFolderPath,
} from '../features/offline/fileDatabase';
import { getMeta, isBrowserOnline } from '../features/offline/offlineDB';
import { fetchMonthlyAttendance } from '../features/attendance/attendanceApi';
import { fetchChecklistDailyMonth } from '../features/checklist/checklistApi';
import { fetchEmployees } from '../features/employees/employeesApi';
import { getShopExchangeRatesLocalFirst, readShopExchangeRates } from '../features/sales/shopExchangeRates';
import { sbSelect } from '../db/supabaseRest';

const dateKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const normalizedName = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
const percent = (done, total) => (total ? `${Math.round((done / total) * 100)}%` : '—');

function ProgressCard({ label, done, total }) {
  const value = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div
      style={{
        flex: '0 1 210px',
        width: 210,
        maxWidth: '100%',
        minWidth: 150,
        padding: '7px 10px',
        border: '1px solid var(--border-mid)',
        borderRadius: 10,
        background: 'var(--bg-card-soft)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        <span>{label}</span>
        <span style={{ color: 'var(--gold-soft)' }}>{percent(done, total)}</span>
      </div>
      <div style={{ marginTop: 3, fontSize: 11, color: 'var(--text-muted)' }}>
        {done} / {total} days
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={100}
        style={{
          height: 5,
          marginTop: 6,
          borderRadius: 8,
          background: 'var(--border-mid)',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${value}%`,
            height: '100%',
            background: 'var(--gold-soft)',
            borderRadius: 8,
          }}
        />
      </div>
    </div>
  );
}

function shiftHours(row, date) {
  const shift = String(row.shift_type || '');
  if (shift === 'manual') {
    const start = String(row.manual_start_time || '').slice(0, 5);
    const hours = Number(row.manual_hours);
    if (!/^\d{2}:\d{2}$/.test(start) || !(hours > 0)) return 'Manual';
    const minutes = (Number(start.slice(0, 2)) * 60 + Number(start.slice(3)) + hours * 60) % 1440;
    return `${start} - ${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }
  const peak = [0, 5, 6].includes(date.getDay());
  return (
    {
      'FT-M': '06:00 - 15:00',
      'FT-E': '08:00 - 17:00',
      M: '06:00 - 12:00',
      E: '11:00 - 17:00',
      F: '07:00 - 16:00',
      all_day: '07:00 - 16:00',
      morning: peak ? '06:00 - 12:30' : '06:00 - 12:00',
      evening: peak ? '10:30 - 17:00' : '11:30 - 17:00',
    }[shift] || shift
  );
}

export default function HomePage() {
  const supportsFolder = typeof window !== 'undefined' && Boolean(window.showDirectoryPicker);
  const [folderName, setFolderName] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [comparison, setComparison] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [syncProgress, setSyncProgress] = useState(null);
  const [status, setStatus] = useState('');
  const [rates, setRates] = useState(readShopExchangeRates);
  const [staffSummary, setStaffSummary] = useState(null);
  const [staffError, setStaffError] = useState('');
  const databaseMatched = supportsFolder && comparison && !comparison.mismatch;
  const { showToast } = useToast();
  useEffect(() => {
    let active = true;
    const onDatabaseUpdated = (event) => {
      if (event.detail?.comparison) setComparison(event.detail.comparison);
    };
    window.addEventListener('offline-database-updated', onDatabaseUpdated);
    getDatabaseFolder().then((folder) => {
      if (!active) return;
      setFolderName(folder?.name || '');
      if (folder)
        getDatabaseFolderPath().then((path) => {
          if (active) setFolderPath(path);
        });
      if (folder && isBrowserOnline())
        getDatabaseComparison()
          .then((data) => {
            if (active) setComparison(data);
          })
          .catch(() => {
            if (active) setStatus('Database comparison unavailable.');
          });
    });
    return () => {
      active = false;
      window.removeEventListener('offline-database-updated', onDatabaseUpdated);
    };
  }, []);
  useEffect(() => {
    const updateRates = () => setRates(readShopExchangeRates());
    window.addEventListener('shop-exchange-rates-changed', updateRates);
    getShopExchangeRatesLocalFirst().then(setRates).catch(() => {});
    return () => window.removeEventListener('shop-exchange-rates-changed', updateRates);
  }, []);
  useEffect(() => {
    let active = true;
    const today = new Date();
    const year = today.getFullYear();
    const month = today.getMonth() + 1;
    const todayKey = dateKey(today);
    const startKey = `${year}-${String(month).padStart(2, '0')}-01`;
    const endKey = dateKey(new Date(year, month, 0));
    const loadCachedStaff = async () => {
      const saved = await readFileDatabase().catch(() => null);
      const [employees, schedules, attendance, checklists] = await Promise.all([
        saved?.employees ?? getMeta('employees_cache'),
        saved?.schedules ?? getMeta('schedules_cache'),
        saved?.monthlyAttendance ?? getMeta('monthly_attendance_cache', []),
        saved?.monthlyChecklist ?? getMeta('monthly_checklist_cache', []),
      ]);
      if (!Array.isArray(employees) || !Array.isArray(schedules)) throw new Error('STAFF_CACHE_MISSING');
      return [employees, schedules, attendance || [], checklists || []];
    };
    const loadStaff = async () => {
      try {
        return await loadCachedStaff();
      } catch (error) {
        if (!isBrowserOnline()) throw error;
      }
      try {
        return await Promise.all([
          fetchEmployees(),
          sbSelect('employee_schedules', {
            select: 'employee_id,work_date,shift_type,manual_start_time,manual_hours',
            filters: [
              { column: 'work_date', op: 'gte', value: startKey },
              { column: 'work_date', op: 'lte', value: endKey },
            ],
            limit: 1000,
          }),
          fetchMonthlyAttendance(year, month),
          fetchChecklistDailyMonth(year, month),
        ]);
      } catch (error) {
        if (/failed to fetch|networkerror|load failed/i.test(String(error?.message || error))) {
          return loadCachedStaff();
        }
        throw error;
      }
    };
    loadStaff()
      .then(([employees, schedules, attendance, checklists]) => {
        if (!active) return;
        const staffById = new Map(
          employees.map((employee) => [
            String(employee.id),
            employee.english_name || employee.korean_name || String(employee.id),
          ])
        );
        const present = new Set(
          attendance.map(
            (row) =>
              `${normalizedName(row.employee_name)}|${String(row.attendance_time || '').slice(0, 10)}`
          )
        );
        const scheduledByStaff = new Map();
        for (const row of schedules) {
          const name = staffById.get(String(row.employee_id));
          if (!name) continue;
          const key = normalizedName(name);
          if (!scheduledByStaff.has(key))
            scheduledByStaff.set(key, { name, days: new Set(), attended: new Set() });
          const entry = scheduledByStaff.get(key);
          entry.days.add(row.work_date);
          if (row.work_date <= todayKey && present.has(`${key}|${row.work_date}`))
            entry.attended.add(row.work_date);
        }
        const todayStaff = schedules
          .filter((row) => row.work_date === todayKey)
          .map((row) => ({
            name: staffById.get(String(row.employee_id)) || 'Unknown',
            hours: shiftHours(row, today),
          }));
        const workDates = new Set(schedules.map((row) => row.work_date));
        const completed = checklists.filter(
          (row) =>
            row.check_date <= todayKey &&
            workDates.has(row.check_date) &&
            Array.isArray(row.employees?._shared?.checked_items) &&
            new Set(row.employees._shared.checked_items).size >= Number(row.total_count || 10)
        ).length;
        setStaffSummary({
          todayStaff,
          staff: [...scheduledByStaff.values()],
          checklistDone: completed,
          checklistDays: workDates.size,
        });
      })
      .catch(() => {
        if (active) setStaffError('Staff summary unavailable. Check the connection and reload.');
      });
    return () => {
      active = false;
    };
  }, []);
  const loadDataFromFolder = async () => {
    if (loading) return;
    setLoading(true);
    setStatus('Loading data from folder...');
    try {
      const result = await importFolderDatabase({
        onProgress: ({ done, total }) => {
          setStatus(`Loading data... (${done}/${total} files)`);
        },
      });
      setStatus(`Data loaded: ${result.products} products, ${result.todaySales} sales.`);
      showToast('Data loaded from folder.');
      // Refresh folder info after loading
      getDatabaseFolder().then((folder) => {
        setFolderName(folder?.name || '');
        if (folder) getDatabaseFolderPath().then((path) => setFolderPath(path));
        if (folder && isBrowserOnline())
          getDatabaseComparison()
            .then((data) => setComparison(data))
            .catch(() => {});
      });
    } catch (error) {
      setStatus(error?.name === 'AbortError' ? '' : 'Check products.json or use Change Folder to select the data folder.');
    } finally {
      setLoading(false);
    }
  };

  const connectFolder = async () => {
    try {
      const folder = await chooseDatabaseFolder();
      setFolderName(folder.name);
      setFolderPath(await getDatabaseFolderPath());
      setComparison(null);
      setStatus('Checking files in the selected folder...');
      if (isBrowserOnline()) {
        const data = await getDatabaseComparison();
        setComparison(data);
        setStatus(data.mismatch ? 'Missing or outdated files are marked red. Sync Database to update them.' : 'All database files match.');
      }
    } catch (error) {
      if (error?.name !== 'AbortError') setStatus('Choose proshop-offline with a data subfolder, or select the data folder directly.');
    }
  };
  const saveFolderPath = async () => {
    try {
      await saveDatabaseFolderPath(folderPath);
    } catch {
      setStatus('Could not save folder path.');
    }
  };
  const copyFolderPath = async () => {
    try {
      await saveDatabaseFolderPath(folderPath);
      await navigator.clipboard.writeText(folderPath.trim());
      showToast('Folder path copied.');
    } catch {
      setStatus('Could not copy folder path.');
    }
  };
  const syncDatabase = async () => {
    if (syncing) return;
    setSyncing(true);
    setSyncProgress({ percent: 0, stage: 'Refreshing data' });
    setStatus('Checking which data needs updating...');
    try {
      if (supportsFolder) {
        setStatus('Updating mismatched data...');
        const data = await syncMismatchedFileDatabase({
          requestPermission: true,
          onProgress: setSyncProgress,
        });
        setComparison(data);
      } else {
        setStatus('Syncing mobile data and photos...');
        await syncBrowserDatabase({ onProgress: setSyncProgress });
      }
      setStatus('Local database updated.');
      showToast('offline database updated.');
    } catch (error) {
      setStatus(
        error?.message === 'FOLDER_PERMISSION_REQUIRED'
          ? 'Folder permission is required. Choose the PC folder again.'
          : 'Database sync failed. Check the connection and retry.'
      );
    } finally {
      setSyncing(false);
    }
  };
  return (
    <div className="page-root">
      <Card title="💱 System Exchange Rates">
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 14 }}>
          <span>
            1 PHP ={' '}
            {rates.krw
              ? Number(rates.krw).toLocaleString('en-US', { maximumFractionDigits: 2 })
              : '—'}{' '}
            KRW
          </span>
          <span>
            1 USD ={' '}
            {rates.usd
              ? Number(rates.usd).toLocaleString('en-US', { maximumFractionDigits: 2 })
              : '—'}{' '}
            PHP
          </span>
        </div>
      </Card>
      <Card
        title="👥 Today’s Staff"
        subtitle={`${dateKey(new Date())} · ${new Date().toLocaleDateString('en-US', { weekday: 'long' })}`}
      >
        {staffError && <div role="status">{staffError}</div>}
        {!staffError && !staffSummary && <div>Loading staff schedule…</div>}
        {staffSummary && (
          <>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {staffSummary.todayStaff.length ? (
                staffSummary.todayStaff.map((row, index) => (
                  <div
                    key={`${row.name}-${index}`}
                    style={{
                      flex: '0 1 180px',
                      padding: '8px 12px',
                      border: '1px solid var(--gold-soft)',
                      borderRadius: 10,
                      background: 'var(--bg-card-soft)',
                    }}
                  >
                    <strong style={{ color: 'var(--gold-soft)' }}>{row.name}</strong>
                    <div style={{ marginTop: 3, fontSize: 12 }}>🕒 {row.hours}</div>
                  </div>
                ))
              ) : (
                <div>No staff scheduled today.</div>
              )}
            </div>
            <div
              style={{
                display: 'flex',
                gap: 10,
                flexWrap: 'wrap',
                marginTop: 10,
                alignItems: 'flex-start',
              }}
            >
              <div>
                <div
                  style={{
                    marginBottom: 5,
                    color: 'var(--gold-soft)',
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  Monthly attendance
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {staffSummary.staff.length ? (
                    staffSummary.staff.map((row) => (
                      <ProgressCard
                        key={row.name}
                        label={row.name}
                        done={row.attended.size}
                        total={row.days.size}
                      />
                    ))
                  ) : (
                    <span>—</span>
                  )}
                </div>
              </div>
              <div>
                <div
                  style={{
                    marginBottom: 5,
                    color: 'var(--gold-soft)',
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  Team daily checklist this month
                </div>
                <ProgressCard
                  label="Checklist completed"
                  done={staffSummary.checklistDone}
                  total={staffSummary.checklistDays}
                />
              </div>
            </div>
          </>
        )}
      </Card>
      <Card
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            💾 Offline Database
            {comparison && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '3px 8px',
                  borderRadius: 999,
                  border: `1px solid ${comparison.mismatch ? '#8c454b' : '#20613e'}`,
                  background: comparison.mismatch ? '#3e2028' : '#10291d',
                  color: comparison.mismatch ? '#f1a6a9' : '#42d982',
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: 0,
                  textTransform: 'none',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{ width: 7, height: 7, borderRadius: '50%', background: 'currentColor' }}
                />
                {comparison.mismatch ? 'Sync needed' : 'Matched'}
              </span>
            )}
          </span>
        }
        className="offline-database-card"
      >
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            variant="primary"
            size="sm"
            type="button"
            onClick={syncDatabase}
            disabled={(supportsFolder && !folderName) || !isBrowserOnline() || syncing}
            loading={syncing}
            style={{
              width: 'auto',
              flex: '0 0 auto',
              ...(databaseMatched
                ? {
                    background: '#555866',
                    borderColor: '#555866',
                    color: '#fff',
                    boxShadow: 'none',
                  }
                : {}),
            }}
          >
            🔄 {supportsFolder ? 'Sync Database' : 'Sync Mobile Data'}
          </Button>
          {supportsFolder && folderName && (
            <>
              <input
                id="database-folder-path"
                aria-label="Windows folder path"
                type="text"
                value={folderPath}
                onChange={(event) => setFolderPath(event.target.value)}
                onBlur={saveFolderPath}
                placeholder={DEFAULT_DATABASE_PATH}
                style={{
                  flex: '0 1 280px',
                  minWidth: 180,
                  padding: '6px 9px',
                  color: 'var(--text-main)',
                  background: 'var(--bg-card-soft)',
                  border: '1px solid var(--border-mid)',
                  borderRadius: 8,
                  fontSize: 12,
                }}
              />
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={copyFolderPath}
                disabled={!folderPath.trim()}
                style={{ width: 'auto', flex: '0 0 auto' }}
              >
                Copy Path
              </Button>
            </>
          )}
          {supportsFolder && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={loadDataFromFolder}
              loading={loading}
              disabled={loading}
              style={{ width: 'auto', flex: '0 0 auto' }}
            >
              📥 Load Data
            </Button>
          )}
          {supportsFolder && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={connectFolder}
              disabled={loading || syncing}
              style={{ width: 'auto', flex: '0 0 auto' }}
            >
              📂 {folderName ? 'Change Folder' : `Choose Folder (${DEFAULT_DATABASE_PATH})`}
            </Button>
          )}
        </div>
        {comparison && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              marginTop: 10,
              alignItems: 'center',
            }}
          >
            {[
              ['Products', 'products'],
              ['Inventory', 'inventories'],
              ['Guides', 'guides'],
              ['Today sales', 'todaySales'],
              ['Yesterday sales', 'yesterdaySales'],
              ['Staff', 'employees'],
              ['Schedules', 'schedules'],
              ['Attendance logs', 'attendance'],
              ['Checklist records', 'checklist'],
              ['Stock checks', 'stockChecks'],
              ['Photos', 'photos'],
            ].map(([label, key]) => {
              const localCount = key === 'photos' ? comparison.photoFiles : comparison.local[key];
              const onlineCount = comparison.online[key];
              const matched = localCount === onlineCount && !comparison.missingKeys?.includes(key);
              return (
                <span
                  key={key}
                  style={{
                    padding: '5px 9px',
                    borderRadius: 8,
                    border: `1px solid ${matched ? '#405c82' : '#875052'}`,
                    background: matched ? '#263b58' : '#633438',
                    fontSize: 12,
                    color: '#fff',
                  }}
                >
                  <strong>{label}</strong> {localCount}/{onlineCount}
                </span>
              );
            })}
          </div>
        )}
        {status && (
          <div role="status" style={{ marginTop: 6, color: 'var(--text-muted)', fontSize: 12 }}>
            {status}
          </div>
        )}
        {syncing && syncProgress && (
          <div
            role="progressbar"
            aria-label="Database sync"
            aria-valuenow={syncProgress.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            style={{ marginTop: 8, fontSize: 12 }}
          >
            <div>
              {syncProgress.stage} · {syncProgress.percent}%
            </div>
            <div
              style={{
                height: 6,
                marginTop: 5,
                borderRadius: 6,
                background: 'var(--border-mid)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${syncProgress.percent}%`,
                  background: 'var(--gold-soft)',
                  transition: 'width 0.2s',
                }}
              />
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
