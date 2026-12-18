// src/features/sales/components/SalesTable.jsx
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '../../../components/common/Button';
import DataTable from '../../../components/common/DataTable';
import DateInput from '../../../components/common/DateInput';
import Input from '../../../components/common/Input';
import Modal from '../../../components/common/Modal';
import ColorChangeModal from '../../../components/sales/ColorChangeModal';
import PriceEditModal from '../../../components/sales/PriceEditModal';
import ReceiptModal from '../../../components/sales/ReceiptModal';
import RefundModal from '../../../components/sales/RefundModal';
import ProductPhoto from '../../products/components/ProductPhoto';
import { useToast } from '../../../context/ToastContext';
import { normalizeAppError } from '../../../utils/errorHandler';
import { brandFromCode, copyTextToClipboard, formatSaleCopyLine, formatSoldAtParts } from '../salesClipboard';
import {
  buildGuideAssignmentPayload,
  formatLocalGuideLabel,
  getGuideSelectOptions,
  isSpecialLocalGuideName,
  KAKAO_FRIEND_ID,
  LOCAL_GUIDE_ID,
  MR_MOON_CASH_DISCOUNT_ID,
  NOWTRAVEL_ID,
  PETER_CASH_DISCOUNT_ID,
  resolveGuideSelectValue,
} from '../../guides/guideSelectOptions';
import { useAdminStore } from '../../../store/adminStore';
import { formatRentalName, getRentalMetaForRow, RENTAL_CODE } from '../../../utils/rentalMeta';
import { getGuides } from '../../guides/guideApi';
import {
  useProcessRefundMutation,
  useSetSaleGroupGuideMutation,
  useSetSaleTimeMutation,
  useUpdateSaleItemColorMutation,
} from '../salesHooks';

export default function SalesTable({
  rows = [],
  pagination,
  isLoading = false,
  isError = false,
  error = null,
  productThumbnails,
}) {
  const { showToast, showToastTyped } = useToast();
  const queryClient = useQueryClient();
  const isAdmin = useAdminStore((s) => s.isAuthorized());
  const openLoginModal = useAdminStore((s) => s.openLoginModal);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundTarget, setRefundTarget] = useState(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptData, setReceiptData] = useState(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideTargetGroup, setGuideTargetGroup] = useState(null);
  const [guideTargetSaleId, setGuideTargetSaleId] = useState(null);
  const [guideTargetCode, setGuideTargetCode] = useState('');
  const [selectedGuide, setSelectedGuide] = useState('');
  const [selectedLocalGuideName, setSelectedLocalGuideName] = useState('');
  const [guideOnlyThisItem, setGuideOnlyThisItem] = useState(false);
  const [localGuideModalOpen, setLocalGuideModalOpen] = useState(false);
  const [localGuideDraft, setLocalGuideDraft] = useState('');
  const [localGuideErr, setLocalGuideErr] = useState('');
  const [priceEditOpen, setPriceEditOpen] = useState(false);
  const [priceEditTarget, setPriceEditTarget] = useState(null);
  const [priceEditMode, setPriceEditMode] = useState('edit');
  const [timeOpen, setTimeOpen] = useState(false);
  const [timeTarget, setTimeTarget] = useState(null);
  const [timeDate, setTimeDate] = useState('');
  const [timeClock, setTimeClock] = useState('');
  const [timeError, setTimeError] = useState('');
  const [colorEditOpen, setColorEditOpen] = useState(false);
  const [colorEditTarget, setColorEditTarget] = useState(null);
  const [rentalContactOpen, setRentalContactOpen] = useState(false);
  const [rentalContact, setRentalContact] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [optimisticOverrides, setOptimisticOverrides] = useState({});
  const { data: guides = [] } = useQuery({
    queryKey: ['guides', 'active'],
    queryFn: getGuides,
    networkMode: 'always',
    staleTime: Infinity,
  });
  const { mutateAsync: setGroupGuide } = useSetSaleGroupGuideMutation();
  const { mutateAsync: processRefund } = useProcessRefundMutation();
  const { mutateAsync: updateColor } = useUpdateSaleItemColorMutation();
  const { mutateAsync: setSaleTime, isPending: savingTime } = useSetSaleTimeMutation();
  const autoEllaTriedRef = useRef(new Set());
  const autoEllaRunningRef = useRef(false);
  const pendingRefundIdsRef = useRef(new Set());
  const pendingGuideKeysRef = useRef(new Set());

  function isEllaPriorityCode(code) {
    const normalized = String(code || '')
      .trim()
      .toUpperCase();
    if (!normalized) return false;
    if (normalized.startsWith('SU-KR')) return true;
    if (normalized.startsWith('SU-OT')) return true;
    if (normalized.startsWith('SA')) return true;
    return normalized.split('-').includes('EA');
  }

  const visibleRows = useMemo(() => (Array.isArray(rows) ? rows : []), [rows]);
  const displayRows = useMemo(() => visibleRows.map((row) => ({
    ...row,
    ...(optimisticOverrides[`group:${row.saleGroupId}`] || {}),
    ...(optimisticOverrides[`sale:${row.saleId}`] || {}),
  })), [optimisticOverrides, visibleRows]);

  function updateOptimisticRows(row, patch, scope = 'item', rollback = false) {
    const keys = scope === 'group' && row?.saleGroupId
      ? [`group:${row.saleGroupId}`]
      : [`sale:${row?.saleId}`];
    setOptimisticOverrides((previous) => {
      const next = { ...previous };
      for (const key of keys) {
        if (rollback) delete next[key];
        else next[key] = { ...(next[key] || {}), ...patch };
      }
      return next;
    });
  }

  function handleOptimisticRefund(row, reason) {
    const saleKey = String(row.saleId);
    if (pendingRefundIdsRef.current.has(saleKey)) return;
    pendingRefundIdsRef.current.add(saleKey);
    updateOptimisticRows(row, { isRefunded: true, refundedAt: new Date().toISOString(), refundReason: reason });
    setRefundOpen(false);
    setRefundTarget(null);
    void (async () => {
      try {
        const result = await processRefund({
          saleId: row.saleId,
          code: row.code,
          size: row.size ?? row.sizeDisplay,
          qty: row.qty,
          reason,
        });
        await queryClient.invalidateQueries({ queryKey: ['sales'] });
        updateOptimisticRows(row, {}, 'item', true);
        showToast(result?._offlineQueued ? 'Refund saved on this device. It will sync when online.' : 'Refund processed.');
      } catch (e) {
        updateOptimisticRows(row, {}, 'item', true);
        console.error('Refund failed:', e);
        showToastTyped(normalizeAppError(e, { code: 'REFUND_FAILED', fallbackMessage: 'Refund could not be processed.' }));
      } finally {
        pendingRefundIdsRef.current.delete(saleKey);
      }
    })();
  }

  const mrMoonGuideIds = new Set(
    (guides || [])
      .filter((g) => String(g.name || '').toLowerCase() === 'mr.moon')
      .map((g) => String(g.id))
  );

  const ellaGuideIds = new Set(
    (guides || [])
      .filter((g) =>
        String(g.name || '')
          .toLowerCase()
          .includes('ella')
      )
      .map((g) => String(g.id))
  );
  const ellaGuideId = (() => {
    const hit = (guides || []).find((g) =>
      String(g.name || '')
        .toLowerCase()
        .includes('ella')
    );
    return hit ? String(hit.id) : '';
  })();

  const peterGuideIds = new Set(
    (guides || [])
      .filter((g) =>
        String(g.name || '')
          .toLowerCase()
          .replace(/[\s.]/g, '')
          .includes('peter')
      )
      .map((g) => String(g.id))
  );
  const companyGuideIds = new Set(
    (guides || [])
      .filter((g) => g.guide_type === 'regular')
      .map((g) => String(g.id))
  );
  const localGuideIds = new Set(
    (guides || [])
      .filter((g) => g.guide_type === 'local')
      .map((g) => String(g.id))
  );

  const guideNameById = new Map(
    (guides || []).map((g) => [String(g.id), String(g.name || '').trim()])
  );
  const guideOptions = getGuideSelectOptions(guides);

  useEffect(() => {
    if (!isAdmin || !ellaGuideId || autoEllaRunningRef.current) return;
    const candidate = visibleRows.find((row) => {
      const saleId = String(row?.saleId || '').trim();
      return (
        saleId &&
        !autoEllaTriedRef.current.has(saleId) &&
        isEllaPriorityCode(row?.code) &&
        !row?.guideId &&
        !row?.isRefunded &&
        !row?.refundedAt &&
        row?.saleGroupId
      );
    });
    if (!candidate) return;

    const saleId = String(candidate.saleId);
    autoEllaTriedRef.current.add(saleId);
    autoEllaRunningRef.current = true;

    setGroupGuide({
      saleGroupId: candidate.saleGroupId,
      saleId: candidate.saleId,
      guideId: ellaGuideId,
      guideRate: 0.1,
      scope: 'item',
    })
      .catch((e) => {
        showToastTyped(
          normalizeAppError(e, {
            code: 'SALE_UPDATE_FAILED',
            fallbackMessage: 'Ella 우선 품목 자동 저장에 실패했습니다.',
          })
        );
      })
      .finally(() => {
        autoEllaRunningRef.current = false;
      });
  }, [ellaGuideId, isAdmin, setGroupGuide, showToastTyped, visibleRows]);

  function resetGuideEditorState() {
    setGuideOpen(false);
    setGuideTargetGroup(null);
    setGuideTargetSaleId(null);
    setGuideTargetCode('');
    setSelectedGuide('');
    setSelectedLocalGuideName('');
    setGuideOnlyThisItem(false);
    setLocalGuideModalOpen(false);
    setLocalGuideDraft('');
    setLocalGuideErr('');
  }

  function handleGuideSelectionChange(value) {
    const nextValue = String(value || '');
    setSelectedGuide(nextValue);
    if (nextValue === LOCAL_GUIDE_ID) {
      setLocalGuideDraft(String(selectedLocalGuideName || ''));
      setLocalGuideErr('');
      setLocalGuideModalOpen(true);
    }
  }

  if (isLoading) {
    return <div className="p-4 text-sm text-gray-500">Loading sales history…</div>;
  }

  if (isError) {
    return (
      <div className="p-4 text-sm text-red-600">Failed to load sales history: {String(error)}</div>
    );
  }

  if (displayRows.length === 0) {
    return <div className="p-4 text-sm text-gray-500">No results found.</div>;
  }

  const { totalQty, totalPrice, totalCommission } = displayRows.reduce(
    (acc, row) => {
      const isRefunded = Boolean(row?.isRefunded) || Boolean(row?.refundedAt);
      const original = Number(row.unitPricePhp || 0);
      const discounted = row.discountUnitPricePhp != null ? Number(row.discountUnitPricePhp) : null;
      const isDiscounted = discounted !== null && discounted !== original;
      const finalUnitRaw = isDiscounted ? discounted : original;
      const finalUnit = isRefunded ? 0 : finalUnitRaw;
      const qty = Number(row.qty || 0) || 0;
      const qtyForTotal = isRefunded ? 0 : qty;
      const commission = Number(row.commission || 0);
      const isMrMoon = Boolean(row.isMrMoon) || (row.guideId != null && mrMoonGuideIds.has(String(row.guideId)));
      const isPeter = Boolean(row.isPeter) || (row.guideId != null && peterGuideIds.has(String(row.guideId)));
      const isElla = Boolean(row.isElla) || (row.guideId != null && ellaGuideIds.has(String(row.guideId)));
      const commissionForTotal = isRefunded || isMrMoon || isElla || isPeter ? 0 : commission;
      const lineTotalForTotal = finalUnit * qtyForTotal;

      return {
        totalQty: acc.totalQty + qtyForTotal,
        totalPrice: acc.totalPrice + lineTotalForTotal,
        totalCommission: acc.totalCommission + commissionForTotal,
      };
    },
    { totalQty: 0, totalPrice: 0, totalCommission: 0 }
  );

  async function handleTimeSubmit() {
    if (!timeTarget) return;
    const d = String(timeDate || '').trim();
    const t = String(timeClock || '').trim();
    if (!d || !t) {
      setTimeError('날짜와 시간을 모두 입력하세요.');
      return;
    }
    setTimeError('');
    const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(d);
    const timeOk = /^\d{2}:\d{2}$/.test(t);
    if (!dateOk || !timeOk) {
      setTimeError('유효한 날짜/시간을 입력하세요.');
      return;
    }
    const iso = `${d}T${t}:00`;
    try {
      const result = await setSaleTime({
        saleGroupId: timeTarget.saleGroupId || null,
        saleId: timeTarget.saleId,
        soldAt: iso,
      });
      setTimeOpen(false);
      setTimeTarget(null);
      setTimeDate('');
      setTimeClock('');
      showToast(result?._offlineQueued ? '판매 시간 변경을 기기에 저장했습니다. 온라인에서 동기화됩니다.' : '판매 시간이 수정되었습니다.');
    } catch (e) {
      console.error(e);
      setTimeError('시간 수정에 실패했습니다.');
      showToastTyped(
        normalizeAppError(e, {
          code: 'SALE_UPDATE_FAILED',
          fallbackMessage: '시간 수정에 실패했습니다.',
        })
      );
    }
  }

  const rentalSeqMap = new Map();
  const tableRows = displayRows.map((row, index) => {
    const isRefunded = Boolean(row?.isRefunded) || Boolean(row?.refundedAt);
    const original = Number(row.unitPricePhp || 0);
    const discounted = row.discountUnitPricePhp != null ? Number(row.discountUnitPricePhp) : null;
    const isDiscounted = discounted !== null && discounted !== original;
    const finalUnitRaw = isDiscounted ? discounted : original;
    const finalUnit = isRefunded ? 0 : finalUnitRaw;
    const isExchanged = Boolean(row?.isExchanged);
    const giftChecked = !isExchanged && (Boolean(row.freeGift) || finalUnit === 0);
    const isMrMoon = Boolean(row.isMrMoon) || (row.guideId != null && mrMoonGuideIds.has(String(row.guideId)));
    const isElla = Boolean(row.isElla) || (row.guideId != null && ellaGuideIds.has(String(row.guideId)));
    const isPeter = Boolean(row.isPeter) || (row.guideId != null && peterGuideIds.has(String(row.guideId)));
    const guideName = (row.guideId != null ? guideNameById.get(String(row.guideId)) : '') || row.guideName || '';
    const localGuideName = String(row?.localGuideName || '').trim();
    const localGuideLabel = formatLocalGuideLabel(localGuideName);
    const isKakao = Boolean(row.isKakaoFriend) || localGuideName === KAKAO_FRIEND_ID;
    const isNowTravel = Boolean(row.isNowtravel) || localGuideName === NOWTRAVEL_ID;
    const isLocalGuide = (row.guideId != null && localGuideIds.has(String(row.guideId)))
      || (Boolean(localGuideName) && !isSpecialLocalGuideName(localGuideName));
    const isCompanyGuide = row.guideId != null && companyGuideIds.has(String(row.guideId));
    const isRental = row.code === RENTAL_CODE;
    const { date: soldAtDate, time: soldAtTime } = formatSoldAtParts(row.soldAt);
    const qty = Number(row.qty || 0) || 0;
    const qtyForDisplay = isRefunded ? 0 : qty;
    const lineTotalDisplay = finalUnit * qtyForDisplay;
    const qtyForTotal = isRefunded || isElla ? 0 : qty;

    const brand = brandFromCode(row.code);
    let rentalIndex = 0;
    if (isRental) {
      const k = `${soldAtDate}|${soldAtTime}`;
      const prev = rentalSeqMap.get(k) || 0;
      rentalIndex = prev;
      rentalSeqMap.set(k, prev + 1);
    }
    const rentalMeta = isRental ? getRentalMetaForRow(row, { timeIndex: rentalIndex }) : null;
    const rentalName = rentalMeta ? formatRentalName(rentalMeta) : '';
    const rentalNo = rentalMeta ? String(rentalMeta.rentalNo || '').trim() : '';
    const refundReason = String(row?.refundReason || '').trim();

    return {
      id: `${row.saleId}-${row.code}-${row.sizeDisplay}-${row.qty}-${row.unitPricePhp}`,
      saleId: row.saleId,
      no: index + 1,
      saleGroupId: row.saleGroupId,
      soldAt: row.soldAt,
      guideId: row.guideId,
      soldAtDate,
      soldAtTime: row._offlinePending ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {soldAtTime}
          <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, backgroundColor: 'rgba(251, 191, 36, 0.15)', color: '#fbbf24', fontWeight: 600, whiteSpace: 'nowrap' }}>
            Waiting to sync
          </span>
        </span>
      ) : soldAtTime,
      code: productThumbnails ? (
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="stock-check-photo-button"
            aria-label={`View photo for ${row.code}`}
            onClick={(event) => {
              event.stopPropagation();
              setPhotoPreview({ code: row.code, ...productThumbnails.get(String(row.code || '').trim()) });
            }}
            style={{ padding: 0, border: 0, background: 'none', cursor: 'pointer', flexShrink: 0 }}
          >
            <ProductPhoto
              code={row.code}
              photoPath={productThumbnails.get(String(row.code || '').trim())?.photoPath}
              photoUpdatedAt={productThumbnails.get(String(row.code || '').trim())?.photoUpdatedAt}
              thumbnail
              alt=""
              style={{ width: 50, height: 50, borderRadius: 3, objectFit: 'cover', display: 'block' }}
              loading="lazy"
              onError={(e) => {
                const fallbackUrl = new URL(`${import.meta.env.BASE_URL}placeholder.webp`, window.location.href).href;
                if (e.currentTarget.src !== fallbackUrl) e.currentTarget.src = fallbackUrl;
              }}
            />
          </button>
          <span>{row.code}</span>
        </div>
      ) : row.code,
      color:
        (row.color || '').trim() === 'Mix' &&
        row.code !== 'GA-OT-EX-MX-02' &&
        !String(row.code || '').startsWith('SU') ? (
          <span style={{ color: 'red', fontWeight: 'bold' }}>{row.color}</span>
        ) : (
          row.color || ''
        ),
      sizeDisplay: row.sizeDisplay,
      qty: qty,
      brand:
        isRental && (rentalName || rentalNo) ? (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              maxWidth: 220,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {rentalNo ? (
              <span style={{ color: 'var(--gold-soft)', fontWeight: 900, flex: '0 0 auto' }}>
                #{rentalNo}
              </span>
            ) : null}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!rentalMeta) return;
                setRentalContact({
                  name: rentalName,
                  contact: String(rentalMeta.customerContact || '').trim(),
                });
                setRentalContactOpen(true);
              }}
              style={{
                background: 'transparent',
                border: 'none',
                padding: 0,
                margin: 0,
                cursor: 'pointer',
                color: 'var(--gold-soft)',
                fontWeight: 800,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                flex: '1 1 auto',
                display: 'inline-block',
                transformOrigin: 'left center',
                transition: 'transform 120ms ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'scale(1.5)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'scale(1)';
              }}
              title={rentalName || ''}
            >
              {rentalName || 'Customer'}
            </button>
          </div>
        ) : (
          brand
        ),
      commission: isRefunded
        ? 'refund'
        : isExchanged
          ? 'exchanged'
          : giftChecked
            ? 'gift'
            : isElla
              ? 'Ella'
              : isPeter ? 'Peter (20% Cash Discount)' : isMrMoon ? 'Mr.moon(10% cash discount)' : localGuideLabel || guideName || '-',
      unitPricePhp: (
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 8,
            alignItems: 'center',
            height: '100%',
            padding: '8px',
          }}
        >
          <span>{lineTotalDisplay.toLocaleString('en-US')}</span>
          {isRefunded && refundReason ? (
            <span
              style={{
                color: 'var(--text-muted)',
                fontSize: 12,
                maxWidth: 220,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {refundReason}
            </span>
          ) : null}
        </div>
      ),
      action: (
        <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
          <Button
            variant="outline"
            icon="receipt"
            title="Receipt"
            disabled={isRefunded}
            style={{
              width: '28px',
              height: '28px',
              padding: 0,
              borderRadius: '50%',
              minWidth: '28px',
              flex: '0 0 28px',
            }}
            onClick={(e) => {
              e.stopPropagation();
              const groupItems = row.saleGroupId
                ? displayRows.filter((r) => r.saleGroupId === row.saleGroupId)
                : displayRows.filter((r) => r.soldAt === row.soldAt && r.guideId === row.guideId);

              const items = groupItems.map((r) => {
                const rIsRefunded = Boolean(r?.isRefunded) || Boolean(r?.refundedAt);
                const rOriginal = Number(r.unitPricePhp || 0);
                const rDiscounted =
                  r.discountUnitPricePhp != null ? Number(r.discountUnitPricePhp) : null;
                const rIsDiscounted = rDiscounted !== null && rDiscounted !== rOriginal;
                const rFinalRaw = rIsDiscounted ? rDiscounted : rOriginal;
                const rFinal = rIsRefunded ? 0 : rFinalRaw;
                return {
                  code: r.code,
                  name: r.nameKo || r.name,
                  color: r.color,
                  size: r.sizeDisplay,
                  qty: Number(r.qty || 0),
                  price: rFinal,
                };
              });

              const totalAmt = items.reduce((sum, i) => sum + i.price * i.qty, 0);
              const totalQ = items.reduce((sum, i) => sum + i.qty, 0);

              setReceiptData({
                id: row.saleGroupId || row.saleId.toString(),
                soldAt: row.soldAt,
                items,
                totalAmount: totalAmt,
                totalQty: totalQ,
                guideId: row.guideId,
              });
              setReceiptOpen(true);
            }}
          />
          <Button
            variant="outline"
            icon="refund"
            title={isRefunded ? 'Refunded' : 'Refund'}
            disabled={isRefunded}
            style={{
              width: '28px',
              height: '28px',
              padding: 0,
              borderRadius: '50%',
              minWidth: '28px',
              flex: '0 0 28px',
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (isRefunded) return;
              setRefundTarget(row);
              setRefundOpen(true);
            }}
          />
          <Button
            variant="outline"
            icon="exchange"
            title="Exchange"
            disabled={isRefunded}
            style={{
              width: '28px',
              height: '28px',
              padding: 0,
              borderRadius: '50%',
              minWidth: '28px',
              flex: '0 0 28px',
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (!isAdmin) {
                openLoginModal();
                showToast('Admin required.');
                return;
              }
              setPriceEditMode('exchange');
              setPriceEditTarget(row);
              setPriceEditOpen(true);
            }}
          />
          <Button
            variant="outline"
            icon="palette"
            title="Change Color"
            disabled={isRefunded}
            style={{
              width: '28px',
              height: '28px',
              padding: 0,
              borderRadius: '50%',
              minWidth: '28px',
              flex: '0 0 28px',
            }}
            onClick={(e) => {
              e.stopPropagation();
              setColorEditTarget(row);
              setColorEditOpen(true);
            }}
          />
          <Button
            variant="outline"
            icon="clock"
            title="Edit time"
            disabled={isRefunded}
            style={{
              width: '28px',
              height: '28px',
              padding: 0,
              borderRadius: '50%',
              minWidth: '28px',
              flex: '0 0 28px',
            }}
            onClick={(e) => {
              e.stopPropagation();
              const s = String(row.soldAt || '').trim();
              const dateHit = s.match(/\d{4}-\d{2}-\d{2}/);
              const timeHit = s.match(/(\d{2}):(\d{2})/);
              setTimeDate(dateHit ? dateHit[0] : '');
              setTimeClock(timeHit ? timeHit[0] : '');
              setTimeTarget(row);
              setTimeError('');
              setTimeOpen(true);
            }}
          />
          <Button
            variant="outline"
            icon="person"
            title="Guide commission"
            disabled={isRefunded || !row.saleGroupId}
            style={{
              width: '28px',
              height: '28px',
              padding: 0,
              borderRadius: '50%',
              minWidth: '28px',
              flex: '0 0 28px',
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (!row.saleGroupId) return;
              if (!isAdmin) {
                openLoginModal();
                showToast('Admin required.');
                return;
              }
              const rowLocalGuideName = String(row?.localGuideName || '').trim();
              setGuideTargetGroup(row.saleGroupId);
              setGuideTargetSaleId(row.saleId || null);
              setGuideTargetCode(String(row.code || ''));
              setSelectedLocalGuideName(
                rowLocalGuideName && !isSpecialLocalGuideName(rowLocalGuideName)
                  ? rowLocalGuideName
                  : ''
              );
              setSelectedGuide(
                resolveGuideSelectValue({
                  guideId: row.guideId,
                  localGuideName: rowLocalGuideName,
                  fallbackValue: isEllaPriorityCode(row.code) && ellaGuideId ? ellaGuideId : '',
                })
              );
              setGuideOnlyThisItem(isEllaPriorityCode(row.code));
              setGuideOpen(true);
            }}
          />
          <Button
            variant="outline"
            icon="settings"
            title="Edit Price"
            disabled={isRefunded}
            style={{
              width: '28px',
              height: '28px',
              padding: 0,
              borderRadius: '50%',
              minWidth: '28px',
              flex: '0 0 28px',
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (!isAdmin) {
                openLoginModal();
                showToast('Admin required.');
                return;
              }
              setPriceEditMode('edit');
              setPriceEditTarget(row);
              setPriceEditOpen(true);
            }}
          />
        </div>
      ),
      style: row._offlinePending
        ? {
            backgroundColor: 'rgba(148, 163, 184, 0.12)',
            color: 'var(--text-main)',
            borderLeft: '3px solid rgba(148, 163, 184, 0.55)',
          }
        : isRefunded
          ? { backgroundColor: 'rgba(239, 68, 68, 0.15)', color: 'var(--text-main)' }
          : isExchanged
            ? { backgroundColor: 'rgba(239, 68, 68, 0.15)', color: 'var(--text-main)' }
          : giftChecked
              ? { backgroundColor: 'rgba(244, 114, 182, 0.17)', color: 'var(--text-main)' }
              : isMrMoon
                ? { backgroundColor: 'rgba(250, 204, 21, 0.16)', color: 'var(--text-main)' }
                : isElla
                  ? { backgroundColor: 'rgba(244, 114, 182, 0.17)', color: 'var(--text-main)' }
                  : isPeter
                    ? { backgroundColor: 'rgba(59, 130, 246, 0.15)', color: 'var(--text-main)' }
                    : isRental
                      ? { backgroundColor: 'rgba(249, 115, 22, 0.16)', color: 'var(--text-main)' }
                      : isKakao
                        ? { backgroundColor: 'rgba(196, 181, 253, 0.18)', color: 'var(--text-main)' }
                        : isNowTravel
                          ? { backgroundColor: 'rgba(125, 211, 252, 0.18)', color: 'var(--text-main)' }
                          : isLocalGuide
                            ? { backgroundColor: 'rgba(94, 234, 212, 0.16)', color: 'var(--text-main)' }
                            : isCompanyGuide
                              ? { backgroundColor: 'rgba(134, 239, 172, 0.16)', color: 'var(--text-main)' }
                              : undefined,
      __copyText: formatSaleCopyLine({
        soldAt: row.soldAt,
        code: row.code,
        sizeDisplay: row.sizeDisplay,
        color: row.color,
        qty: qtyForTotal,
        price: lineTotalDisplay,
      }),
    };
  });

  tableRows.push({
    id: '__sales_total__',
    clickable: false,
    no: '',
    soldAtDate: 'TOTAL',
    soldAtTime: '',
    code: '',
    color: '',
    sizeDisplay: '',
    brand: '',
    qty: totalQty.toLocaleString('en-US'),
    commission: totalCommission > 0 ? totalCommission.toLocaleString('en-US') : '-',
    unitPricePhp: totalPrice.toLocaleString('en-US'),
    action: '',
    style: { color: 'var(--gold-soft)', fontWeight: 700 },
  });

  return (
    <>
      <div
        className="sales-table-container"
        style={{ maxHeight: '70vh', overflowY: 'auto', overflowX: 'auto' }}
      >
        <DataTable
          columns={[
            { key: 'no', header: 'no', className: 'text-center', tdClassName: 'text-center' },
            {
              key: 'soldAtDate',
              header: 'date',
              className: 'text-center sales-col-date',
              tdClassName: 'text-center sales-col-date',
            },
            {
              key: 'soldAtTime',
              header: 'time',
              className: 'text-center sales-col-time',
              tdClassName: 'text-center sales-col-time',
            },
            { key: 'code', header: 'code', className: 'text-center', tdClassName: 'text-center' },
            {
              key: 'sizeDisplay',
              header: 'size',
              className: 'text-center sales-col-size',
              tdClassName: 'text-center sales-col-size',
            },
            {
              key: 'color',
              header: 'color',
              className: 'text-center sales-col-color',
              tdClassName: 'text-center sales-col-color',
            },
            { key: 'qty', header: 'qty', className: 'text-center', tdClassName: 'text-center' },
            {
              key: 'brand',
              header: 'brand',
              className: 'text-center sales-col-brand',
              tdClassName: 'text-center sales-col-brand',
            },
            {
              key: 'unitPricePhp',
              header: 'price',
              className: 'text-center sales-col-price',
              tdClassName: 'text-center sales-col-price',
            },
            {
              key: 'commission',
              header: 'comm.',
              className: 'text-center text-xs sales-col-commission',
              tdClassName: 'text-center text-xs text-muted sales-col-commission',
            },
            {
              key: 'action',
              header: 'actions',
              className: 'text-center sales-col-actions',
              tdClassName: 'text-center sales-col-actions',
            },
          ]}
          rows={tableRows}
          emptyMessage="No results found."
          onRowClick={async (r) => {
            if (r?.clickable === false) return;
            const text = String(r?.__copyText || '').trim();
            if (!text) return;
            try {
              await copyTextToClipboard(text);
              showToast('Copied.');
            } catch {
              showToast('Copy failed. Please try again.');
            }
          }}
          pagination={pagination}
        />
      </div>
      <Modal
        open={!!photoPreview}
        title={photoPreview?.code || 'Product Photo'}
        onClose={() => setPhotoPreview(null)}
        closeOnOverlayClick
        size="content"
        containerStyle={{ width: 'min(390px, calc(100vw - 24px))' }}
      >
        {photoPreview && (
          <ProductPhoto
            code={photoPreview.code}
            photoPath={photoPreview.photoPath}
            photoUpdatedAt={photoPreview.photoUpdatedAt}
            alt={`${photoPreview.code} product`}
            style={{ display: 'block', width: '100%', height: 'auto', maxWidth: 350, maxHeight: 'min(500px, calc(80dvh - 80px))', objectFit: 'contain', margin: '0 auto' }}
            onError={(e) => {
              const fallbackUrl = new URL(`${import.meta.env.BASE_URL}placeholder.webp`, window.location.href).href;
              if (e.currentTarget.src !== fallbackUrl) e.currentTarget.src = fallbackUrl;
            }}
          />
        )}
      </Modal>
      <RefundModal
        open={refundOpen}
        saleItem={refundTarget}
        onSubmit={handleOptimisticRefund}
        onClose={() => {
          setRefundOpen(false);
          setRefundTarget(null);
        }}
      />
      <ReceiptModal
        open={receiptOpen}
        receiptData={receiptData}
        onClose={() => {
          setReceiptOpen(false);
          setReceiptData(null);
        }}
      />
      <Modal
        open={rentalContactOpen}
        onClose={() => {
          setRentalContactOpen(false);
          setRentalContact(null);
        }}
        title="Rental Info"
        size="content"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
            <Button variant="primary" size="sm" onClick={() => setRentalContactOpen(false)}>
              OK
            </Button>
          </div>
        }
      >
        <div style={{ width: 'min(520px, 90vw)', display: 'grid', gap: 10 }}>
          <div style={{ fontWeight: 900 }}>{String(rentalContact?.name || '').trim() || '-'}</div>
          <div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>
            {String(rentalContact?.contact || '').trim() || '-'}
          </div>
        </div>
      </Modal>
      <Modal
        open={timeOpen}
        onClose={() => {
          setTimeOpen(false);
          setTimeTarget(null);
          setTimeDate('');
          setTimeClock('');
          setTimeError('');
        }}
        title="Edit Sold Time"
        size="content"
        containerStyle={{
          width: 'min(440px, calc(100vw - 32px))',
          boxSizing: 'border-box',
        }}
        footer={
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
            <Button
              variant="outline"
              onClick={() => {
                setTimeOpen(false);
                setTimeTarget(null);
                setTimeDate('');
                setTimeClock('');
                setTimeError('');
              }}
              style={{ width: 100 }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleTimeSubmit}
              disabled={savingTime}
              style={{ width: 120 }}
            >
              {savingTime ? 'Saving...' : 'Save'}
            </Button>
          </div>
        }
      >
        {timeTarget && (
          <div style={{ display: 'grid', gap: 12, width: '100%', minWidth: 0 }}>
            <div style={{ fontSize: 13 }}>
              Code {timeTarget.code} · Size {timeTarget.sizeDisplay} · Qty {timeTarget.qty}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, marginBottom: 4 }}>Date</div>
                <DateInput
                  className="input-field date-control-input"
                  value={timeDate}
                  onChange={(e) => setTimeDate(e.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, marginBottom: 4 }}>Time</div>
                <input
                  type="time"
                  className="input-field date-control-input"
                  value={timeClock}
                  onChange={(e) => setTimeClock(e.target.value)}
                  style={{ width: '100%', boxSizing: 'border-box' }}
                />
              </div>
            </div>
            {timeError ? (
              <div style={{ color: 'var(--error-main)', fontSize: 12 }}>{timeError}</div>
            ) : null}
          </div>
        )}
      </Modal>
      <PriceEditModal
        open={priceEditOpen}
        saleItem={priceEditTarget}
        mode={priceEditMode}
        onClose={() => {
          setPriceEditOpen(false);
          setPriceEditTarget(null);
          setPriceEditMode('edit');
        }}
      />
      <Modal
        open={guideOpen}
        onClose={() => {
          resetGuideEditorState();
        }}
        title="Assign Guide (10% Commission)"
        size="content"
        footer={
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
            <Button
              variant="outline"
              onClick={() => {
                resetGuideEditorState();
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (!guideTargetGroup) return;
                if (!isAdmin) {
                  openLoginModal();
                  showToast('Admin required.');
                  return;
                }
                if (
                  selectedGuide === LOCAL_GUIDE_ID &&
                  !String(selectedLocalGuideName || '').trim()
                ) {
                  setLocalGuideDraft('');
                  setLocalGuideErr('Please enter Local Guide name.');
                  setLocalGuideModalOpen(true);
                  return;
                }
                const guidePayload = buildGuideAssignmentPayload({
                  selectedGuide,
                  localGuideName: selectedLocalGuideName,
                });
                const targetRow = displayRows.find((row) => String(row.saleId) === String(guideTargetSaleId))
                  || displayRows.find((row) => String(row.saleGroupId) === String(guideTargetGroup));
                const guideName = guidePayload.guideId ? (guideNameById.get(String(guidePayload.guideId)) || '') : '';
                const localName = String(guidePayload.localGuideName || '').trim();
                const patch = {
                  guideId: guidePayload.guideId,
                  localGuideName: localName,
                  guideName,
                  isMrMoon: localName === MR_MOON_CASH_DISCOUNT_ID,
                  isPeter: localName === PETER_CASH_DISCOUNT_ID,
                  isKakaoFriend: Boolean(guidePayload.isKakaoFriend),
                  isNowtravel: localName === NOWTRAVEL_ID,
                  isElla: guideName.toLowerCase().includes('ella'),
                };
                const scope = guideOnlyThisItem ? 'item' : 'group';
                const guideKey = scope === 'item' ? `sale:${guideTargetSaleId}` : `group:${guideTargetGroup}`;
                if (pendingGuideKeysRef.current.has(guideKey)) return;
                pendingGuideKeysRef.current.add(guideKey);
                if (targetRow) updateOptimisticRows(targetRow, patch, scope);
                resetGuideEditorState();
                void setGroupGuide({
                  saleGroupId: guideTargetGroup,
                  saleId: guideTargetSaleId,
                  ...guidePayload,
                  guideName,
                  guideRate: 0.1,
                  scope,
                }).then(async (result) => {
                  await queryClient.invalidateQueries({ queryKey: ['sales'] });
                  if (targetRow) updateOptimisticRows(targetRow, {}, scope, true);
                  showToast(result?._offlineQueued ? 'Guide change saved on this device. It will sync when online.'
                    : guideOnlyThisItem ? 'Guide updated for this item only.' : 'Guide commission applied.');
                }).catch((e) => {
                  if (targetRow) updateOptimisticRows(targetRow, {}, scope, true);
                  if (String(e?.message || e) === 'ADMIN_REQUIRED') {
                    openLoginModal();
                    showToast('Admin required.');
                    return;
                  }
                  showToastTyped(normalizeAppError(e, {
                    code: 'SALE_UPDATE_FAILED',
                    fallbackMessage: 'Failed to set guide.',
                  }));
                }).finally(() => {
                  pendingGuideKeysRef.current.delete(guideKey);
                });
              }}
            >
              Apply
            </Button>
          </div>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          {guideTargetCode ? (
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Code {guideTargetCode}</div>
          ) : null}
          <label className="input-label">Guide</label>
          <select
            className="w-full rounded-full border border-[#32324a] bg-[#141420] px-3 py-1.5 text-sm text-[var(--text-main)] pr-8 focus:outline-none focus:border-[var(--gold-soft)] focus:ring-1 focus:ring-[var(--gold-soft)]"
            value={selectedGuide}
            onChange={(e) => handleGuideSelectionChange(e.target.value)}
          >
            {guideOptions.map((option) => (
              <option
                key={option.value || '__NO_GUIDE__'}
                value={option.value}
                style={option.style || undefined}
              >
                {option.label}
              </option>
            ))}
          </select>
          <label
            style={{
              display: 'block',
              width: 'fit-content',
              margin: '0 auto',
              padding: '4px 0 2px',
              color: 'var(--text-main)',
              cursor: guideTargetSaleId ? 'pointer' : 'not-allowed',
              opacity: guideTargetSaleId ? 1 : 0.6,
              textAlign: 'center',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                whiteSpace: 'nowrap',
              }}
            >
              <input
                type="checkbox"
                checked={guideOnlyThisItem}
                onChange={(e) => setGuideOnlyThisItem(e.target.checked)}
                disabled={!guideTargetSaleId}
                style={{ width: 16, height: 16, accentColor: 'var(--gold-soft)', margin: 0 }}
              />
              <span
                style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.2, whiteSpace: 'nowrap' }}
              >
                Only this item
              </span>
            </span>
          </label>
        </div>
      </Modal>
      <Modal
        open={localGuideModalOpen}
        onClose={() => {
          setLocalGuideModalOpen(false);
          setLocalGuideErr('');
        }}
        title="Local Guide"
        size="content"
        footer={
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
            <Button
              variant="outline"
              onClick={() => {
                setLocalGuideModalOpen(false);
                setLocalGuideErr('');
              }}
              style={{ width: 100 }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const name = String(localGuideDraft || '').trim();
                if (!name) {
                  setLocalGuideErr('Please enter Local Guide name.');
                  return;
                }
                setSelectedGuide(LOCAL_GUIDE_ID);
                setSelectedLocalGuideName(name);
                setLocalGuideModalOpen(false);
                setLocalGuideErr('');
              }}
              style={{ width: 120 }}
            >
              Save
            </Button>
          </div>
        }
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <Input
            label="Local Guide Name"
            value={localGuideDraft}
            onChange={(e) => setLocalGuideDraft(e.target.value)}
            placeholder="Enter name"
            maxLength={50}
            error={localGuideErr || undefined}
          />
        </div>
      </Modal>
      <ColorChangeModal
        isOpen={colorEditOpen}
        onClose={() => {
          setColorEditOpen(false);
          setColorEditTarget(null);
        }}
        saleItem={colorEditTarget}
        onSave={async (newColor) => {
          if (!colorEditTarget) return;
          try {
            const result = await updateColor({
              saleId: colorEditTarget.saleId,
              code: colorEditTarget.code,
              size: colorEditTarget.size,
              color: newColor,
            });
            showToast(result?._offlineQueued ? 'Color change saved on this device. It will sync when online.' : 'Color updated.');
          } catch (e) {
            console.error(e);
            showToastTyped(
              normalizeAppError(e, {
                code: 'SALE_UPDATE_FAILED',
                fallbackMessage: 'Failed to update color.',
              })
            );
          }
        }}
      />
    </>
  );
}
