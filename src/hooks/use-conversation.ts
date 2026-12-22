import { skipToken, useQuery } from '@tanstack/react-query';

export interface ConversationData {
  title: string | null;
  pinned_at: string | null;
  archived_at: string | null;
  is_temporary: boolean;
}

export async function fetchConversation(conversationId: string): Promise<ConversationData> {
  const response = await fetch(`/api/conversations/${conversationId}`, { cache: 'no-store' });
  if (!response.ok) throw new Error('Failed to fetch conversation');
  const data = await response.json();
  if (typeof data?.is_temporary !== 'boolean') throw new Error('Missing conversation privacy status');
  return data;
}

export function useConversation(conversationId: string | null) {
  return useQuery({
    queryKey: ['conversation', conversationId],
    queryFn: conversationId ? () => fetchConversation(conversationId) : skipToken,
  });
}
