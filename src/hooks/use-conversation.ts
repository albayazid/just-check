import { skipToken, useQuery } from '@tanstack/react-query';

export interface ConversationData {
  title: string | null;
  pinned_at: string | null;
  archived_at: string | null;
  is_temporary: boolean;
  folder_id?: string | null;
}

export async function fetchConversation(conversationId: string): Promise<ConversationData> {
  const response = await fetch(`/api/conversations/${conversationId}`, { cache: 'no-store' });
  if (!response.ok) throw new Error('Failed to fetch conversation');
  const data = await response.json();
  if (typeof data?.is_temporary !== 'boolean') throw new Error('Missing conversation privacy status');
  return data;
}

function conversationOptions(conversationId: string | null) {
  return {
    queryKey: ['conversation', conversationId],
    queryFn: conversationId ? () => fetchConversation(conversationId) : skipToken,
  } as const;
}

export function useConversation(conversationId: string | null) {
  return useQuery(conversationOptions(conversationId));
}

// The header owns the metadata request. Highlighting a folder in the sidebar
// should only observe its result, including changes made via Move to folder.
export function useCachedConversationFolder(conversationId: string | null) {
  return useQuery({
    ...conversationOptions(conversationId),
    enabled: false,
    select: (conversation: ConversationData) => conversation.is_temporary ? null : conversation.folder_id,
  }).data;
}
