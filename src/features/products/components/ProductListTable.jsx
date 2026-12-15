// src/features/products/components/ProductListTable.jsx
import { useState } from 'react';
import Button from '../../../components/common/Button';
import DataTable from '../../../components/common/DataTable';
import Modal from '../../../components/common/Modal';
import { useToast } from '../../../context/ToastContext';
import { normalizeAppError } from '../../../utils/errorHandler';
import codePartsSeed from '../../../db/seed/seed-code-parts.json';
import { useAdminStore } from '../../../store/adminStore';
import { getSizeOptionsByCode } from '../../../utils/sizeMapper';
import { useDeleteProductMutation } from '../productHooks';
import { getPhotoPublicUrl } from '../../../db/supabaseRest';

/**
 * 전체 상품 + 재고 리스트 테이블
 *
 * props:
 * - onSelect?: (product) => void
 * - products?: array
 * - isLoading?: boolean
 * - isError?: boolean
 * - error?: any
 * - onClearFilter?: () => void
 * - isFiltered?: boolean
 */
export default function ProductListTable({
  onSelect,
  products,
  isLoading,
  isError,
  error,
  stalePhotoCodes,
  onClearFilter: _onClearFilter,
  isFiltered: _isFiltered,
}) {
  // If products are provided, use them. Otherwise, we could fetch, but for now we assume they are passed if we want filtering from parent.
  // To maintain backward compatibility if needed, we could fetch if products is undefined.
  // But based on refactoring plan, we are passing products.

  // const { data, isLoading, isError, error } = useProductInventoryList(); // Removed internal fetch

  const { mutate: deleteProduct, isPending: isDeleting } = useDeleteProductMutation();
  const isAdmin = useAdminStore((s) => s.isAuthorized());
  const openLoginModal = useAdminStore((s) => s.openLoginModal);
  const { showToast, showToastTyped } = useToast();
  const [deleteTarget, setDeleteTarget] = useState(null);

  if (isLoading) {
    return <div className="p-4 text-sm text-gray-500">Loading product list…</div>;
  }

  if (isError) {
    return (
      <div className="p-4 text-sm text-red-600">Failed to load product list: {String(error)}</div>
    );
  }

  const filtered = products ?? [];

  if (filtered.length === 0) {
    return <div className="p-4 text-sm text-gray-500">No products found.</div>;
  }

  const confirmDelete = () => {
    if (deleteTarget) {
      deleteProduct(deleteTarget, {
        onSuccess: () => {
          showToast('Product deleted.');
        },
        onError: (e) => {
          const msg = String(e?.message || e);
          if (msg === 'ADMIN_REQUIRED') {
            openLoginModal();
            showToast('Admin required.');
            return;
          }
          if (msg === 'DELETE_BLOCKED_BY_SALES_FK') {
            showToast(
              '삭제 불가: 판매기록(sales)이 참조중입니다. Supabase에서 sales_code_fkey 삭제 SQL 실행하세요.'
            );
            return;
          }
          showToastTyped(
            normalizeAppError(e, {
              code: 'PRODUCT_DELETE_FAILED',
              fallbackMessage: 'Product could not be deleted.',
            })
          );
        },
      });
      setDeleteTarget(null);
    }
  };

  const handleDelete = (code) => {
    if (!isAdmin) {
      openLoginModal();
      return;
    }
    setDeleteTarget(code);
  };

  const copyCode = async (code) => {
    try {
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(code);
          showToast('Code copied.');
          return;
        } catch {
          // Fall back when clipboard permissions are unavailable.
        }
      }
      const input = document.createElement('textarea');
      input.value = code;
      input.style.position = 'fixed';
      input.style.left = '-9999px';
      document.body.appendChild(input);
      input.select();
      const copied = document.execCommand('copy');
      input.remove();
      if (!copied) throw new Error('Copy failed');
      showToast('Code copied.');
    } catch {
      showToast('Could not copy code.');
    }
  };

  const totalCodes = filtered.length;
  const totalQty = filtered.reduce((sum, p) => {
    const row = Array.isArray(p.sizes) ? p.sizes : [];
    if (row.length === 0) return sum + (Number(p.totalStock ?? 0) || 0);
    const allowed = new Set(
      getSizeOptionsByCode(p.code).map((opt) => String(opt.key || '').toUpperCase())
    );
    const rowTotal = row.reduce((acc, s) => {
      const key = String(s.sizeDisplay || s.size || '').toUpperCase();
      if (!allowed.has(key)) return acc;
      return acc + (Number(s.stockQty || 0) || 0);
    }, 0);
    return sum + rowTotal;
  }, 0);
  const tableRows = filtered.map((p) => {
    const getLabel = (group, code) => {
      const arr = codePartsSeed[group] || [];
      const found = arr.find((i) => i.code === code);
      return found?.label || code || '';
    };
    const fallbackName = [
      getLabel('category', p.categoryCode),
      getLabel('type', p.typeCode),
      getLabel('brand', p.brandCode),
      getLabel('color', p.colorCode),
      p.modelNo,
    ]
      .filter(Boolean)
      .join(' - ');

    const visibleSizes = Array.isArray(p.sizes)
      ? (() => {
          const allowedKeys = new Set(
            getSizeOptionsByCode(p.code).map((opt) => String(opt.key || '').toUpperCase())
          );
          return p.sizes.filter(
            (s) =>
              Number(s.stockQty || 0) > 0 &&
              allowedKeys.has(String(s.sizeDisplay || s.size || '').toUpperCase())
          );
        })()
      : [];

    // 총재고(totalStock) 역시 유효한 사이즈만 합산하여 렌더링
    // (무효 사이즈 컬럼에 고립된 수량은 DB에 있을 뿐, 표시하지 않음)
    const allowedKeysForTotal = new Set(
      getSizeOptionsByCode(p.code).map((opt) => String(opt.key || '').toUpperCase())
    );
    const allValidSizes = Array.isArray(p.sizes) ? p.sizes : [];
    const safeTotalStock = allValidSizes.reduce((acc, s) => {
      const key = String(s.sizeDisplay || s.size || '').toUpperCase();
      if (!allowedKeysForTotal.has(key)) return acc;
      return acc + (Number(s.stockQty || 0) || 0);
    }, 0);
    const displayTotalStock =
      allValidSizes.length > 0 ? safeTotalStock : Number(p.totalStock ?? 0) || 0;

    const isOutOfStock = displayTotalStock <= 0;

    const thumbUrl = p.photoPath
      ? getPhotoPublicUrl(p.photoPath.replace(/[^/]+$/, 'thumb.webp'), p.photoUpdatedAt)
      : null;
    const fallbackUrl = `${import.meta.env.BASE_URL}placeholder.webp`;

    return {
      id: p.code,
      style: isOutOfStock ? { color: '#ef4444' } : undefined,
      code: (
        <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          {(!isOutOfStock || !stalePhotoCodes?.has(p.code)) && (
            <img
              src={thumbUrl || fallbackUrl}
              alt=""
              style={{
                width: 50,
                height: 50,
                borderRadius: 3,
                objectFit: 'cover',
                flexShrink: 0,
              }}
              loading="lazy"
              onError={(e) => {
                if (e.currentTarget.src !== new URL(fallbackUrl, window.location.href).href) {
                  e.currentTarget.src = fallbackUrl;
                }
              }}
            />
          )}
          {p.slimFix ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '5px 12px', borderRadius: 999, background: 'var(--gold)', color: '#000', fontSize: 12, fontWeight: 700, lineHeight: 1.2, whiteSpace: 'nowrap' }}>
              Slim fit
            </span>
          ) : null}
          <button
            type="button"
            className="underline decoration-dotted underline-offset-2"
            title={`Copy ${p.code}`}
            aria-label={`Copy product code ${p.code}`}
            onClick={(event) => {
              event.stopPropagation();
              copyCode(p.code);
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: 0, border: 0, background: 'transparent', color: '#fff', cursor: 'pointer', font: 'inherit' }}
          >
            {p.code}
            <span aria-hidden="true">📋</span>
          </button>
        </div>
      ),
      name: p.nameKo && p.nameKo.trim() ? p.nameKo : fallbackName || '-',
      totalStock: displayTotalStock,
      salePrice: (p.salePricePhp || 0).toLocaleString('en-US'),
      sizes:
        visibleSizes.length > 0
          ? visibleSizes
              .map((s) => `${s.sizeDisplay || s.size || ''} x ${s.stockQty ?? 0}`)
              .join(', ')
          : '-',
      manage: (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Button
            variant="danger"
            size="sm"
            icon="trash"
            iconSize={14}
            disabled={isDeleting}
            onClick={(e) => {
              e.stopPropagation();
              handleDelete(p.code);
            }}
            className="icon-only"
            style={{ width: 28, height: 28, padding: 0 }}
          />
        </div>
      ),
    };
  });

  tableRows.push({
    id: '__product_total__',
    clickable: false,
    code: 'TOTAL',
    name: `${totalCodes.toLocaleString('en-US')} codes`,
    totalStock: totalQty.toLocaleString('en-US'),
    salePrice: '',
    sizes: '',
    manage: '',
    style: { color: 'var(--gold-soft)', fontWeight: 700 },
  });

  return (
    <div
      className="product-table-container"
      style={{ maxHeight: '70vh', overflowY: 'auto', overflowX: 'auto' }}
    >
      <DataTable
        columns={[
          {
            key: 'code',
            header: 'Code',
            className: 'productlist-col-code',
            tdClassName: 'productlist-col-code',
          },
          {
            key: 'name',
            header: 'Name',
            className: 'productlist-col-name',
            tdClassName: 'productlist-col-name',
          },
          {
            key: 'totalStock',
            header: 'Total Stock',
            className: 'text-right',
            tdClassName: 'text-right',
          },
          {
            key: 'salePrice',
            header: 'Price (PHP)',
            className: 'text-right',
            tdClassName: 'text-right',
          },
          { key: 'sizes', header: 'Size Stock' },
          {
            key: 'manage',
            header: 'Manage',
            className: 'text-center productlist-col-manage',
            tdClassName: 'productlist-col-manage',
          },
        ]}
        rows={tableRows}
        onRowClick={(row) => {
          // Allow viewing details without admin, but edit actions inside will be protected
          const selected = filtered.find((p) => p.code === row.id);
          if (onSelect && selected) onSelect(selected);
        }}
        emptyMessage="No products found."
      />
      <Modal
        open={!!deleteTarget}
        title="Confirm Deletion"
        onClose={() => setDeleteTarget(null)}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={confirmDelete}
              disabled={isDeleting}
              icon="trash"
              iconSize={14}
            >
              {isDeleting ? 'Deleting...' : 'Delete'}
            </Button>
          </div>
        }
      >
        <p>
          Are you sure you want to delete product <strong>{deleteTarget}</strong>?
        </p>
      </Modal>
    </div>
  );
}
