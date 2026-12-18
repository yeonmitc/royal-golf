// src/features/sales/salesHooks.js
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  checkoutCart,
  getSaleItemsBySaleId,
  getSalesHistoryFilteredResult,
  getSalesList,
  instantSale,
  processRefund,
  setSaleFreeGift,
  setSaleGroupGuide,
  setSaleTime,
} from './salesApiClient';

/**
 * 판매 헤더 리스트
 */
export function useSalesList() {
  return useQuery({
    queryKey: ['sales', 'list'],
    queryFn: getSalesList,
  });
}

/**
 * ✅ 판매 이력 (필터/검색 포함)
 * result: { hasAnySales: boolean, rows: [] }
 */
export function useSalesHistoryFiltered({ fromDate, toDate, query }) {
  return useQuery({
    queryKey: [
      'sales',
      'historyFlat',
      { fromDate: fromDate || '', toDate: toDate || '', query: query || '' },
    ],
    queryFn: () => getSalesHistoryFilteredResult({ fromDate, toDate, query }),
    networkMode: 'always', // IndexedDB history must load while offline.
    // Reuse the last successful result for three minutes on this device.
    staleTime: 3 * 60 * 1000,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
  });
}

/**
 * 단일 판매 상세
 */
export function useSaleDetail(saleId, options = {}) {
  return useQuery({
    queryKey: ['sales', 'detail', saleId],
    queryFn: () => getSaleItemsBySaleId(saleId),
    enabled: !!saleId,
    ...options,
  });
}

/**
 * 장바구니 결제용 mutation
 */
export function useCheckoutCartMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['sales', 'checkoutCart'],
    mutationFn: checkoutCart,
    networkMode: 'always',
    retry: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSales'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['offline', 'sales'] });
      queryClient.invalidateQueries({ queryKey: ['offline', 'meta'] });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['offline', 'sales'] });
      queryClient.invalidateQueries({ queryKey: ['offline', 'meta'] });
    },
  });
}

/**
 * 환불 처리 mutation
 */
export function useProcessRefundMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['sales', 'processRefund'],
    mutationFn: processRefund,
    networkMode: 'always',
    retry: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'historyFlat'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSales'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

/**
 * 즉시판매 mutation
 */
export function useInstantSaleMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['sales', 'instantSale'],
    mutationFn: instantSale,
    networkMode: 'always',
    retry: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSales'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['offline', 'sales'] });
      queryClient.invalidateQueries({ queryKey: ['offline', 'meta'] });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['offline', 'sales'] });
      queryClient.invalidateQueries({ queryKey: ['offline', 'meta'] });
    },
  });
}

export function useSetSaleFreeGiftMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['sales', 'setSaleFreeGift'],
    mutationFn: setSaleFreeGift,
    networkMode: 'always',
    retry: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSales'] });
    },
  });
}

export function useSetSaleGroupGuideMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['sales', 'setSaleGroupGuide'],
    mutationFn: (payload) => setSaleGroupGuide(payload),
    networkMode: 'always',
    retry: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'historyFlat'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSales'] });
    },
  });
}

export function useSetSaleTimeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['sales', 'setSaleTime'],
    mutationFn: (payload) => setSaleTime(payload),
    networkMode: 'always',
    retry: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'historyFlat'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSales'] });
    },
  });
}

export function useUpdateSalePriceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['sales', 'updateSalePrice'],
    mutationFn: (payload) => import('./salesApiClient').then((m) => m.updateSalePrice(payload)),
    networkMode: 'always',
    retry: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'historyFlat'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['unsettledSales'] });
    },
  });
}

export function useUpdateSaleItemColorMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['sales', 'updateItemColor'],
    mutationFn: (payload) => import('./salesApiClient').then((m) => m.updateSaleItemColor(payload)),
    networkMode: 'always',
    retry: 0,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales', 'historyFlat'] });
      queryClient.invalidateQueries({ queryKey: ['sales', 'list'] });
    },
    onError: (err) => {
      console.error('Color update failed:', err);
    },
  });
}
