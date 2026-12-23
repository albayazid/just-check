import type { QueryClient } from '@tanstack/react-query';
import { useConversationStarterStore } from '@/stores/message-store';

export const conversationCachePolicy = {
  staleTime: 10 * 60_000,
  gcTime: 30 * 60_000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  retry: false,
} as const;

export function removeCachedHistory(
  client: QueryClient,
  { conversationIds, exceptUserId }: { conversationIds?: ReadonlySet<string>; exceptUserId?: string | null } = {},
) {
  for (const namespace of ['conversationMessages', 'conversationFeedback']) {
    client.removeQueries({
      queryKey: [namespace],
      predicate: ({ queryKey }) =>
        (!conversationIds || conversationIds.has(String(queryKey[2]))) && queryKey[1] !== exceptUserId,
    });
  }
}

export function removeCachedConversations(client: QueryClient, ids: string[]) {
  if (!ids.length) return;
  const conversationIds = new Set(ids);
  client.removeQueries({
    queryKey: ['conversation'],
    predicate: ({ queryKey }) => conversationIds.has(String(queryKey[1])),
  });
  removeCachedHistory(client, { conversationIds });
  const { starters, clearConversationStarter } = useConversationStarterStore.getState();
  for (const id of Object.keys(starters)) {
    if (conversationIds.has(id)) clearConversationStarter(id);
  }
}
