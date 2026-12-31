import { sbSelect, sbInsert, sbRpc } from '../../db/supabaseRest';
import { getMeta, setMeta, isBrowserOnline } from '../offline/offlineDB';

const GUIDE_CACHE_KEY = 'rg_guides_cache';

/**
 * Get all active guides (with guide_type, fixed_commission_rate, employee_id)
 */
export async function getGuides({ refresh = false } = {}) {
  if (!refresh) {
    try {
      const { readFileDatabase } = await import('../offline/fileDatabase');
      const snapshot = await readFileDatabase();
      if (Array.isArray(snapshot?.guides)) return snapshot.guides;
    } catch { /* use IndexedDB or server */ }
  }
  let cached = await getMeta(GUIDE_CACHE_KEY);
  if (!Array.isArray(cached)) {
    cached = null;
    try {
      const raw = localStorage.getItem(GUIDE_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) cached = parsed;
    } catch { /* ignore */ }
  }
  if (!refresh && cached) return cached;
  if (!isBrowserOnline()) return [];

  try {
    const guides = await sbSelect('guides', {
      select: 'id, name, is_active, guide_type, normalized_name, commission_enabled, fixed_commission_rate, employee_id',
      filters: [{ column: 'is_active', op: 'eq', value: true }],
      order: { column: 'name', ascending: true },
    });
    await setMeta(GUIDE_CACHE_KEY, guides);
    return guides;
  } catch (err) {
    if (!refresh && cached) return cached;
    throw err;
  }
}

/**
 * Get guide stats (includes balance, guide_type, etc.)
 * Balance = unsettled commission from sale_groups (not ledger)
 */
export async function getGuideStats() {
  const columns = 'id, name, is_active, guide_type, normalized_name, commission_enabled, fixed_commission_rate, employee_id';
  let guides;
  try {
    guides = await sbSelect('guides', {
      select: `${columns}, deleted_at`,
      filters: [{ column: 'deleted_at', op: 'is', value: 'null' }],
      order: { column: 'name', ascending: true },
    });
  } catch (error) {
    // Keep the existing guide list usable until the management migration is applied.
    if (!/deleted_at/i.test(String(error?.message)) ||
        !/does not exist|could not find|schema cache/i.test(String(error?.message))) throw error;
    guides = await sbSelect('guides', {
      select: columns,
      filters: [{ column: 'is_active', op: 'eq', value: true }],
      order: { column: 'name', ascending: true },
    });
  }

  // 가이드별 미정산 커미션 합계 (RPC)
  const balances = await sbRpc('get_guide_unsettled_balances');
  const balanceMap = {};
  (balances || []).forEach((b) => {
    balanceMap[b.guide_id] = Number(b.unsettled_amount) || 0;
  });

  return (guides || []).map((g) => ({
    guide_id: g.id,
    name: g.name,
    is_active: g.is_active,
    guide_type: g.guide_type || 'regular',
    commission_enabled: g.commission_enabled !== false,
    fixed_commission_rate: g.fixed_commission_rate,
    employee_id: g.employee_id,
    balance: balanceMap[g.id] || 0,
  }));
}

/** Company guide changes are checked against the admin password in the database. */
export async function manageCompanyGuide({ action, guideId, name, password }) {
  if (!['create', 'deactivate', 'restore', 'delete'].includes(action) || !password) {
    throw new Error('INVALID_GUIDE_ACTION');
  }
  return sbRpc('manage_company_guide', {
    p_action: action,
    p_password: password,
    p_guide_id: guideId ?? null,
    p_name: name ?? null,
  });
}

export async function deleteLocalGuide({ guideId, password }) {
  if (!guideId || !password) throw new Error('INVALID_GUIDE_ACTION');
  return sbRpc('delete_local_guide', { p_guide_id: guideId, p_password: password });
}

/**
 * Adjust guide points (manual admin_adjust via ledger)
 * Used for admin point increase or non-settlement decrease
 */
export async function adjustGuidePoints(guideId, amount, note) {
  return sbInsert('guide_point_ledger', {
    guide_id: guideId,
    delta: Number(amount),
    reason: 'admin_adjust',
    note: note || 'Manual update',
  });
}

/**
 * Get settlement history for a guide (or all guides)
 */
export async function getSettlementHistory({ guideId } = {}) {
  const filters = [];
  if (guideId) {
    filters.push({ column: 'guide_id', op: 'eq', value: Number(guideId) });
  }
  return sbSelect('guide_commission_settlements', {
    select: 'id, guide_id, amount, paid_at, note, created_at',
    filters,
    order: { column: 'created_at', ascending: false },
    limit: 200,
  });
}

/**
 * Get unsettled sale groups for a guide
 * Calls get_guide_unsettled_sales RPC
 */
export async function getGuideUnsettledSales(guideId) {
  return sbRpc('get_guide_unsettled_sales', {
    p_guide_id: Number(guideId),
  });
}

/**
 * Settle selected sale groups for a guide
 * Calls settle_guide_sales RPC
 */
export async function settleGuideSales(guideId, saleGroupIds, { note, paidAt } = {}) {
  return sbRpc('settle_guide_sales', {
    p_guide_id: Number(guideId),
    p_sale_group_ids: saleGroupIds,
    p_note: note || null,
    p_paid_at: paidAt || new Date().toISOString(),
  });
}

/**
 * Resolve or create local guide via RPC
 */
export async function resolveOrCreateLocalGuide({ name, existingGuideId } = {}) {
  return sbRpc('resolve_or_create_local_guide', {
    p_name: name || null,
    p_existing_guide_id: existingGuideId || null,
  });
}
