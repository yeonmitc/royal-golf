// src/pages/SalesHistoryPage.jsx
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ellaIcon from '../assets/ella.svg';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import DateInput from '../components/common/DateInput';
import ExportActions from '../components/common/ExportActions';
import codePartsSeed from '../db/seed/seed-code-parts.json';
import { getGuides, getGuideUnsettledSales } from '../features/guides/guideApi';
import { KAKAO_FRIEND_ID, MR_MOON_CASH_DISCOUNT_ID, MR_MOON_DISCOUNT_GUIDE_ID, NOWTRAVEL_ID, PETER_CASH_DISCOUNT_ID, PETER_DISCOUNT_GUIDE_ID } from '../features/guides/guideSelectOptions';
import SalesTable from '../features/sales/components/SalesTable';
import { isJudyConsignmentCode, recognizedRevenue } from '../features/sales/judyRevenue';
import { useSalesHistoryFiltered } from '../features/sales/salesHooks';
import { sbSelect } from '../db/supabaseRest';
import { useToast } from '../context/ToastContext';
import { syncAllOfflineToServer } from '../features/offline/offlineSync';
import { getAllCachedProducts, isBrowserOnline } from '../features/offline/offlineDB';
import { isBackendReachabilityKnown } from '../features/offline/networkUtils';

const EMPTY_ROWS = [];

function toInputDate(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export default function SalesHistoryPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [syncingPending, setSyncingPending] = useState(false);
  const [autoSyncFinished, setAutoSyncFinished] = useState(false);
  const autoSyncStarted = useRef(false);
  useEffect(() => {
    let active = true;
    const startAutoSync = () => {
      if (autoSyncStarted.current || !isBackendReachabilityKnown() || !isBrowserOnline()) return;
      autoSyncStarted.current = true;
      setSyncingPending(true);
      syncAllOfflineToServer()
        .then(async (results) => {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['sales'] }),
            queryClient.invalidateQueries({ queryKey: ['inventory'] }),
            queryClient.invalidateQueries({ queryKey: ['products'] }),
          ]);
          if (active && (results.sales?.error || results.sales?.failed > 0)) showToast('Sales sync failed. Pending sales are still saved on this device.');
        })
        .catch(() => {
          if (active) showToast('Sales sync failed. Pending sales are still saved on this device.');
        })
        .finally(() => {
          if (active) {
            setSyncingPending(false);
            setAutoSyncFinished(true);
          }
        });
    };
    startAutoSync();
    window.addEventListener('online', startAutoSync);
    window.addEventListener('royal-backend-reachability', startAutoSync);
    return () => {
      active = false;
      window.removeEventListener('online', startAutoSync);
      window.removeEventListener('royal-backend-reachability', startAutoSync);
    };
  }, [queryClient, showToast]);
  const syncPending = async () => {
    if (syncingPending || !isBrowserOnline()) return;
    setSyncingPending(true);
    try {
      const results = await syncAllOfflineToServer();
      const failed = Object.values(results).reduce((count, result) => count + (result?.failed || (result?.error ? 1 : 0)), 0);
      const synced = Object.values(results).reduce((count, result) => count + (result?.success || 0), 0);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
      ]);
      showToast(failed ? `${synced} synced. ${failed} records still pending.` : `${synced} pending records synced.`);
    } catch {
      showToast('Sync failed. Pending records are still saved on this device.');
    } finally {
      setSyncingPending(false);
    }
  };
  // UI 입력값
  const today = toInputDate(new Date());
  const OPEN_DATE = '2025-12-17';
  const [fromInput, setFromInput] = useState(today);
  const [toInput, setToInput] = useState(today);
  const [quickDate, setQuickDate] = useState('');
  const quickDateRef = useRef(null);
  const fromInputRef = useRef(null);
  const toInputRef = useRef(null);
  const [qInput, setQInput] = useState('');
  const [sortAscending, setSortAscending] = useState(false);
  const [filterMode, setFilterMode] = useState('all'); // 'all', 'no-guide', 'guide', 'mr-moon', 'kakao', 'ella', 'judy', 'no-ella'
  const [noRefundNoGift, setNoRefundNoGift] = useState(false);
  const [selectedGuideId, setSelectedGuideId] = useState('');
  const [guideMenuOpen, setGuideMenuOpen] = useState(false);
  const [guideMenuPosition, setGuideMenuPosition] = useState({ top: 0, left: 0, width: 160 });
  const guideMenuRef = useRef(null);
  const guideButtonRef = useRef(null);

  // 실제 적용된 필터(검색 버튼 누른 후 반영)
  const [filters, setFilters] = useState({
    fromDate: today,
    toDate: today,
    query: '',
  });

  const applySearch = () => {
    setQuickDate('');
    setFilters({
      fromDate: fromInput || '',
      toDate: toInput || '',
      query: qInput.trim(),
    });
  };

  const resetSearch = () => {
    setQInput('');
    setQuickDate('');
    setFromInput('');
    setToInput('');
    setFilters({
      fromDate: '',
      toDate: '',
      query: '',
    });
  };

  const setAllRange = () => {
    setFromInput('');
    setToInput('');
    setQuickDate('');
    setFilters((prev) => ({ ...prev, fromDate: '', toDate: '' }));
  };

  const setTodayRange = () => {
    const t = toInputDate(new Date());
    setQuickDate('');
    setFromInput(t);
    setToInput(t);
    setFilters((prev) => ({ ...prev, fromDate: t, toDate: t, query: qInput.trim() }));
  };

  const setWeekRange = () => {
    const now = new Date();
    const day = now.getDay();
    const diffToMon = (day + 6) % 7;
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMon);
    const from = toInputDate(start);
    const to = toInputDate(now);
    setQuickDate('');
    setFromInput(from);
    setToInput(to);
    setFilters((prev) => ({ ...prev, fromDate: from, toDate: to, query: qInput.trim() }));
  };

  const setMonthRange = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const from = toInputDate(start);
    const to = toInputDate(now);
    setQuickDate('');
    setFromInput(from);
    setToInput(to);
    setFilters((prev) => ({ ...prev, fromDate: from, toDate: to, query: qInput.trim() }));
  };

  const setTotalRange = () => {
    const to = toInputDate(new Date());
    const from = OPEN_DATE;
    setQuickDate('');
    setFromInput(from);
    setToInput(to);
    setFilters((prev) => ({ ...prev, fromDate: from, toDate: to, query: qInput.trim() }));
  };

  const {
    data: salesData,
    isLoading,
    isError,
    error,
  } = useSalesHistoryFiltered({
    fromDate: filters.fromDate,
    toDate: filters.toDate,
    query: filters.query,
  });
  const isSingleDayQuery = Boolean(filters.fromDate && filters.fromDate === filters.toDate);
  const { data: products = [] } = useQuery({
    queryKey: ['sales', 'product-thumbnails'],
    queryFn: async () => {
      const cached = await getAllCachedProducts();
      if (cached.length || !isBrowserOnline()) return cached;
      return sbSelect('products', { select: 'code,photo_path,photo_updated_at' });
    },
    networkMode: 'always',
    enabled: isSingleDayQuery,
    staleTime: 2 * 60 * 1000,
  });
  const productThumbnails = useMemo(() => {
    if (!isSingleDayQuery) return undefined;
    return new Map((products || []).map((product) => [
      String(product.code || '').trim(),
      product.photo_path
        ? { photoPath: product.photo_path, photoUpdatedAt: product.photo_updated_at }
        : null,
    ]));
  }, [isSingleDayQuery, products]);

  const { data: guides = [] } = useQuery({
    queryKey: ['guides', 'active'],
    queryFn: getGuides,
    networkMode: 'always',
    staleTime: 1000 * 60 * 5,
  });
  const hasSelectedGuide = !!selectedGuideId && selectedGuideId !== '__ALL_GUIDES__';
  const { data: unsettledSales, isPending: isUnsettledLoading, isError: isUnsettledError } = useQuery({
    queryKey: ['unsettledSales', selectedGuideId],
    queryFn: () => getGuideUnsettledSales(selectedGuideId),
    enabled: hasSelectedGuide && isBrowserOnline(),
  });
  const unsettledGuideCommission = (unsettledSales || []).reduce(
    (total, group) => total + (Number(group.guide_commission) || 0), 0
  );
  const guideFilterOptions = useMemo(
    () =>
      (guides || [])
        .filter((g) => {
          const name = String(g?.name || '')
            .toLowerCase()
            .replace(/[\s.]/g, '');
          return name && name !== 'mrmoon' && !name.includes('ella');
        })
        .sort((a, b) => {
          const aName = String(a?.name || '').trim();
          const bName = String(b?.name || '').trim();
          const aIsPeter = aName.toLowerCase() === 'peter';
          const bIsPeter = bName.toLowerCase() === 'peter';
          if (aIsPeter && !bIsPeter) return -1;
          if (!aIsPeter && bIsPeter) return 1;
          return aName.localeCompare(bName);
        })
        .map((g) => ({
          value: String(g.id),
          label: String(g.name || '').trim(),
        })),
    [guides]
  );
  const selectedGuideLabel =
    guideFilterOptions.find((option) => option.value === selectedGuideId)?.label || 'guide(All)';

  useEffect(() => {
    if (!guideMenuOpen) return undefined;

    function updateMenuPosition() {
      const rect = guideButtonRef.current?.getBoundingClientRect();
      if (!rect) return;
      setGuideMenuPosition({
        top: rect.bottom + 6,
        left: rect.left,
        width: rect.width,
      });
    }

    updateMenuPosition();

    function handlePointerDown(event) {
      if (
        !guideMenuRef.current?.contains(event.target) &&
        !guideButtonRef.current?.contains(event.target)
      ) {
        setGuideMenuOpen(false);
      }
    }

    function handleEscape(event) {
      if (event.key === 'Escape') setGuideMenuOpen(false);
    }

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);
    window.addEventListener('resize', updateMenuPosition);
    window.addEventListener('scroll', updateMenuPosition, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('scroll', updateMenuPosition, true);
    };
  }, [guideMenuOpen]);

  const allRows = salesData?.rows ?? EMPTY_ROWS;
  const hasPendingSales = allRows.some((row) => row._offlinePending);
  const visibleRows = useMemo(() => {
    const base = (allRows || []).filter((r) => {
      const isRefunded = Boolean(r?.isRefunded) || Boolean(r?.refundedAt);
      const isGift = Boolean(r?.freeGift) || Number(r?.unitPricePhp ?? 0) === 0;
      if (noRefundNoGift && (isRefunded || isGift)) return false;
      return true;
    });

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

    const filtered = base.filter((r) => {
      const gid = r.guideId;
      const localGuideName = String(r?.localGuideName || '').trim();
      const isMrMoon = (gid && mrMoonGuideIds.has(String(gid))) || localGuideName === MR_MOON_CASH_DISCOUNT_ID;
      const isElla = Boolean(r.isElla) || (gid && ellaGuideIds.has(String(gid)));
      const isKakao = !gid && localGuideName === KAKAO_FRIEND_ID;

      if (selectedGuideId === '__ALL_GUIDES__') {
        return gid != null;
      }
      if (selectedGuideId && String(gid || '') !== selectedGuideId && !(selectedGuideId === PETER_DISCOUNT_GUIDE_ID && localGuideName === PETER_CASH_DISCOUNT_ID) && !(selectedGuideId === MR_MOON_DISCOUNT_GUIDE_ID && localGuideName === MR_MOON_CASH_DISCOUNT_ID)) {
        return false;
      }

      if (filterMode === 'no-guide') {
        return !gid;
      }
      if (filterMode === 'guide') {
        return gid && !isMrMoon && !isElla;
      }
      if (filterMode === 'mr-moon') {
        return isMrMoon;
      }
      if (filterMode === 'kakao') {
        return isKakao;
      }
      if (filterMode === 'ella') {
        return isElla;
      }
      if (filterMode === 'judy') {
        return isJudyConsignmentCode(r.code);
      }
      if (filterMode === 'no-ella') {
        return !isElla;
      }
      if (filterMode === 'nowtravel') {
        return localGuideName === NOWTRAVEL_ID;
      }
      return true;
    });

    if (!sortAscending) return filtered;
    return [...filtered].sort((a, b) => {
      const at = new Date(a.soldAt || 0).getTime();
      const bt = new Date(b.soldAt || 0).getTime();
      return at - bt;
    });
  }, [allRows, sortAscending, filterMode, guides, noRefundNoGift, selectedGuideId]);

  const exportActions = useMemo(() => {
    const rows = visibleRows || [];
    if (!rows.length) return null;
    /*
    const mrMoonGuideIds = new Set(
      (guides || [])
        .filter((g) => String(g.name || '').toLowerCase() === 'mr.moon')
        .map((g) => String(g.id))
    );
    */
    const brandFromCode = (code) => {
      const parts = String(code || '').split('-');
      const brandCode = String(parts[2] || '').trim();
      if (!brandCode) return '';
      const arr = codePartsSeed.brand || [];
      const hit = arr.find((i) => i.code === brandCode);
      const label = String(hit?.label || brandCode).trim();
      return label === 'NoBrand' ? 'nobrand' : label;
    };
    const columns = [
      { key: 'no', header: 'no' },
      { key: 'date', header: 'date' },
      { key: 'time', header: 'time' },
      { key: 'code', header: 'code' },
      { key: 'size', header: 'size' },
      { key: 'color', header: 'color' },
      { key: 'qty', header: 'qty' },
      { key: 'brand', header: 'brand' },
      { key: 'price', header: 'price' },
      { key: 'commission', header: 'comm.' },
    ];
    const csvRows = rows.map((row, index) => {
      const isRefunded = Boolean(row?.isRefunded) || Boolean(row?.refundedAt);
      const original = Number(row.unitPricePhp || 0);
      const discounted = row.discountUnitPricePhp != null ? Number(row.discountUnitPricePhp) : null;
      const isDiscounted = discounted !== null && discounted !== original;
      const finalUnitRaw = isDiscounted ? discounted : original;
      const finalUnit = isRefunded ? 0 : finalUnitRaw;
      const qty = Number(row.qty || 0) || 0;
      const qtyForTotal = isRefunded ? 0 : qty;
      const commission = Number(row.commission || 0);
      const commissionForTotal = isRefunded ? 0 : commission;
      // const isMrMoon = row.guideId != null && mrMoonGuideIds.has(String(row.guideId));
      const lineTotalForTotal = finalUnit * qtyForTotal;
      const s = String(row.soldAt || '').trim();
      const dateHit = s.match(/\d{4}-\d{2}-\d{2}/);
      const timeHit = s.match(/(\d{2}:\d{2})/);
      const dateRaw = dateHit ? dateHit[0] : '';
      let dateDisp = dateRaw;
      let timeDisp = timeHit ? timeHit[0] : '';
      if (dateRaw) {
        const [y, m, d] = dateRaw.split('-').map(Number);
        const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
        const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const dow = days[dt.getUTCDay()] || '';
        const mm = String(m || '').padStart(2, '0');
        const dd = String(d || '').padStart(2, '0');
        dateDisp = `${mm}-${dd} ${dow}`.trim();
      }
      return {
        no: index + 1,
        date: dateDisp,
        time: timeDisp,
        code: row.code,
        size: row.sizeDisplay,
        color: row.color || '',
        qty: qtyForTotal,
        brand: brandFromCode(row.code),
        price: lineTotalForTotal.toLocaleString('en-US'),
        commission: commissionForTotal > 0 ? commissionForTotal.toLocaleString('en-US') : '-',
      };
    });
    return (
      <ExportActions
        key="sales-csv"
        columns={columns}
        rows={csvRows}
        filename="sales-history.csv"
        gdriveName="sales-history.csv"
        showDrive={false}
      />
    );
  }, [visibleRows]);

  const summary = useMemo(() => {
    const rows = visibleRows || [];
    const itemCount = rows.length;

    const { totalQty, totalAmount, txCount, totalCommission } = rows.reduce(
      (acc, r) => {
        const isRefunded = Boolean(r?.isRefunded) || Boolean(r?.refundedAt);
        const original = Number(r?.unitPricePhp || 0) || 0;
        const discounted = r?.discountUnitPricePhp != null ? Number(r.discountUnitPricePhp) : null;
        const isDiscounted = discounted !== null && discounted !== original;
        const finalUnitRaw = isDiscounted ? discounted : original;
        const finalUnit = isRefunded ? 0 : finalUnitRaw;
        const qty = Number(r?.qty || 0) || 0;
        const qtyForTotal = isRefunded ? 0 : qty;
        const comm = Number(r?.commission || 0) || 0;
        const txKey = String(r?.saleGroupId || '').trim() || String(r?.soldAt || '').trim();
        const txKeys = acc.txKeys;
        if (txKey) txKeys.add(txKey);
        return {
          totalQty: acc.totalQty + qtyForTotal,
          totalAmount: acc.totalAmount + recognizedRevenue(r.code, finalUnit * qtyForTotal),
          totalCommission: acc.totalCommission + (isRefunded ? 0 : comm),
          txCount: txKeys.size,
          txKeys,
        };
      },
      { totalQty: 0, totalAmount: 0, totalCommission: 0, txCount: 0, txKeys: new Set() }
    );

    return { itemCount, totalQty, totalAmount, totalCommission, txCount };
  }, [visibleRows]);

  const cardActions = useMemo(() => {
    const actions = [
      <div key="guide-filter" ref={guideMenuRef} style={{ position: 'relative', minWidth: 160 }}>
        <button
          ref={guideButtonRef}
          type="button"
          className="btn outline sm"
          onClick={() => {
            const rect = guideButtonRef.current?.getBoundingClientRect();
            if (rect) {
              setGuideMenuPosition({
                top: rect.bottom + 6,
                left: rect.left,
                width: rect.width,
              });
            }
            setGuideMenuOpen((prev) => !prev);
          }}
          aria-haspopup="listbox"
          aria-expanded={guideMenuOpen}
          style={{
            width: '100%',
            minWidth: 160,
            justifyContent: 'space-between',
            background: '#000',
            color: 'var(--gold)',
            borderColor: 'var(--gold)',
            padding: '0 10px 0 12px',
            cursor: 'pointer',
          }}
        >
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {selectedGuideLabel}
          </span>
          <span
            style={{
              color: 'var(--gold)',
              fontSize: 10,
              transform: guideMenuOpen ? 'rotate(180deg)' : 'none',
              transition: 'transform 0.2s ease',
            }}
          >
            ▼
          </span>
        </button>
      </div>,
      <Button
        key="mr-moon-toggle"
        type="button"
        onClick={() => {
          setSelectedGuideId('');
          setFilterMode((prev) => (prev === 'mr-moon' ? 'all' : 'mr-moon'));
        }}
        size="sm"
        variant={filterMode === 'mr-moon' ? 'primary' : 'outline'}
        style={{ minWidth: 90 }}
      >
        Mr.Moon
      </Button>,
      <Button
        key="kakao-toggle"
        type="button"
        onClick={() => {
          setSelectedGuideId('');
          setFilterMode((prev) => (prev === 'kakao' ? 'all' : 'kakao'));
        }}
        size="sm"
        variant={filterMode === 'kakao' ? 'primary' : 'outline'}
        style={{ minWidth: 90 }}
      >
        Kakao
      </Button>,
      <Button
        key="no-guide-toggle"
        type="button"
        onClick={() => {
          setSelectedGuideId('');
          setFilterMode((prev) => (prev === 'no-guide' ? 'all' : 'no-guide'));
        }}
        size="sm"
        variant={filterMode === 'no-guide' ? 'primary' : 'outline'}
        style={{ minWidth: 90 }}
      >
        NoGuide
      </Button>,
      <Button
        key="nowtravel-toggle"
        type="button"
        onClick={() => {
          setSelectedGuideId('');
          setFilterMode((prev) => (prev === 'nowtravel' ? 'all' : 'nowtravel'));
        }}
        size="sm"
        variant={filterMode === 'nowtravel' ? 'primary' : 'outline'}
        style={{ minWidth: 90 }}
      >
        NowTravel
      </Button>,
      <Button
        key="refund-gift-toggle"
        type="button"
        onClick={() => setNoRefundNoGift((prev) => !prev)}
        size="sm"
        variant={noRefundNoGift ? 'primary' : 'outline'}
        style={{ minWidth: 120 }}
      >
        No Refund & No Gift
      </Button>,
      <Button
        key="ella-toggle"
        type="button"
        onClick={() => {
          setSelectedGuideId('');
          setFilterMode((prev) => (prev === 'no-ella' ? 'all' : 'no-ella'));
        }}
        size="sm"
        variant="outline"
        title="No Ella Sales"
        className="group transition-colors"
        style={{
          width: '32px',
          height: '32px',
          padding: '2px',
          minWidth: '32px',
          flex: '0 0 32px',
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: filterMode === 'no-ella' ? 'var(--gold)' : 'transparent',
          borderColor: filterMode === 'no-ella' ? 'var(--gold)' : 'transparent',
        }}
      >
        <div
          className="transition-colors"
          style={{
            width: '100%',
            height: '100%',
            backgroundColor: filterMode === 'no-ella' ? '#000000' : 'var(--gold)',
            mask: `url(${ellaIcon}) no-repeat center / contain`,
            WebkitMask: `url(${ellaIcon}) no-repeat center / contain`,
          }}
          onMouseEnter={(e) => {
            if (filterMode !== 'no-ella') {
              e.currentTarget.style.backgroundColor = '#000000';
              e.currentTarget.parentElement.style.backgroundColor = 'var(--gold)';
            }
          }}
          onMouseLeave={(e) => {
            if (filterMode !== 'no-ella') {
              e.currentTarget.style.backgroundColor = 'var(--gold)';
              e.currentTarget.parentElement.style.backgroundColor = 'transparent';
            }
          }}
        />
      </Button>,
    ];
    if (exportActions) {
      actions.push(exportActions);
      actions.push(
        <Button
          key="ascending-toggle"
          type="button"
          onClick={() => setSortAscending((prev) => !prev)}
          size="sm"
          variant={sortAscending ? 'primary' : 'outline'}
          icon={sortAscending ? 'arrowup' : 'arrowdown'}
          title={sortAscending ? 'Ascending' : 'Descending'}
          aria-label={sortAscending ? 'Ascending' : 'Descending'}
          style={{
            width: '32px',
            height: '32px',
            minWidth: '32px',
            flex: '0 0 32px',
            borderRadius: '50%',
            padding: 0,
          }}
        />
      );
    }
    return actions;
  }, [
    sortAscending,
    filterMode,
    noRefundNoGift,
    exportActions,
    guideFilterOptions,
    selectedGuideId,
    guideMenuOpen,
    selectedGuideLabel,
  ]);

  const guideMenu =
    guideMenuOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={guideMenuRef}
            role="listbox"
            aria-label="Guide filter"
            style={{
              position: 'fixed',
              top: guideMenuPosition.top,
              left: guideMenuPosition.left,
              zIndex: 9999,
              width: guideMenuPosition.width,
              maxHeight: 260,
              overflowY: 'auto',
              background: '#000',
              border: '1px solid var(--gold)',
              borderRadius: 14,
              boxShadow: '0 10px 24px rgba(0,0,0,0.45)',
              padding: 6,
            }}
          >
            {[{ value: '__ALL_GUIDES__', label: 'guide(All)' }, ...guideFilterOptions].map((option) => {
              const isSelected = option.value === selectedGuideId;
              return (
                <button
                  key={option.value || '__guide_all__'}
                  type="button"
                  onClick={() => {
                    setSelectedGuideId(option.value);
                    setFilterMode('all');
                    setGuideMenuOpen(false);
                  }}
                  style={{
                    width: '100%',
                    border: 'none',
                    background: isSelected ? 'var(--gold)' : '#000',
                    color: isSelected ? '#000' : 'var(--gold)',
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 10,
                    cursor: 'pointer',
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                  onMouseEnter={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.background = 'var(--gold)';
                      e.currentTarget.style.color = '#000';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (!isSelected) {
                      e.currentTarget.style.background = '#000';
                      e.currentTarget.style.color = 'var(--gold)';
                    }
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>,
          document.body
        )
      : null;

  return (
    <div className="page-container">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Sales History</h2>
        {hasPendingSales && autoSyncFinished && <Button variant="outline" size="sm" type="button" onClick={syncPending} disabled={syncingPending || !isBrowserOnline()} loading={syncingPending}>🔄 Sync</Button>}
      </div>

      <div style={{ marginBottom: 12 }}>
        <div
          style={{
            display: 'flex',
            gap: 12,
            flexWrap: 'wrap',
            marginBottom: 8,
            alignItems: 'center',
          }}
        >
          <div className="date-controls" style={{ flexWrap: 'nowrap' }}>
            <div className="date-control">
              <span className="date-control-label" style={{ color: 'var(--gold-soft)' }}>
                Date
              </span>
              <div className="date-control-box">
                <DateInput
                  ref={quickDateRef}
                  className="input-field date-control-input"
                  value={quickDate}
                  onChange={(e) => {
                    const v = e.target.value;
                    setQuickDate(v);
                    if (v) {
                      setFromInput(v);
                      setToInput(v);
                      setSortAscending(true);
                      setFilters((prev) => ({ ...prev, fromDate: v, toDate: v }));
                    }
                  }}
                  onClick={() => {
                    try {
                      quickDateRef.current?.showPicker?.();
                    } catch {
                      void 0;
                    }
                  }}
                />
              </div>
            </div>
            <div className="date-control">
              <span className="date-control-label">From</span>
              <div className="date-control-box">
                <DateInput
                  ref={fromInputRef}
                  className="input-field date-control-input"
                  value={fromInput}
                  onChange={(e) => {
                    const v = e.target.value;
                    setFromInput(v);
                    setQuickDate('');
                    setFilters((prev) => ({ ...prev, fromDate: v || '' }));
                  }}
                  onClick={() => {
                    try {
                      fromInputRef.current?.showPicker?.();
                    } catch {
                      void 0;
                    }
                  }}
                />
              </div>
            </div>
            <div className="date-control">
              <span className="date-control-label">To</span>
              <div className="date-control-box">
                <DateInput
                  ref={toInputRef}
                  className="input-field date-control-input"
                  value={toInput}
                  onChange={(e) => {
                    const v = e.target.value;
                    setToInput(v);
                    setQuickDate('');
                    setFilters((prev) => ({ ...prev, toDate: v || '' }));
                  }}
                  onClick={() => {
                    try {
                      toInputRef.current?.showPicker?.();
                    } catch {
                      void 0;
                    }
                  }}
                />
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <Button
              type="button"
              onClick={setAllRange}
              size="sm"
              variant="outline"
              style={{ height: 28, padding: '0 10px', fontSize: 11, minWidth: 50 }}
            >
              All
            </Button>
            <Button
              type="button"
              onClick={setTodayRange}
              size="sm"
              variant="outline"
              style={{ height: 28, padding: '0 10px', fontSize: 11, minWidth: 50 }}
            >
              Today
            </Button>
            <Button
              type="button"
              onClick={setWeekRange}
              size="sm"
              variant="outline"
              style={{ height: 28, padding: '0 10px', fontSize: 11, minWidth: 50 }}
            >
              Week
            </Button>
            <Button
              type="button"
              onClick={setMonthRange}
              size="sm"
              variant="outline"
              style={{ height: 28, padding: '0 10px', fontSize: 11, minWidth: 50 }}
            >
              Month
            </Button>
            <Button
              type="button"
              onClick={() => setFilterMode((prev) => (prev === 'ella' ? 'all' : 'ella'))}
              size="sm"
              variant={filterMode === 'ella' ? 'primary' : 'outline'}
              title="Ella Only"
              style={{
                height: 28,
                width: 28,
                minWidth: 28,
                padding: 0,
                borderRadius: '50%',
                fontSize: 14,
                lineHeight: 1,
              }}
            >
              {filterMode === 'ella' ? '❤️' : '♡'}
            </Button>
            <Button
              type="button"
              onClick={() => setFilterMode((prev) => (prev === 'judy' ? 'all' : 'judy'))}
              size="sm"
              variant={filterMode === 'judy' ? 'primary' : 'outline'}
              title="JUDY Only"
              aria-label="JUDY Only"
              aria-pressed={filterMode === 'judy'}
              style={{ height: 28, width: 28, minWidth: 28, padding: 0, borderRadius: '50%', fontSize: 14, lineHeight: 1 }}
            >
              🌳
            </Button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            minWidth: 0,
            flexWrap: 'nowrap',
          }}
        >
          <input
            type="text"
            placeholder="Search by product code/name/size (partial)"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applySearch();
            }}
            style={{ flex: '1 1 0', minWidth: 0 }}
          />
          <Button
            type="button"
            onClick={applySearch}
            variant="primary"
            title="Search"
            icon="search"
            iconSize={16}
            style={{
              width: '30px',
              height: '30px',
              minWidth: '30px',
              flex: '0 0 30px',
              borderRadius: '50%',
              padding: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          />
          <Button
            type="button"
            onClick={setTotalRange}
            size="sm"
            variant="outline"
            title="Total (Since Open)"
            style={{
              height: 30,
              padding: '0 8px',
              fontSize: 11,
              minWidth: 'unset',
              width: 'fit-content',
            }}
          >
            Total
          </Button>
          <Button
            type="button"
            onClick={resetSearch}
            size="sm"
            variant="outline"
            title="Reset"
            icon="reset"
          />
        </div>
      </div>

      <Card
        title={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Sales Records</span>
            <span style={{ fontSize: '0.9em', fontWeight: 'normal', color: 'var(--text-muted)' }}>
              Total: {summary.txCount} tx / {summary.itemCount} items / {summary.totalQty} qty /{' '}
              <span style={{ color: 'var(--gold-soft)', fontWeight: 'bold' }}>
                {summary.totalAmount.toLocaleString()} PHP
              </span>
              {filterMode === 'nowtravel' ? (
                <span style={{ marginLeft: 10 }}>
                  Comm:{' '}
                  <span style={{ color: 'var(--gold-soft)', fontWeight: 'bold' }}>
                    {Math.round(summary.totalCommission).toLocaleString()} PHP
                  </span>
                </span>
              ) : null}
            </span>
          </div>
        }
      >
        <div
          className="no-scrollbar"
          style={{
            display: 'flex',
            gap: 8,
            justifyContent: 'flex-end',
            marginBottom: 12,
            flexWrap: 'nowrap',
            overflowX: 'auto',
            overflowY: 'visible',
          }}
        >
          {cardActions}
        </div>
        <SalesTable rows={visibleRows} isLoading={isLoading} isError={isError} error={error} productThumbnails={productThumbnails} />
        {hasSelectedGuide && (
          <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '6px 24px', marginTop: 12, color: 'var(--gold-soft)', fontSize: 16, fontWeight: 700, textAlign: 'center' }}>
            <span>가이드 해당 날짜 커미션: {isLoading ? '조회 중...' : isError ? '조회 실패' : `${Math.round(summary.totalCommission).toLocaleString('en-US')} PHP`}</span>
            <span>미정산 커미션: {isUnsettledLoading ? '조회 중...' : isUnsettledError ? '조회 실패' : `${Math.round(unsettledGuideCommission).toLocaleString('en-US')} PHP`}</span>
          </div>
        )}
      </Card>
      {guideMenu}
    </div>
  );
}
