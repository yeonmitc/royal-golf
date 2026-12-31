// src/pages/GuidesPage.jsx
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useCallback, useMemo, useState } from 'react';
import Card from '../components/common/Card';
import DataTable from '../components/common/DataTable';
import Modal from '../components/common/Modal';
import Input from '../components/common/Input';
import { useToast } from '../context/ToastContext';
import { normalizeAppError } from '../utils/errorHandler';
import { sbSelect } from '../db/supabaseRest';
import {
  getGuideStats,
  getGuides,
  getGuideUnsettledSales,
  getSettlementHistory,
  settleGuideSales,
  manageCompanyGuide,
  deleteLocalGuide,
} from '../features/guides/guideApi';
import { useAdminStore } from '../store/adminStore';
import { isBrowserOnline } from '../features/offline/offlineDB';

const TYPE_BADGE = {
  regular: { bg: 'rgba(59,130,246,0.18)', color: '#93c5fd', label: 'Guide' },
  local: { bg: 'rgba(34,197,94,0.18)', color: '#86efac', label: 'Local Guide' },
};

function TypeBadge({ type }) {
  const badge = TYPE_BADGE[type] || TYPE_BADGE.regular;
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '2px 10px',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 600,
        background: badge.bg,
        color: badge.color,
      }}
    >
      {badge.label}
    </span>
  );
}

function isMrMoon(g) {
  return String(g.name || '')
    .toLowerCase()
    .replace(/[\s.]/g, '')
    .includes('mrmoon');
}

function isElla(g) {
  return String(g.name || '').toLowerCase().replace(/[\s.]/g, '') === 'ella';
}

function getRateLabel(g) {
  if (g.guide_type === 'local') return '10%';
  if (g.guide_type === 'regular') return '10%/20%';
  return '-';
}

export default function GuidesPage() {
  const { showToast, showToastTyped } = useToast();
  const queryClient = useQueryClient();

  const { data: guideStats, isLoading, isError: isGuideError } = useQuery({
    queryKey: ['guideStats'],
    queryFn: getGuideStats,
  });

  const { data: settlements, isLoading: isLoadingSettlements } = useQuery({
    queryKey: ['settlementHistory'],
    queryFn: () => getSettlementHistory(),
  });

  const { data: allSettlements, isLoading: isLoadingAllSettlements } = useQuery({
    queryKey: ['guideSettlementTotals'],
    queryFn: async () => {
      const all = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await sbSelect('guide_commission_settlements', {
          select: 'id, guide_id, amount, paid_at, note, created_at',
          order: { column: 'created_at', ascending: false }, limit: 1000, offset,
        });
        all.push(...(page || []));
        if (!page || page.length < 1000) return all;
      }
    },
  });

  const { data: guideSales = [], isLoading: isLoadingGuideSales } = useQuery({
    queryKey: ['guideSalesTotals'],
    queryFn: async () => {
      const sales = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await sbSelect('sales', {
          select: 'price,qty,sold_at,refunded_at,free_gift,sale_group_id',
          order: { column: 'sold_at', ascending: false }, limit: 1000, offset,
        });
        sales.push(...(page || []));
        if (!page || page.length < 1000) break;
      }
      const groupGuideMap = new Map();
      for (let offset = 0; ; offset += 1000) {
        const page = await sbSelect('sale_groups', {
          select: 'id,guide_id', order: { column: 'sold_at', ascending: false }, limit: 1000, offset,
        });
        (page || []).forEach((group) => groupGuideMap.set(group.id, group.guide_id));
        if (!page || page.length < 1000) break;
      }
      return sales.map((sale) => ({ ...sale, guide_id: groupGuideMap.get(sale.sale_group_id) }));
    },
  });

  const guideNameMap = useMemo(() => {
    const map = {};
    (guideStats || []).forEach((g) => {
      map[g.guide_id] = g.name;
    });
    return map;
  }, [guideStats]);

  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active');
  const [newGuideName, setNewGuideName] = useState('');
  const [showAddGuide, setShowAddGuide] = useState(false);
  const [guideAction, setGuideAction] = useState(null);
  const [guideActionError, setGuideActionError] = useState('');
  const [rankingYear, setRankingYear] = useState(() => String(new Date().getFullYear()));
  const [selectedRankingMonth, setSelectedRankingMonth] = useState(() => String(new Date().getMonth() + 1).padStart(2, '0'));
  const [selectedGuide, setSelectedGuide] = useState(null);
  const [selectedGroupIds, setSelectedGroupIds] = useState(new Set());
  const [expandedDateKey, setExpandedDateKey] = useState(null);
  const [showConfirm, setShowConfirm] = useState(false);

  const { mutate: saveGuide, isPending: isSavingGuide } = useMutation({
    mutationFn: async ({ action, guideId, name }) => {
      if (!isBrowserOnline()) throw new Error('OFFLINE');
      const admin = useAdminStore.getState();
      if (!admin.isAuthorized()) throw new Error('ADMIN_AUTH_REQUIRED');
      if (action === 'deleteLocal') {
        await deleteLocalGuide({ guideId, password: admin.adminPassword });
      } else {
        await manageCompanyGuide({ action, guideId, name, password: admin.adminPassword });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['guideStats'] });
      void getGuides({ refresh: true }).then((refreshed) => {
        queryClient.setQueryData(['guides'], refreshed);
        queryClient.setQueryData(['guides', 'active'], refreshed);
      }).catch(() => {
        queryClient.invalidateQueries({ queryKey: ['guides'] });
      });
      setShowAddGuide(false);
      setGuideAction(null);
      setNewGuideName('');
      setGuideActionError('');
      showToast('가이드 목록이 저장되었습니다.');
    },
    onError: (error) => {
      const message = String(error?.message || '');
      setGuideActionError(
        /manage_company_guide|delete_local_guide/.test(message) && /schema cache|could not find/i.test(message)
          ? '가이드 관리 DB 업데이트가 아직 적용되지 않았습니다. 관리자 로그인 문제는 아닙니다.'
          : message === 'GUIDE_NAME_EXISTS' ? '같은 이름의 회사 가이드가 이미 있습니다.'
            : message === 'GUIDE_HAS_UNSETTLED_BALANCE' ? '미정산금이 있어 삭제할 수 없습니다. 먼저 정산해 주세요.'
              : message === 'OFFLINE' ? '온라인 연결 후 다시 시도해 주세요.'
                : message === 'ADMIN_AUTH_REQUIRED' ? '관리자 인증을 다시 확인해 주세요.'
                  : '가이드 저장에 실패했습니다. 서버 연결 상태를 확인해 주세요.'
      );
    },
  });

  // Unsettled sale groups for selected guide
  const { data: unsettledGroups, isLoading: isLoadingSales } = useQuery({
    queryKey: ['unsettledSales', selectedGuide?.guide_id],
    queryFn: () => getGuideUnsettledSales(selectedGuide.guide_id),
    enabled: !!selectedGuide,
  });

  const { mutateAsync: doSettle, isPending: isSettling } = useMutation({
    mutationFn: ({ guideId, groupIds }) => settleGuideSales(guideId, groupIds),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['guideStats'] });
      queryClient.invalidateQueries({ queryKey: ['settlementHistory'] });
      queryClient.invalidateQueries({ queryKey: ['guideSettlementTotals'] });
      queryClient.invalidateQueries({ queryKey: ['guideSalesTotals'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSales'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSalesAmounts'] });
      showToast('정산이 완료되었습니다.');
      setShowConfirm(false);
      setSelectedGuide(null);
      setSelectedGroupIds(new Set());
      setExpandedDateKey(null);
    },
    onError: (e) => {
      console.error(e);
      showToastTyped(normalizeAppError(e, { code: 'GUIDE_UPDATE_FAILED', fallbackMessage: 'Settlement could not be completed.' }));
    },
  });

  const groups = unsettledGroups || [];
  const unsettledGroupIds = useMemo(
    () => [...new Set(groups.map((group) => group.sale_group_id).filter(Boolean))].sort(),
    [groups],
  );
  const { data: unsettledSaleRows = [], isLoading: isLoadingUnsettledSaleRows } = useQuery({
    queryKey: ['unsettledSalesAmounts', selectedGuide?.guide_id, unsettledGroupIds],
    enabled: !!selectedGuide && unsettledGroupIds.length > 0,
    queryFn: async () => {
      const sales = [];
      for (let i = 0; i < unsettledGroupIds.length; i += 100) {
        const ids = unsettledGroupIds.slice(i, i + 100);
        const inValue = `(${ids.map((id) => `"${id}"`).join(',')})`;
        for (let offset = 0; ; offset += 1000) {
          const page = await sbSelect('sales', {
            select: 'sale_group_id,code,price,qty,refunded_at,free_gift',
            filters: [{ column: 'sale_group_id', op: 'in', value: inValue }],
            limit: 1000,
            offset,
          });
          sales.push(...(page || []));
          if (!page || page.length < 1000) break;
        }
      }
      const codes = [...new Set(sales.map((sale) => String(sale.code || '').trim()).filter(Boolean))];
      const products = [];
      for (let i = 0; i < codes.length; i += 100) {
        const escapedCodes = codes.slice(i, i + 100).map((code) => `"${code.replace(/"/g, '\\"')}"`);
        const page = await sbSelect('products', {
          select: 'code,name',
          filters: [{ column: 'code', op: 'in', value: `(${escapedCodes.join(',')})` }],
        });
        products.push(...(page || []));
      }
      const names = new Map(products.map((product) => [product.code, product.name]));
      return sales.map((sale) => ({
        ...sale,
        product_name: names.get(sale.code) || '',
        sales_amount: (Number(sale.price) || 0) * (Number(sale.qty) || 0),
      }));
    },
  });

  // 날짜별 그룹화
  const groupedDates = useMemo(() => {
    const map = {};
    const salesByGroup = {};
    const productsByGroup = {};
    unsettledSaleRows.forEach((sale) => {
      if (sale.refunded_at || sale.free_gift) return;
      salesByGroup[sale.sale_group_id] = (salesByGroup[sale.sale_group_id] || 0)
        + (Number(sale.sales_amount) || 0);
      const code = String(sale.code || '').trim();
      if (!code) return;
      if (!productsByGroup[sale.sale_group_id]) {
        productsByGroup[sale.sale_group_id] = {};
      }
      const product = productsByGroup[sale.sale_group_id][code] || {
        code,
        name: sale.product_name || '',
        qty: 0,
        amount: 0,
        commission: 0,
      };
      product.qty += Number(sale.qty) || 0;
      product.amount += Number(sale.sales_amount) || 0;
      if (!product.name && sale.product_name) product.name = sale.product_name;
      productsByGroup[sale.sale_group_id][code] = product;
    });
    groups.forEach((g) => {
      const dateKey = g.sold_at ? String(g.sold_at).match(/\d{4}-\d{2}-\d{2}/)?.[0] || 'unknown' : 'unknown';
      if (!map[dateKey]) {
        map[dateKey] = { dateKey, soldAt: g.sold_at, salesAmount: 0, commission: 0, itemCount: 0, groupIds: [] };
      }
      map[dateKey].salesAmount += salesByGroup[g.sale_group_id] || 0;
      map[dateKey].commission += Number(g.guide_commission) || 0;
      map[dateKey].itemCount += Number(g.item_count) || 0;
      map[dateKey].groupIds.push(g.sale_group_id);
      Object.values(productsByGroup[g.sale_group_id] || {}).forEach((product) => {
        const groupSales = salesByGroup[g.sale_group_id] || 0;
        const productCommission = groupSales > 0
          ? (Number(g.guide_commission) || 0) * product.amount / groupSales
          : 0;
        map[dateKey].productsByCode ||= {};
        const current = map[dateKey].productsByCode[product.code] || {
          ...product,
          qty: 0,
          amount: 0,
          commission: 0,
        };
        current.qty += product.qty;
        current.amount += product.amount;
        current.commission += productCommission;
        if (!current.name && product.name) current.name = product.name;
        map[dateKey].productsByCode[product.code] = current;
      });
    });
    return Object.values(map)
      .map((date) => ({
        ...date,
        products: Object.values(date.productsByCode || {})
          .sort((a, b) => a.code.localeCompare(b.code)),
      }))
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }, [groups, unsettledSaleRows]);

  const selectedItems = useMemo(
    () => groupedDates.filter((d) => selectedGroupIds.has(d.dateKey)),
    [groupedDates, selectedGroupIds],
  );

  const totalCommission = useMemo(
    () => selectedItems.reduce((sum, d) => sum + d.commission, 0),
    [selectedItems],
  );

  // 선택된 날짜의 모든 sale_group_id 수집
  const selectedSaleGroupIds = useMemo(
    () => selectedItems.flatMap((d) => d.groupIds),
    [selectedItems],
  );

  const handleToggle = useCallback((dateKey) => {
    setSelectedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(dateKey)) next.delete(dateKey);
      else next.add(dateKey);
      return next;
    });
  }, []);

  const handleToggleAll = useCallback(() => {
    setSelectedGroupIds((prev) => {
      if (prev.size === groupedDates.length) return new Set();
      return new Set(groupedDates.map((d) => d.dateKey));
    });
  }, [groupedDates]);

  const handleSelectAll = useCallback(() => {
    setSelectedGroupIds(new Set(groupedDates.map((d) => d.dateKey)));
  }, [groupedDates]);

  const handleOpenSettle = useCallback((guide) => {
    setSelectedGuide(guide);
    setSelectedGroupIds(new Set());
    setExpandedDateKey(null);
    setShowConfirm(false);
  }, []);

  const handleClose = useCallback(() => {
    setSelectedGuide(null);
    setSelectedGroupIds(new Set());
    setExpandedDateKey(null);
    setShowConfirm(false);
  }, []);

  const handleConfirmSettle = async () => {
    if (!selectedGuide || selectedSaleGroupIds.length === 0) return;
    await doSettle({
      guideId: selectedGuide.guide_id,
      groupIds: selectedSaleGroupIds,
    });
  };

  // Exclude Mr.Moon and employees
  const visibleGuides = useMemo(() => {
    if (!guideStats) return [];
    return guideStats.filter((g) => {
      if (isMrMoon(g)) return false;
      if (isElla(g)) return false;
      if (g.guide_type === 'employee') return false;
      return true;
    });
  }, [guideStats]);

  const filteredGuides = useMemo(() => {
    return visibleGuides.filter((g) =>
      (statusFilter === 'active' ? g.is_active : !g.is_active)
      && (statusFilter !== 'inactive' || g.guide_type === 'regular')
      && (typeFilter === 'all' || g.guide_type === typeFilter)
    );
  }, [visibleGuides, typeFilter, statusFilter]);
  const unsettledTotal = visibleGuides.reduce((sum, guide) => sum + (Number(guide.balance) || 0), 0);

  const guideTotals = useMemo(() => {
    const totals = {};
    guideSales.forEach((sale) => {
      if (!sale.guide_id || sale.refunded_at || sale.free_gift) return;
      const amount = (Number(sale.price) || 0) * (Number(sale.qty) || 0);
      totals[sale.guide_id] = totals[sale.guide_id] || { sales: 0, settled: 0 };
      totals[sale.guide_id].sales += amount;
    });
    (allSettlements || []).forEach((settlement) => {
      totals[settlement.guide_id] = totals[settlement.guide_id] || { sales: 0, settled: 0 };
      totals[settlement.guide_id].settled += Number(settlement.amount) || 0;
    });
    return totals;
  }, [allSettlements, guideSales]);

  const monthlyGuideRankings = useMemo(() => {
    const totals = new Map();
    const guideIds = new Set(visibleGuides.filter((guide) => guide.is_active).map((guide) => String(guide.guide_id)));
    guideSales.forEach((sale) => {
      if (!sale.guide_id || !guideIds.has(String(sale.guide_id)) || !sale.sold_at || sale.refunded_at || sale.free_gift) return;
      const month = String(sale.sold_at).slice(0, 7);
      const key = `${month}::${sale.guide_id}`;
      totals.set(key, (totals.get(key) || 0) + (Number(sale.price) || 0) * (Number(sale.qty) || 0));
    });

    const byMonth = new Map();
    totals.forEach((amount, key) => {
      if (amount <= 0) return;
      const [month, guideId] = key.split('::');
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month).push({ guideId, amount });
    });

    return [...byMonth.entries()]
      .sort(([monthA], [monthB]) => monthB.localeCompare(monthA))
      .flatMap(([month, guides]) => guides
        .sort((a, b) => b.amount - a.amount)
        .map((guide, index) => ({
          id: `${month}-${guide.guideId}`,
          month,
          rank: index + 1,
          guide: guideNameMap[guide.guideId] || `ID: ${guide.guideId}`,
          amount: guide.amount.toLocaleString('en-US'),
        })));
  }, [guideNameMap, guideSales, visibleGuides]);

  const rankingYears = useMemo(() => (
    [...new Set(guideSales
      .map((sale) => String(sale.sold_at || '').slice(0, 4))
      .filter((year) => /^\d{4}$/.test(year)))]
      .concat(String(new Date().getFullYear()))
      .filter((year, index, years) => years.indexOf(year) === index)
      .sort((a, b) => b.localeCompare(a))
  ), [guideSales]);
  const activeRankingYear = rankingYear || rankingYears[0] || String(new Date().getFullYear());
  const selectedMonthRows = useMemo(() => monthlyGuideRankings.filter(
    (row) => row.month === `${activeRankingYear}-${selectedRankingMonth}`,
  ), [activeRankingYear, monthlyGuideRankings, selectedRankingMonth]);

  if (isLoading) {
    return <div className="p-8">Loading guides...</div>;
  }

  if (isGuideError) return <div className="p-8">가이드 목록을 불러오지 못했습니다. 새로고침해 주세요.</div>;

  return (
    <div className="p-4 max-w-5xl mx-auto space-y-6">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
        <h1 className="text-2xl font-bold text-gray-900">Guide Management</h1>
        <span style={{ color: 'var(--gold-soft)', fontSize: 15, fontWeight: 700 }}>
          미정산금 합계 {unsettledTotal.toLocaleString('en-US')}
        </span>
      </div>

      {/* Type Filter Tabs */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflowX: 'auto', whiteSpace: 'nowrap', marginBottom: 2 }}>
        {[
          { key: 'all', label: 'All' },
          { key: 'regular', label: 'Guide' },
          { key: 'local', label: 'Local Guide' },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setTypeFilter(tab.key)}
            style={{
              padding: '6px 16px',
              borderRadius: 999,
              border:
                typeFilter === tab.key
                  ? '1px solid rgba(212,175,55,0.6)'
                  : '1px solid var(--border-soft)',
              background: typeFilter === tab.key ? 'rgba(212,175,55,0.14)' : 'transparent',
              color: typeFilter === tab.key ? 'var(--gold-soft)' : 'var(--text-main)',
              fontWeight: typeFilter === tab.key ? 700 : 500,
              cursor: 'pointer',
              fontSize: 13,
            }}
          >
            {tab.label}
          </button>
        ))}
        <span aria-hidden="true" style={{ width: 1, height: 18, background: 'var(--border-soft)', flex: '0 0 auto' }} />
        {[['active', '활성'], ['inactive', '비활성']].map(([key, label]) => (
          <button key={key} type="button" aria-pressed={statusFilter === key}
            onClick={() => setStatusFilter(key)}
            style={{ padding: '6px 16px', borderRadius: 999, flex: '0 0 auto', fontSize: 13, fontWeight: statusFilter === key ? 700 : 500,
              cursor: 'pointer', border: statusFilter === key ? '1px solid rgba(212,175,55,0.6)' : '1px solid var(--border-soft)',
              background: statusFilter === key ? 'rgba(212,175,55,0.14)' : 'transparent',
              color: statusFilter === key ? 'var(--gold-soft)' : 'var(--text-main)' }}>
            {label}
          </button>
        ))}
        <button type="button" onClick={() => { setGuideActionError(''); setShowAddGuide(true); }}
          style={{ marginLeft: 'auto', padding: '6px 16px', borderRadius: 999, flex: '0 0 auto', fontSize: 13, fontWeight: 700,
            cursor: 'pointer', border: '1px solid rgba(212,175,55,0.6)', background: 'rgba(212,175,55,0.14)', color: 'var(--gold-soft)' }}>
          + 회사 가이드 추가
        </button>
      </div>

      {/* Guide Table */}
      <Card>
        <DataTable
          columns={[
            { key: 'name', header: '이름' },
            { key: 'type', header: '타입', className: 'text-center', tdClassName: 'text-center' },
            { key: 'salesTotal', header: '총 판매금', className: 'text-right', tdClassName: 'text-right font-mono' },
            { key: 'settledTotal', header: '총정산금', className: 'text-right', tdClassName: 'text-right font-mono' },
            { key: 'unsettledTotal', header: '미정산금', className: 'text-right', tdClassName: 'text-right font-mono font-bold' },
            { key: 'action', header: 'Action', className: 'text-center', tdClassName: 'text-center' },
          ]}
          rows={filteredGuides.map((g) => {
            const balance = Number(g.balance || 0);
            const disabled = balance <= 0 || !g.is_active;

            return {
              id: g.guide_id,
              name: g.name,
              type: <TypeBadge type={g.guide_type} />,
              salesTotal: isLoadingGuideSales ? '...' : (guideTotals[g.guide_id]?.sales || 0).toLocaleString('en-US'),
              settledTotal: isLoadingAllSettlements ? '...' : (guideTotals[g.guide_id]?.settled || 0).toLocaleString('en-US'),
              unsettledTotal: balance.toLocaleString('en-US'),
              action: (
                <div style={{ display: 'flex', gap: 6, justifyContent: 'center', whiteSpace: 'nowrap' }}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => handleOpenSettle(g)}
                  style={{
                    padding: '4px 12px',
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: disabled ? 'not-allowed' : 'pointer',
                    border: '1px solid rgba(212,175,55,0.4)',
                    background: 'transparent',
                    color: disabled ? 'var(--text-muted)' : 'var(--gold-soft)',
                    opacity: disabled ? 0.5 : 1,
                  }}
                >
                  정산하기
                </button>
                {['regular', 'local'].includes(g.guide_type) && (
                  <>
                    {g.guide_type === 'regular' && (
                    <button type="button" disabled={isSavingGuide} onClick={() => { setGuideActionError(''); setGuideAction({ guide: g, action: g.is_active ? 'deactivate' : 'restore' }); }}
                      style={{ padding: '4px 10px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                        border: '1px solid var(--border-soft)', background: 'transparent', color: 'var(--text-main)' }}>
                      {g.is_active ? '비활성화' : '복구'}
                    </button>
                    )}
                    <button type="button" disabled={isSavingGuide || balance > 0} title={balance > 0 ? '미정산금을 먼저 정산해 주세요.' : undefined}
                      onClick={() => { setGuideActionError(''); setGuideAction({ guide: g, action: g.guide_type === 'local' ? 'deleteLocal' : 'delete' }); }}
                      style={{ padding: '4px 10px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: balance > 0 ? 'not-allowed' : 'pointer',
                        border: '1px solid rgba(239,68,68,0.4)', background: 'transparent', color: balance > 0 ? 'var(--text-muted)' : '#fca5a5',
                        opacity: balance > 0 ? 0.5 : 1 }}>
                      삭제
                    </button>
                  </>
                )}
                </div>
              ),
            };
          })}
        />
      </Card>

      <Card title="월별 가이드 판매 순위">
        {isLoadingGuideSales ? (
          <div className="text-sm text-[var(--text-muted)]">Loading...</div>
        ) : (
          <>
            <div
              className="month-selector-controls mb-4 pb-1"
              style={{ display: 'flex', flexFlow: 'row nowrap', alignItems: 'center', gap: 12, overflowX: 'auto' }}
            >
              <select
                aria-label="순위 연도 선택"
                value={activeRankingYear}
                onChange={(event) => setRankingYear(event.target.value)}
                className="month-year-select shrink-0 rounded-full border border-[var(--border-soft)] bg-[var(--surface)] px-4 text-sm"
                style={{ width: 160, minWidth: 160, maxWidth: 160, height: 38, lineHeight: '20px', flex: '0 0 160px' }}
              >
                {rankingYears.map((year) => <option key={year} value={year}>{year}년</option>)}
              </select>
              <div
                className="month-selector-tags"
                role="group"
                aria-label="월 선택"
                style={{ display: 'flex', flexFlow: 'row nowrap', flex: '0 0 auto', gap: 8, marginBottom: 2 }}
              >
                {Array.from({ length: 12 }, (_, index) => {
                  const month = String(index + 1).padStart(2, '0');
                  const selected = selectedRankingMonth === month;
                  return (
                    <button
                      key={month}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedRankingMonth(month)}
                      className="month-selector-tag"
                      style={{
                        padding: '8px 14px',
                        borderRadius: 999,
                        border: selected ? '1px solid rgba(212,175,55,0.6)' : '1px solid var(--border-soft)',
                        background: selected ? 'rgba(212,175,55,0.14)' : 'transparent',
                        color: selected ? 'var(--gold-soft)' : 'var(--text-main)',
                        fontWeight: selected ? 700 : 500,
                        cursor: 'pointer',
                      }}
                    >
                      {index + 1}월
                    </button>
                  );
                })}
              </div>
            </div>
            {selectedRankingMonth && (
              <>
                <div aria-hidden="true" style={{ height: 2, minHeight: 2 }} />
                {selectedMonthRows.length === 0 ? (
                  <div className="text-sm text-[var(--text-muted)]">해당 월 판매 내역이 없습니다.</div>
                ) : (
                  <DataTable
                    columns={[
                      { key: 'guide', header: '가이드 이름' },
                      { key: 'amount', header: `${Number(selectedRankingMonth)}월 판매금`, className: 'text-right', tdClassName: 'text-right font-mono font-bold' },
                    ]}
                    rows={selectedMonthRows.map((row) => ({ id: row.id, guide: row.guide, amount: row.amount }))}
                  />
                )}
              </>
            )}
          </>
        )}
      </Card>

      {/* Settlement History */}
      <Card title="정산기록">
        {isLoadingSettlements ? (
          <div className="text-sm text-[var(--text-muted)]">Loading...</div>
        ) : !settlements || settlements.length === 0 ? (
          <div className="text-sm text-[var(--text-muted)]">No settlements yet.</div>
        ) : (
          <DataTable
            columns={[
              { key: 'date', header: 'Date' },
              { key: 'guide', header: 'Guide' },
              { key: 'amount', header: 'Amount', className: 'text-right', tdClassName: 'text-right font-mono' },
              { key: 'note', header: 'Note' },
            ]}
            rows={(settlements || []).map((s) => ({
              id: s.id,
              date: new Date(s.paid_at).toLocaleDateString(),
              guide: guideNameMap[s.guide_id] || `ID: ${s.guide_id}`,
              amount: Number(s.amount).toLocaleString('en-US'),
              note: s.note || '-',
            }))}
          />
        )}
      </Card>

      {/* Unsettled Sales Modal */}
      {selectedGuide && (
        <Modal
          open={true}
          title={`미정산 판매내역: ${selectedGuide.name}`}
          onClose={handleClose}
          size="content"
          containerStyle={{
            width: 'min(640px, calc(100vw - 32px))',
            height: 'fit-content',
            minHeight: 'unset',
            maxHeight: 'calc(100vh - 48px)',
            overflow: 'auto',
          }}
          footer={null}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 20 }}>
            {/* Guide Info */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <TypeBadge type={selectedGuide.guide_type} />
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Rate: {getRateLabel(selectedGuide)}
              </span>
            </div>

            {/* Sales Table */}
            {isLoadingSales ? (
              <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                Loading...
              </div>
            ) : groupedDates.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                미정산 판매내역이 없습니다.
              </div>
            ) : (
              <>
                <div style={{ overflowX: 'auto' }}>
                  <table
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      fontSize: 13,
                    }}
                  >
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-soft)' }}>
                        <th style={{ padding: '8px 6px', textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={selectedGroupIds.size === groupedDates.length && groupedDates.length > 0}
                            onChange={handleToggleAll}
                          />
                        </th>
                        <th style={{ padding: '8px 6px', textAlign: 'left' }}>판매일</th>
                        <th style={{ padding: '8px 6px', textAlign: 'right' }}>총 판매금</th>
                        <th style={{ padding: '8px 6px', textAlign: 'right' }}>커미션 금액 (10%/20%)</th>
                        <th style={{ padding: '8px 6px', textAlign: 'right' }}>항목수</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupedDates.map((d) => {
                        const checked = selectedGroupIds.has(d.dateKey);
                        return (
                          <Fragment key={d.dateKey}>
                            <tr
                              style={{
                              borderBottom: '1px solid var(--border-soft)',
                              background: checked ? 'rgba(212,175,55,0.06)' : 'transparent',
                              cursor: 'pointer',
                            }}
                            onClick={() => {
                              handleToggle(d.dateKey);
                              setExpandedDateKey((current) => current === d.dateKey ? null : d.dateKey);
                            }}
                          >
                            <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggle(d.dateKey)}
                                onClick={(e) => e.stopPropagation()}
                              />
                            </td>
                            <td style={{ padding: '8px 6px' }}>
                              {d.soldAt ? String(d.soldAt).match(/\d{4}-\d{2}-\d{2}/)?.[0] || '-' : '-'}
                            </td>
                            <td style={{ padding: '8px 6px', textAlign: 'right', fontFamily: 'monospace' }}>
                              {isLoadingUnsettledSaleRows ? '...' : d.salesAmount.toLocaleString('en-US')}
                            </td>
                            <td
                              style={{
                                padding: '8px 6px',
                                textAlign: 'right',
                                fontFamily: 'monospace',
                                fontWeight: 600,
                              }}
                            >
                              {d.commission.toLocaleString('en-US')}
                            </td>
                            <td style={{ padding: '8px 6px', textAlign: 'right' }}>
                              {d.itemCount}
                            </td>
                            </tr>
                            {expandedDateKey === d.dateKey && (
                              <tr key={`${d.dateKey}-products`}>
                                <td
                                  colSpan={5}
                                  style={{
                                    padding: '8px 10px 12px',
                                    borderBottom: '1px solid var(--border-soft)',
                                    background: 'rgba(212,175,55,0.035)',
                                  }}
                                >
                                  <div style={{ overflowX: 'auto' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                                      <thead>
                                        <tr style={{ borderBottom: '1px solid var(--border-soft)' }}>
                                          <th style={{ padding: '7px 6px', textAlign: 'left' }}>상품코드</th>
                                          <th style={{ padding: '7px 6px', textAlign: 'left' }}>제품명</th>
                                          <th style={{ padding: '7px 6px', textAlign: 'right' }}>수량</th>
                                          <th style={{ padding: '7px 6px', textAlign: 'right' }}>판매금액</th>
                                          <th style={{ padding: '7px 6px', textAlign: 'right' }}>커미션</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {d.products.map(({ code, name, qty, amount, commission }) => (
                                          <tr key={code} style={{ borderBottom: '1px solid var(--border-soft)' }}>
                                            <td style={{ padding: '7px 6px', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                                              {code}
                                            </td>
                                            <td style={{ padding: '7px 6px', minWidth: 100 }}>
                                              {name || '-'}
                                            </td>
                                            <td style={{ padding: '7px 6px', textAlign: 'right' }}>
                                              {qty.toLocaleString('en-US')}
                                            </td>
                                            <td style={{ padding: '7px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                              {amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                                            </td>
                                            <td style={{ padding: '7px 6px', textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap' }}>
                                              {(Math.floor(commission / 10) * 10).toLocaleString('en-US')}
                                            </td>
                                          </tr>
                                        ))}
                                        {d.products.length === 0 && (
                                          <tr>
                                            <td colSpan={5} style={{ padding: '10px 6px', textAlign: 'center', color: 'var(--text-muted)' }}>
                                              표시할 상품이 없습니다.
                                            </td>
                                          </tr>
                                        )}
                                      </tbody>
                                    </table>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Summary */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: 'rgba(212,175,55,0.06)',
                    border: '1px solid rgba(212,175,55,0.15)',
                    fontSize: 13,
                  }}
                >
                  <span>
                    선택된 건수: <strong>{selectedGroupIds.size}건</strong>
                  </span>
                  <span>
                    총 커미션: <strong style={{ color: 'var(--gold-soft)' }}>
                      {totalCommission.toLocaleString('en-US')}
                    </strong>
                  </span>
                </div>

                {/* Action Buttons */}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    style={{
                      flex: 1,
                      minHeight: 48,
                      borderRadius: 10,
                      border: '1px solid rgba(212,175,55,0.4)',
                      background: 'transparent',
                      color: 'var(--gold-soft)',
                      fontWeight: 700,
                      fontSize: 14,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    전체 정산
                  </button>
                  <button
                    type="button"
                    disabled={selectedGroupIds.size === 0 || isSettling}
                    onClick={() => setShowConfirm(true)}
                    style={{
                      flex: 1,
                      minHeight: 48,
                      borderRadius: 10,
                      border: '1px solid rgba(239,68,68,0.5)',
                      background: 'rgba(239,68,68,0.2)',
                      color: '#fca5a5',
                      fontWeight: 700,
                      fontSize: 14,
                      cursor: selectedGroupIds.size === 0 ? 'not-allowed' : 'pointer',
                      opacity: selectedGroupIds.size === 0 ? 0.5 : 1,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    선택 정산
                  </button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}

      {/* Settlement Confirmation Modal */}
      {showConfirm && selectedGuide && (
        <Modal
          open={true}
          title="정산 확인"
          onClose={() => setShowConfirm(false)}
          size="content"
          containerStyle={{
            width: 'min(400px, calc(100vw - 32px))',
            height: 'fit-content',
            minHeight: 'unset',
          }}
          footer={null}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 20 }}>
            <div
              style={{
                padding: '12px 16px',
                borderRadius: 12,
                background: 'rgba(239,68,68,0.08)',
                border: '1px solid rgba(239,68,68,0.2)',
                color: '#fca5a5',
                fontSize: 14,
              }}
            >
              <strong>{selectedGuide.name}</strong>의 선택된{' '}
              <strong>{selectedGroupIds.size}</strong>건에 대해 커미션{' '}
              <strong>{totalCommission.toLocaleString('en-US')}</strong>를 정산하시겠습니까?
            </div>
            <button
              type="button"
              onClick={handleConfirmSettle}
              disabled={isSettling}
              style={{
                width: '100%',
                minHeight: 48,
                borderRadius: 10,
                border: '1px solid rgba(239,68,68,0.5)',
                background: 'rgba(239,68,68,0.2)',
                color: '#fca5a5',
                fontWeight: 700,
                fontSize: 14,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {isSettling ? 'Processing...' : '정산 확인'}
            </button>
          </div>
        </Modal>
      )}
      <Modal open={showAddGuide} title="회사 가이드 추가" onClose={() => { if (!isSavingGuide) setShowAddGuide(false); }}
        footer={null}>
        <form onSubmit={(event) => {
          event.preventDefault();
          const name = newGuideName.trim().replace(/\s+/g, ' ');
          if (name.length < 2 || name.length > 80 || isSavingGuide) {
            setGuideActionError('이름은 2~80자로 입력해 주세요.');
            return;
          }
          setGuideActionError('');
          saveGuide({ action: 'create', name });
        }} style={{ padding: 20, display: 'grid', gap: 12 }}>
          <Input label="가이드 이름" value={newGuideName} maxLength={80}
            onChange={(event) => setNewGuideName(event.target.value)} autoComplete="off" />
          {guideActionError && <div role="alert" style={{ color: '#fca5a5' }}>{guideActionError}</div>}
          <button type="submit" disabled={isSavingGuide}
            style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid rgba(212,175,55,0.6)',
              background: 'rgba(212,175,55,0.14)', color: 'var(--gold-soft)', fontWeight: 700 }}>추가</button>
        </form>
      </Modal>

      <Modal open={!!guideAction} title="회사 가이드 관리"
        onClose={() => { if (!isSavingGuide) setGuideAction(null); }} footer={null}>
        <div style={{ padding: 20, display: 'grid', gap: 12 }}>
          <p>{guideAction?.guide.name} — {guideAction?.action === 'restore' ? '복구' : ['delete', 'deleteLocal'].includes(guideAction?.action) ? '삭제' : '비활성화'}하시겠습니까?</p>
          {['delete', 'deleteLocal'].includes(guideAction?.action) && <p>삭제 후 목록에서 숨겨집니다. 기존 판매·정산 기록은 유지됩니다.</p>}
          {guideActionError && <div role="alert" style={{ color: '#fca5a5' }}>{guideActionError}</div>}
          <button type="button" disabled={isSavingGuide} onClick={() => {
            if (!guideAction || isSavingGuide) return;
            setGuideActionError('');
            saveGuide({ action: guideAction.action, guideId: guideAction.guide.guide_id });
          }} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid rgba(212,175,55,0.6)',
            background: 'rgba(212,175,55,0.14)', color: 'var(--gold-soft)', fontWeight: 700 }}>
            {isSavingGuide ? '저장 중...' : '확인'}</button>
        </div>
      </Modal>
    </div>
  );
}
