import { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import Input from '../common/Input';
import Button from '../common/Button';

export default function RefundModal({ open, onClose, onSubmit, saleItem }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open) return;
    setReason('');
    setErr('');
  }, [open, saleItem?.saleId, saleItem?.code, saleItem?.size, saleItem?.sizeDisplay]);

  if (!open || !saleItem) return null;

  const qty = Number(saleItem.qty || 0) || 0;
  const unit =
    Number(saleItem.discountUnitPricePhp ?? (saleItem.unitPricePhp ?? 0)) || 0;
  const amount = qty * unit;

  function handleSubmit() {
    setErr('');
    const v = String(reason || '').trim();
    if (!v) {
      setErr('Please enter a reason.');
      return;
    }
    if (v.length > 50) {
      setErr('Reason must be 50 characters or less.');
      return;
    }

    onSubmit?.(saleItem, v);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Refund"
      size="content"
      footer={
        <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
          <Button variant="outline" onClick={onClose} style={{ width: 100 }}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSubmit} style={{ width: 120 }}>
            Refund
          </Button>
        </div>
      }
    >
      <div style={{ display: 'grid', gap: 12 }}>
        <div style={{ fontSize: 13 }}>
          Code {saleItem.code} · Size {saleItem.sizeDisplay} · Qty {qty} · Amount{' '}
          <span style={{ color: 'var(--gold-soft)', fontWeight: 700 }}>
            {amount.toLocaleString('en-PH')} PHP
          </span>
        </div>
        <Input
          label="Refund Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Max 50 chars"
          maxLength={50}
          error={err || undefined}
        />
      </div>
    </Modal>
  );
}
