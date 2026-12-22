import type { QueryClient } from '@tanstack/react-query';

export const conversationCachePolicy = {
  staleTime: 10 * 60_000,
  gcTime: 30 * 60_000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  retry: false,
} as const;

export function removeCachedHistory(
  client: QueryClient,
  { conversationId, exceptUserId }: { conversationId?: string; exceptUserId?: string | null } = {},
) {
  for (const namespace of ['conversationMessages', 'conversationFeedback']) {
    client.removeQueries({
      queryKey: [namespace],
      predicate: ({ queryKey }) =>
        (!conversationId || queryKey[2] === conversationId) && queryKey[1] !== exceptUserId,
    });
  }
}
