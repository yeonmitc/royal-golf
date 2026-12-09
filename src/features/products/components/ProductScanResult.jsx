// src/features/products/components/ProductScanResult.jsx
import { useEffect, useMemo, useState } from 'react';
import Button from '../../../components/common/Button';
import ColorTileGrid from '../../../components/sales/ColorTileGrid';
import DataTable from '../../../components/common/DataTable';
import codePartsSeed from '../../../db/seed/seed-code-parts.json';
import { useCartStore } from '../../../store/cartStore';
import { useProductWithInventory } from '../productHooks';
import { getSizeOptionsByCode, formatSizeDisplay } from '../../../utils/sizeMapper';
import { getPhotoPublicUrl } from '../../../db/supabaseRest';
import { hasFixedWhiteSaleColor } from '../mixColorRules';

/**
 * 바코드 스캔 결과 영역
 *
 * props:
 * - code: 스캔된 제품코드
 */
export default function ProductScanResult({ code }) {
  const normalizedCode = String(code || '').trim();
  const { data, isLoading, fetchStatus, isError, error } = useProductWithInventory(normalizedCode);
  const addItem = useCartStore((s) => s.addItem);
  const setItemColor = useCartStore((s) => s.setItemColor);
  const cartItems = useCartStore((s) => s.items);
  const [selectedColor, setSelectedColor] = useState('');

  const productCode = String(data?.code || code || '').trim();
  useEffect(() => {
    setSelectedColor('');
  }, [productCode]);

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
  const sizeRows = getSizeOptionsByCode(data.code).map((opt) => {
    const inventory = (data.inventory || []).find((row) => String(row.size || 'Free').trim() === opt.key);
    return { size: opt.key, sizeDisplay: opt.label, stockQty: Number(inventory?.stockQty ?? 0) || 0 };
  }).filter((row) => row.stockQty > 0);

  const handleAddToCart = (sizeRow) => {
    const remaining = getRemainingSizeStock(sizeRow);
    if (remaining <= 0) return;
    addItem({
      code: data.code,
      size: sizeRow.size,
      sizeDisplay: formatSizeDisplay(data.code, sizeRow.size),
      nameKo: data.nameKo || derivedName,
      color: hasFixedWhiteSaleColor(data.code) ? 'White' : isMix ? selectedColor : defaultColor,
      unitPricePhp: data.salePricePhp,
      qty: 1,
    });
  };

  return (
    <div className="p-3 border rounded-md bg-white text-xs scan-result-container">
      <div className={`scan-result-layout${remainingTotalStock <= 0 ? ' scan-result-no-photo' : ''}`}>
      {remainingTotalStock > 0 && (
        <img
          className="scan-result-photo"
          src={data.photoPath ? getPhotoPublicUrl(data.photoPath, data.photoUpdatedAt) : `${import.meta.env.BASE_URL}placeholder.webp`}
          alt={`${data.nameKo || data.code} photo`}
          width="350"
          height="500"
          loading="lazy"
          onError={(event) => {
            const fallback = new URL(`${import.meta.env.BASE_URL}placeholder.webp`, window.location.href).href;
            if (event.currentTarget.src !== fallback) event.currentTarget.src = fallback;
          }}
        />
      )}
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
        <div style={{ fontWeight: 700 }}>Color: White</div>
      )}

      {remainingTotalStock > 0 && isMix && !hasFixedWhiteSaleColor(data.code) && (
          <div>
            <div>
              <div style={{ marginBottom: 5, fontWeight: 700 }}>Color</div>
              {(data.mixColors || []).length > 0 ? (
                <ColorTileGrid
                  colors={data.mixColors.map((color) => ({ code: color, label: color }))}
                  selectedColors={selectedColor ? [selectedColor] : []}
                  maxSelections={1}
                  disableAtMax={false}
                  compact
                  onToggle={(color) => {
                    const nextColor = selectedColor === color ? '' : color;
                    setSelectedColor(nextColor);
                    cartItems.filter((item) => item.code === data.code).forEach((item) => {
                      setItemColor(data.code, item.size, nextColor);
                    });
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
            size: row.sizeDisplay,
            stock: getRemainingSizeStock(row),
            action: (
              <Button variant="outline" size="sm" disabled={getRemainingSizeStock(row) <= 0} onClick={() => handleAddToCart(row)}>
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
