import { db } from './shared';

export async function getMeta(key, fallback = null) {
  try {
    const row = await db.table('app_meta').get(String(key || ''));
    if (!row) return fallback;
    return row.value ?? fallback;
  } catch {
    return fallback;
  }
}

export async function setMeta(key, value) {
  const k = String(key || '');
  try {
    await db.table('app_meta').put({ key: k, value: value === undefined ? null : value });
  } catch (e) {
    console.warn('[offlineDB] setMeta failed:', e);
  }
}
