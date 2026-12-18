// src/features/products/productHooks.js
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteProduct,
  getProductByCode,
  getProductInventoryList,
  getProductWithInventory,
  isProductCodeExists,
  renameProductCode,
  searchProducts,
  upsertProduct,
  updateProductMixColors,
  updateInventoryQuantities,
  toggleSlimFix,
  updateInventoryStatus,
  batchUpdateInventoryStatus,
  resetAllInventoryStatus,
  upsertErroStock,
  deleteErroStock,
  uploadProductPhoto,
  deleteProductPhoto,
} from './productApi';

/**
 * 단일 상품
 */
export function useProduct(code, options = {}) {
  const normalizedCode = String(code || '').trim();
  return useQuery({
    queryKey: ['products', 'detail', normalizedCode],
    queryFn: () => getProductByCode(normalizedCode),
    enabled: Boolean(normalizedCode),
    networkMode: 'always',
    staleTime: 0,
    gcTime: 5 * 60 * 1000,
    ...options,
  });
}

/**
 * 단일 상품 + 재고
 */
export function useProductWithInventory(code, options = {}) {
  const normalizedCode = String(code || '').trim();
  return useQuery({
    queryKey: ['products', 'withInventory', normalizedCode],
    queryFn: () => getProductWithInventory(normalizedCode),
    enabled: Boolean(normalizedCode),
    networkMode: 'always',
    staleTime: 0,
    gcTime: 5 * 60 * 1000,
    ...options,
  });
}

/**
 * 전체 상품 + 재고 리스트
 */
export function useProductInventoryList(options = {}) {
  return useQuery({
    queryKey: ['inventory', 'withProducts'],
    queryFn: () => getProductInventoryList({ preferServer: true }),
    networkMode: 'always',       // run query even when browser is offline, so IDB fallback works
    staleTime: 0,
    refetchOnMount: 'always',
    ...options,
  });
}

/**
 * 키워드 검색
 */
export function useProductSearch(keyword) {
  return useQuery({
    queryKey: ['products', 'search', keyword],
    queryFn: () => searchProducts(keyword),
  });
}

/**
 * 코드 중복 검사용 (ProductForm에서 사용 가능)
 */
export function useProductCodeExists(code) {
  return useQuery({
    queryKey: ['products', 'codeExists', code],
    queryFn: () => isProductCodeExists(code),
    enabled: !!code,
  });
}

/**
 * 상품 저장(추가/수정)
 */
export function useUpsertProductMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['products', 'upsert'],
    mutationFn: upsertProduct,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useUpdateProductMixColorsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['products', 'mix-colors'],
    mutationFn: updateProductMixColors,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['products'] }),
  });
}

export function useUpdateInventoryStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['inventory', 'updateStatus'],
    mutationFn: ({ code, status }) => updateInventoryStatus(code, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useBatchUpdateInventoryStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['inventory', 'batchUpdateStatus'],
    mutationFn: (changes) => batchUpdateInventoryStatus(changes),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useResetAllInventoryStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['inventory', 'resetAllStatus'],
    mutationFn: resetAllInventoryStatus,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useUpsertErroStockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['erroStock', 'upsert'],
    mutationFn: upsertErroStock,
    onMutate: async ({ code, memo }) => {
      // 1. Cancel any outgoing refetches
      await queryClient.cancelQueries({ queryKey: ['inventory'] });

      // 2. Snapshot the previous value
      const previousInventory = queryClient.getQueryData(['inventory', 'withProducts']);

      // 3. Optimistically update to the new value
      queryClient.setQueryData(['inventory', 'withProducts'], (old) => {
        if (!Array.isArray(old)) return old;
        return old.map((item) =>
          item.code === code
            ? {
                ...item,
                check_status: 'error',
                error_memo: memo,
                check_updated_at: new Date().toISOString(),
              }
            : item
        );
      });

      // Return a context object with the snapshotted value
      return { previousInventory };
    },
    onError: (err, variables, context) => {
      if (context?.previousInventory) {
        queryClient.setQueryData(['inventory', 'withProducts'], context.previousInventory);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useDeleteErroStockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['erroStock', 'delete'],
    mutationFn: deleteErroStock,
    onMutate: async (code) => {
      // 1. Cancel any outgoing refetches
      await queryClient.cancelQueries({ queryKey: ['inventory'] });

      // 2. Snapshot the previous value
      const previousInventory = queryClient.getQueryData(['inventory', 'withProducts']);

      // 3. Optimistically update to the new value
      queryClient.setQueryData(['inventory', 'withProducts'], (old) => {
        if (!Array.isArray(old)) return old;
        return old.map((item) =>
          item.code === code
            ? {
                ...item,
                check_status: 'unchecked',
                error_memo: '',
                check_updated_at: new Date().toISOString(),
              }
            : item
        );
      });

      return { previousInventory };
    },
    onError: (err, variables, context) => {
      if (context?.previousInventory) {
        queryClient.setQueryData(['inventory', 'withProducts'], context.previousInventory);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

/**
 * 상품 삭제
 */
export function useDeleteProductMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ['products', 'delete'],
    mutationFn: deleteProduct,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useUpdateInventoryMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['inventory', 'updateQuantities'],
    mutationFn: ({ code, changes }) => updateInventoryQuantities(code, changes),
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['products', 'withInventory', vars.code] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useToggleSlimFixMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['products', 'slimFix'],
    mutationFn: toggleSlimFix,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['products'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory'] }),
      ]);
    },
  });
}

export function useRenameProductCodeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['products', 'renameCode'],
    mutationFn: ({ oldCode, newCode }) => renameProductCode(oldCode, newCode),
    onSuccess: (_, vars) => {
      queryClient.removeQueries({ queryKey: ['products', 'detail', vars.oldCode] });
      queryClient.removeQueries({ queryKey: ['products', 'withInventory', vars.oldCode] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['sales'] });
    },
  });
}

/**
 * 상품 사진 업로드
 */
export function useUploadProductPhotoMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['products', 'uploadPhoto'],
    mutationFn: ({ code, file }) => uploadProductPhoto(code, file),
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['products', 'withInventory', vars.code] });
      queryClient.invalidateQueries({ queryKey: ['products', 'detail', vars.code] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

/**
 * 상품 사진 삭제
 */
export function useDeleteProductPhotoMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['products', 'deletePhoto'],
    mutationFn: (code) => deleteProductPhoto(code),
    onSuccess: (_, code) => {
      queryClient.invalidateQueries({ queryKey: ['products', 'withInventory', code] });
      queryClient.invalidateQueries({ queryKey: ['products', 'detail', code] });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}
