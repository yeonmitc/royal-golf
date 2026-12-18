import { useEffect, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { useUpdateSalePriceMutation } from '../../features/sales/salesHooks';
import { normalizeAppError } from '../../utils/errorHandler';
import Button from '../common/Button';
import Input from '../common/Input';
import Modal from '../common/Modal';

export default function PriceEditModal({ open, onClose, saleItem, mode = 'edit' }) {
  const [price, setPrice] = useState('');
  const [err, setErr] = useState('');
  const { showToast, showToastTyped } = useToast();

  const { mutateAsync: updatePrice, isPending } = useUpdateSalePriceMutation();

  useEffect(() => {
    if (!open) return;
    if (saleItem) {
      const original = Number(saleItem.unitPricePhp || 0);
      const discounted =
        saleItem.discountUnitPricePhp != null ? Number(saleItem.discountUnitPricePhp) : null;
      const isDiscounted = discounted !== null && discounted !== original;
      const finalUnit = isDiscounted ? discounted : original;

      setPrice(String(finalUnit));
    } else {
      setPrice('');
    }
    setErr('');
  }, [open, saleItem]);

  if (!open || !saleItem) return null;

  async function handleSubmit() {
    setErr('');
    const p = Number(price);
    const allowNegative = mode === 'exchange';
    if (!Number.isFinite(p) || (!allowNegative && p < 0)) {
      setErr(
        allowNegative
          ? 'Please enter a valid price. Exchange can be negative.'
          : 'Please enter a valid price.'
      );
      return;
    }

    try {
      // Use saleId (raw ID) if available, otherwise fallback to id (but id might be composite in SalesTable)
      const sid = saleItem.saleId || saleItem.id;
      const result = await updatePrice({
        saleId: sid,
        price: p,
        markExchanged: mode === 'exchange',
      });
      onClose?.();
      showToast(result?._offlineQueued ? 'Sale change saved on this device. It will sync when online.'
        : mode === 'exchange' ? 'Exchange saved.' : 'Price updated.');
    } catch (e) {
      console.error(e);
      showToastTyped(normalizeAppError(e, { code: 'SALE_UPDATE_FAILED', fallbackMessage: 'Price update failed.' }));
      setErr('Update failed: ' + (e.message || 'Unknown error'));
    }
  }

  const applyDiscount = (percent) => {
    if (!saleItem) return;
    // Always calculate discount based on the original list price
    // Note: In SalesTable, unitPricePhp is the original price.
    // If it's a string with commas, we might need to be careful, but normally it's a number or numeric string.
    // Let's assume unitPricePhp is numeric as seen in useEffect.
    const original = Number(saleItem.unitPricePhp || 0);
    if (!original) return;

    const discounted = original * (1 - percent / 100);
    // Round up to nearest 100 (ceil)
    const rounded = Math.ceil(discounted / 100) * 100;
    setPrice(String(rounded));
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'exchange' ? 'Exchange Price' : 'Edit Price'}
      size="content"
      footer={
        <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
          <Button variant="outline" onClick={onClose} style={{ width: 100 }}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleSubmit}
            disabled={isPending}
            style={{ width: 120 }}
          >
            {isPending ? 'Saving...' : 'Save'}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'grid', gap: 12, minWidth: 300 }}>
        <div style={{ fontSize: 13, color: 'var(--text-sub)' }}>
          {mode === 'exchange'
            ? "Save the exchanged item's final price for this sale row."
            : 'Update the final sale price for this sale row.'}
        </div>
        <Input
          label="New Price (PHP)"
          type="number"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          placeholder="0"
          error={err || undefined}
        />
        <div style={{ display: 'flex', gap: 8 }}>
          {[5, 10, 15, 20, 30].map((pct) => (
            <Button
              key={pct}
              type="button"
              variant="outline"
              size="sm"
              style={{ flex: 1, fontSize: 12 }}
              onClick={() => applyDiscount(pct)}
            >
              {pct}%
            </Button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
