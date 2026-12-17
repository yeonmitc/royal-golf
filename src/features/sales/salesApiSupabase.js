import codePartsSeed from '../../db/seed/seed-code-parts.json';
import { sbInsert, sbRpc, sbSelect, sbUpdate } from '../../db/supabaseRest';
import { requireAdminOrThrow } from '../../utils/admin';
import {
  KAKAO_FRIEND_ID,
  MR_MOON_CASH_DISCOUNT_ID,
  MR_MOON_DISCOUNT_GUIDE_ID,
  NOWTRAVEL_ID,
  PETER_CASH_DISCOUNT_ID,
  PETER_DISCOUNT_GUIDE_ID,
} from '../guides/guideSelectOptions';
import { addOfflineSales, getAllCachedProducts, getCachedProductByCode, isBrowserOnline } from '../offline/offlineDB';
import { recognizedRevenue } from './judyRevenue';
import { getGuides } from '../guides/guideApi';

function isNetworkFailure(error) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const message = String(error?.message || '').toLowerCase();
  return error?.name === 'TypeError' || ['network', 'fetch', 'timeout', 'aborted', 'offline', 'socket', 'connection', 'load failed'].some((part) => message.includes(part));
}

const SIZE_ORDER = ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL', '8XL', 'Free'];
const SIZE_TO_COLUMN = {
  S: 's',
  M: 'm',
  L: 'l',
  XL: 'xl',
  '2XL': '2xl',
  '3XL': '3xl',
  '4XL': '4xl',
  '5XL': '5xl',
  '6XL': '6xl',
  '7XL': '7xl',
  '8XL': '8xl',
  Free: 'free',
};

function getLocalAsUtcISOString(date) {
  const offsetMs = date.getTimezoneOffset() * 60 * 1000;
  const localDate = new Date(date.getTime() - offsetMs);
  return localDate.toISOString();
}

function toLocalDateKey(date) {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function nowLocalIsoLikeUtc() {
  return getLocalAsUtcISOString(new Date());
}

function toMsFromIso(iso) {
  const s = String(iso || '').trim();
  if (!s) return 0;

  let t = Date.parse(s);
  if (Number.isFinite(t)) return t;

  const dateHit = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (dateHit) {
    const date = dateHit[1];
    const timeHit = s.match(/(\d{2}):(\d{2})(?::(\d{2}))?/);
    if (timeHit) {
      const hh = timeHit[1];
      const mm = timeHit[2];
      const ss = timeHit[3] || '00';
      t = new Date(`${date}T${hh}:${mm}:${ss}`).getTime();
      if (Number.isFinite(t)) return t;
      t = Date.parse(`${date}T${hh}:${mm}:${ss}Z`);
      if (Number.isFinite(t)) return t;
    }
    t = new Date(`${date}T00:00:00`).getTime();
    if (Number.isFinite(t)) return t;
    t = Date.parse(`${date}T00:00:00Z`);
    if (Number.isFinite(t)) return t;
  }

  t = Date.parse(s.replace(' ', 'T'));
  return Number.isFinite(t) ? t : 0;
}

function toLocalDateKeyFromIso(iso) {
  const s = String(iso || '').trim();
  if (!s) return '';

  // Keep filtering aligned with the UI and ledger rule:
  // use the stored sold_at date prefix as-is instead of reinterpreting it
  // through the browser timezone.
  const dateHit = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (dateHit) return dateHit[1];

  const t = Date.parse(s);
  if (Number.isFinite(t)) return toLocalDateKey(new Date(t));
  return '';
}

function includesIgnoreCase(hay, needle) {
  return String(hay || '')
    .toLowerCase()
    .includes(String(needle || '').toLowerCase());
}

/**
 * Common revenue exclusion filter used by /analyze, /profit, /report.
 * Excludes: Ella sales, SU-OT codes, EA code parts.
 */
export function isExcludedRevenueSale(row) {
  const code = String(row?.code || '')
    .trim()
    .toUpperCase();
  const codeParts = code.split('-').filter(Boolean);

  return Boolean(row?.isElla) || code.startsWith('SU-OT') || codeParts.includes('EA');
}

function findLabel(group, c) {
  const arr = codePartsSeed[group] || [];
  const hit = arr.find((i) => i.code === (c || ''));
  return (hit?.label || '').trim();
}

function deriveNameFromCode(code) {
  const parts = String(code || '').split('-');
  if (parts.length < 4) return '';
  const category = findLabel('category', parts[0]?.[0]);
  const type = findLabel('type', parts[1]);
  const brand = findLabel('brand', parts[2]);
  const color = findLabel('color', parts[3]);
  const serial = parts[4] || '';
  return [category, type, brand, color, serial].filter(Boolean).join(' - ');
}

function normalizeSizeKey(size) {
  const s = String(size ?? '').trim();
  if (!s) return 'Free';
  const upper = s.toUpperCase();
  if (upper === 'FREE') return 'Free';
  if (['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL', '8XL'].includes(upper)) {
    return upper;
  }
  return 'Free';
}

function buildInList(values) {
  const unique = [...new Set((values || []).map((v) => String(v ?? '').trim()).filter(Boolean))];
  return `(${unique.map((v) => `"${v.replace(/"/g, '\\"')}"`).join(',')})`;
}

function nextDayKey(key) {
  const parts = String(key || '')
    .split('-')
    .map((v) => Number(v));
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return '';
  const dt = new Date(y, m - 1, d);
  if (!Number.isFinite(dt.getTime())) return '';
  dt.setDate(dt.getDate() + 1);
  return toLocalDateKey(dt);
}

function localDayStartAsUtcIso(key) {
  const parts = String(key || '')
    .split('-')
    .map((v) => Number(v));
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return '';
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (!Number.isFinite(dt.getTime())) return '';
  return getLocalAsUtcISOString(dt);
}

async function sbSelectAll(table, { select = '*', filters = [], order } = {}) {
  const batchSize = 1000;
  const maxBatches = 1000;
  const out = [];

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const page = await sbSelect(table, {
      select,
      filters,
      order,
      limit: batchSize,
      offset: batch * batchSize,
    });

    if (!Array.isArray(page) || page.length === 0) break;
    out.push(...page);
    if (page.length < batchSize) break;
  }

  return out;
}

async function attachLocalProductMeta(items) {
  const productCodes = [...new Set(items.map((i) => i.code))].filter(Boolean);
  if (!productCodes.length) return items;

  const products = [];
  const chunkSize = 200;
  for (let i = 0; i < productCodes.length; i += chunkSize) {
    const chunk = productCodes.slice(i, i + chunkSize);
    const inList = buildInList(chunk);
    if (inList === '()') continue;
    const page = await sbSelect('products', {
      select: 'code,name,sale_price,free_gift,no,kprice,p1price',
      filters: [{ column: 'code', op: 'in', value: inList }],
    });
    if (Array.isArray(page) && page.length) products.push(...page);
  }

  const productMap = new Map(
    (products || []).map((p) => [
      p.code,
      {
        code: p.code,
        no: Number(p.no ?? 0) || 0,
        nameKo: String(p.name || '').trim(),
        salePricePhp: Number(p.sale_price ?? 0) || 0,
        kprice: Number(p.kprice ?? 0) || 0,
        p1price: Number(p.p1price ?? 0) || 0,
        freeGift: Boolean(p.free_gift ?? false),
      },
    ])
  );

  return items.map((i) => {
    const product = productMap.get(i.code);
    const qtyN = Number(i.qty || 0) || 0;
    const listUnit = Number((i.listPricePhp ?? product?.salePricePhp ?? i.unitPricePhp) || 0) || 0;
    const localGuideName = String(i.localGuideName || '').trim();
    const commission = Number(i.commission ?? 0) || 0;
    const unitForTotal = Number(i.discountUnitPricePhp ?? i.unitPricePhp ?? 0) || 0;
    return {
      ...i,
      productNo: product?.no ?? i.productNo ?? 0,
      kprice: product?.kprice ?? i.kprice ?? 0,
      p1price: product?.p1price ?? i.p1price ?? 0,
      localGuideName,
      nameKo:
        (product?.nameKo && String(product.nameKo).trim()) || deriveNameFromCode(i.code) || i.code,
      sizeDisplay: i.sizeDisplay ?? i.size,
      commission,
      listPrice: listUnit,
      lineTotalPhp: unitForTotal * qtyN,
    };
  });
}

export async function checkoutCart(payload) {
  let cartItems = payload;
  let guideId = null;
  let localGuideName = '';
  let isMrMoon = false;
  let isPeter = false;
  let isKakaoFriend = false;
  let isNowtravel = false;

  if (!Array.isArray(payload) && payload?.items) {
    cartItems = payload.items;
    guideId = payload.guideId;
    localGuideName = String(payload.localGuideName || '').trim();
    isMrMoon =
      Boolean(payload.isMrMoon) ||
      String(guideId) === MR_MOON_DISCOUNT_GUIDE_ID ||
      localGuideName === MR_MOON_CASH_DISCOUNT_ID;
    isPeter =
      Boolean(payload.isPeter) ||
      String(guideId) === PETER_DISCOUNT_GUIDE_ID ||
      localGuideName === PETER_CASH_DISCOUNT_ID;
    isKakaoFriend = Boolean(payload.isKakaoFriend);
    isNowtravel = Boolean(payload.isNowtravel);
  }

  if (String(guideId) === PETER_DISCOUNT_GUIDE_ID) {
    guideId = null;
    localGuideName = PETER_CASH_DISCOUNT_ID;
    isPeter = true;
  }
  if (String(guideId) === MR_MOON_DISCOUNT_GUIDE_ID) {
    guideId = null;
    localGuideName = MR_MOON_CASH_DISCOUNT_ID;
    isMrMoon = true;
  }

  if (guideId) {
    try {
      const gids = await sbSelect('guides', {
        select: 'id,name',
        filters: [{ column: 'id', op: 'eq', value: guideId }],
        limit: 1,
      });
      const g = Array.isArray(gids) && gids.length ? gids[0] : null;
      const norm = String(g?.name || '')
        .toLowerCase()
        .replace(/[\s.]/g, '');
      if (norm.includes('mrmoon')) isMrMoon = true;
      if (norm.includes('peter')) isPeter = true;
    } catch {
      // ignore
    }
  }

  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    throw new Error('Cart is empty.');
  }

  const items = cartItems.filter((i) => (i.qty ?? 0) > 0);
  if (items.length === 0) {
    throw new Error('No items with quantity > 0.');
  }

  const productCodes = [...new Set(items.map((i) => i.code))].filter(Boolean);
  const inList = buildInList(productCodes);
  const [products, inventories] = await Promise.all([
    productCodes.length
      ? sbSelect('products', {
          select: 'code,name,sale_price,free_gift,no,kprice',
          filters: [{ column: 'code', op: 'in', value: inList }],
        })
      : [],
    productCodes.length
      ? sbSelect('inventories', {
          select: '*',
          filters: [{ column: 'code', op: 'in', value: inList }],
        })
      : [],
  ]);

  const productMap = new Map(
    (products || []).map((p) => [
      p.code,
      {
        code: p.code,
        name: String(p.name || '').trim(),
        salePrice: Number(p.sale_price ?? 0) || 0,
        freeGift: Boolean(p.free_gift ?? false),
      },
    ])
  );
  const invByCode = new Map((inventories || []).map((r) => [String(r?.code || '').trim(), r]));

  for (const item of items) {
    const { code } = item;
    if (!code) throw new Error('Missing product code.');
    invByCode.get(String(code).trim());
    // We no longer manually check stock here because:
    // 1. The user believes the client check is seeing stale/incorrect data ("phantom deduction").
    // 2. The database trigger `trg_sales_apply_stock_on_insert` handles inventory deduction.
    // 3. If the DB enforces non-negative stock, the insert will fail, which is safer than a potentially buggy client check.
    // if (!invRow) throw new Error(`No inventory info: ${code}`);
    // if (currentQty < qty) {
    //   throw new Error(
    //     `Insufficient stock: ${code} / ${sizeKey} (Req ${qty}, Stock ${currentQty})`
    //   );
    // }
  }

  let totalAmount = 0;
  let totalQty = 0;
  const soldAt = nowLocalIsoLikeUtc();
  const salesToInsert = [];

  // 1. Create a sale group for this transaction
  const saleGroupId = crypto.randomUUID();
  const guideRate = 0; // DB will calculate via recalculate_guide_commission

  // Create the group first (parent record)
  // We initialize totals to 0; finalize_sale_group will calculate them
  {
    const baseRow = {
      id: saleGroupId,
      guide_id: guideId || null,
      guide_rate: guideRate,
      sold_at: soldAt,
      subtotal: 0,
      total: 0,
      guide_commission: 0,
    };
    const withLocal =
      !guideId && localGuideName
        ? {
            ...baseRow,
            local_guide_name: localGuideName,
          }
        : baseRow;
    try {
      await sbInsert('sale_groups', [withLocal], { returning: 'minimal' });
    } catch (e) {
      const msg = String(e?.message || '').toLowerCase();
      if (
        (msg.includes('local_guide_name') || msg.includes('local guide')) &&
        withLocal !== baseRow &&
        !isPeter &&
        !isMrMoon
      ) {
        await sbInsert('sale_groups', [baseRow], { returning: 'minimal' });
      } else {
        throw e;
      }
    }
  }

  for (const item of items) {
    const { code, size, qty } = item;
    if (!code) throw new Error('Missing product code.');
    const product = productMap.get(code);
    if (!product) throw new Error(`No product: ${code}`);

    // The cart displays the current unit price. A saved promo price is only
    // relevant while the item is still explicitly free.
    const unitPriceOriginal =
      Number(
        item.unitPricePhp === 0
          ? (item.originalUnitPricePhp ?? 0)
          : (item.unitPricePhp ?? product.salePrice ?? 0)
      ) || 0;

    // Apply Mr. Moon/Peter discount logic (Ceiling to nearest 100) if applicable
    let calculatedPrice = unitPriceOriginal;
    if (isPeter && unitPriceOriginal > 1000) {
      calculatedPrice = Math.ceil((unitPriceOriginal * 0.8) / 100) * 100;
    } else if (isMrMoon && unitPriceOriginal > 1000) {
      calculatedPrice = Math.ceil((unitPriceOriginal * 0.9) / 100) * 100;
    } else if (isKakaoFriend && unitPriceOriginal > 1000) {
      calculatedPrice = Math.ceil((unitPriceOriginal * 0.9) / 100) * 100;
    }
    if (isNowtravel && unitPriceOriginal > 1000) {
      calculatedPrice = Math.ceil((unitPriceOriginal * 0.85) / 100) * 100;
    }

    const unitPriceChargedCandidate = Number(item.unitPricePhp ?? calculatedPrice);
    // If item.unitPricePhp matches original, we use calculatedPrice.
    // If it was manually overridden (different from original), we might want to keep it?
    // Assuming standard flow: item.unitPricePhp is original.
    // If we want to FORCE the calculated price:

    const isExplicitlyFree = item.unitPricePhp === 0 || Boolean(product.freeGift);

    const unitPriceCharged = isExplicitlyFree
      ? 0
      : isPeter || isMrMoon || isNowtravel
        ? calculatedPrice
        : isKakaoFriend
          ? calculatedPrice
          : Number.isFinite(unitPriceChargedCandidate)
            ? unitPriceChargedCandidate
            : unitPriceOriginal;

    const lineTotal = unitPriceCharged * qty;
    const isFreeGift = unitPriceCharged === 0;

    totalAmount += lineTotal;
    // const ellaRevenue = 0; // Unused
    totalQty += qty;

    const sizeKey = normalizeSizeKey(size ?? item.sizeDisplay);
    const colorFromItem = String(item.color || '').trim();
    const colorFromCode = findLabel('color', String(code || '').split('-')[3] || '');
    const colorLabel = colorFromItem || colorFromCode;
    const sizeRaw = String(item.sizeDisplay ?? item.size ?? '').trim() || sizeKey;

    salesToInsert.push({
      sold_at: soldAt,
      code: String(code).trim(),
      size_raw: sizeRaw,
      size_std: sizeKey,
      color: colorLabel,
      qty: Number(qty || 0) || 0,
      list_price: unitPriceOriginal,
      price: unitPriceCharged,
      free_gift: isFreeGift,
      // guide_id removed as it's now in sale_groups
      sale_group_id: saleGroupId, // Link to the group
    });
  }

  // Inventory updates are handled by DB trigger `trg_sales_apply_stock_on_insert`
  // We just insert the sales rows.

  let inserted;
  const removed = new Set();
  let rowsToInsert = salesToInsert;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      inserted = await sbInsert('sales', rowsToInsert, { returning: 'representation' });
      break;
    } catch (e) {
      const msg = String(e?.message || '').toLowerCase();
      const before = removed.size;
      if (msg.includes('free_gift')) removed.add('free_gift');
      if (msg.includes('color')) removed.add('color');
      if (msg.includes('list_price')) removed.add('list_price');
      if (removed.size === before) throw e;
      rowsToInsert = salesToInsert.map((row) => {
        const next = { ...row };
        for (const k of removed) delete next[k];
        return next;
      });
    }
  }
  if (!inserted) throw new Error('Failed to insert sales rows.');
  const saleId = inserted?.[0]?.id ?? 0;

  // Finalize the group (calculate totals and commissions via DB function)
  try {
    await sbRpc('finalize_sale_group', { p_group_id: saleGroupId });
  } catch (e) {
    console.error('Failed to finalize sale group:', e);
    // Non-fatal, but admin should check.
  }

  // Notify today's sales cache to refresh (non-blocking)
  import('../offline/offlineSync').then((m) => m.notifySaleCompleted()).catch(() => {});

  return { saleId, soldAt, totalAmount, itemCount: totalQty };
}

// ---------------------------------------------------------------------------
// Offline fallback: convert prepared sale rows (sale_groups + sales rows)
// into IndexedDB offline_sales flat records (1 row per product line).
//
// Critical invariants:
//   * snapshot values (price, guide_rate, guide_commission, sold_at, qty,
//     code, size_std, color, etc.) are LOCKED IN exactly as computed at
//     checkout time. Server sync will NEVER recalculate these.
//   * every row has a UUID local_id, which will be stored into
//     sales.offline_sale_id during sync for idempotency.
// ---------------------------------------------------------------------------
async function fallbackSaveOfflineCart(params) {
  const {
    saleGroupId,
    soldAt,
    guideId,
    localGuideName,
    isMrMoon,
    isPeter,
    isKakaoFriend,
    isNowtravel,
    saleRows,
    totalAmount,
    totalQty,
  } = params;

  // Resolve guide display name snapshot (used for commission rate freeze)
  let guideNameSnapshot = '';
  let guideRateSnapshot = 0;
  if (isPeter) {
    guideNameSnapshot = 'Sir Peter';
  } else if (isMrMoon) {
    guideNameSnapshot = 'Mr.Moon';
  } else if (isKakaoFriend) {
    guideNameSnapshot = 'Kakao Friend';
    guideRateSnapshot = 0;
  } else if (isNowtravel) {
    guideNameSnapshot = 'nowtravel (15% Cash Discount)';
    guideRateSnapshot = 0;
  } else if (localGuideName) {
    guideNameSnapshot = String(localGuideName || '').trim();
    guideRateSnapshot = 0;
  } else if (guideId) {
    try {
      const guides = await getGuides();
      guideNameSnapshot = String(guides.find((guide) => String(guide.id) === String(guideId))?.name || '').trim();
    } catch { /* Keep the guide ID for later server resolution. */ }
  }

  const offlineRows = saleRows.map((row) => {
    const localId = crypto.randomUUID();
    const lineSubtotal = Number(row.price ?? 0) * Number(row.qty ?? 0);
    const isFreeGift = Boolean(row.free_gift ?? false);
    // Commission per line (if applicable) = lineSubtotal * guideRateSnapshot
    // (free gifts never contribute)
    const lineComm =
      !isFreeGift && guideRateSnapshot > 0 ? Math.round(lineSubtotal * guideRateSnapshot) : 0;

    return {
      local_id: localId,
      offline_group_id: saleGroupId,
      sync_status: 'PENDING',
      sold_at: soldAt,
      code: String(row.code || '').trim(),
      size_raw: row.size_raw,
      size_std: row.size_std,
      color: row.color || null,
      qty: Number(row.qty || 0) || 0,
      list_price: Number(row.list_price ?? 0) || 0,
      price: Number(row.price ?? 0) || 0,
      free_gift: isFreeGift,
      guide_id: guideId || null,
      local_guide_name_snapshot: localGuideName || '',
      guide_name_snapshot: guideNameSnapshot,
      guide_rate_snapshot: guideRateSnapshot,
      guide_commission_snapshot: lineComm,
      is_mr_moon_snapshot: Boolean(isMrMoon),
      is_peter_snapshot: Boolean(isPeter),
      is_kakao_snapshot: Boolean(isKakaoFriend),
      sync_error: null,
      created_at: new Date().toISOString(),
    };
  });

  console.log('[offline-sale] before addOfflineSales');

  await Promise.race([
    addOfflineSales(offlineRows),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('addOfflineSales timed out')), 5000)
    ),
  ]);

  console.log('[offline-sale] after addOfflineSales, rows:', offlineRows.length);

  const firstLocalId = offlineRows[0]?.local_id || saleGroupId;
  return {
    success: true,
    mode: 'offline',
    localId: firstLocalId,
    message: 'Sale saved on this device.',
    saleId: `offline-${firstLocalId.slice(0, 8)}`,
    soldAt,
    totalAmount,
    itemCount: totalQty,
    isOffline: true,
    offlineCount: offlineRows.length,
  };
}

/**
 * Checkout a cart, with automatic offline fallback.
 *
 * Online path (default):
 *   1. Fetch products + inventories from server
 *   2. Insert sale_groups
 *   3. Insert sales (item rows)
 *   4. Finalize group (commission) via RPC
 *
 * Offline path (triggered automatically):
 *   - navigator.onLine is false, OR
 *   - server call fails with a network-like error (timeout, aborted, offline)
 * Fallback saves items to IndexedDB offline_sales with price/commission
 * snapshots frozen at checkout time. The original computed guide names are
 * preserved (so commission rate never changes on later sync).
 */
export async function checkoutCartWithOfflineFallback(payload) {
  // =============================================================
  // STEP 1: Inputs normalization + validation (NO network calls)
  // =============================================================
  let cartItems = payload;
  let guideId = null;
  let localGuideName = '';
  let isMrMoon = false;
  let isPeter = false;
  let isKakaoFriend = false;
  let isNowtravel = false;

  if (!Array.isArray(payload) && payload?.items) {
    cartItems = payload.items;
    guideId = payload.guideId;
    localGuideName = String(payload.localGuideName || '').trim();
    isMrMoon =
      Boolean(payload.isMrMoon) ||
      String(guideId) === MR_MOON_DISCOUNT_GUIDE_ID ||
      localGuideName === MR_MOON_CASH_DISCOUNT_ID;
    isPeter =
      Boolean(payload.isPeter) ||
      String(guideId) === PETER_DISCOUNT_GUIDE_ID ||
      localGuideName === PETER_CASH_DISCOUNT_ID;
    isKakaoFriend = Boolean(payload.isKakaoFriend);
    isNowtravel = Boolean(payload.isNowtravel);
  }

  if (String(guideId) === PETER_DISCOUNT_GUIDE_ID) {
    guideId = null;
    localGuideName = PETER_CASH_DISCOUNT_ID;
    isPeter = true;
  }
  if (String(guideId) === MR_MOON_DISCOUNT_GUIDE_ID) {
    guideId = null;
    localGuideName = MR_MOON_CASH_DISCOUNT_ID;
    isMrMoon = true;
  }

  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    throw new Error('Cart is empty.');
  }
  const items = cartItems.filter((i) => (i.qty ?? 0) > 0);
  if (items.length === 0) throw new Error('No items with quantity > 0.');

  const soldAt = nowLocalIsoLikeUtc();
  const saleGroupId = crypto.randomUUID();
  const browserOnline = isBrowserOnline();
  const saveFromCachedProducts = async () => {
    const cachedProducts = await Promise.all(productCodes.map((code) =>
      getCachedProductByCode(String(code || '').trim())
    ));
    const productMap = new Map();
    for (const [index, code] of productCodes.entries()) {
      const c = String(code || '').trim();
      const r = cachedProducts[index];
      if (r) productMap.set(c, { code: c, name: String(r.name || c).trim(), salePrice: Number(r.sale_price ?? 0) || 0, freeGift: Boolean(r.free_gift ?? false) });
    }
    const missing = productCodes.filter((code) => !productMap.has(String(code || '').trim()));
    if (missing.length) throw new Error(`Missing product cache for: ${missing.slice(0, 5).join(', ')}`);
    const { rows: saleRows, totalAmount, totalQty } = buildRows(productMap);
    return fallbackSaveOfflineCart({ saleGroupId, soldAt, guideId, localGuideName, isMrMoon, isPeter, isKakaoFriend, isNowtravel, saleRows, totalAmount, totalQty });
  };

  // =============================================================
  // STEP 2: Shared price / snapshot computation (identical for
  //         both online and offline paths)
  // =============================================================
  const productCodes = [...new Set(items.map((i) => i.code))].filter(Boolean);
  const buildRows = (productMapIn) => {
    let totalAmount = 0;
    let totalQty = 0;
    const rows = [];
    for (const item of items) {
      const { code, size, qty } = item;
      if (!code) throw new Error('Missing product code.');
      const product = productMapIn.get(code);
      if (!product) throw new Error(`No product: ${code}`);

      // Match the price shown in SellPage; a stale promo snapshot must not
      // override the current cart price after the promo is removed.
      const unitPriceOriginal =
        Number(
          item.unitPricePhp === 0
            ? (item.originalUnitPricePhp ?? 0)
            : (item.unitPricePhp ?? product.salePrice ?? 0)
        ) || 0;
      let calculatedPrice = unitPriceOriginal;
      if (isPeter && unitPriceOriginal > 1000) {
        calculatedPrice = Math.ceil((unitPriceOriginal * 0.8) / 100) * 100;
      } else if (isMrMoon && unitPriceOriginal > 1000) {
        calculatedPrice = Math.ceil((unitPriceOriginal * 0.9) / 100) * 100;
      } else if (isKakaoFriend && unitPriceOriginal > 1000) {
        calculatedPrice = Math.ceil((unitPriceOriginal * 0.9) / 100) * 100;
      }
      if (isNowtravel && unitPriceOriginal > 1000) {
        calculatedPrice = Math.ceil((unitPriceOriginal * 0.85) / 100) * 100;
      }
      const unitPriceChargedCandidate = Number(item.unitPricePhp ?? calculatedPrice);
      const isExplicitlyFree = item.unitPricePhp === 0 || Boolean(product.freeGift);
      const unitPriceCharged = isExplicitlyFree
        ? 0
        : isPeter || isMrMoon || isNowtravel
          ? calculatedPrice
          : isKakaoFriend
            ? calculatedPrice
            : Number.isFinite(unitPriceChargedCandidate)
              ? unitPriceChargedCandidate
              : unitPriceOriginal;
      const lineTotal = unitPriceCharged * qty;
      totalAmount += lineTotal;
      totalQty += qty;

      const sizeKey = normalizeSizeKey(size ?? item.sizeDisplay);
      const colorFromItem = String(item.color || '').trim();
      const colorFromCode = findLabel('color', String(code || '').split('-')[3] || '');
      const colorLabel = colorFromItem || colorFromCode;
      const sizeRaw = String(item.sizeDisplay ?? item.size ?? '').trim() || sizeKey;

      rows.push({
        sold_at: soldAt,
        code: String(code).trim(),
        size_raw: sizeRaw,
        size_std: sizeKey,
        color: colorLabel,
        qty: Number(qty || 0) || 0,
        list_price: unitPriceOriginal,
        price: unitPriceCharged,
        free_gift: unitPriceCharged === 0,
        sale_group_id: saleGroupId,
      });
    }
    return { rows, totalAmount, totalQty };
  };

  // A connected PC folder is the checkout source; queue first, then sync to server.
  if (browserOnline) {
    const { getDatabaseFolder } = await import('../offline/fileDatabase');
    if (await getDatabaseFolder().catch(() => null)) {
      const result = await saveFromCachedProducts();
      import('../offline/syncManager')
        .then(async ({ syncAllOfflineToServer }) => {
          const synced = await syncAllOfflineToServer();
          if (synced.sales?.success > 0 && !synced.sales?.failed) {
            const { notifySaleCompleted } = await import('../offline/notifySaleCompleted');
            await notifySaleCompleted();
          }
        })
        .catch((error) => console.warn('[checkout] Background server sync failed:', error));
      return result;
    }
  }

  // =============================================================
  // STEP 3: EARLY RETURN — OFFLINE PATH (zero Supabase calls)
  // =============================================================
  if (!browserOnline) {
    console.log('[offline-sale] step3 offline path entered; browserOnline=false');

    const cachedProducts = await Promise.all(productCodes.map((code) =>
      getCachedProductByCode(String(code || '').trim())
    ));
    const productMap = new Map();
    for (const [index, code] of productCodes.entries()) {
      const c = String(code || '').trim();
      const r = cachedProducts[index];
      if (r) {
        productMap.set(c, {
          code: c,
          name: String(r.name || c).trim(),
          salePrice: Number(r.sale_price ?? 0) || 0,
          freeGift: Boolean(r.free_gift ?? false),
        });
      }
    }
    const missing = productCodes.filter((c) => !productMap.has(String(c || '').trim()));
    if (missing.length) {
      const msg =
        `Missing product cache for: ${missing.slice(0, 5).join(', ')}` +
        (missing.length > 5 ? ` (+${missing.length - 5} more)` : '') +
        '. Please connect to the internet first.';
      throw new Error(msg);
    }
    console.log('[offline-sale] buildRows start');
    const { rows: saleRows, totalAmount, totalQty } = buildRows(productMap);
    console.log(
      '[offline-sale] buildRows done; rows=',
      saleRows.length,
      'totalAmount=',
      totalAmount
    );
    return await fallbackSaveOfflineCart({
      saleGroupId,
      soldAt,
      guideId,
      localGuideName,
      isMrMoon,
      isPeter,
      isKakaoFriend,
      isNowtravel,
      saleRows,
      totalAmount,
      totalQty,
    });
  }

  // =============================================================
  // STEP 4: ONLINE PATH (Supabase calls only from here downward)
  // =============================================================
  // 4a. Optional guide re-normalization (only online; offline uses the
  //     booleans already passed in)
  if (guideId) {
    let gids;
    console.time('[checkout] guide_verify');
    try {
      gids = await sbSelect('guides', {
        select: 'id,name',
        filters: [{ column: 'id', op: 'eq', value: guideId }],
        limit: 1,
      });
    } catch (error) {
      if (isNetworkFailure(error)) return saveFromCachedProducts();
      throw error;
    } finally {
      console.timeEnd('[checkout] guide_verify');
    }
    const g = Array.isArray(gids) && gids.length ? gids[0] : null;
    if (!g) throw new Error('Selected guide could not be verified. Please try again.');
    const norm = String(g.name || '')
      .toLowerCase()
      .replace(/[\s.]/g, '');
    if (norm.includes('mrmoon')) isMrMoon = true;
    if (norm.includes('peter')) isPeter = true;
  }

  // 4b. Product map from server
  const productMap = new Map();
  {
    const inList = buildInList(productCodes);
    try {
      let products;
      console.time('[checkout] products_query');
      try {
        products = productCodes.length
          ? await sbSelect('products', {
              select: 'code,name,sale_price,free_gift,no,kprice',
              filters: [{ column: 'code', op: 'in', value: inList }],
            })
          : [];
      } finally {
        console.timeEnd('[checkout] products_query');
      }
      for (const p of products || []) {
        productMap.set(p.code, {
          code: p.code,
          name: String(p.name || '').trim(),
          salePrice: Number(p.sale_price ?? 0) || 0,
          freeGift: Boolean(p.free_gift ?? false),
        });
      }
    } catch (e) {
      const msg = String(e?.message || '').toLowerCase();
      const isNetwork =
        msg.includes('network') ||
        msg.includes('fetch') ||
        msg.includes('timeout') ||
        msg.includes('aborted') ||
        msg.includes('offline') ||
        msg.includes('socket') ||
        msg.includes('connection') ||
        msg.includes('failed to fetch') ||
        msg.includes('load failed');
      if (!isNetwork) throw e;
      // Network failure before we even got the product list → treat as offline.
      // But product map must still be populated via cache.
      const allCached = (await getAllCachedProducts()) || [];
      const cacheByCode = new Map(allCached.map((r) => [String(r.code || '').trim(), r]));
      for (const code of productCodes) {
        const c = String(code || '').trim();
        const r = cacheByCode.get(c);
        if (r) {
          productMap.set(c, {
            code: c,
            name: String(r.name || c).trim(),
            salePrice: Number(r.sale_price ?? 0) || 0,
            freeGift: Boolean(r.free_gift ?? false),
          });
        }
      }
      const missing = productCodes.filter((c) => !productMap.has(String(c || '').trim()));
      if (missing.length) throw e;
      const { rows: saleRows, totalAmount, totalQty } = buildRows(productMap);
      return await fallbackSaveOfflineCart({
        saleGroupId,
        soldAt,
        guideId,
        localGuideName,
        isMrMoon,
        isPeter,
        isKakaoFriend,
        isNowtravel,
        saleRows,
        totalAmount,
        totalQty,
      });
    }
  }

  const missing = productCodes.filter((c) => !productMap.has(String(c || '').trim()));
  if (missing.length) {
    throw new Error(`Unknown product codes: ${missing.join(', ')}`);
  }

  const { rows: salesToInsert, totalAmount, totalQty } = buildRows(productMap);

  let saleRowsCreated = false;
  try {
    const baseRow = {
      id: saleGroupId,
      guide_id: guideId || null,
      guide_rate: 0,
      sold_at: soldAt,
      subtotal: 0,
      total: 0,
      guide_commission: 0,
    };
    const withLocal =
      !guideId && localGuideName ? { ...baseRow, local_guide_name: localGuideName } : baseRow;
    console.time('[checkout] sale_groups_insert');
    try {
      await sbInsert('sale_groups', [withLocal], { returning: 'minimal' });
    } catch (e) {
      const msg = String(e?.message || '').toLowerCase();
      if (
        (msg.includes('local_guide_name') || msg.includes('local guide')) &&
        withLocal !== baseRow &&
        !isPeter &&
        !isMrMoon
      ) {
        await sbInsert('sale_groups', [baseRow], { returning: 'minimal' });
      } else {
        throw e;
      }
    } finally {
      console.timeEnd('[checkout] sale_groups_insert');
    }

    let inserted;
    const removed = new Set();
    let rowsToInsert = salesToInsert;
    console.time('[checkout] sales_insert');
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          inserted = await sbInsert('sales', rowsToInsert, { returning: 'representation' });
          break;
        } catch (e) {
          const msg = String(e?.message || '').toLowerCase();
          const before = removed.size;
          if (msg.includes('free_gift')) removed.add('free_gift');
          if (msg.includes('color')) removed.add('color');
          if (msg.includes('list_price')) removed.add('list_price');
          if (removed.size === before) throw e;
          rowsToInsert = salesToInsert.map((row) => {
            const next = { ...row };
            for (const k of removed) delete next[k];
            return next;
          });
        }
      }
      if (!inserted) throw new Error('Failed to insert sales rows.');
    } finally {
      console.timeEnd('[checkout] sales_insert');
    }
    saleRowsCreated = true;
    const saleId = inserted?.[0]?.id ?? 0;

    try {
      console.time('[checkout] finalize_sale_group');
      try {
        await sbRpc('finalize_sale_group', { p_group_id: saleGroupId });
      } finally {
        console.timeEnd('[checkout] finalize_sale_group');
      }
    } catch (e) {
      console.error('Failed to finalize sale group:', e);
    }

    if (isPeter || isMrMoon) {
      console.time('[checkout] discount_verify');
      try {
        const discountRate = isPeter ? 0.8 : 0.9;
        // The INSERT requests row representation, including values set by
        // BEFORE INSERT triggers, so a second read of the same rows is redundant.
        const savedRows = inserted;
        if (!Array.isArray(savedRows) || savedRows.length !== salesToInsert.length) {
          throw new Error(
            'Sale saved, but cash discount verification failed. Check Sales List before retrying.'
          );
        }
        let corrected = false;
        for (const row of savedRows) {
          const listPrice = Number(row.list_price ?? 0);
          const expectedPrice =
            row.free_gift || listPrice === 0
              ? 0
              : listPrice > 1000
                ? Math.ceil((listPrice * discountRate) / 100) * 100
                : listPrice;
          if (Number(row.price) === expectedPrice) continue;
          const updated = await sbUpdate(
            'sales',
            { price: expectedPrice },
            {
              filters: [{ column: 'id', op: 'eq', value: row.id }],
              returning: 'representation',
            }
          );
          if (Number(updated?.[0]?.price) !== expectedPrice) {
            throw new Error(
              'Sale saved, but cash discount verification failed. Check Sales List before retrying.'
            );
          }
          corrected = true;
        }
        if (corrected) await sbRpc('finalize_sale_group', { p_group_id: saleGroupId });
      } finally {
        console.timeEnd('[checkout] discount_verify');
      }
    }

    // Notify today's sales cache to refresh (non-blocking)
    import('../offline/offlineSync').then((m) => m.notifySaleCompleted()).catch(() => {});

    return { saleId, soldAt, totalAmount, itemCount: totalQty };
  } catch (e) {
    if ((isPeter || isMrMoon) && saleRowsCreated) {
      throw new Error(
        'Sale saved, but cash discount verification failed. Check Sales List before retrying.',
        { cause: e }
      );
    }
    const msg = String(e?.message || '').toLowerCase();
    const isNetwork =
      msg.includes('network') ||
      msg.includes('fetch') ||
      msg.includes('timeout') ||
      msg.includes('aborted') ||
      msg.includes('offline') ||
      msg.includes('socket') ||
      msg.includes('connection') ||
      msg.includes('failed to fetch') ||
      msg.includes('load failed');

    if (!isNetwork) throw e;

    return await fallbackSaveOfflineCart({
      saleGroupId,
      soldAt,
      guideId,
      localGuideName,
      isMrMoon,
      isPeter,
      isKakaoFriend,
      saleRows: salesToInsert,
      totalAmount,
      totalQty,
    });
  }
}

export async function instantSale(payload) {
  return checkoutCartWithOfflineFallback([payload]);
}

export async function getSalesList() {
  const rows = await sbSelect('sales', {
    select: 'id,sold_at,qty,price,refunded_at,sale_group_id',
    order: { column: 'sold_at', ascending: false },
  });

  // Manual join to get guide_id from sale_groups
  const groupIds = [...new Set((rows || []).map((r) => r.sale_group_id).filter(Boolean))];
  const groupMap = new Map();
  if (groupIds.length > 0) {
    // We fetch all relevant sale_groups. Since getSalesList defaults to 1000 rows,
    // we can use IN clause if list is small, or just fetch needed ones.
    // For simplicity and safety with URL length, we'll fetch in chunks or just fetch matching by ID if possible.
    // Given the constraints and typical page size, we'll try fetching with IN clause for now,
    // but if it's too large, we might need another strategy.
    // However, for "Sales History" page which uses getSalesHistoryFilteredResult, we handle it there separately.
    // This function is likely for "Recent Sales" or similar.

    // To be safe against URL length limits with many IDs, we will just fetch the sale_groups
    // that match the time range of the fetched sales?
    // Or just use the IDs if < 100.
    // Let's implement a safe chunked fetch or just fetch all if needed?
    // For now, let's assume specific IDs are needed.

    // Actually, simpler: just fetch the sale_groups for these IDs.
    // If there are many, we might split. But let's try the simple approach first.
    const inList = buildInList(groupIds);
    if (inList !== '()') {
      const groups = await sbSelectAll('sale_groups', {
        select: 'id,guide_id',
        filters: [{ column: 'id', op: 'in', value: inList }],
      });
      groups.forEach((g) => groupMap.set(g.id, g.guide_id));
    }
  }

  const map = new Map();
  for (const r of rows || []) {
    if (toMsFromIso(r?.refunded_at)) continue;
    const key = String(r.sale_group_id || r.sold_at || '');
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, {
        id: r.id,
        soldAt: r.sold_at,
        totalAmount: 0,
        itemCount: 0,
        guideId: groupMap.get(r.sale_group_id) || null,
        saleGroupId: r.sale_group_id,
      });
    }
    const entry = map.get(key);
    entry.totalAmount += (Number(r.price ?? 0) || 0) * (Number(r.qty ?? 0) || 0);
    entry.itemCount += Number(r.qty ?? 0) || 0;
    entry.id = Math.min(entry.id ?? r.id, r.id);
    // Prefer non-null guideId if mixed (shouldn't be mixed in same batch usually)
    const gid = groupMap.get(r.sale_group_id);
    if (gid) entry.guideId = gid;
  }
  return [...map.values()].sort((a, b) => toMsFromIso(b.soldAt) - toMsFromIso(a.soldAt));
}

export async function getSaleItemsBySaleId(saleId) {
  const sid = Number(saleId);
  if (!sid) return [];
  let rows;
  try {
    rows = await sbSelect('sales', {
      select: 'id,sold_at,code,color,size_std,qty,price,free_gift,refunded_at,refund_reason',
      filters: [{ column: 'id', op: 'eq', value: sid }],
      limit: 1,
    });
  } catch (e) {
    const msg = String(e?.message || '').toLowerCase();
    if (msg.includes('free_gift') || msg.includes('color')) {
      rows = await sbSelect('sales', {
        select: 'id,sold_at,code,size_std,qty,price,refunded_at,refund_reason',
        filters: [{ column: 'id', op: 'eq', value: sid }],
        limit: 1,
      });
    } else {
      throw e;
    }
  }
  const r = rows?.[0];
  if (!r) return [];
  const item = {
    id: r.id,
    saleId: r.id,
    soldAt: r.sold_at,
    code: r.code,
    color:
      String(r.color || '').trim() || findLabel('color', String(r.code || '').split('-')[3] || ''),
    size: r.size_std ?? 'Free',
    sizeDisplay: r.size_std ?? 'Free',
    qty: Number(r.qty ?? 0) || 0,
    unitPricePhp: Number(r.price ?? 0) || 0,
    discountUnitPricePhp: undefined,
    lineTotalPhp: (Number(r.price ?? 0) || 0) * (Number(r.qty ?? 0) || 0),
    freeGift: Boolean(r.free_gift ?? false) || Number(r.price ?? 0) === 0,
  };
  const withMeta = await attachLocalProductMeta([item]);
  return withMeta;
}

export async function processRefund({ saleId, reason, qty: _qty, code: _code, size: _size } = {}) {
  const sid = Number(saleId);
  if (!sid) throw new Error('INVALID_SALE_ID');

  const reasonStr = String(reason || '').trim();
  if (!reasonStr) throw new Error('INVALID_REFUND_REASON');
  const refundedAt = nowLocalIsoLikeUtc();

  const saleRows = await sbSelect('sales', {
    select: 'id,code,size_std,qty,refunded_at,stock_applied_at',
    filters: [{ column: 'id', op: 'eq', value: sid }],
    limit: 1,
  });
  const sale = saleRows?.[0];
  if (!sale) throw new Error('SALE_NOT_FOUND');
  if (sale.refunded_at) throw new Error('SALE_ALREADY_REFUNDED');

  const code = String(_code || sale.code || '').trim();
  const qty = Number(sale.qty ?? _qty ?? 0) || 0;
  if (!code || qty <= 0) throw new Error('INVALID_REFUND_PAYLOAD');

  // If the original sale already applied stock in the DB, refund restock must also be
  // left to the DB trigger. Doing a client-side fallback here can double-increment stock.
  let manualRestock = null;
  if (!sale.stock_applied_at) {
    const sizeKey = normalizeSizeKey(sale.size_std);
    const col = SIZE_TO_COLUMN[sizeKey];
    if (!col) throw new Error('UNSUPPORTED_SIZE_STD');

    const invRows = await sbSelect('inventories', {
      select: `code,${col}`,
      filters: [{ column: 'code', op: 'eq', value: code }],
      limit: 1,
    });
    const inv = invRows?.[0];
    if (!inv) throw new Error('INVENTORY_NOT_FOUND');

    const currentStock = Number(inv[col] ?? 0) || 0;
    manualRestock = {
      code,
      col,
      newStock: currentStock + qty,
    };
  }

  await sbInsert('refunds', [{ sale_id: sid, refunded_at: refundedAt, reason: reasonStr }], {
    returning: 'minimal',
  });

  await sbUpdate(
    'sales',
    { refunded_at: refundedAt, refund_reason: reasonStr },
    { filters: [{ column: 'id', op: 'eq', value: sid }], returning: 'minimal' }
  );

  if (manualRestock) {
    await sbUpdate(
      'inventories',
      { [manualRestock.col]: manualRestock.newStock },
      { filters: [{ column: 'code', op: 'eq', value: manualRestock.code }], returning: 'minimal' }
    );
  }

  return { ok: true };
}

export async function setSaleFreeGift({ saleId, freeGift, code, size } = {}) {
  requireAdminOrThrow();
  const sid = Number(saleId);
  if (!sid) throw new Error('INVALID_SALE_ID');

  const isGift = Boolean(freeGift);
  const patch = { free_gift: isGift };

  if (isGift) {
    patch.price = 0;
  } else {
    const rows = await sbSelect('sales', {
      select: 'id,list_price,price,code,is_exchanged',
      filters: [{ column: 'id', op: 'eq', value: sid }],
      limit: 1,
    });
    const row = rows?.[0];
    if (row && !row.is_exchanged) {
      const listPrice = Number(row.list_price ?? 0) || 0;
      if (listPrice > 0) {
        patch.price = listPrice;
      } else {
        try {
          const prodRows = await sbSelect('products', {
            select: 'sale_price',
            filters: [{ column: 'code', op: 'eq', value: row.code }],
            limit: 1,
          });
          const prod = prodRows?.[0];
          const prodPrice = Number(prod?.sale_price ?? 0) || 0;
          if (prodPrice > 0) patch.price = prodPrice;
        } catch {
          /* ignore */
        }
      }
    }
  }

  await sbUpdate('sales', patch, {
    filters: [{ column: 'id', op: 'eq', value: sid }],
    returning: 'minimal',
  });

  try {
    const sgRows = await sbSelect('sales', {
      select: 'sale_group_id',
      filters: [{ column: 'id', op: 'eq', value: sid }],
      limit: 1,
    });
    const groupId = String(sgRows?.[0]?.sale_group_id || '').trim();
    if (groupId) {
      await sbRpc('finalize_sale_group', { p_group_id: groupId }).catch(() => null);
    }
  } catch {
    /* ignore */
  }

  return { ok: true, saleId: sid, freeGift: isGift, code, size };
}

export async function setSaleGroupGuide({
  saleGroupId,
  saleId,
  guideId,
  localGuideName = '',
  isKakaoFriend = false,
  guideRate: _guideRate = 0.1,
  scope = 'group',
} = {}) {
  requireAdminOrThrow();
  const gid = String(saleGroupId || '').trim();
  const sid = Number(saleId || 0);
  if (!gid) throw new Error('INVALID_SALE_GROUP_ID');
  const guide = guideId ? Number(guideId) : null;
  const specialLocalGuideName = guide ? '' : String(localGuideName || '').trim();
  const isKakaoGuide =
    !guide && (Boolean(isKakaoFriend) || specialLocalGuideName === KAKAO_FRIEND_ID);
  const isNowtravelGuide = !guide && specialLocalGuideName === '__NOWTRAVEL__';

  let guideNameNorm = '';
  if (guide) {
    const rows = await sbSelect('guides', {
      select: 'id,name',
      filters: [{ column: 'id', op: 'eq', value: guide }],
      limit: 1,
    });
    const g = Array.isArray(rows) && rows.length ? rows[0] : null;
    if (!g) throw new Error('Selected guide could not be verified. Please try again.');
    guideNameNorm = String(g.name || '')
      .toLowerCase()
      .replace(/[\s.]/g, '');
  }

  const isPeter =
    String(guide) === PETER_DISCOUNT_GUIDE_ID ||
    guideNameNorm.includes('peter') ||
    specialLocalGuideName === PETER_CASH_DISCOUNT_ID;
  const isMrMoon =
    String(guide) === MR_MOON_DISCOUNT_GUIDE_ID ||
    guideNameNorm.includes('mrmoon') ||
    specialLocalGuideName === MR_MOON_CASH_DISCOUNT_ID;
  const finalGuideRate = 0; // DB will calculate via recalculate_guide_commission

  async function insertSaleGroupRecord(row) {
    try {
      await sbInsert('sale_groups', [row], { returning: 'minimal' });
    } catch (e) {
      const msg = String(e?.message || '').toLowerCase();
      if (
        (msg.includes('local_guide_name') || msg.includes('local guide')) &&
        'local_guide_name' in row
      ) {
        const { local_guide_name: _omit, ...fallbackRow } = row;
        await sbInsert('sale_groups', [fallbackRow], { returning: 'minimal' });
      } else {
        throw e;
      }
    }
  }

  async function updateSaleGroupRecord(groupId, patch) {
    try {
      await sbUpdate('sale_groups', patch, {
        filters: [{ column: 'id', op: 'eq', value: groupId }],
        returning: 'minimal',
      });
    } catch (e) {
      const msg = String(e?.message || '').toLowerCase();
      if (
        (msg.includes('local_guide_name') || msg.includes('local guide')) &&
        'local_guide_name' in patch
      ) {
        const { local_guide_name: _omit, ...fallbackPatch } = patch;
        await sbUpdate('sale_groups', fallbackPatch, {
          filters: [{ column: 'id', op: 'eq', value: groupId }],
          returning: 'minimal',
        });
      } else {
        throw e;
      }
    }
  }

  async function applyGuidePricingToSalesRows(targetRows) {
    for (const s of targetRows || []) {
      const rowSaleId = Number(s?.id || 0);
      if (!rowSaleId) continue;
      const isFreeGift = Boolean(s?.free_gift);
      const storedList = Number(s?.list_price ?? 0) || 0;
      const currentPrice = Number(s?.price ?? 0) || 0;
      const base = storedList > 0 ? storedList : currentPrice;

      let nextList = storedList;
      if (!nextList && base > 0) nextList = base;

      // Keep explicit free gifts at 0 even when guide changes.
      let nextPrice = isFreeGift ? currentPrice : base;
      if (!isFreeGift && base > 0) {
        if (isPeter) {
          if (base > 1000) nextPrice = Math.ceil((base * 0.8) / 100) * 100;
        } else if ((isMrMoon || isKakaoGuide) && base > 1000) {
          nextPrice = Math.ceil((base * 0.9) / 100) * 100;
        }
        if (isNowtravelGuide && base > 1000) nextPrice = Math.ceil((base * 0.85) / 100) * 100;
      }

      const patch = {};
      if (nextList > 0 && storedList !== nextList) patch.list_price = nextList;
      if (currentPrice !== nextPrice) patch.price = nextPrice;
      if (Object.keys(patch).length === 0) continue;

      await sbUpdate('sales', patch, {
        filters: [{ column: 'id', op: 'eq', value: rowSaleId }],
        returning: 'minimal',
      });
    }
  }

  async function finalizeGroup(groupId) {
    try {
      await sbRpc('finalize_sale_group', { p_group_id: groupId });
    } catch {
      // ignore
    }
  }

  if (String(scope || 'group').toLowerCase() === 'item') {
    if (!sid) throw new Error('INVALID_SALE_ID');

    const targetRows = await sbSelect('sales', {
      select: 'id,sold_at,sale_group_id,price,list_price,free_gift',
      filters: [{ column: 'id', op: 'eq', value: sid }],
      limit: 1,
    });
    const target = Array.isArray(targetRows) && targetRows.length ? targetRows[0] : null;
    if (!target) throw new Error('SALE_NOT_FOUND');

    const sourceGroupId = String(target?.sale_group_id || gid).trim();
    if (!sourceGroupId) throw new Error('INVALID_SALE_GROUP_ID');

    const siblings = await sbSelect('sales', {
      select: 'id',
      filters: [{ column: 'sale_group_id', op: 'eq', value: sourceGroupId }],
      limit: 2,
    });
    const hasOtherItems = (siblings || []).some((row) => Number(row?.id || 0) !== sid);

    let targetGroupId = sourceGroupId;
    if (hasOtherItems) {
      targetGroupId = crypto.randomUUID();
      await insertSaleGroupRecord({
        id: targetGroupId,
        guide_id: guide,
        guide_rate: finalGuideRate,
        local_guide_name: guide ? null : specialLocalGuideName || null,
        sold_at: target?.sold_at || nowLocalIsoLikeUtc(),
        subtotal: 0,
        total: 0,
        guide_commission: 0,
      });
      await sbUpdate(
        'sales',
        { sale_group_id: targetGroupId },
        { filters: [{ column: 'id', op: 'eq', value: sid }], returning: 'minimal' }
      );
    } else {
      await updateSaleGroupRecord(targetGroupId, {
        guide_id: guide,
        guide_rate: finalGuideRate,
        local_guide_name: guide ? null : specialLocalGuideName || null,
      });
    }

    await applyGuidePricingToSalesRows([
      {
        id: sid,
        price: target?.price,
        list_price: target?.list_price,
        free_gift: target?.free_gift,
      },
    ]);

    await finalizeGroup(targetGroupId);
    if (hasOtherItems) {
      await finalizeGroup(sourceGroupId);
    }

    return { ok: true, scope: 'item', saleGroupId: targetGroupId, saleId: sid };
  }

  await updateSaleGroupRecord(gid, {
    guide_id: guide,
    guide_rate: finalGuideRate,
    local_guide_name: guide ? null : specialLocalGuideName || null,
  });

  const sales = await sbSelect('sales', {
    select: 'id,price,list_price,free_gift',
    filters: [{ column: 'sale_group_id', op: 'eq', value: gid }],
    order: { column: 'id', ascending: true },
    limit: 1000,
  });

  await applyGuidePricingToSalesRows(sales || []);

  await finalizeGroup(gid);
  return { ok: true };
}

export async function setSaleTime({ saleGroupId, saleId, soldAt } = {}) {
  const iso = String(soldAt || '').trim();
  if (!iso) throw new Error('INVALID_SOLD_AT');

  const filters = [];
  const gid = String(saleGroupId || '').trim();
  const sid = Number(saleId || 0);

  if (gid) {
    filters.push({ column: 'sale_group_id', op: 'eq', value: gid });
  } else if (sid) {
    filters.push({ column: 'id', op: 'eq', value: sid });
  } else {
    throw new Error('INVALID_SALE_KEY');
  }

  await sbUpdate('sales', { sold_at: iso }, { filters, returning: 'minimal' });

  if (gid) {
    try {
      await sbUpdate(
        'sale_groups',
        { sold_at: iso },
        { filters: [{ column: 'id', op: 'eq', value: gid }], returning: 'minimal' }
      );
    } catch (e) {
      void e;
    }
  }

  return { ok: true };
}

export async function updateSaleItemColor({ saleId, color } = {}) {
  const sid = Number(saleId || 0);
  const colorVal = String(color || '').trim();
  if (!sid) throw new Error('INVALID_ITEM_ID');

  await sbUpdate(
    'sales',
    { color: colorVal },
    { filters: [{ column: 'id', op: 'eq', value: sid }], returning: 'minimal' }
  );
  return { ok: true };
}

export async function updateSalePrice({ saleGroupId, saleId, price, markExchanged } = {}) {
  const p = Number(price);
  if (!Number.isFinite(p) || (p < 0 && markExchanged !== true)) throw new Error('INVALID_PRICE');

  const filters = [];
  const gid = String(saleGroupId || '').trim();
  const sid = Number(saleId || 0);

  if (gid) {
    filters.push({ column: 'sale_group_id', op: 'eq', value: gid });
  } else if (sid) {
    filters.push({ column: 'id', op: 'eq', value: sid });
  } else {
    throw new Error('INVALID_SALE_KEY');
  }

  // Update price (unit price)
  // We remove unit_price_php and discount_unit_price_php as they seem to cause schema errors
  // and are not used in the main checkoutCart flow (which uses 'price').
  const patch = { price: p };
  if (markExchanged === true) {
    patch.is_exchanged = true;
    patch.free_gift = false;
  } else if (p === 0) {
    // 가격 0 = gift로 강제 sync
    patch.free_gift = true;
  } else {
    // 가격 > 0 = gift 해제
    patch.free_gift = false;
  }

  let updatedRows;
  try {
    updatedRows = await sbUpdate('sales', patch, { filters, returning: 'representation' });
  } catch (e) {
    const msg = String(e?.message || '').toLowerCase();
    if (patch.is_exchanged && (msg.includes('is_exchanged') || msg.includes('is exchanged'))) {
      updatedRows = await sbUpdate('sales', { price: p }, { filters, returning: 'representation' });
    } else {
      throw e;
    }
  }

  if (
    !Array.isArray(updatedRows) ||
    updatedRows.length === 0 ||
    updatedRows.some((row) => row.price == null || Number(row.price) !== p)
  ) {
    throw new Error('Price update could not be confirmed. Refresh and try again.');
  }

  try {
    let groupId = gid;
    if (!groupId && sid) {
      const rows = await sbSelect('sales', {
        select: 'sale_group_id',
        filters: [{ column: 'id', op: 'eq', value: sid }],
        limit: 1,
      });
      groupId = String(rows?.[0]?.sale_group_id || '').trim();
    }
    if (groupId) {
      await sbRpc('finalize_sale_group', { p_group_id: groupId });
    }
  } catch {
    // ignore
  }

  return { ok: true };
}

async function getSalesHistoryFlatFiltered({ fromDate = '', toDate = '', query = '' } = {}) {
  const hasFrom = !!fromDate;
  const hasTo = !!toDate;
  const fromKey = String(fromDate || '').trim();
  const toKey = String(toDate || '').trim();
  const filters = [];
  if (hasFrom) {
    const lower = localDayStartAsUtcIso(fromKey);
    if (lower) filters.push({ column: 'sold_at', op: 'gte', value: lower });
  }
  if (hasTo) {
    const upper = localDayStartAsUtcIso(nextDayKey(toKey));
    if (upper) filters.push({ column: 'sold_at', op: 'lt', value: upper });
  }

  let sales;
  try {
    sales = await sbSelectAll('sales', {
      select:
        'id,sold_at,code,color,size_std,qty,list_price,price,free_gift,is_exchanged,refunded_at,refund_reason,sale_group_id',
      filters,
      order: { column: 'sold_at', ascending: false },
    });
  } catch (e) {
    const msg = String(e?.message || '').toLowerCase();
    if (
      msg.includes('free_gift') ||
      msg.includes('color') ||
      msg.includes('list_price') ||
      msg.includes('is_exchanged') ||
      msg.includes('is exchanged')
    ) {
      sales = await sbSelectAll('sales', {
        select: 'id,sold_at,code,size_std,qty,price,refunded_at,refund_reason,sale_group_id',
        filters,
        order: { column: 'sold_at', ascending: false },
      });
    } else {
      throw e;
    }
  }

  const filtered =
    hasFrom || hasTo
      ? (sales || []).filter((s) => {
          const key = toLocalDateKeyFromIso(s?.sold_at);
          if (!key) return false;
          if (hasFrom && key < fromKey) return false;
          if (hasTo && key > toKey) return false;
          return true;
        })
      : sales || [];

  // Manual join for sale_groups
  const groupIds = [...new Set(filtered.map((r) => r.sale_group_id).filter(Boolean))];
  const groupMap = new Map();
  if (groupIds.length > 0) {
    // If we have many groups, fetching by ID list might be too long for URL.
    // If we have filtered by date, we can fetch sale_groups by the same date range?
    // sale_groups has sold_at.
    // However, here we just use sbSelectAll with IN list if reasonable size, or ALL if huge?
    // Let's use IN list. If it fails, we catch and fetch all?
    // Or just fetch all if count > 500?
    // If we fetch all sale_groups (id, guide_id), it might be heavy but safe.
    // Given current usage, let's try fetching with IN list first.

    // Note: buildInList handles quotes.
    const inList = buildInList(groupIds);
    if (inList !== '()') {
      try {
        let groups;
        try {
          groups = await sbSelectAll('sale_groups', {
            select: 'id,guide_id,local_guide_name,guide_commission',
            filters: [{ column: 'id', op: 'in', value: inList }],
          });
        } catch (e) {
          const msg = String(e?.message || '').toLowerCase();
          if (msg.includes('local_guide_name') || msg.includes('local guide')) {
            groups = await sbSelectAll('sale_groups', {
              select: 'id,guide_id,guide_commission',
              filters: [{ column: 'id', op: 'in', value: inList }],
            });
          } else {
            throw e;
          }
        }
        (groups || []).forEach((g) =>
          groupMap.set(g.id, {
            guideId: g.guide_id ?? null,
            localGuideName: String(g.local_guide_name || '').trim(),
            guideCommission: Number(g.guide_commission ?? 0) || 0,
          })
        );
      } catch {
        // If IN list is too long, fallback to fetching all sale_groups (lightweight select)
        // filtering by date if possible would be better, but we lack easy access to date range here if we used 'all'.
        // If hasFrom/hasTo, we can filter sale_groups by date.
        if (hasFrom || hasTo) {
          const filters = [];
          if (hasFrom) {
            const lower = localDayStartAsUtcIso(fromKey);
            if (lower) filters.push({ column: 'sold_at', op: 'gte', value: lower });
          }
          if (hasTo) {
            const upperKey = nextDayKey(toKey);
            const upper = localDayStartAsUtcIso(upperKey);
            if (upper) filters.push({ column: 'sold_at', op: 'lt', value: upper });
          }

          let groups;
          try {
            groups = await sbSelectAll('sale_groups', {
              select: 'id,guide_id,local_guide_name,guide_commission',
              filters,
            });
          } catch (e) {
            const msg = String(e?.message || '').toLowerCase();
            if (msg.includes('local_guide_name') || msg.includes('local guide')) {
              groups = await sbSelectAll('sale_groups', {
                select: 'id,guide_id,guide_commission',
                filters,
              });
            } else {
              throw e;
            }
          }
          (groups || []).forEach((g) =>
            groupMap.set(g.id, {
              guideId: g.guide_id ?? null,
              localGuideName: String(g.local_guide_name || '').trim(),
              guideCommission: Number(g.guide_commission ?? 0) || 0,
            })
          );
        } else {
          let groups;
          try {
            groups = await sbSelectAll('sale_groups', {
              select: 'id,guide_id,local_guide_name,guide_commission',
            });
          } catch (e) {
            const msg = String(e?.message || '').toLowerCase();
            if (msg.includes('local_guide_name') || msg.includes('local guide')) {
              groups = await sbSelectAll('sale_groups', { select: 'id,guide_id,guide_commission' });
            } else {
              throw e;
            }
          }
          (groups || []).forEach((g) =>
            groupMap.set(g.id, {
              guideId: g.guide_id ?? null,
              localGuideName: String(g.local_guide_name || '').trim(),
              guideCommission: Number(g.guide_commission ?? 0) || 0,
            })
          );
        }
      }
    }
  }

  // Fetch guide names for mapping (to exclude Mr.Moon from commission)
  let guideNameMap = new Map();
  const allGuideIds = [...new Set([...groupMap.values()].map((v) => v?.guideId).filter(Boolean))];
  if (allGuideIds.length > 0) {
    try {
      // Fetch all guides to map ID -> Name
      const allGuides = await sbSelect('guides', { select: 'id,name' });
      guideNameMap = new Map((allGuides || []).map((g) => [String(g.id), g.name]));
    } catch (e) {
      console.error('Failed to fetch guides for history:', e);
    }
  }

  const normalized = (filtered || [])
    .map((r) => {
      const qtyN = Number(r.qty ?? 0) || 0;
      const unit = Number(r.price ?? 0) || 0;
      const listUnit = Number(r.list_price ?? 0) || 0;
      const sizeKey = normalizeSizeKey(r.size_std);
      const refundedAt = r?.refunded_at || null;
      const isRefunded = Boolean(toMsFromIso(refundedAt));
      const ginfo = groupMap.get(r.sale_group_id) || null;
      const guideId = ginfo?.guideId ?? null;
      const localGuideName = String(ginfo?.localGuideName || '').trim();
      const guideName = guideId ? String(guideNameMap.get(String(guideId)) || '').trim() : '';
      const nameLower = guideName.toLowerCase().replace(/[\s.]/g, '');
      const isMrMoon = nameLower.includes('mrmoon') || localGuideName === MR_MOON_CASH_DISCOUNT_ID;
      const isElla = nameLower.includes('ella');
      const isPeter = nameLower.includes('peter') || localGuideName === PETER_CASH_DISCOUNT_ID;
      const isExchanged = Boolean(r.is_exchanged ?? false);
      const isFreeGift = !isExchanged && (Boolean(r.free_gift ?? false) || unit === 0);
      const finalUnit = isRefunded || isFreeGift ? 0 : unit;
      const isKakaoGuide = !guideId && localGuideName === KAKAO_FRIEND_ID;

      return {
        saleId: r.id,
        soldAt: r.sold_at,
        code: r.code,
        color:
          String(r.color || '').trim() ||
          findLabel('color', String(r.code || '').split('-')[3] || ''),
        size: sizeKey,
        sizeDisplay: sizeKey,
        qty: qtyN,
        listPricePhp: listUnit || undefined,
        unitPricePhp: isRefunded || isFreeGift ? 0 : listUnit || unit,
        discountUnitPricePhp:
          !isRefunded && !isFreeGift && listUnit > 0 && unit !== listUnit ? unit : undefined,
        lineTotalPhp: finalUnit * qtyN,
        freeGift: isFreeGift,
        refundedAt,
        refundReason: String(r.refund_reason || '').trim(),
        isRefunded,
        isExchanged,
        nameKo: '',
        guideId: guideId,
        localGuideName,
        saleGroupId: r.sale_group_id,
        isMrMoon,
        isElla,
        isPeter,
        isKakaoFriend: isKakaoGuide,
        // Kakao is a discount channel, not a commission-bearing guide.
        // FIX: Explicitly exclude free gifts from commission display for all guides
        commission: 0, // commission will be calculated from sale_groups.guide_commission
      };
    })
    .filter((r) => r.qty > 0);

  const groupSalesTotals = new Map();
  normalized.forEach((row) => {
    if (!row.saleGroupId || row.isRefunded || row.freeGift) return;
    const groupId = String(row.saleGroupId);
    groupSalesTotals.set(groupId, (groupSalesTotals.get(groupId) || 0) + row.lineTotalPhp);
  });
  const withCommission = normalized.map((row) => {
    const groupId = String(row.saleGroupId || '');
    const groupTotal = groupSalesTotals.get(groupId) || 0;
    const groupCommission = groupMap.get(row.saleGroupId)?.guideCommission || 0;
    if (!groupTotal || !groupCommission || row.isRefunded || row.freeGift) return row;
    return { ...row, commission: groupCommission * row.lineTotalPhp / groupTotal };
  });

  // History reads must preserve saved prices, including administrator overrides.
  // Guide discounts are applied when selling or explicitly changing the guide.

  const withMetaRaw = await attachLocalProductMeta(withNormalizedNameFallback(withCommission));
  const withMeta = withMetaRaw.map((r) => ({
    ...r,
    commission:
      r.isMrMoon ||
      r.isPeter ||
      r.isElla ||
      String(r?.localGuideName || '').trim() === KAKAO_FRIEND_ID
        ? 0
        : r.commission,
  }));
  const q = String(query || '').trim();
  if (!q) return withMeta;
  return withMeta.filter((r) => {
    return (
      includesIgnoreCase(r.code, q) ||
      includesIgnoreCase(r.nameKo, q) ||
      includesIgnoreCase(r.sizeDisplay, q) ||
      includesIgnoreCase(r.color, q)
    );
  });
}

function withNormalizedNameFallback(rows) {
  return rows.map((r) => ({
    ...r,
    nameKo: r.nameKo || deriveNameFromCode(r.code) || r.code,
  }));
}

export async function getSalesHistoryFilteredResult({
  fromDate = '',
  toDate = '',
  query = '',
} = {}) {
  const rows = await getSalesHistoryFlatFiltered({ fromDate, toDate, query });
  const hasAnySales = Array.isArray(rows) && rows.length > 0;
  return { hasAnySales, rows };
}

export async function getSalesSummaryRows({ fromDate = '', toDate = '' } = {}) {
  const hasFrom = !!fromDate;
  const hasTo = !!toDate;
  const fromKey = String(fromDate || '').trim();
  const toKey = String(toDate || '').trim();
  const filters = [];

  if (hasFrom) {
    const lower = localDayStartAsUtcIso(fromKey);
    if (lower) filters.push({ column: 'sold_at', op: 'gte', value: lower });
  }
  if (hasTo) {
    const upper = nextDayKey(toKey);
    const upperIso = localDayStartAsUtcIso(upper);
    if (upperIso) filters.push({ column: 'sold_at', op: 'lt', value: upperIso });
  }

  let sales;
  try {
    sales = await sbSelectAll('sales', {
      select: 'id,sold_at,code,qty,list_price,price,free_gift,refunded_at,sale_group_id',
      filters,
      order: { column: 'sold_at', ascending: false },
    });
  } catch (e) {
    const msg = String(e?.message || '').toLowerCase();
    if (msg.includes('list_price')) {
      sales = await sbSelectAll('sales', {
        select: 'id,sold_at,code,qty,price,free_gift,refunded_at,sale_group_id',
        filters,
        order: { column: 'sold_at', ascending: false },
      });
    } else {
      throw e;
    }
  }

  const groupIds = [
    ...new Set((sales || []).map((row) => String(row?.sale_group_id || '').trim()).filter(Boolean)),
  ];
  const groupMap = new Map();
  if (groupIds.length) {
    const chunkSize = 200;
    for (let i = 0; i < groupIds.length; i += chunkSize) {
      const chunk = groupIds.slice(i, i + chunkSize);
      const inList = buildInList(chunk);
      if (inList === '()') continue;
      const page = await sbSelect('sale_groups', {
        select: 'id,guide_id,guide_commission',
        filters: [{ column: 'id', op: 'in', value: inList }],
      });
      (page || []).forEach((row) => {
        const key = String(row?.id || '').trim();
        if (key)
          groupMap.set(key, {
            guideId: row?.guide_id ?? null,
            guideCommission: Number(row?.guide_commission ?? 0) || 0,
          });
      });
    }
  }

  let guideNameMap = new Map();
  let commissionEligibleIds = new Set();
  const guideIds = [
    ...new Set(
      [...groupMap.values()]
        .map((v) => v?.guideId)
        .filter(Boolean)
        .map((id) => String(id))
    ),
  ];
  if (guideIds.length) {
    const guides = await sbSelect('guides', { select: 'id,name,guide_type,commission_enabled' });
    guideNameMap = new Map((guides || []).map((row) => [String(row?.id), String(row?.name || '')]));
    commissionEligibleIds = new Set(
      (guides || [])
        .filter(
          (row) =>
            ['regular', 'local'].includes(row?.guide_type) && row?.commission_enabled !== false
        )
        .map((row) => String(row.id))
    );
  }

  const eligibleRows = (sales || [])
    .map((row) => {
      const qty = Number(row?.qty || 0) || 0;
      const unit = Number(row?.price || 0) || 0;
      const listUnit = Number(row?.list_price || 0) || 0;
      const refundedAt = row?.refunded_at || null;
      const isRefunded = Boolean(toMsFromIso(refundedAt));
      const groupId = String(row?.sale_group_id || '').trim();
      const ginfo = groupId ? groupMap.get(groupId) || null : null;
      const guideId = ginfo?.guideId ?? null;
      const guideName = guideId ? String(guideNameMap.get(String(guideId)) || '').trim() : '';
      const guideNameNorm = guideName.toLowerCase().replace(/[\s.]/g, '');
      const isMrMoon =
        guideNameNorm.includes('mrmoon') || ginfo?.localGuideName === MR_MOON_CASH_DISCOUNT_ID;
      const isElla = guideNameNorm.includes('ella');
      const isPeter =
        guideNameNorm.includes('peter') || ginfo?.localGuideName === PETER_CASH_DISCOUNT_ID;
      const isExchanged = Boolean(row?.is_exchanged ?? false);
      const freeGift = !isExchanged && (Boolean(row?.free_gift ?? false) || unit === 0);
      const finalUnit = isRefunded || freeGift ? 0 : unit;

      return {
        saleId: row?.id,
        soldAt: row?.sold_at,
        code: row?.code,
        qty,
        listPricePhp: listUnit || undefined,
        lineTotalPhp: finalUnit * qty,
        freeGift,
        refundedAt,
        isRefunded,
        guideId,
        saleGroupId: row?.sale_group_id,
        isMrMoon,
        isElla,
        isPeter,
        commission: 0,
      };
    })
    .filter((row) => row.qty > 0 && !row.isRefunded && !isExcludedRevenueSale(row));

  // Match /analyze: spread each eligible group's stored commission by paid sales.
  const groupSubtotalMap = new Map();
  for (const row of eligibleRows) {
    const gid = String(row.saleGroupId || '').trim();
    if (!gid || row.freeGift) continue;
    groupSubtotalMap.set(gid, (groupSubtotalMap.get(gid) || 0) + row.lineTotalPhp);
  }
  return eligibleRows.map((row) => {
    const gid = String(row.saleGroupId || '').trim();
    const subtotal = groupSubtotalMap.get(gid) || 0;
    if (!gid || !commissionEligibleIds.has(String(row.guideId)) || row.freeGift || !subtotal)
      return { ...row, lineTotalPhp: recognizedRevenue(row.code, row.lineTotalPhp) };
    const stored = groupMap.get(gid)?.guideCommission || 0;
    const commission = ((stored > 0 ? stored : subtotal * 0.1) * row.lineTotalPhp) / subtotal;
    return { ...row, lineTotalPhp: recognizedRevenue(row.code, row.lineTotalPhp), commission };
  });
}

async function getAnalyticsExpenseAmount(fromKey, toKey) {
  const expenseFilters = [];
  if (fromKey) expenseFilters.push({ column: 'expense_date', op: 'gte', value: fromKey });
  if (toKey) expenseFilters.push({ column: 'expense_date', op: 'lte', value: toKey });
  try {
    const expenses = await sbSelectAll('expenses', {
      select: 'amount_php,amount_krw,expense_date',
      filters: expenseFilters,
      order: { column: 'expense_date', ascending: false },
    });
    return (expenses || []).reduce((sum, e) => {
      const php = Number(e?.amount_php || 0) || 0;
      const krw = Number(e?.amount_krw || 0) || 0;
      return sum + php + (krw > 0 ? Math.ceil(krw / 25) : 0);
    }, 0);
  } catch {
    return 0;
  }
}

export async function getAnalytics({
  fromDate = '',
  toDate = '',
  onProgress,
  onSummary,
  mode = 'full',
} = {}) {
  const report =
    typeof onProgress === 'function' ? (pct, label) => onProgress({ pct, label }) : () => {};
  const hasFrom = !!fromDate;
  const hasTo = !!toDate;
  const fromKey = String(fromDate || '').trim();
  const toKey = String(toDate || '').trim();

  const filters = [];
  if (hasFrom) {
    const lower = localDayStartAsUtcIso(fromKey);
    if (lower) filters.push({ column: 'sold_at', op: 'gte', value: lower });
  }
  if (hasTo) {
    const upper = nextDayKey(toKey);
    const upperIso = localDayStartAsUtcIso(upper);
    if (upperIso) filters.push({ column: 'sold_at', op: 'lt', value: upperIso });
  }

  let sales;
  try {
    report(10, '판매 데이터 조회 중…');
    sales = await sbSelectAll('sales', {
      select:
        'id,sold_at,code,color,size_std,qty,list_price,price,free_gift,refunded_at,sale_group_id',
      filters,
      order: { column: 'sold_at', ascending: false },
    });
  } catch (e) {
    const msg = String(e?.message || '').toLowerCase();
    if (msg.includes('color')) {
      report(10, '판매 데이터 조회 중…');
      sales = await sbSelectAll('sales', {
        select: 'id,sold_at,code,size_std,qty,price,free_gift,refunded_at,sale_group_id',
        filters,
        order: { column: 'sold_at', ascending: false },
      });
    } else {
      throw e;
    }
  }

  const inRange = sales || [];
  const srcSoldAts = (inRange || []).map((r) => String(r?.sold_at || '').trim()).filter(Boolean);
  let sourceSoldAtMin = '';
  let sourceSoldAtMax = '';
  srcSoldAts.forEach((s) => {
    if (!sourceSoldAtMin || s < sourceSoldAtMin) sourceSoldAtMin = s;
    if (!sourceSoldAtMax || s > sourceSoldAtMax) sourceSoldAtMax = s;
  });

  // Manual join for sale_groups
  report(25, '영수증/가이드 매핑 중…');
  const groupIds = [...new Set(inRange.map((r) => r.sale_group_id).filter(Boolean))];
  const groupMap = new Map();
  if (groupIds.length > 0) {
    const chunkSize = 200;
    const groups = [];
    for (let i = 0; i < groupIds.length; i += chunkSize) {
      const chunk = groupIds.slice(i, i + chunkSize);
      const inList = buildInList(chunk);
      if (inList === '()') continue;
      const page = await sbSelect('sale_groups', {
        select: 'id,guide_id,local_guide_name,guide_commission',
        filters: [{ column: 'id', op: 'in', value: inList }],
      });
      if (Array.isArray(page) && page.length) groups.push(...page);
    }
    groups.forEach((g) =>
      groupMap.set(String(g.id), {
        guideId: g.guide_id ?? null,
        localGuideName: String(g.local_guide_name || '').trim(),
        guideCommission: Number(g.guide_commission ?? 0) || 0,
      })
    );
  }

  const refundedRows = (inRange || []).filter((r) => toMsFromIso(r?.refunded_at));
  const nonRefundedRows = (inRange || []).filter((r) => !toMsFromIso(r?.refunded_at));
  const giftRows = (nonRefundedRows || []).filter((r) => {
    const unit = Number(r?.price ?? 0) || 0;
    return !(r?.is_exchanged ?? false) && (Boolean(r?.free_gift ?? false) || unit === 0);
  });

  report(45, '상품 메타 결합 중…');
  const analyzedRows = await attachLocalProductMeta(
    withNormalizedNameFallback(
      nonRefundedRows.map((r) => {
        const qtyN = Number(r.qty ?? 0) || 0;
        const unit = Number(r.price ?? 0) || 0;
        const listUnit = Number(r.list_price ?? 0) || 0;
        const sizeKey = normalizeSizeKey(r.size_std);
        const g = groupMap.get(String(r.sale_group_id));
        const guideId = g?.guideId ?? null;
        const isFreeGift =
          !(r.is_exchanged ?? false) && (Boolean(r.free_gift ?? false) || unit === 0);
        const finalUnit = isFreeGift ? 0 : unit;
        return {
          saleId: r.id,
          soldAt: r.sold_at,
          code: r.code,
          color: String(r.color || '').trim(),
          size: sizeKey,
          sizeDisplay: sizeKey,
          qty: qtyN,
          unitPricePhp: finalUnit,
          listPricePhp: listUnit || undefined,
          discountUnitPricePhp: undefined,
          lineTotalPhp: finalUnit * qtyN,
          freeGift: isFreeGift,
          nameKo: '',
          guideId: guideId,
          localGuideName: g?.localGuideName || '',
          saleGroupId: r.sale_group_id,
          commission: guideId && !isFreeGift ? finalUnit * qtyN * 0.1 : 0,
        };
      })
    )
  );

  if (!analyzedRows.length) {
    const expenseAmount = await getAnalyticsExpenseAmount(fromKey, toKey);
    const refundGuideIds = [
      ...new Set(
        refundedRows
          .map((r) => groupMap.get(String(r.sale_group_id))?.guideId)
          .filter(Boolean)
          .map(String)
      ),
    ];
    const refundGuides = refundGuideIds.length
      ? await sbSelect('guides', { select: 'id,name' })
      : [];
    const refundGuideNames = new Map(
      (refundGuides || []).map((g) => [String(g.id), String(g.name || '')])
    );
    const includedRefunds = refundedRows.filter((r) => {
      if (isExcludedRevenueSale(r)) return false;
      const guideId = groupMap.get(String(r.sale_group_id))?.guideId;
      const name = guideId ? refundGuideNames.get(String(guideId)) || '' : '';
      return !name.toLowerCase().replace(/[\s.]/g, '').includes('ella');
    });
    report(100, '완료');
    return {
      __partial: false,
      summary: {
        grossAmount: 0,
        netAmount: 0,
        costAmount: 0,
        grossProfit: 0,
        rentAmount: 0,
        ownerProfit: -expenseAmount,
        expenseAmount,
        transactionCount: 0,
        soldQuantity: 0,
        aov: 0,
        companyGuideCommission: 0,
        localGuideCommission: 0,
        discountAmount: 0,
        discountRate: 0,
        refundCount: includedRefunds.length,
        refundAmount: includedRefunds.reduce(
          (sum, r) => sum + (Number(r.price ?? 0) || 0) * (Number(r.qty ?? 0) || 0),
          0
        ),
        totalCommission: 0,
      },
      best: [],
      worst: [],
      sku: [],
      byCategory: [],
      byBrand: [],
      byGender: [],
      bySize: [],
      byColor: [],
      byGuide: [],
      bestByCategory: [],
      bestColorByCategory: [],
      discountShare: { discountedTransactions: 0, totalTransactions: 0 },
      weeklyRevenue: [],
      monthlyRevenue: [],
    };
  }

  // Fetch guide names for mapping
  report(60, '가이드 이름 매핑 중…');
  let guideMap = new Map();
  let guideTypeMap = new Map();
  let commissionEligibleIds = new Set();
  const guideIds = [...new Set(analyzedRows.map((r) => r.guideId).filter(Boolean))];
  if (guideIds.length > 0) {
    try {
      const allGuides = await sbSelect('guides', {
        select: 'id,name,guide_type,commission_enabled',
      });
      guideMap = new Map((allGuides || []).map((g) => [String(g.id), g.name]));
      guideTypeMap = new Map((allGuides || []).map((g) => [String(g.id), g.guide_type]));
      commissionEligibleIds = new Set(
        (allGuides || [])
          .filter(
            (g) => ['regular', 'local'].includes(g?.guide_type) && g?.commission_enabled !== false
          )
          .map((g) => String(g.id))
      );
    } catch (e) {
      console.error(e);
    }
  }

  // Annotate rows and EXCLUDE Ella, SU-OT, EA from all profit/revenue metrics
  const withGuideFlags = analyzedRows.map((r) => {
    const raw = r.guideId ? String(guideMap.get(String(r.guideId)) || '') : '';
    const norm = raw.toLowerCase().replace(/[\s.]/g, '');
    const isMrMoon =
      norm.includes('mrmoon') || String(r.localGuideName || '') === MR_MOON_CASH_DISCOUNT_ID;
    const isElla = norm.includes('ella');
    const isPeter =
      norm.includes('peter') || String(r.localGuideName || '') === PETER_CASH_DISCOUNT_ID;
    const isKakaoFriend = !r.guideId && String(r.localGuideName || '') === KAKAO_FRIEND_ID;
    const isNowtravel = !r.guideId && String(r.localGuideName || '') === NOWTRAVEL_ID;
    return { ...r, isMrMoon, isElla, isPeter, isKakaoFriend, isNowtravel };
  });
  let rows = withGuideFlags.filter((r) => r.qty > 0 && !isExcludedRevenueSale(r));
  const rowSoldAts = (rows || []).map((r) => String(r?.soldAt || '').trim()).filter(Boolean);
  let soldAtMin = '';
  let soldAtMax = '';
  rowSoldAts.forEach((s) => {
    if (!soldAtMin || s < soldAtMin) soldAtMin = s;
    if (!soldAtMax || s > soldAtMax) soldAtMax = s;
  });

  const groupSubtotalMap = new Map();
  const groupCommissionMap = new Map();
  for (const r of rows) {
    const gid = String(r.saleGroupId || '').trim();
    if (!gid) continue;
    if (r.freeGift) continue;
    const prev = groupSubtotalMap.get(gid) || 0;
    groupSubtotalMap.set(gid, prev + (Number(r.lineTotalPhp || 0) || 0));
  }
  for (const [gid, subtotal] of groupSubtotalMap.entries()) {
    const info = groupMap.get(gid);
    const guideId = info?.guideId ?? null;
    const rawName = guideId ? String(guideMap.get(String(guideId)) || '') : '';
    const norm = rawName.toLowerCase().replace(/[\s.]/g, '');
    const isMrMoon = norm.includes('mrmoon');
    const isPeter = norm.includes('peter');
    const isElla = norm.includes('ella');
    if (!guideId || !commissionEligibleIds.has(String(guideId)) || isMrMoon || isPeter || isElla) {
      groupCommissionMap.set(gid, 0);
      continue;
    }
    const stored = Number(info?.guideCommission ?? 0) || 0;
    const fallback = subtotal * 0.1;
    groupCommissionMap.set(gid, stored > 0 ? stored : fallback);
  }
  const rowsWithCommission = rows.map((r) => {
    const gid = String(r.saleGroupId || '').trim();
    if (!gid || r.freeGift) return { ...r, commission: 0 };
    const subtotal = Number(groupSubtotalMap.get(gid) || 0) || 0;
    const gcomm = Number(groupCommissionMap.get(gid) || 0) || 0;
    if (!subtotal || !gcomm) return { ...r, commission: 0 };
    const share = (Number(r.lineTotalPhp || 0) || 0) / subtotal;
    return { ...r, commission: gcomm * share };
  });
  rows = rowsWithCommission.map((row) => ({
    ...row,
    lineTotalPhp: recognizedRevenue(row.code, row.lineTotalPhp),
  }));

  const totalRevenue = rows.reduce((sum, r) => sum + (Number(r.lineTotalPhp || 0) || 0), 0);
  let mrMoonRevenue = 0;
  let mrMoonDiscountAmount = 0;
  let kakaoRevenue = 0;
  let kakaoDiscountAmount = 0;
  let nowtravelRevenue = 0;
  let nowtravelDiscountAmount = 0;
  let peterRevenue = 0;
  let peterDiscountAmount = 0;
  try {
    rows.forEach((r) => {
      const listP = Number(r.listPrice || 0) || 0;
      const priceP = Number(r.unitPricePhp || 0) || 0;
      const qtyN = Number(r.qty || 0) || 0;
      const discountRow = listP > 0 && priceP > 0 ? Math.max(listP - priceP, 0) * qtyN : 0;

      if (r.isMrMoon) {
        mrMoonRevenue += Number(r.lineTotalPhp || 0) || 0;
        mrMoonDiscountAmount += discountRow;
      }
      if (r.isKakaoFriend) {
        kakaoRevenue += Number(r.lineTotalPhp || 0) || 0;
        kakaoDiscountAmount += discountRow;
      }
      if (r.isNowtravel) {
        nowtravelRevenue += Number(r.lineTotalPhp || 0) || 0;
        nowtravelDiscountAmount += discountRow;
      }
      if (r.isPeter) {
        peterRevenue += Number(r.lineTotalPhp || 0) || 0;
        peterDiscountAmount += discountRow;
      }
    });
  } catch {
    mrMoonRevenue = 0;
    mrMoonDiscountAmount = 0;
    kakaoRevenue = 0;
    kakaoDiscountAmount = 0;
    nowtravelRevenue = 0;
    nowtravelDiscountAmount = 0;
    peterRevenue = 0;
    peterDiscountAmount = 0;
  }

  // Use saleGroupId for transaction counting if available, otherwise fallback to soldAt
  const transactionKeys = new Set(rows.map((r) => r.saleGroupId || String(r.soldAt || '')));
  const transactionCount = transactionKeys.size;
  const soldQuantity = rows.reduce(
    (sum, row) => sum + (row.freeGift ? 0 : Number(row.qty || 0) || 0),
    0
  );

  const includedRefunds = refundedRows.filter((r) => {
    if (isExcludedRevenueSale(r)) return false;
    const gid = String(r.sale_group_id || '').trim();
    const info = gid ? groupMap.get(gid) : null;
    const guideId = info?.guideId ?? null;
    if (!guideId) return true;
    const raw = String(guideMap.get(String(guideId)) || '');
    const norm = raw.toLowerCase().replace(/[\s.]/g, '');
    return !norm.includes('ella');
  });

  const refundAmount = includedRefunds.reduce(
    (sum, r) => sum + recognizedRevenue(r.code, (Number(r.price ?? 0) || 0) * (Number(r.qty ?? 0) || 0)),
    0
  );

  const realTotalSales = totalRevenue;

  const grossAmount = realTotalSales;

  // Commission: only regular + local guides
  // Subtract Mr.Moon, employee, Peter commissions from total
  // Use guide_type from groupMap if available, fallback to name matching
  let displayedGuideCommission = 0;
  let companyGuideCommission = 0;
  let localGuideCommission = 0;
  const companyGuideCommissionByGuide = new Map();
  const commissionGroupIds = [
    ...new Set(rows.map((r) => String(r.saleGroupId || '').trim())),
  ].filter(Boolean);
  for (const gid of commissionGroupIds) {
    const gcomm = Number(groupCommissionMap.get(gid) || 0) || 0;
    if (gcomm <= 0) continue;
    const info = groupMap.get(gid);
    const guideId = info?.guideId ?? null;
    if (!guideId) continue;
    const raw = String(guideMap.get(String(guideId)) || '');
    const norm = raw.toLowerCase().replace(/[\s.]/g, '');
    if (!norm.includes('mrmoon') && !norm.includes('ella') && !norm.includes('peter')) {
      displayedGuideCommission += gcomm;
      if (guideTypeMap.get(String(guideId)) === 'local') localGuideCommission += gcomm;
      else if (guideTypeMap.get(String(guideId)) === 'regular') {
        companyGuideCommission += gcomm;
        const key = String(guideId);
        const entry = companyGuideCommissionByGuide.get(key) || {
          guideId: key,
          label: guideMap.get(key) || '가이드 정보 없음',
          commission: 0,
        };
        entry.commission += gcomm;
        companyGuideCommissionByGuide.set(key, entry);
      }
    }
  }
  const profitCommissionExpense = displayedGuideCommission;
  const netAmount = realTotalSales - profitCommissionExpense;

  const aov = transactionCount ? realTotalSales / transactionCount : 0;

  const codesForCost = [...new Set(rows.map((r) => String(r.code || '').trim()))].filter(Boolean);
  let kpriceByCode = new Map();
  let p1priceByCode = new Map();
  if (codesForCost.length) {
    try {
      const productsForCost = [];
      const chunkSize = 200;
      for (let i = 0; i < codesForCost.length; i += chunkSize) {
        const chunk = codesForCost.slice(i, i + chunkSize);
        const inList = buildInList(chunk);
        if (inList === '()') continue;
        const page = await sbSelect('products', {
          select: 'code,kprice,p1price',
          filters: [{ column: 'code', op: 'in', value: inList }],
        });
        if (Array.isArray(page) && page.length) productsForCost.push(...page);
      }
      kpriceByCode = new Map(
        productsForCost.map((p) => [String(p.code || '').trim(), Number(p.kprice ?? 0) || 0])
      );
      p1priceByCode = new Map(
        productsForCost.map((p) => [String(p.code || '').trim(), Number(p.p1price ?? 0) || 0])
      );
    } catch (_e) {
      void _e;
      kpriceByCode = new Map();
      p1priceByCode = new Map();
    }
  }

  const costAmount = rows.reduce((sum, r) => {
    const code = String(r.code || '').trim();
    const p1price = p1priceByCode.get(code) ?? 0;
    const kprice = kpriceByCode.get(code) ?? 0;
    const costUnitPhp =
      (Number(p1price || 0) || 0) > 0 ? Number(p1price || 0) || 0 : (Number(kprice || 0) || 0) / 25;
    return sum + costUnitPhp * (Number(r.qty || 0) || 0);
  }, 0);

  // Gross Profit is now based on Real Total Sales
  const grossProfit = realTotalSales - costAmount;

  report(70, '지출 합산 중…');
  const expenseAmount = await getAnalyticsExpenseAmount(fromKey, toKey);

  const mrMoonDiscount = mrMoonDiscountAmount;
  const kakaoDiscount = kakaoDiscountAmount;
  const peterDiscount = peterDiscountAmount;

  const ownerProfit = realTotalSales - profitCommissionExpense - expenseAmount - costAmount;

  const giftQty = giftRows.reduce((sum, r) => sum + (Number(r?.qty ?? 0) || 0), 0);
  const giftListAmount = giftRows.reduce((sum, r) => {
    const qty = Number(r?.qty ?? 0) || 0;
    const unit = Number(r?.price ?? 0) || 0;
    return sum + unit * qty;
  }, 0);

  const summary = {
    grossAmount,
    realTotalSales,
    netAmount,
    costAmount,
    grossProfit,
    expenseAmount,
    ownerProfit,
    displayedGuideCommission,
    companyGuideCommission,
    companyGuideCommissionByGuide: [...companyGuideCommissionByGuide.values()].sort(
      (a, b) => b.commission - a.commission
    ),
    localGuideCommission,
    profitCommissionExpense,
    totalCommission: displayedGuideCommission,
    transactionCount,
    soldQuantity,
    aov,
    mrMoonDiscountAmount: mrMoonDiscount,
    mrMoonRevenue,
    peterDiscountAmount: peterDiscount,
    peterRevenue,
    kakaoDiscountAmount: kakaoDiscount,
    nowtravelDiscountAmount,
    nowtravelRevenue,
    kakaoRevenue,
    refundCount: includedRefunds.length,
    refundAmount,
    giftQty,
    giftListAmount,
    sourceRowCount: inRange.length,
    sourceSoldAtMin,
    sourceSoldAtMax,
    rowCount: rows.length,
    soldAtMin,
    soldAtMax,
  };

  if (typeof onSummary === 'function') {
    onSummary({
      __partial: true,
      summary,
      best: [],
      worst: [],
      sku: [],
      byCategory: [],
      byBrand: [],
      byType: [],
      byGender: [],
      bySize: [],
      byColor: [],
      byGuide: [],
      bestByCategory: [],
      bestColorByCategory: [],
      colorByType: [],
      colorTypePivotColumns: [],
      colorTypePivotRows: [],
      byWeekdayQty: [],
      byHourQty: [],
      bestWeekday: { key: '', qty: 0 },
      bestHour: { hour: 0, qty: 0 },
      discountShare: { discountedTransactions: 0, totalTransactions: transactionCount },
      weeklyRevenue: [],
      monthlyRevenue: [],
    });
  }

  if (String(mode || 'full').toLowerCase() === 'summary') {
    report(100, '완료');
    return {
      __partial: false,
      summary,
      best: [],
      worst: [],
      sku: [],
      byCategory: [],
      byBrand: [],
      byType: [],
      byGender: [],
      bySize: [],
      byColor: [],
      byGuide: [],
      bestByCategory: [],
      bestColorByCategory: [],
      colorByType: [],
      colorTypePivotColumns: [],
      colorTypePivotRows: [],
      byWeekdayQty: [],
      byHourQty: [],
      bestWeekday: { key: '', qty: 0 },
      bestHour: { hour: 0, qty: 0 },
      discountShare: { discountedTransactions: 0, totalTransactions: transactionCount },
      weeklyRevenue: [],
      monthlyRevenue: [],
    };
  }

  function accumulate(list, keyFn, labelFn) {
    const map = new Map();
    for (const row of list) {
      const key = keyFn(row);
      if (!map.has(key)) {
        map.set(key, { key, label: labelFn(key), qty: 0, revenue: 0, commission: 0 });
      }
      const entry = map.get(key);
      entry.qty += Number(row.qty || 0);
      entry.revenue += Number(row.lineTotalPhp || 0);
      entry.commission += Number(row.commission || 0);
    }
    return [...map.values()].sort((a, b) => b.revenue - a.revenue);
  }

  const revenueRows = rows.filter(
    (r) => !r.freeGift && Number(r.unitPricePhp || 0) > 0 && Number(r.lineTotalPhp || 0) > 0
  );
  const byCategory = accumulate(
    revenueRows,
    (r) => String(r.code || '').split('-')[0]?.[0] || '',
    (k) => findLabel('category', k)
  );
  const byBrand = accumulate(
    revenueRows,
    (r) => String(r.code || '').split('-')[2] || '',
    (k) => findLabel('brand', k)
  );
  const byType = accumulate(
    revenueRows,
    (r) => String(r.code || '').split('-')[1] || '',
    (k) => findLabel('type', k)
  );
  const byColor = accumulate(
    rows,
    (r) => {
      const label = String(r.color || '').trim();
      if (label) return `label:${label}`;
      const codePart = String(r.code || '').split('-')[3] || '';
      return `code:${codePart}`;
    },
    (k) => {
      const key = String(k || '');
      if (key.startsWith('label:')) return key.slice('label:'.length);
      if (key.startsWith('code:')) return findLabel('color', key.slice('code:'.length));
      return '';
    }
  );
  const bySize = accumulate(
    revenueRows,
    (r) => r.sizeDisplay || r.size || '',
    (k) => k
  );
  const byGender = accumulate(
    revenueRows,
    (r) => String(r.code || '').split('-')[0]?.[1] || '',
    (k) => findLabel('gender', k)
  );

  // Fetch guide names for mapping
  const byGuide = accumulate(
    rows.filter((r) => r.guideId && !r.isPeter),
    (r) => r.guideId,
    (k) => guideMap.get(String(k)) || 'Unknown Guide'
  );

  const skuMap = new Map();
  for (const r of rows) {
    const key = String(r.code || '');
    if (!key) continue;
    const prev = skuMap.get(key) || { code: key, nameKo: r.nameKo, qty: 0, revenue: 0 };
    prev.qty += Number(r.qty || 0) || 0;
    prev.revenue += Number(r.lineTotalPhp || 0) || 0;
    if (!prev.nameKo) prev.nameKo = r.nameKo;
    skuMap.set(key, prev);
  }
  const sku = [...skuMap.values()].sort((a, b) => b.revenue - a.revenue);
  const best = sku.slice(0, 10);
  const worst = sku.slice().reverse().slice(0, 10);

  // Best product per category
  const bestByCategoryMap = new Map();
  for (const s of sku) {
    const categoryCode = String(s.code || '').split('-')[0]?.[0] || '';
    if (!categoryCode) continue;
    const prev = bestByCategoryMap.get(categoryCode);
    if (!prev || s.revenue > prev.revenue) {
      bestByCategoryMap.set(categoryCode, {
        category: findLabel('category', categoryCode),
        code: s.code,
        qty: s.qty,
        revenue: s.revenue,
      });
    }
  }
  const bestByCategory = [...bestByCategoryMap.values()].sort((a, b) => b.revenue - a.revenue);

  const bestColorAgg = new Map();
  for (const r of rows) {
    const categoryCode = String(r.code || '').split('-')[0]?.[0] || '';
    if (!categoryCode) continue;
    const colorLabel =
      String(r.color || '').trim() || findLabel('color', String(r.code || '').split('-')[3] || '');
    if (!colorLabel) continue;
    const catMap = bestColorAgg.get(categoryCode) || new Map();
    const prev = catMap.get(colorLabel) || { color: colorLabel, qty: 0, revenue: 0 };
    prev.qty += Number(r.qty || 0) || 0;
    prev.revenue += Number(r.lineTotalPhp || 0) || 0;
    catMap.set(colorLabel, prev);
    bestColorAgg.set(categoryCode, catMap);
  }
  const bestColorByCategory = [];
  for (const [catCode, cmap] of bestColorAgg.entries()) {
    let best = null;
    for (const v of cmap.values()) {
      if (!best || v.revenue > best.revenue) best = v;
    }
    if (best) {
      bestColorByCategory.push({
        category: findLabel('category', catCode),
        color: best.color,
        qty: best.qty,
        revenue: best.revenue,
      });
    }
  }
  bestColorByCategory.sort((a, b) => b.revenue - a.revenue);

  // Color totals grouped by Type
  const colorByTypeAgg = new Map();
  for (const r of rows) {
    const typeCode = String(r.code || '').split('-')[1] || '';
    if (!typeCode) continue;
    const typeLabel = findLabel('type', typeCode);
    const colorLabel =
      String(r.color || '').trim() || findLabel('color', String(r.code || '').split('-')[3] || '');
    if (!colorLabel) continue;
    const typeMap = colorByTypeAgg.get(typeLabel) || new Map();
    const prev = typeMap.get(colorLabel) || {
      type: typeLabel,
      color: colorLabel,
      qty: 0,
      revenue: 0,
    };
    prev.qty += Number(r.qty || 0) || 0;
    prev.revenue += Number(r.lineTotalPhp || 0) || 0;
    typeMap.set(colorLabel, prev);
    colorByTypeAgg.set(typeLabel, typeMap);
  }
  const colorByType = [];
  for (const [, cmap] of colorByTypeAgg.entries()) {
    for (const v of cmap.values()) {
      colorByType.push(v);
    }
  }
  colorByType.sort((a, b) => b.revenue - a.revenue);

  // Pivot (Qty) for Color x Type
  const typeAllow = new Set(
    ['top', 'bottom', 'bag', 'hat', 'golfbag', 'golfBag', 'pouch', 'belt'].map((s) =>
      s.toLowerCase()
    )
  );
  const pivotTypes = [...new Set(colorByType.map((v) => v.type))].filter((t) =>
    typeAllow.has(String(t || '').toLowerCase())
  );
  const pivotColors = [...new Set(colorByType.map((v) => v.color))];
  const colorTypePivotRows = pivotColors.map((c) => {
    const row = { color: c };
    for (const t of pivotTypes) {
      const hit = colorByType.find((v) => v.type === t && v.color === c);
      row[t] = hit ? Number(hit.qty || 0) || 0 : 0;
    }
    return row;
  });
  const colorTypePivotColumns = pivotTypes;

  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const byWeekdayQtyMap = new Map(weekdayNames.map((n, i) => [i, { key: n, qty: 0 }]));
  const byHourQtyMap = new Map(
    Array.from({ length: 12 }, (_, k) => [k + 6, { hour: k + 6, qty: 0 }])
  );
  for (const r of rows) {
    const dt = new Date(r.soldAt);
    const day = dt.getUTCDay();
    const hour = dt.getUTCHours();
    const qtyN = Number(r.qty || 0) || 0;
    const wd = byWeekdayQtyMap.get(day);
    if (wd) wd.qty += qtyN;
    if (hour >= 6 && hour <= 17) {
      const hh = byHourQtyMap.get(hour);
      if (hh) hh.qty += qtyN;
    }
  }
  const byWeekdayQty = [...byWeekdayQtyMap.values()];
  const byHourQty = [...byHourQtyMap.values()];
  const bestWeekday = byWeekdayQty.slice().sort((a, b) => b.qty - a.qty)[0] || { key: '', qty: 0 };
  const bestHour = byHourQty.slice().sort((a, b) => b.qty - a.qty)[0] || { hour: 0, qty: 0 };

  report(95, '테이블 생성 중…');
  report(100, '완료');
  return {
    __partial: false,
    summary,
    best,
    worst,
    sku,
    byCategory,
    byBrand,
    byType,
    byGender,
    bySize,
    byColor,
    byGuide,
    bestByCategory,
    bestColorByCategory,
    colorByType,
    colorTypePivotColumns,
    colorTypePivotRows,
    byWeekdayQty,
    byHourQty,
    bestWeekday,
    bestHour,
    discountShare: { discountedTransactions: 0, totalTransactions: transactionCount },
    weeklyRevenue: [],
    monthlyRevenue: [],
  };
}
