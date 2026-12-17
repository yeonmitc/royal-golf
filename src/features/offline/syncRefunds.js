import { isBrowserOnline } from './networkUtils';
import { sbSelect } from '../../db/supabaseRest';
import { createSyncLoop } from './queueHelpers';
import {
  getUnsyncedOfflineRefunds,
  removeOfflineRefund,
  markOfflineRefundFailed,
  countUnsyncedOfflineRefunds,
} from './refundQueue';

const syncRefundLoop = createSyncLoop({
  queueName: 'refunds',
  getPending: getUnsyncedOfflineRefunds,
  removeItem: (r) => removeOfflineRefund(r.local_id),
  markFailed: (r, msg) => markOfflineRefundFailed(r.local_id, msg),
  async processItem(r) {
    const saleRows = await sbSelect('sales', {
      select: 'id,refunded_at',
      filters: [{ column: 'id', op: 'eq', value: r.sale_id }],
      limit: 1,
    });
    if (saleRows?.[0]?.refunded_at) return;
    const refundRows = await sbSelect('refunds', {
      select: 'sale_id',
      filters: [{ column: 'sale_id', op: 'eq', value: r.sale_id }],
      limit: 1,
    });
    if (refundRows?.length) throw new Error('REFUND_PARTIALLY_APPLIED');
    const { processRefund } = await import('../sales/salesApiSupabase');
    await processRefund({
      saleId: r.sale_id, reason: r.reason,
      qty: r.qty, code: r.code, size: r.size,
    });
  },
  async verifyItem(r) {
    const rows = await sbSelect('sales', {
      select: 'refunded_at',
      filters: [{ column: 'id', op: 'eq', value: r.sale_id }],
      limit: 1,
    });
    if (!rows?.[0]?.refunded_at) throw new Error('Refund could not be verified on the server.');
  },
});

export async function syncOfflineRefundsToServer({ onInfo } = {}) {
  if (!isBrowserOnline()) return { skipped: true, reason: 'Browser offline' };

  onInfo?.(`오프라인 환불 동기화: 대기열 확인 중...`);
  const result = await syncRefundLoop({ onInfo });

  if (result.failed > 0) {
    const msg = result.failed === 1
      ? `환불 실패 (1건)`
      : `환불 실패 (${result.failed}건)`;
    onInfo?.(msg);
  }

  try {
    const { refreshInventorySalesQuantities } = await import('../products/leastSoldProducts');
    await refreshInventorySalesQuantities();
  } catch { /* non-fatal */ }

  const remaining = await countUnsyncedOfflineRefunds();
  onInfo?.(`오프라인 환불 완료: 성공 ${result.success}건, 실패 ${result.failed}건, 남은 ${remaining}건`);
  return { synced: result.success, failed: result.failed, remaining };
}
