import db from '../../db/dexieClient';
import { getPhotoPublicUrl } from '../../db/supabaseRest';
import { getMeta } from './offlineDB';
import { PHOTO_CACHE_NAME } from './photoCache';

const HANDLE_KEY = 'shop_database_folder';
const TABLE_FILES = {
  products: 'products.json',
  inventories: 'inventories.json',
  guides: 'guides.json',
  todaySales: 'today_sales.json',
  salesQuantities: 'sales_quantities.json',
  pendingSales: 'pending_sales.json',
  stockChecks: 'stock_checks.json',
  attendance: 'attendance.json',
  checklist: 'checklist.json',
  pendingStockChecks: 'pending_stock_checks.json',
  pendingAttendance: 'pending_attendance.json',
  pendingChecklist: 'pending_checklist.json',
  employees: 'employees.json',
  schedules: 'employee_schedules.json',
  monthlyAttendance: 'monthly_attendance.json',
  monthlyChecklist: 'monthly_checklist.json',
  yesterdaySales: 'yesterday_sales.json',
  exchangeRates: 'shop_exchange_rates.json',
};
const META_FILE = 'database_meta.json';

export async function getDatabaseFolder() {
  return (await db.table('offline_file_handles').get(HANDLE_KEY))?.handle || null;
}

export async function getDatabaseFolderPath() {
  return (await db.table('offline_file_handles').get(HANDLE_KEY))?.path || '';
}

export async function saveDatabaseFolderPath(path) {
  const row = await db.table('offline_file_handles').get(HANDLE_KEY);
  if (!row?.handle) throw new Error('FOLDER_NOT_SELECTED');
  await db.table('offline_file_handles').put({ ...row, path: String(path || '').trim() });
}

export async function chooseDatabaseFolder() {
  if (!window.showDirectoryPicker) throw new Error('FOLDER_PICKER_UNAVAILABLE');
  const previous = await getDatabaseFolder();
  const handle = await window.showDirectoryPicker({ mode: 'readwrite', ...(previous ? { startIn: previous } : {}) });
  await db.table('offline_file_handles').put({ key: HANDLE_KEY, handle, path: '' });
  return handle;
}

async function permittedFolder({ request = false } = {}) {
  const handle = await getDatabaseFolder();
  if (!handle) return null;
  const options = { mode: 'readwrite' };
  try {
    const permission = await handle.queryPermission(options);
    if (permission === 'granted') return handle;
    if (request && await handle.requestPermission(options) === 'granted') return handle;
  } catch { return null; }
  return null;
}

export async function hasDatabaseFolderPermission() {
  return Boolean(await permittedFolder());
}

export async function readFileDatabase() {
  const folder = await permittedFolder();
  if (!folder) return null;
  try {
    const readJson = async (name) => JSON.parse(await (await (await folder.getFileHandle(name)).getFile()).text());
    const meta = await readJson(META_FILE);
    if (meta.version !== 1) return null;
    const tables = await Promise.all(Object.values(TABLE_FILES).map(readJson));
    const snapshot = {
      ...meta,
      ...Object.fromEntries(Object.keys(TABLE_FILES).map((key, index) => [key, tables[index]])),
    };
    const inventoryByCode = new Map(snapshot.inventories.map((row) => [row.code, row]));
    snapshot.products = snapshot.products.map((row) => ({
      ...row,
      sizes_json: inventoryByCode.get(row.code) || null,
    }));
    return snapshot;
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

export async function refreshSaleFilesFromCache() {
  const folder = await permittedFolder();
  if (!folder) return false;
  const [products, todaySales, todayDate, salesQuantities] = await Promise.all([
    db.table('product_cache').toArray(),
    db.table('today_sales').toArray(),
    getMeta('today_sales_date', null),
    getMeta('inventory_sales_quantities', {}),
  ]);
  const inventories = products.flatMap((row) => {
    if (!row.sizes_json) return [];
    const inventory = typeof row.sizes_json === 'string' ? JSON.parse(row.sizes_json) : row.sizes_json;
    return [{ ...inventory, code: row.code }];
  });
  const files = {
    'products.json': products.map(({ sizes_json: _sizes, ...row }) => row),
    'inventories.json': inventories,
    'today_sales.json': todaySales,
    'sales_quantities.json': salesQuantities,
  };
  for (const [name, value] of Object.entries(files)) {
    const writer = await (await folder.getFileHandle(name, { create: true })).createWritable();
    await writer.write(JSON.stringify(value, null, 2));
    await writer.close();
  }
  const metaFile = await folder.getFileHandle(META_FILE);
  const meta = JSON.parse(await (await metaFile.getFile()).text());
  const writer = await metaFile.createWritable();
  await writer.write(JSON.stringify({ ...meta, todayDate }, null, 2));
  await writer.close();
  return true;
}

export async function writeFileDatabase({ requestPermission = false, onProgress, referenceData = {}, keys = null, writePhotos = true } = {}) {
  const folder = await permittedFolder({ request: requestPermission });
  if (!folder) throw new Error('FOLDER_PERMISSION_REQUIRED');
  const [products, todaySales, guides, salesQuantities, todayDate, pendingSales, pendingStockChecks, pendingAttendance, pendingChecklist] = await Promise.all([
    db.table('product_cache').toArray(),
    db.table('today_sales').toArray(),
    getMeta('rg_guides_cache', []),
    getMeta('inventory_sales_quantities', {}),
    getMeta('today_sales_date', null),
    db.table('offline_sales').toArray(),
    db.table('stock_checks').toArray(),
    db.table('offline_attendance').toArray(),
    db.table('offline_checklist').toArray(),
  ]);
  const snapshot = {
    version: 1,
    syncedAt: new Date().toISOString(),
    products: products.map(({ sizes_json: _sizes, ...row }) => row),
    inventories: products.flatMap((row) => {
      if (!row.sizes_json) return [];
      const inventory = typeof row.sizes_json === 'string' ? JSON.parse(row.sizes_json) : row.sizes_json;
      return [{ ...inventory, code: row.code }];
    }),
    guides,
    todaySales,
    todayDate,
    salesQuantities,
    pendingSales,
    stockChecks: products.filter((row) => row.sizes_json).map((row) => {
      const inventory = typeof row.sizes_json === 'string' ? JSON.parse(row.sizes_json) : row.sizes_json;
      const error = (referenceData.errorStocks || []).find((item) => item.code === row.code && !item.checked_at);
      return { code: row.code, check_status: inventory?.check_status || 'unchecked', check_updated_at: inventory?.check_updated_at || null, error_memo: error?.memo || '' };
    }),
    attendance: referenceData.attendance || [],
    checklist: referenceData.checklist || [],
    pendingStockChecks,
    pendingAttendance,
    pendingChecklist,
    employees: referenceData.employees || [],
    schedules: referenceData.schedules || [],
    monthlyAttendance: referenceData.monthlyAttendance || [],
    monthlyChecklist: referenceData.monthlyChecklist || [],
    yesterdaySales: referenceData.yesterdaySales || [],
    exchangeRates: referenceData.exchangeRates || null,
  };
  const previous = await readFileDatabase();
  const photoCount = products.filter((row) => row.photo_path).length * 2;
  const totalSteps = Object.keys(TABLE_FILES).length + photoCount + 2;
  let doneSteps = 0;
  const advance = () => { doneSteps++; onProgress?.({ done: doneSteps, total: totalSteps }); };
  const writeText = async (name, content) => {
    const file = await folder.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    try {
      await writer.write(content);
      await writer.close();
    } catch (error) {
      await writer.abort();
      throw error;
    }
  };
  for (const [key, name] of Object.entries(TABLE_FILES).filter(([key]) => !keys || keys.includes(key))) {
    await writeText(name, JSON.stringify(snapshot[key], null, 2));
    advance();
  }
  const photosFolder = writePhotos ? await folder.getDirectoryHandle('photos', { create: true }) : null;
  const photoCache = writePhotos ? await caches.open(PHOTO_CACHE_NAME) : null;
  const previousProducts = new Map((previous?.products || []).map((row) => [row.code, row]));
  for (const product of writePhotos ? products : []) {
    if (!product.photo_path) continue;
    const old = previousProducts.get(product.code);
    const changed = old?.photo_path !== product.photo_path || old?.photo_updated_at !== product.photo_updated_at;
    for (const [suffix, path] of [
      ['', product.photo_path],
      ['_thumb', product.photo_path.replace(/[^/]+$/, 'thumb.webp')],
    ]) {
      const name = `${String(product.code).replace(/[^a-zA-Z0-9_-]/g, '_')}${suffix}.webp`;
      if (!changed) {
        try { await photosFolder.getFileHandle(name); advance(); continue; } catch { /* write missing file */ }
      }
      const response = await photoCache.match(getPhotoPublicUrl(path, product.photo_updated_at));
      if (!response) throw new Error(`PHOTO_NOT_CACHED:${product.code}`);
      const file = await photosFolder.getFileHandle(name, { create: true });
      const writer = await file.createWritable();
      await writer.write(await response.blob());
      await writer.close();
      advance();
    }
  }
  const { products: _products, inventories: _inventories, guides: _guides, todaySales: _todaySales, salesQuantities: _salesQuantities, pendingSales: _pendingSales, stockChecks: _stockChecks, attendance: _attendance, checklist: _checklist, pendingStockChecks: _pendingStockChecks, pendingAttendance: _pendingAttendance, pendingChecklist: _pendingChecklist, employees: _employees, schedules: _schedules, monthlyAttendance: _monthlyAttendance, monthlyChecklist: _monthlyChecklist, yesterdaySales: _yesterdaySales, exchangeRates: _exchangeRates, ...meta } = snapshot;
  await writeText(META_FILE, JSON.stringify(meta, null, 2));
  advance();
  await writeText('db.js', `// Shop PC database table manifest. JSON tables are loaded from this folder.\nwindow.ROYAL_SHOP_DB = ${JSON.stringify({ version: 1, tables: TABLE_FILES }, null, 2)};\n`);
  advance();
  try { await folder.removeEntry('offline_sales.json'); } catch (error) {
    if (error?.name !== 'NotFoundError') console.warn('[fileDatabase] Could not remove obsolete offline_sales.json:', error);
  }
  return snapshot;
}

export function fileDatabaseCounts(snapshot) {
  return {
    products: snapshot?.products?.length || 0,
    inventories: snapshot?.inventories?.length || 0,
    guides: snapshot?.guides?.length || 0,
    todaySales: snapshot?.todaySales?.length || 0,
    employees: snapshot?.employees?.length || 0,
    schedules: snapshot?.schedules?.length || 0,
    monthlyAttendance: snapshot?.monthlyAttendance?.length || 0,
    monthlyChecklist: snapshot?.monthlyChecklist?.length || 0,
    yesterdaySales: snapshot?.yesterdaySales?.length || 0,
    attendance: snapshot?.attendance?.length || 0,
    checklist: snapshot?.checklist?.length || 0,
    stockChecks: snapshot?.stockChecks?.length || 0,
    photos: snapshot?.products?.filter((row) => row.photo_path).length || 0,
  };
}

export async function countPhotoFiles() {
  const folder = await permittedFolder();
  if (!folder) return 0;
  try {
    const photos = await folder.getDirectoryHandle('photos');
    let count = 0;
    for await (const [name] of photos.entries()) {
      if (name.endsWith('.webp') && !name.endsWith('_thumb.webp')) count++;
    }
    return count;
  } catch { return 0; }
}

export async function mirrorPendingTables() {
  const folder = await permittedFolder();
  if (!folder) return false;
  const tables = [
    ['pending_sales.json', 'offline_sales'],
    ['pending_stock_checks.json', 'stock_checks'],
    ['pending_attendance.json', 'offline_attendance'],
    ['pending_checklist.json', 'offline_checklist'],
  ];
  for (const [name, table] of tables) {
    const rows = await db.table(table).toArray();
    const file = await folder.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    await writer.write(JSON.stringify(rows, null, 2));
    await writer.close();
  }
  return true;
}
