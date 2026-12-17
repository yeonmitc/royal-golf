import db from '../../db/dexieClient';

export { db };

export const STOCK_COLUMNS = { S: 's', M: 'm', L: 'l', XL: 'xl', '2XL': '2xl', '3XL': '3xl', '4XL': '4xl', '5XL': '5xl', '6XL': '6xl', '7XL': '7xl', '8XL': '8xl', Free: 'free' };

export async function mirrorPendingFiles() {
  try {
    const { mirrorPendingTables } = await import('./fileDatabase');
    await mirrorPendingTables();
  } catch (error) {
    console.warn('[offlineDB] Pending JSON files could not be updated:', error);
  }
}
