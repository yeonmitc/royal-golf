import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchChecklistDaily,
  fetchChecklistDailyMonth,
  fetchChecklistSummary,
  upsertChecklistDaily,
  upsertChecklistSummary,
} from './checklistApi';

export function useChecklistMonth(year, month) {
  return useQuery({
    queryKey: ['checklist', 'month', year, month],
    queryFn: () => fetchChecklistSummary({ year, month }),
    staleTime: 1000 * 60 * 5,
  });
}

export function useUpsertChecklistMutation() {
  return useMutation({
    mutationFn: upsertChecklistSummary,
  });
}

export function useChecklistDaily(checkDate, options = {}) {
  return useQuery({
    queryKey: ['checklist', 'daily', checkDate],
    queryFn: () => fetchChecklistDaily(checkDate),
    networkMode: 'always',
    staleTime: 1000 * 15,
    ...options,
  });
}

export function useChecklistDailyMonth(year, month) {
  return useQuery({
    queryKey: ['checklist', 'daily-month', year, month],
    queryFn: () => fetchChecklistDailyMonth(year, month),
    networkMode: 'always',
    staleTime: 1000 * 15,
  });
}

export function useUpsertChecklistDailyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: upsertChecklistDaily,
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['checklist', 'daily', variables?.checkDate] });
      queryClient.invalidateQueries({ queryKey: ['checklist', 'daily-month'] });
    },
  });
}
