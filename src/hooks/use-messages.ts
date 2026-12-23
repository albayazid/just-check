import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { skipToken, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { UIMessage } from 'ai';
import { conversationCachePolicy, removeCachedHistory } from '@/lib/conversation-history/conversation-cache';

interface MessagesResponse {
  messages: UIMessage[];
}

export type MessagesQueryKey = readonly ['sessionMessages', string];

const MAX_CACHED_CHATS = 10;

// Query objects disappear on removal or GC. Recording visits separately from
// dataUpdatedAt means reopening a fresh chat also counts as a recent use.
const lastVisit = new WeakMap<object, number>();
let visitNumber = 0;

function recordHistoryVisit(client: QueryClient, userId: string, chatId: string) {
  const cache = client.getQueryCache();
  const histories = cache.findAll({ queryKey: ['conversationMessages', userId] });
  const current = histories.find(query => query.queryKey[2] === chatId);
  if (!current) return;
  lastVisit.set(current, ++visitNumber);
  const excess = histories.length - MAX_CACHED_CHATS;
  if (excess <= 0) return;
  const oldest = histories
    .filter(query => query !== current && !query.getObserversCount())
    .sort((a, b) => (lastVisit.get(a) ?? 0) - (lastVisit.get(b) ?? 0));
  for (const query of oldest.slice(0, excess)) {
    cache.remove(query);
    client.removeQueries({ queryKey: ['conversationFeedback', userId, query.queryKey[2]], type: 'inactive' });
  }
}

class HistoryUnavailableError extends Error {}

async function fetchMessages(conversationId: string, signal: AbortSignal): Promise<MessagesResponse> {
  const response = await fetch(`/api/conversations/${conversationId}/messages`, { cache: 'no-store', signal });
  if ([401, 403, 404].includes(response.status)) throw new HistoryUnavailableError('Conversation unavailable');
  if (!response.ok) throw new Error(`Failed to fetch messages (${response.status})`);
  const data = await response.json();
  if (!Array.isArray(data?.messages)) throw new Error('Invalid conversation history');
  return data;
}

interface MessageSession {
  userId: string;
  sessionId: string;
  regularChatId: string | null;
  isReopened: boolean;
  hasPendingFirstTurn: boolean;
}

export function useMessages({ userId, sessionId, regularChatId, isReopened, hasPendingFirstTurn }: MessageSession) {
  const client = useQueryClient();
  const queryKey = useMemo<MessagesQueryKey>(() => ['sessionMessages', sessionId], [sessionId]);
  const { data: workingTree } = useQuery<MessagesResponse>({
    queryKey,
    queryFn: skipToken,
    initialData: isReopened ? undefined : { messages: [] },
    staleTime: Infinity,
    gcTime: 0,
  });

  const historyKey = useMemo(() => regularChatId
    ? ['conversationMessages', userId, regularChatId] as const
    : ['inactiveHistory'] as const, [userId, regularChatId]);
  const history = useQuery({
    ...conversationCachePolicy,
    queryKey: historyKey,
    queryFn: regularChatId ? ({ signal }) => fetchMessages(regularChatId, signal) : skipToken,
    enabled: isReopened && !workingTree && !hasPendingFirstTurn,
    gcTime: regularChatId ? conversationCachePolicy.gcTime : 0,
  });
  const { refetch } = history;
  const unavailable = history.error instanceof HistoryUnavailableError;
  useEffect(() => {
    if (!regularChatId) return;
    if (unavailable) removeCachedHistory(client, { conversationIds: new Set([regularChatId]) });
    else recordHistoryVisit(client, userId, regularChatId);
  }, [client, regularChatId, unavailable, userId]);

  // Creation can finish even after another visit has opened this URL. Only
  // a read triggered by the delayed starter can authorize automatic replay.
  const [firstTurnCheck, setFirstTurnCheck] = useState<'pending' | 'success' | 'error'>('pending');
  useEffect(() => {
    if (!hasPendingFirstTurn || workingTree) return;
    let cancelled = false;
    void refetch().then(result => {
      if (!cancelled) setFirstTurnCheck(result.status);
    });
    return () => { cancelled = true; };
  }, [hasPendingFirstTurn, refetch, workingTree]);

  const waitingForFirstTurn = hasPendingFirstTurn && firstTurnCheck !== 'success';
  const data = workingTree ?? (waitingForFirstTurn ? undefined : history.data);
  const isError = unavailable || (!workingTree && (hasPendingFirstTurn
    ? firstTurnCheck === 'error'
    : history.isLoadingError));

  // Until the first interaction, follow server refreshes directly. Once the
  // user selects a branch or starts a turn, keep this visit's exact snapshot.
  const preserveTree = useCallback(() => {
    if (!workingTree && data) client.setQueryData(queryKey, data);
  }, [client, data, queryKey, workingTree]);

  const turnInProgress = useRef(false);
  const [completedTurns, recordCompletion] = useReducer((count: number) => count + 1, 0);
  const onTurnStarted = useCallback(() => {
    turnInProgress.current = true;
    if (!regularChatId) return;
    // A read started before this send must never make the old history fresh.
    void client.cancelQueries({ queryKey: historyKey });
    void client.invalidateQueries({ queryKey: historyKey, refetchType: 'none' });
  }, [client, historyKey, regularChatId]);

  const onTurnFinished = useCallback((succeeded: boolean) => {
    turnInProgress.current = false;
    if (succeeded) recordCompletion();
  }, []);

  // The server persists the assistant on stream completion. Read its version
  // after a regular turn or confirmed promotion, never copy the private tree.
  useEffect(() => {
    if (regularChatId && completedTurns && !turnInProgress.current) void refetch();
  }, [completedTurns, regularChatId, refetch]);

  return { queryKey, data, isPending: !data, isError, preserveTree, onTurnStarted, onTurnFinished };
}
