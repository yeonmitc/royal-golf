// src/features/products/components/ProductScanResult.jsx
import { useEffect, useMemo, useState } from 'react';
import Button from '../../../components/common/Button';
import ColorTileGrid from '../../../components/sales/ColorTileGrid';
import DataTable from '../../../components/common/DataTable';
import codePartsSeed from '../../../db/seed/seed-code-parts.json';
import { useCartStore } from '../../../store/cartStore';
import { useProductWithInventory } from '../productHooks';
import { getSizeOptionsByCode, formatSizeDisplay } from '../../../utils/sizeMapper';
import ProductPhoto from './ProductPhoto';
import { hasFixedWhiteSaleColor, hasNoMixColorSelection } from '../mixColorRules';

const SLIM_SIZE_TARGET = { M: 'S', L: 'M', XL: 'L', '2XL': 'XL', '3XL': '2XL', '4XL': '3XL', '5XL': '4XL' };

/**
 * 바코드 스캔 결과 영역
 *
 * props:
 * - code: 스캔된 제품코드
 */
export default function ProductScanResult({ code, editingCartItem = null, onFinishCartEdit }) {
  const normalizedCode = String(code || '').trim();
  const { data, isLoading, fetchStatus, isError, error } = useProductWithInventory(normalizedCode);
  const addItem = useCartStore((s) => s.addItem);
  const setItemColor = useCartStore((s) => s.setItemColor);
  const setItemSize = useCartStore((s) => s.setItemSize);
  const cartItems = useCartStore((s) => s.items);
  const [selectedColor, setSelectedColor] = useState('');

  const productCode = String(data?.code || code || '').trim();
  useEffect(() => {
    const existingCartItem = editingCartItem || cartItems.find((item) => item.code === productCode);
    setSelectedColor(existingCartItem?.color || '');
  }, [productCode, editingCartItem?.id, cartItems]);

  const reservedBySize = useMemo(() => {
    const m = new Map();
    if (!productCode) return m;
    (cartItems || []).forEach((i) => {
      if (!i || i.code !== productCode) return;
      const sz = String(i.size || 'Free').trim() || 'Free';
      const q = Number(i.qty || 0) || 0;
      if (q <= 0) return;
      m.set(sz, (m.get(sz) || 0) + q);
    });
    return m;
  }, [cartItems, productCode]);

  const reservedTotal = useMemo(() => {
    let sum = 0;
    reservedBySize.forEach((v) => {
      sum += Number(v || 0) || 0;
    });
    return sum;
  }, [reservedBySize]);

  const remainingTotalStock = Math.max(0, (Number(data?.totalStock ?? 0) || 0) - reservedTotal);

  const getRemainingSizeStock = (sizeRow) => {
    const sizeKey = String(sizeRow?.size || 'Free').trim() || 'Free';
    const base = Number(sizeRow?.stockQty ?? 0) || 0;
    const reserved = Number(reservedBySize.get(sizeKey) || 0) || 0;
    return Math.max(0, base - reserved);
  };

  if (!normalizedCode) {
    return (
      <div className="p-3 text-xs text-gray-500">Scan a barcode to see product info here.</div>
    );
  }

  if (fetchStatus === 'paused' && !data) {
    return (
      <div className="p-3 text-xs text-gray-500">
        Loading product data saved on this device…
      </div>
    );
  }

  if (isLoading && fetchStatus === 'fetching' && !data) {
    return <div className="p-3 text-xs text-gray-500">Fetching {normalizedCode}…</div>;
  }

  if (isError) {
    return <div className="p-3 text-xs text-red-600">Product fetch failed: {String(error)}</div>;
  }

  if (!data) {
    return (
      <div className="p-3 text-xs text-red-600">
        Product not found for code: {normalizedCode}
      </div>
    );
  }

  const findLabel = (group, c) => {
    const arr = codePartsSeed[group] || [];
    return (arr.find((i) => i.code === (c || ''))?.label || '').trim();
  };
  const serial =
    data.modelNo ||
    String(data.code || '')
      .split('-')
      .pop();
  const derivedName = [
    findLabel('category', data.categoryCode),
    findLabel('type', data.typeCode),
    findLabel('brand', data.brandCode),
    findLabel('color', data.colorCode),
    serial,
  ]
    .filter(Boolean)
    .join(' - ');

  const defaultColor = findLabel('color', data.colorCode);
  const isMix = String(data.colorCode || '').toUpperCase() === 'MX';
  const skipsMixColorSelection = hasNoMixColorSelection(data.code);
  const usesMixColorsAsSizes = isMix && !['TP', 'BT', 'GG', 'DR', 'SH'].includes(String(data.typeCode || '').toUpperCase()) && !skipsMixColorSelection;
  const sortedMixColors = usesMixColorsAsSizes
    ? [...(data.mixColors || [])].sort((a, b) => String(a).toLowerCase().localeCompare(String(b).toLowerCase(), 'en'))
    : [];
  const showSingleMixColorOnFree = usesMixColorsAsSizes
    && sortedMixColors.length === 1
    && (data.inventory || []).filter((row) => ['S', 'M', 'L', 'XL', '2XL', '3XL'].includes(String(row.size || '').trim().toUpperCase()))
      .every((row) => Number(row.stockQty || 0) === 0)
    && Number((data.inventory || []).find((row) => String(row.size || '').trim() === 'Free')?.stockQty || 0) > 0;
  const sizeOptions = getSizeOptionsByCode(data.code);
  const sizeLabels = new Map(sizeOptions.map((opt) => [opt.key, opt.label]));
  const sizeRows = sizeOptions.map((opt, index) => {
    const inventory = (data.inventory || []).find((row) => String(row.size || 'Free').trim() === opt.key);
    return {
      size: opt.key,
      sizeDisplay: opt.label,
      mixColor: showSingleMixColorOnFree
        ? (opt.key === 'Free' ? sortedMixColors[0] : null)
        : (opt.key === 'Free' ? null : sortedMixColors[index]),
      displayReplacement: usesMixColorsAsSizes
        ? (showSingleMixColorOnFree
          ? (opt.key === 'Free' ? sortedMixColors[0] : null)
          : (opt.key === 'Free' ? null : sortedMixColors[index]))
        : (data.slimFix ? sizeLabels.get(SLIM_SIZE_TARGET[opt.key]) : null),
      stockQty: Number(inventory?.stockQty ?? 0) || 0,
    };
  }).filter((row) => row.stockQty > 0);

  const handleAddToCart = (sizeRow) => {
    if (editingCartItem) {
      if (sizeRow.size === editingCartItem.size) {
        if (getRemainingSizeStock(sizeRow) <= 0) return;
        addItem({ ...editingCartItem, qty: 1 });
        if (sizeRow.mixColor) setItemColor(editingCartItem.code, editingCartItem.size, sizeRow.mixColor);
        onFinishCartEdit?.();
        return;
      }
      if (getRemainingSizeStock(sizeRow) < Number(editingCartItem.qty || 1)) return;
      setItemColor(editingCartItem.code, editingCartItem.size, hasFixedWhiteSaleColor(data.code) ? 'White' : skipsMixColorSelection ? '' : sizeRow.mixColor || (isMix ? selectedColor : defaultColor));
      setItemSize(editingCartItem.code, editingCartItem.size, sizeRow.size, formatSizeDisplay(data.code, sizeRow.size));
      onFinishCartEdit?.();
      return;
    }
    const remaining = getRemainingSizeStock(sizeRow);
    if (remaining <= 0) return;
    const existingQty = cartItems
      .filter((item) => item.code === data.code && item.size === sizeRow.size)
      .reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
    if (existingQty >= Number(sizeRow.stockQty || 0)) return;
    addItem({
      code: data.code,
      size: sizeRow.size,
      sizeDisplay: formatSizeDisplay(data.code, sizeRow.size),
      nameKo: data.nameKo || derivedName,
      color: hasFixedWhiteSaleColor(data.code) ? 'White' : skipsMixColorSelection ? '' : sizeRow.mixColor || (isMix ? selectedColor : defaultColor),
      unitPricePhp: data.salePricePhp,
      qty: 1,
    });
    if (sizeRow.mixColor) setItemColor(data.code, sizeRow.size, sizeRow.mixColor);
  };

  return (
    <div className="p-3 border rounded-md bg-white text-xs scan-result-container">
      <div className="scan-result-layout">
        <ProductPhoto
          className="scan-result-photo"
          code={data.code}
          photoPath={data.photoPath}
          photoUpdatedAt={data.photoUpdatedAt}
          alt={`${data.nameKo || data.code} photo`}
          width="350"
          height="500"
          loading="lazy"
        />
      <div className="scan-result-details">
      <div>
        <DataTable
          columns={[
            { key: 'name', header: 'Name' },
            { key: 'code', header: 'Code' },
            { key: 'price', header: 'Price', className: 'text-right', tdClassName: 'text-right' },
            {
              key: 'stock',
              header: 'Total Stock',
              className: 'text-right',
              tdClassName: 'text-right',
            },
          ]}
          rows={[
            {
              id: data.code,
              name: data.nameKo || derivedName || data.code,
              code: data.code,
              price: (
                <span style={{ color: 'var(--gold-soft)', fontWeight: 600 }}>
                  {(data.salePricePhp || 0).toLocaleString('en-PH')} PHP
                </span>
              ),
              stock: remainingTotalStock,
            },
          ]}
        />
      </div>

      {remainingTotalStock > 0 && hasFixedWhiteSaleColor(data.code) && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          <span style={{ fontWeight: 700, textAlign: 'center', color: 'var(--gold-soft)' }}>Color</span>
          <ColorTileGrid colors={[{ code: 'White', label: 'White' }]} selectedColors={['White']} onToggle={() => {}} compact buttonStyle={{ minHeight: 42, padding: '9px 14px', fontSize: 16, label: { fontSize: 24 } }} containerStyle={{ justifyContent: 'center' }} />
        </div>
      )}

      {remainingTotalStock > 0 && isMix && !skipsMixColorSelection && (!usesMixColorsAsSizes || sizeRows.some((row) => !row.mixColor)) && !hasFixedWhiteSaleColor(data.code) && (
          <div>
            <div>
              <div style={{ marginBottom: 5, fontWeight: 700, textAlign: 'center', color: 'var(--gold-soft)' }}>Color</div>
              {(data.mixColors || []).length > 0 ? (
                <ColorTileGrid
                  colors={data.mixColors.map((color) => ({ code: color, label: color }))}
                  selectedColors={selectedColor ? [selectedColor] : []}
                  maxSelections={1}
                  disableAtMax={false}
                  compact
                  buttonStyle={{ minHeight: 42, padding: '9px 14px', fontSize: 16, label: { fontSize: 24 } }}
                  containerStyle={{ justifyContent: 'center' }}
                  onToggle={(color) => {
                    const nextColor = selectedColor === color ? '' : color;
                    setSelectedColor(nextColor);
                    const targetItems = editingCartItem
                      ? [editingCartItem]
                      : cartItems.filter((item) => item.code === data.code);
                    targetItems.forEach((item) => setItemColor(item.code, item.size, nextColor));
                  }}
                />
              ) : <div style={{ color: 'var(--text-muted)' }}>No Mix colors registered.</div>}
            </div>
          </div>
      )}

      <div className="border-t pt-2 scan-result-inventory">
        <div
          style={{
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--gold-soft)',
            marginBottom: 6,
          }}
        >
          Size Inventory
        </div>
        <DataTable
          columns={[
            { key: 'size', header: 'Size' },
            { key: 'stock', header: 'Stock', className: 'text-right', tdClassName: 'text-right' },
            { key: 'action', header: 'Add', className: 'text-center', tdClassName: 'text-center' },
          ]}
          rows={sizeRows.map((row) => ({
            id: `${data.code}-${row.size}`,
            size: row.displayReplacement ? <span><span style={{ textDecoration: 'line-through', color: 'var(--text-muted)' }}>{row.sizeDisplay}</span><span style={{ color: 'var(--gold)', fontWeight: 700 }}> →</span><br /><span style={{ color: 'var(--gold)', fontWeight: 700 }}>{row.displayReplacement}</span></span> : row.sizeDisplay,
            stock: getRemainingSizeStock(row),
            action: (
              <Button variant="outline" size="sm" disabled={editingCartItem && row.size !== editingCartItem.size ? getRemainingSizeStock(row) < Number(editingCartItem.qty || 1) : getRemainingSizeStock(row) <= 0} onClick={() => handleAddToCart(row)}>
                + Add
              </Button>
            ),
          }))}
          emptyMessage="No inventory."
        />
      </div>
      </div>
      </div>
    </div>
  );
}
