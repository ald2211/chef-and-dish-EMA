import { useAuth } from '@clerk/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { apiRequest, eventAllocationPageSchema } from '../../shared/api.js';

export function useEventAllocations(eventId: string, refreshInterval: number | false = false) {
  const { getToken } = useAuth();
  return useInfiniteQuery({
    queryKey: ['inventory', 'event-allocations', eventId],
    enabled: Boolean(eventId),
    initialPageParam: '',
    refetchInterval: refreshInterval,
    queryFn: async ({ pageParam }) => {
      const token = await getToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      const query = new URLSearchParams({ limit: '100' });
      if (pageParam) query.set('after', pageParam);
      return apiRequest(`/inventory/events/${eventId}/reservations?${query}`, token, eventAllocationPageSchema);
    },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
}
