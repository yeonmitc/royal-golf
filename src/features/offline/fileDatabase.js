import db from '../../db/dexieClient';
import { getPhotoPublicUrl } from '../../db/supabaseRest';
import { getMeta, setMeta } from './offlineDB';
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
  pendingRefunds: 'pending_refunds.json',
  pendingSaleEdits: 'pending_sale_edits.json',
  employees: 'employees.json',
  schedules: 'employee_schedules.json',
  monthlyAttendance: 'monthly_attendance.json',
  monthlyChecklist: 'monthly_checklist.json',
  yesterdaySales: 'yesterday_sales.json',
  exchangeRates: 'shop_exchange_rates.json',
};
const META_FILE = 'database_meta.json';
const SALE_EDITS_KEY = 'pending_sale_edits';
const COMPLETED_SALE_EDIT_TOKENS_KEY = 'completed_sale_edit_tokens';

async function readBrowserSaleEdits() {
  const rows = (await db.table('app_meta').get(SALE_EDITS_KEY))?.value ?? [];
  if (!Array.isArray(rows)) throw new Error('INVALID_PENDING_SALE_EDITS');
  return rows;
}

async function writeBrowserSaleEdits(rows) {
  await db.table('app_meta').put({ key: SALE_EDITS_KEY, value: rows });
}

function mergeSaleEdits(folderRows, browserRows) {
  const merged = new Map();
  for (const row of [...folderRows, ...browserRows]) {
    if (!row?.key || !row?.token || !row?.kind || !row?.payload) {
      throw new Error('INVALID_PENDING_SALE_EDITS');
    }
    const existing = merged.get(row.key);
    if (existing && existing.token !== row.token) {
      throw new Error('PENDING_SALE_EDIT_CONFLICT');
    }
    merged.set(row.key, row);
  }
  return [...merged.values()];
}

async function readSaleEditFile(folder) {
  try {
    const file = await (await folder.getFileHandle(TABLE_FILES.pendingSaleEdits)).getFile();
    const rows = JSON.parse(await file.text());
    if (!Array.isArray(rows)) throw new Error('INVALID_PENDING_SALE_EDITS');
    const completed = (await db.table('app_meta').get(COMPLETED_SALE_EDIT_TOKENS_KEY))?.value || [];
    const completedTokens = new Set(completed);
    return rows.filter((row) => !completedTokens.has(row?.token));
  } catch (error) {
    if (error?.name === 'NotFoundError') return [];
    throw error;
  }
}

async function writeSaleEditFile(folder, rows) {
  const file = await folder.getFileHandle(TABLE_FILES.pendingSaleEdits, { create: true });
  const writer = await file.createWritable();
  try {
    await writer.write(JSON.stringify(rows, null, 2));
    await writer.close();
  } catch (error) {
    await writer.abort();
    throw error;
  }
}

export async function getDatabaseFolder() {
  return (await db.table('offline_file_handles').get(HANDLE_KEY))?.handle || null;
}

export const DEFAULT_DATABASE_PATH = 'proshop-offline\\data';

function displayPath(handle) {
  return handle?.name?.toLowerCase() === 'data' ? DEFAULT_DATABASE_PATH : handle?.name || '';
}

export async function getDatabaseFolderPath() {
  const row = await db.table('offline_file_handles').get(HANDLE_KEY);
  return row?.path || displayPath(row?.handle);
}

export async function saveDatabaseFolderPath(path) {
  const row = await db.table('offline_file_handles').get(HANDLE_KEY);
  if (!row?.handle) throw new Error('FOLDER_NOT_SELECTED');
  const folder = await permittedFolder({ request: true, mode: 'readwrite' });
  if (!folder) throw new Error('FOLDER_PERMISSION_REQUIRED');
  const nextRow = { ...row, path: String(path || '').trim(), pathSavedAt: new Date().toISOString() };
  await db.table('offline_file_handles').put(nextRow);
  const file = await folder.getFileHandle('datapath.txt', { create: true });
  let previousInfo = {};
  try { previousInfo = JSON.parse(await (await file.getFile()).text()); } catch { /* Create metadata for older folders. */ }
  const writer = await file.createWritable();
  try {
    await writer.write(JSON.stringify({ ...previousInfo, folderPath: nextRow.path, pathSavedAt: nextRow.pathSavedAt }, null, 2));
    await writer.close();
  } catch (error) {
    await writer.abort();
    throw error;
  }
}

async function resolveDatabaseFolder(selected, importing) {
  if (selected.name.toLowerCase() !== 'proshop-offline') return selected;
  return selected.getDirectoryHandle('data', { create: !importing });
}

export async function chooseDatabaseFolder({ importing = false } = {}) {
  if (!window.showDirectoryPicker) throw new Error('FOLDER_PICKER_UNAVAILABLE');
  const table = db.table('offline_file_handles');
  const previous = await table.get(HANDLE_KEY);
  const selected = await window.showDirectoryPicker({
    id: 'proshop-database',
    mode: 'readwrite',
    ...(previous?.handle ? { startIn: previous.handle } : {}),
  });
  const handle = await resolveDatabaseFolder(selected, importing);
  if (importing) await handle.getFileHandle(TABLE_FILES.products);
  const sameFolder = previous?.handle
    ? await handle.isSameEntry(previous.handle).catch(() => false)
    : false;
  if (sameFolder) {
    window.dispatchEvent(new Event('royal-offline-folder-selected'));
    return handle;
  }
  let path = '';
  try {
    const file = await (await handle.getFileHandle('datapath.txt')).getFile();
    const info = JSON.parse(await file.text());
    if (typeof info?.folderPath === 'string') path = info.folderPath.trim();
  } catch { /* A newly selected folder may have no saved path. */ }
  await table.put({ key: HANDLE_KEY, handle, path: path || displayPath(handle) });
  window.dispatchEvent(new Event('royal-offline-folder-selected'));
  return handle;
}

async function permittedFolder({ request = false, mode = 'read' } = {}) {
  const handle = await getDatabaseFolder();
  if (!handle) return null;
  const options = { mode };
  try {
    const permission = await handle.queryPermission(options);
    if (permission === 'granted') return handle;
    if (request && await handle.requestPermission(options) === 'granted') return handle;
  } catch { return null; }
  return null;
}

export async function hasDatabaseFolderPermission() {
  return Boolean(await permittedFolder({ mode: 'readwrite' }));
}

export async function readFileDatabase() {
  const folder = await permittedFolder();
  if (!folder) return null;
  try {
    const readJson = async (name) => JSON.parse(await (await (await folder.getFileHandle(name)).getFile()).text());
    const meta = await readJson(META_FILE);
    if (meta.version !== 1) return null;
    const tableEntries = Object.entries(TABLE_FILES);
    const tables = await Promise.all(tableEntries.map(async ([, name]) => {
      try {
        return await readJson(name);
      } catch (error) {
        if (error?.name === 'NotFoundError') return null;
        if (error instanceof SyntaxError) {
          console.warn(`[fileDatabase] Invalid JSON in ${name}:`, error);
          return null;
        }
        throw error;
      }
    }));
    const snapshot = {
      ...meta,
      ...Object.fromEntries(tableEntries.map(([key], index) => [key, tables[index]])),
      _missingFiles: tableEntries.filter((_, index) => tables[index] === null).map(([, name]) => name),
    };
    if (Array.isArray(snapshot.products)) {
      const inventoryByCode = new Map((snapshot.inventories || []).map((row) => [row.code, row]));
      snapshot.products = snapshot.products.map((row) => ({
        ...row,
        sizes_json: inventoryByCode.get(row.code) || row.sizes_json || null,
      }));
    }
    return snapshot;
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

export async function refreshSaleFilesFromCache() {
  const folder = await permittedFolder({ mode: 'readwrite' });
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

export async function updateProductFiles(code, changes) {
  const folder = await permittedFolder({ mode: 'readwrite' });
  if (!folder) return false;
  const productCode = String(code || '').trim();
  const readJson = async (name) => JSON.parse(await (await folder.getFileHandle(name)).getFile().then((file) => file.text()));
  const writeJson = async (name, value) => {
    const writer = await (await folder.getFileHandle(name, { create: true })).createWritable();
    await writer.write(JSON.stringify(value, null, 2));
    await writer.close();
  };
  const products = await readJson('products.json');
  const nextProducts = (products || []).map((row) => row.code === productCode ? { ...row, ...changes } : row);
  await writeJson('products.json', nextProducts);
  if (changes.sizes_json !== undefined) {
    const inventory = typeof changes.sizes_json === 'string' ? JSON.parse(changes.sizes_json) : changes.sizes_json;
    const inventories = await readJson('inventories.json');
    const nextInventories = (inventories || []).filter((row) => row.code !== productCode);
    if (inventory) nextInventories.push({ ...inventory, code: productCode });
    await writeJson('inventories.json', nextInventories);
  }
  return true;
}

export async function refreshProductFilesFromCache() {
  const folder = await permittedFolder({ mode: 'readwrite' });
  if (!folder) return false;
  const products = await db.table('product_cache').toArray();
  const inventories = products.flatMap((row) => {
    if (!row.sizes_json) return [];
    const inventory = typeof row.sizes_json === 'string' ? JSON.parse(row.sizes_json) : row.sizes_json;
    return [{ ...inventory, code: row.code }];
  });
  const writeJson = async (name, value) => {
    const writer = await (await folder.getFileHandle(name, { create: true })).createWritable();
    await writer.write(JSON.stringify(value, null, 2));
    await writer.close();
  };
  await writeJson('products.json', products.map(({ sizes_json: _sizes, ...row }) => row));
  await writeJson('inventories.json', inventories);
  return true;
}

export async function writeFileDatabase({ requestPermission = false, onProgress, referenceData = {}, keys = null, writePhotos = true, scheduledFolder } = {}) {
  const folder = await permittedFolder({ request: requestPermission, mode: 'readwrite' });
  if (!folder) throw new Error('FOLDER_PERMISSION_REQUIRED');
  if (scheduledFolder) {
    if (!await folder.isSameEntry(scheduledFolder)) throw new Error('FOLDER_CHANGED');
    // Standalone sales and other pending files can be newer than the browser cache.
    keys = Object.keys(TABLE_FILES).filter((key) => !key.startsWith('pending'));
  }
  const previous = await readFileDatabase();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayDate = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  const [products, todaySales, guides, salesQuantities, todayDate, pendingSales, pendingStockChecks, pendingAttendance, pendingChecklist, pendingRefunds, browserSaleEdits] = await Promise.all([
    db.table('product_cache').toArray(),
    db.table('today_sales').toArray(),
    getMeta('rg_guides_cache', []),
    getMeta('inventory_sales_quantities', {}),
    getMeta('today_sales_date', null),
    db.table('offline_sales').toArray(),
    db.table('stock_checks').toArray(),
    db.table('offline_attendance').toArray(),
    db.table('offline_checklist').toArray(),
    db.table('offline_refunds').toArray(),
    readBrowserSaleEdits(),
  ]);
  const pendingSaleEdits = mergeSaleEdits(await readSaleEditFile(folder), browserSaleEdits);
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
    yesterdayDate: !keys || keys.includes('yesterdaySales') ? referenceData.yesterdayDate || yesterdayDate : previous?.yesterdayDate || null,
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
    pendingRefunds,
    pendingSaleEdits,
    employees: referenceData.employees || [],
    schedules: referenceData.schedules || [],
    monthlyAttendance: referenceData.monthlyAttendance || [],
    monthlyChecklist: referenceData.monthlyChecklist || [],
    yesterdaySales: referenceData.yesterdaySales || [],
    exchangeRates: referenceData.exchangeRates || null,
  };
  const photoCount = products.filter((row) => row.photo_path).length * 2;
  const totalSteps = Object.keys(TABLE_FILES).length + photoCount + 3;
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
  for (const [key, name] of Object.entries(TABLE_FILES).filter(([key]) => key !== 'pendingSaleEdits' && (!keys || keys.includes(key)))) {
    await writeText(name, JSON.stringify(snapshot[key], null, 2));
    advance();
  }
  const latestSaleEdits = mergeSaleEdits(await readSaleEditFile(folder), await readBrowserSaleEdits());
  if (!keys || keys.includes('pendingSaleEdits')) {
    await writeSaleEditFile(folder, latestSaleEdits);
    advance();
  }
  await writeBrowserSaleEdits(latestSaleEdits);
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
  const { products: _products, inventories: _inventories, guides: _guides, todaySales: _todaySales, salesQuantities: _salesQuantities, pendingSales: _pendingSales, stockChecks: _stockChecks, attendance: _attendance, checklist: _checklist, pendingStockChecks: _pendingStockChecks, pendingAttendance: _pendingAttendance, pendingChecklist: _pendingChecklist, pendingRefunds: _pendingRefunds, pendingSaleEdits: _pendingSaleEdits, employees: _employees, schedules: _schedules, monthlyAttendance: _monthlyAttendance, monthlyChecklist: _monthlyChecklist, yesterdaySales: _yesterdaySales, exchangeRates: _exchangeRates, ...meta } = snapshot;
  await writeText(META_FILE, JSON.stringify(meta, null, 2));
  advance();
  const folderSettings = await db.table('offline_file_handles').get(HANDLE_KEY);
  await writeText('datapath.txt', JSON.stringify({
    folderPath: String(folderSettings?.path || '').trim(),
    pathSavedAt: folderSettings?.pathSavedAt || null,
    dataSyncedAt: snapshot.syncedAt,
    dataDate: snapshot.todayDate || null,
  }, null, 2));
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

export function getMissingFileDatabaseTables(snapshot) {
  if (!snapshot) return Object.keys(TABLE_FILES);
  const missingFiles = new Set(snapshot._missingFiles || []);
  return Object.entries(TABLE_FILES).filter(([, filename]) => missingFiles.has(filename)).map(([key]) => key);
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

/**
 * Import data from the user's chosen folder into IndexedDB.
 * Reads all JSON table files and writes them to IndexedDB tables.
 * This allows offline data loading when there's no internet connection.
 */
export async function importFolderDatabase({ onProgress } = {}) {
  let folder = await permittedFolder({ request: true, mode: 'readwrite' });
  if (folder) {
    try {
      await folder.getFileHandle(TABLE_FILES.products);
    } catch {
      folder = null;
    }
  }
  if (!folder) folder = await chooseDatabaseFolder({ importing: true });

  // Read all table files
  const readJson = async (name) => {
    try {
      const file = await folder.getFileHandle(name);
      const text = await (await file.getFile()).text();
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  const totalSteps = Object.keys(TABLE_FILES).length + 2;
  let doneSteps = 0;
  const advance = (step) => { doneSteps += step; onProgress?.({ done: doneSteps, total: totalSteps }); };

  // Read all files
  const tables = {};
  for (const [key, name] of Object.entries(TABLE_FILES)) {
    tables[key] = await readJson(name);
    advance(1);
  }
  const fileMeta = await readJson(META_FILE);
  if (!Array.isArray(tables.products)) throw new Error('INVALID_PRODUCTS_FILE');
  const completedSaleEditTokens = new Set(
    (await db.table('app_meta').get(COMPLETED_SALE_EDIT_TOKENS_KEY))?.value || []
  );
  const mergedSaleEdits = Array.isArray(tables.pendingSaleEdits)
    ? mergeSaleEdits(
      tables.pendingSaleEdits.filter((row) => !completedSaleEditTokens.has(row?.token)),
      await readBrowserSaleEdits()
    )
    : null;

  // Import into IndexedDB
  if (tables.products && Array.isArray(tables.products)) {
    const inventories = tables.inventories || [];
    const invByCode = new Map(inventories.map((r) => [String(r?.code || '').trim(), r]));

    const rows = tables.products.map((p) => {
      const code = String(p?.code || '').trim();
      const inv = invByCode.get(code) || null;
      return {
        code,
        name: String(p?.name || '').trim(),
        sale_price: Number(p?.sale_price ?? 0) || 0,
        free_gift: Boolean(p?.free_gift ?? false),
        mix_colors: Array.isArray(p?.mix_colors) ? p.mix_colors : [],
        photo_path: p?.photo_path ?? null,
        photo_updated_at: p?.photo_updated_at ?? null,
        brand: p?.brand ?? null,
        color: p?.color ?? null,
        sizes_json: inv ? JSON.stringify(inv) : p?.sizes_json ?? null,
        check_status: p?.check_status ?? 'unchecked',
        check_updated_at: p?.check_updated_at ?? null,
        error_memo: p?.error_memo ?? '',
        updated_at: p?.updated_at || new Date().toISOString(),
      };
    });

    await db.transaction('rw', db.table('product_cache'), async () => {
      await db.table('product_cache').clear();
      await db.table('product_cache').bulkPut(rows);
    });
  }

  if (tables.todaySales && Array.isArray(tables.todaySales)) {
    await db.transaction('rw', db.table('today_sales'), async () => {
      await db.table('today_sales').clear();
      await db.table('today_sales').bulkPut(tables.todaySales);
    });
    if (fileMeta?.todayDate) await setMeta('today_sales_date', fileMeta.todayDate);
  }

  if (tables.guides && Array.isArray(tables.guides)) {
    await setMeta('rg_guides_cache', tables.guides);
  }

  if (tables.yesterdaySales && Array.isArray(tables.yesterdaySales)) {
    await setMeta('yesterday_sales_cache', tables.yesterdaySales);
    if (fileMeta?.yesterdayDate) await setMeta('yesterday_sales_cache_date', fileMeta.yesterdayDate);
  }

  if (tables.exchangeRates) {
    const { saveShopExchangeRates } = await import('../sales/shopExchangeRates');
    saveShopExchangeRates({
      krw: tables.exchangeRates.krw || '',
      usd: tables.exchangeRates.usd || '',
    });
  }

  if (tables.pendingSales && Array.isArray(tables.pendingSales)) {
    await db.transaction('rw', db.table('offline_sales'), async () => {
      await db.table('offline_sales').clear();
      await db.table('offline_sales').bulkAdd(tables.pendingSales);
    });
  }

  if (tables.pendingStockChecks && Array.isArray(tables.pendingStockChecks)) {
    await db.transaction('rw', db.table('stock_checks'), async () => {
      await db.table('stock_checks').clear();
      await db.table('stock_checks').bulkPut(tables.pendingStockChecks);
    });
  }

  if (tables.pendingAttendance && Array.isArray(tables.pendingAttendance)) {
    await db.transaction('rw', db.table('offline_attendance'), async () => {
      await db.table('offline_attendance').clear();
      await db.table('offline_attendance').bulkPut(tables.pendingAttendance);
    });
  }

  if (tables.pendingChecklist && Array.isArray(tables.pendingChecklist)) {
    await db.transaction('rw', db.table('offline_checklist'), async () => {
      await db.table('offline_checklist').clear();
      await db.table('offline_checklist').bulkPut(tables.pendingChecklist);
    });
  }

  if (tables.pendingRefunds && Array.isArray(tables.pendingRefunds)) {
    await db.transaction('rw', db.table('offline_refunds'), async () => {
      await db.table('offline_refunds').clear();
      await db.table('offline_refunds').bulkPut(tables.pendingRefunds);
    });
  }

  if (mergedSaleEdits) {
    await writeBrowserSaleEdits(mergedSaleEdits);
  }

  if (tables.employees && Array.isArray(tables.employees)) {
    await setMeta('employees_cache', tables.employees);
  }

  if (tables.schedules && Array.isArray(tables.schedules)) {
    await setMeta('schedules_cache', tables.schedules);
  }

  if (tables.monthlyAttendance && Array.isArray(tables.monthlyAttendance)) {
    await setMeta('monthly_attendance_cache', tables.monthlyAttendance);
  }

  if (tables.monthlyChecklist && Array.isArray(tables.monthlyChecklist)) {
    await setMeta('monthly_checklist_cache', tables.monthlyChecklist);
  }

  await setMeta('products_last_synced_at', new Date().toISOString());
  await setMeta('products_sync_status', 'ok');

  advance(1);

  window.dispatchEvent(new Event('offline-database-updated'));

  return {
    products: tables.products?.length || 0,
    todaySales: tables.todaySales?.length || 0,
    guides: tables.guides?.length || 0,
    pendingSales: tables.pendingSales?.length || 0,
    pendingStockChecks: tables.pendingStockChecks?.length || 0,
    pendingAttendance: tables.pendingAttendance?.length || 0,
    pendingChecklist: tables.pendingChecklist?.length || 0,
    pendingRefunds: tables.pendingRefunds?.length || 0,
    pendingSaleEdits: tables.pendingSaleEdits?.length || 0,
    employees: tables.employees?.length || 0,
    schedules: tables.schedules?.length || 0,
  };
}

export async function mirrorPendingTables() {
  const folder = await permittedFolder({ mode: 'readwrite' });
  if (!folder) return false;
  const tables = [
    ['pending_sales.json', 'offline_sales'],
    ['pending_stock_checks.json', 'stock_checks'],
    ['pending_attendance.json', 'offline_attendance'],
    ['pending_checklist.json', 'offline_checklist'],
    ['pending_refunds.json', 'offline_refunds'],
  ];
  for (const [name, table] of tables) {
    const rows = await db.table(table).toArray();
    const file = await folder.getFileHandle(name, { create: true });
    const writer = await file.createWritable();
    await writer.write(JSON.stringify(rows, null, 2));
    await writer.close();
  }
  const merged = mergeSaleEdits(await readSaleEditFile(folder), await readBrowserSaleEdits());
  await writeSaleEditFile(folder, merged);
  await writeBrowserSaleEdits(merged);
  return true;
}

export async function removeMirroredSaleEdit(key, token) {
  const folder = await permittedFolder({ mode: 'readwrite' });
  if (!folder) return false;
  const rows = await readSaleEditFile(folder);
  await writeSaleEditFile(folder, rows.filter((row) => row.key !== key || row.token !== token));
  return true;
}

export async function mirrorSaleEditChange(change, previousToken) {
  const folder = await permittedFolder({ mode: 'readwrite' });
  if (!folder) return false;
  const rows = await readSaleEditFile(folder);
  const existing = rows.find((row) => row.key === change.key);
  if (existing && existing.token !== previousToken && existing.token !== change.token) {
    throw new Error('PENDING_SALE_EDIT_CONFLICT');
  }
  await writeSaleEditFile(folder, [...rows.filter((row) => row.key !== change.key), change]);
  return true;
}
