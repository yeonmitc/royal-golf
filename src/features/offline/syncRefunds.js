import { isBrowserOnline } from './networkUtils';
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
    const { processRefund } = await import('../sales/salesApiSupabase');
    await processRefund({
      saleId: r.sale_id, reason: r.reason,
      qty: r.qty, code: r.code, size: r.size,
    });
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
