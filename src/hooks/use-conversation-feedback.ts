import { useMemo } from 'react';
import { skipToken, useMutation, useMutationState, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { conversationCachePolicy } from '@/lib/conversation-history/conversation-cache';
import { messageFeedbackSchema, type FeedbackChange, type MessageFeedback } from '@/lib/conversation-history/message-feedback';

type FeedbackByMessage = Record<string, MessageFeedback | null>;
type SavedFeedbackKey = readonly ['conversationFeedback', string, string];
const feedbackResponse = z.object({ feedback: z.record(z.string(), messageFeedbackSchema) });

// A read can outlive its original observer. Track confirmations on that query
// so a slower batch cannot undo a write, even after leaving and reopening.
const changesDuringRead = new WeakMap<object, FeedbackByMessage>();

async function fetchFeedback(client: QueryClient, queryKey: SavedFeedbackKey): Promise<FeedbackByMessage | null> {
  const query = client.getQueryCache().find({ queryKey });
  const confirmed: FeedbackByMessage = {};
  if (query) changesDuringRead.set(query, confirmed);
  try {
    const response = await fetch(`/api/conversations/${queryKey[2]}/feedback`, { cache: 'no-store' });
    if ([401, 403, 404].includes(response.status)) return null;
    if (!response.ok) throw new Error(`Feedback lookup failed (${response.status})`);
    const { feedback } = feedbackResponse.parse(await response.json());
    return { ...feedback, ...confirmed };
  } finally {
    if (query && changesDuringRead.get(query) === confirmed) changesDuringRead.delete(query);
  }
}

async function saveFeedback({ messageId, feedback }: FeedbackChange): Promise<MessageFeedback | null> {
  const response = await fetch(`/api/message-feedback/${messageId}`, feedback === null
    ? { method: 'DELETE' }
    : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(feedback),
      });
  if (!response.ok) throw new Error(`Feedback change failed (${response.status})`);
  if (feedback === null) return null;
  const saved = await response.json();
  return messageFeedbackSchema.parse(saved.feedback);
}

interface FeedbackSession {
  userId: string;
  chatId: string | null;
  isTemporary: boolean;
  isReopened: boolean;
}

export function useConversationFeedback({ userId, chatId, isTemporary, isReopened }: FeedbackSession) {
  const client = useQueryClient();
  // The message's first reaction can start on the very render that confirms
  // a save. Keep its mutation scope stable, but expose no writer until then.
  const savedKey: SavedFeedbackKey | null = chatId ? ['conversationFeedback', userId, chatId] : null;
  const isSaved = !!savedKey && !isTemporary;

  const { data } = useQuery<FeedbackByMessage | null>({
    ...conversationCachePolicy,
    queryKey: isSaved ? savedKey : ['inactiveFeedback'],
    gcTime: isSaved ? conversationCachePolicy.gcTime : 0,
    // A denied read clears old ratings, but must be retried on the next visit.
    staleTime: query => query.state.data === null ? 0 : conversationCachePolicy.staleTime,
    // A new chat, including a newly saved temporary chat, starts unrated.
    initialData: isSaved && !isReopened ? {} : undefined,
    queryFn: isReopened && isSaved ? () => fetchFeedback(client, savedKey) : skipToken,
  });

  const mutationKey = ['changeMessageFeedback', userId, chatId] as const;
  const { mutate } = useMutation({
    mutationKey,
    // A rating, its optional details and undo must reach the server in order.
    scope: { id: JSON.stringify(mutationKey) },
    mutationFn: saveFeedback,
    networkMode: 'always',
    // TanStack reschedules GC while a queued, unobserved write is pending.
    gcTime: 1_000,
    onSuccess: (rating, { messageId }) => {
      // Never recreate an entry evicted on navigation, deletion or logout.
      if (!savedKey) return;
      const existing = client.getQueryCache().find({ queryKey: savedKey });
      if (!existing) return;
      const confirmed = changesDuringRead.get(existing);
      if (confirmed) confirmed[messageId] = rating;
      client.setQueryData<FeedbackByMessage | null>(
        savedKey,
        previous => ({ ...previous, [messageId]: rating }),
        { updatedAt: existing.state.data === null ? 0 : existing.state.dataUpdatedAt },
      );
    },
    onError: () => toast.error('Couldn’t save your feedback. Please try again.'),
  });

  // Apply pending changes in submission order. On failure only the failed
  // change disappears, revealing the last confirmed rating for that message.
  const pending = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: mutation => mutation.state.variables as FeedbackChange,
  });
  const byMessage = useMemo(() => {
    if (!pending.length) return data ?? {};
    const ratings = { ...data };
    for (const { messageId, feedback } of pending) ratings[messageId] = feedback;
    return ratings;
  }, [data, pending]);

  return { byMessage: isSaved ? byMessage : {}, submit: isSaved ? mutate : undefined };
}
