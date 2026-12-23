import { sbSelect } from '../../db/supabaseRest';
import { refreshInventorySalesQuantities } from '../products/leastSoldProducts';
import { countPhotoFiles, fileDatabaseCounts, getMissingFileDatabaseTables, readFileDatabase, writeFileDatabase } from './fileDatabase';
import { getMeta, isBrowserOnline, setMeta } from './offlineDB';
import { refreshAllData, syncProductsToCache, syncTodaySalesToCache } from './offlineSync';
import { getGuides } from '../guides/guideApi';
import { saveProductPhotos } from './photoCache';
import { fetchMonthlyAttendance } from '../attendance/attendanceApi';
import { fetchChecklistDailyMonth } from '../checklist/checklistApi';
import { fetchEmployees } from '../employees/employeesApi';
import { getSalesHistoryFilteredResult } from '../sales/salesApiSupabase';
import { fetchShopExchangeRates } from '../sales/shopExchangeRates';

async function fetchAllRows(table, options = {}) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await sbSelect(table, { ...options, limit: 1000, offset });
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

function monthBounds(now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`;
  const nextMonth = new Date(year, month, 1);
  const nextMonthStart = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-01`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayDate = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  return { year, month, monthStart, monthEnd, nextMonthStart, yesterdayDate };
}

async function fetchReferenceData(keys = null, syncDate = new Date()) {
  const { year, month, monthStart, monthEnd, nextMonthStart, yesterdayDate } = monthBounds(syncDate);
  const needed = (key) => !keys || keys.includes(key);
  const [employees, schedules, monthlyAttendance, monthlyChecklist, yesterdaySales, attendance, checklist, errorStocks, exchangeRates] = await Promise.all([
    needed('employees') ? fetchEmployees({ refresh: true }) : [],
    needed('schedules') ? sbSelect('employee_schedules', { select: 'employee_id,work_date,shift_type,manual_start_time,manual_hours', filters: [{ column: 'work_date', op: 'gte', value: monthStart }, { column: 'work_date', op: 'lte', value: monthEnd }], limit: 1000 }) : [],
    needed('monthlyAttendance') ? fetchMonthlyAttendance(year, month, { refresh: true }) : [],
    needed('monthlyChecklist') ? fetchChecklistDailyMonth(year, month, { refresh: true }) : [],
    needed('yesterdaySales') ? getSalesHistoryFilteredResult({ fromDate: yesterdayDate, toDate: yesterdayDate }).then((result) => result.rows) : [],
    needed('attendance') ? fetchAllRows('attendance_logs', { filters: [{ column: 'attendance_time', op: 'gte', value: `${monthStart}T00:00:00` }, { column: 'attendance_time', op: 'lt', value: `${nextMonthStart}T00:00:00` }] }) : [],
    needed('checklist') ? fetchAllRows('checklist_daily', { filters: [{ column: 'check_date', op: 'gte', value: monthStart }, { column: 'check_date', op: 'lte', value: monthEnd }] }) : [],
    needed('errorStocks') ? fetchAllRows('erro_stock') : [],
    needed('exchangeRates') ? fetchShopExchangeRates() : null,
  ]);
  return { employees, schedules, monthlyAttendance, monthlyChecklist, yesterdaySales, yesterdayDate, attendance, checklist, errorStocks, exchangeRates };
}

function todayKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function tomorrowKey() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
}

export async function getDatabaseComparison() {
  const snapshot = await readFileDatabase();
  const local = fileDatabaseCounts(snapshot);
  const [products, inventories, guides, sales, reference] = await Promise.all([
    sbSelect('products', { select: 'code,photo_path', limit: 5000 }),
    sbSelect('inventories', { select: 'code', limit: 5000 }),
    sbSelect('guides', {
      select: 'id',
      filters: [{ column: 'is_active', op: 'eq', value: true }],
      limit: 5000,
    }),
    sbSelect('sales', {
      select: 'id',
      filters: [
        { column: 'sold_at', op: 'gte', value: `${todayKey()}T00:00:00` },
        { column: 'sold_at', op: 'lt', value: `${tomorrowKey()}T00:00:00` },
      ],
      limit: 5000,
    }),
    fetchReferenceData(),
  ]);
  const online = {
    products: products.length,
    inventories: inventories.length,
    guides: guides.length,
    todaySales: sales.length,
    photos: products.filter((row) => row.photo_path).length,
    employees: reference.employees.length,
    schedules: reference.schedules.length,
    monthlyAttendance: reference.monthlyAttendance.length,
    monthlyChecklist: reference.monthlyChecklist.length,
    yesterdaySales: reference.yesterdaySales.length,
    attendance: reference.attendance.length,
    checklist: reference.checklist.length,
    stockChecks: inventories.length,
  };
  const photoFiles = await countPhotoFiles();
  const missingKeys = getMissingFileDatabaseTables(snapshot);
  const ratesMatch = Number(snapshot?.exchangeRates?.krw) === Number(reference.exchangeRates.krw)
    && Number(snapshot?.exchangeRates?.usd) === Number(reference.exchangeRates.usd);
  const mismatch = missingKeys.length > 0 || Object.keys(online).some((key) => online[key] !== local[key]) || photoFiles < online.photos || !ratesMatch;
  return { local, online, photoFiles, ratesMatch, missingKeys, mismatch, syncedAt: snapshot?.syncedAt || null };
}

export async function syncFileDatabase({ requestPermission = false, onProgress, scheduledFolder, syncDate = new Date() } = {}) {
  if (!isBrowserOnline()) throw new Error('OFFLINE');
  onProgress?.({ percent: 0, stage: 'Refreshing data' });
  const result = await refreshAllData({ salesDateKey: todayKey(syncDate) });
  if (result.products?.error || result.guides?.error || result.todaySales?.error) {
    throw new Error('SERVER_SYNC_INCOMPLETE');
  }
  await refreshInventorySalesQuantities();
  const referenceData = await fetchReferenceData(null, syncDate);
  await setMeta('yesterday_sales_cache', referenceData.yesterdaySales);
  await setMeta('yesterday_sales_cache_date', referenceData.yesterdayDate);
  onProgress?.({ percent: 35, stage: 'Saving photos' });
  const photos = await saveProductPhotos(({ done, total }) => {
    onProgress?.({ percent: 35 + Math.round((done / Math.max(total, 1)) * 30), stage: 'Saving photos' });
  }, { refreshProducts: false });
  if (photos.failed) throw new Error(`PHOTO_SYNC_FAILED:${photos.failed}`);
  onProgress?.({ percent: 65, stage: 'Writing PC files' });
  await writeFileDatabase({ requestPermission, scheduledFolder, referenceData, onProgress: ({ done, total }) => {
    onProgress?.({ percent: 65 + Math.round((done / Math.max(total, 1)) * 30), stage: 'Writing PC files' });
  } });
  onProgress?.({ percent: 95, stage: 'Checking database' });
  const comparison = await getDatabaseComparison();
  onProgress?.({ percent: 100, stage: 'Complete' });
  return comparison;
}

export async function syncMismatchedFileDatabase({ requestPermission = false, onProgress } = {}) {
  if (!isBrowserOnline()) throw new Error('OFFLINE');
  const syncDate = new Date();
  onProgress?.({ percent: 0, stage: 'Checking database' });
  if (!await readFileDatabase()) return syncFileDatabase({ requestPermission, onProgress, syncDate });
  const comparison = await getDatabaseComparison();
  const missingKeys = getMissingFileDatabaseTables(await readFileDatabase());
  const mismatches = [...new Set([
    ...Object.keys(comparison.online).filter((key) => comparison.local[key] !== comparison.online[key]),
    ...missingKeys,
  ])];
  const needsPhotos = mismatches.includes('photos') || comparison.photoFiles < comparison.online.photos;
  const needsRates = !comparison.ratesMatch;
  const keys = new Set(['todaySales', 'yesterdaySales']);
  missingKeys.forEach((key) => keys.add(key));
  const referenceData = { yesterdayDate: monthBounds(syncDate).yesterdayDate };
  onProgress?.({ percent: 15, stage: 'Refreshing today and yesterday sales' });
  const todayResult = await syncTodaySalesToCache({ dateKey: todayKey(syncDate) });
  if (todayResult.error) throw new Error('SERVER_SYNC_INCOMPLETE');
  const yesterdayResult = await fetchReferenceData(['yesterdaySales'], syncDate);
  referenceData.yesterdaySales = yesterdayResult.yesterdaySales;
  await setMeta('yesterday_sales_cache', yesterdayResult.yesterdaySales);
  await setMeta('yesterday_sales_cache_date', referenceData.yesterdayDate);
  const needsProducts = mismatches.some((key) => ['products', 'inventories', 'stockChecks', 'photos'].includes(key));
  if (needsProducts) {
    onProgress?.({ percent: 10, stage: 'Refreshing products and inventory' });
    await syncProductsToCache({ force: true });
    mismatches.filter((key) => ['products', 'inventories', 'stockChecks'].includes(key)).forEach((key) => keys.add(key));
    if (mismatches.includes('photos')) keys.add('products');
    const errorStocks = await fetchAllRows('erro_stock');
    referenceData.errorStocks = errorStocks;
  }
  if (mismatches.includes('guides')) {
    onProgress?.({ percent: 20, stage: 'Refreshing guides' });
    await getGuides({ refresh: true });
    keys.add('guides');
  }
  const referenceKeys = ['employees', 'schedules', 'monthlyAttendance', 'monthlyChecklist', 'attendance', 'checklist'];
  if (mismatches.some((key) => referenceKeys.includes(key))) {
    onProgress?.({ percent: 35, stage: 'Refreshing staff and records' });
    const reference = await fetchReferenceData(mismatches.filter((key) => referenceKeys.includes(key)), syncDate);
    for (const key of referenceKeys) {
      if (mismatches.includes(key)) {
        referenceData[key] = reference[key];
        keys.add(key);
      }
    }
  }
  if (needsRates) {
    referenceData.exchangeRates = await fetchShopExchangeRates();
    keys.add('exchangeRates');
  }
  if (needsPhotos) {
    onProgress?.({ percent: 45, stage: 'Saving missing photos' });
    const photos = await saveProductPhotos(null, { refreshProducts: false });
    if (photos.failed) throw new Error(`PHOTO_SYNC_FAILED:${photos.failed}`);
  }
  onProgress?.({ percent: 65, stage: 'Writing changed PC files' });
  await writeFileDatabase({ requestPermission, referenceData, keys: [...keys], writePhotos: needsPhotos, onProgress: ({ done, total }) => {
    onProgress?.({ percent: 65 + Math.round((done / Math.max(total, 1)) * 30), stage: 'Writing changed PC files' });
  } });
  onProgress?.({ percent: 95, stage: 'Checking database' });
  const updated = await getDatabaseComparison();
  onProgress?.({ percent: 100, stage: 'Complete' });
  return updated;
}

export async function syncBrowserDatabase({ onProgress } = {}) {
  if (!isBrowserOnline()) throw new Error('OFFLINE');
  const syncDate = new Date();
  onProgress?.({ percent: 0, stage: 'Refreshing data' });
  const result = await refreshAllData({ salesDateKey: todayKey(syncDate) });
  if (result.products?.error || result.guides?.error || result.todaySales?.error) throw new Error('SERVER_SYNC_INCOMPLETE');
  if (!Array.isArray(await getMeta('rg_guides_cache'))) throw new Error('GUIDE_CACHE_SAVE_FAILED');
  await refreshInventorySalesQuantities();

  const { employees, schedules } = await fetchReferenceData(['employees', 'schedules'], syncDate);
  await setMeta('employees_cache', employees);
  await setMeta('schedules_cache', schedules);
  if (!Array.isArray(await getMeta('employees_cache')) || !Array.isArray(await getMeta('schedules_cache'))) {
    throw new Error('STAFF_CACHE_SAVE_FAILED');
  }

  const { yesterdayDate } = monthBounds(syncDate);
  const { rows: yesterdayRows } = await getSalesHistoryFilteredResult({ fromDate: yesterdayDate, toDate: yesterdayDate });
  await setMeta('yesterday_sales_cache', yesterdayRows);
  await setMeta('yesterday_sales_cache_date', yesterdayDate);
  if (await getMeta('today_sales_date') !== todayKey(syncDate)
    || await getMeta('yesterday_sales_cache_date') !== yesterdayDate
    || !Array.isArray(await getMeta('yesterday_sales_cache'))) {
    throw new Error('SALES_CACHE_SAVE_FAILED');
  }

  onProgress?.({ percent: 35, stage: 'Saving photos' });
  const photos = await saveProductPhotos(({ done, total }) => {
    onProgress?.({ percent: 35 + Math.round((done / Math.max(total, 1)) * 65), stage: 'Saving photos' });
  }, { refreshProducts: false });
  if (photos.failed) throw new Error(`PHOTO_SYNC_FAILED:${photos.failed}`);
  onProgress?.({ percent: 100, stage: 'Complete' });
}
