import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryProvider } from '@/providers/query-provider';
import { useDeleteAllConversations, useDeleteConversation } from './use-conversations';
import { useDeleteFolder } from './use-folders';
import { useMessages } from './use-messages';

const auth = vi.hoisted(() => ({ userId: 'owner' as string | null, isLoaded: true }));
vi.mock('@clerk/nextjs', () => ({ useAuth: () => auth }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));

const historyKey = (chatId: string) => ['conversationMessages', 'owner', chatId];
const saved = { messages: [{ id: 'turn', role: 'user', parts: [{ type: 'text', text: 'Saved' }] }] };
const session = {
  userId: 'owner', sessionId: 'session', regularChatId: 'chat', isReopened: true, hasPendingFirstTurn: false,
};
function withClient(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

afterEach(() => {
  auth.userId = 'owner';
  vi.useRealTimers();
});

it('limits history to the ten most recently visited chats, including cache hits', async () => {
  const client = new QueryClient();
  const request = vi.fn(async () => Response.json(saved));
  vi.stubGlobal('fetch', request);
  async function visit(chatId: string) {
    const sessionId = crypto.randomUUID();
    client.setQueryData(['conversationFeedback', 'owner', chatId], {});
    const { result, unmount } = renderHook(
      () => useMessages({ ...session, sessionId, regularChatId: chatId }),
      { wrapper: withClient(client) },
    );
    await waitFor(() => expect(result.current.isPending).toBe(false));
    unmount();
  }
  for (let index = 0; index < 10; index++) await visit(String(index));
  await visit('0');
  await visit('10');
  expect(request).toHaveBeenCalledTimes(11);
  expect(client.getQueriesData({ queryKey: ['conversationMessages'] })).toHaveLength(10);
  expect(client.getQueryData(historyKey('0'))).toEqual(saved);
  expect(client.getQueryData(historyKey('1'))).toBeUndefined();
  expect(client.getQueryData(['conversationFeedback', 'owner', '1'])).toBeUndefined();
  expect(client.getQueryData(['conversationFeedback', 'owner', '0'])).toEqual({});
  expect(client.getQueryData(historyKey('10'))).toEqual(saved);
});

it('reuses history without a request until it is ten minutes old', async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  const request = vi.fn(async () => Response.json(saved));
  vi.stubGlobal('fetch', request);
  client.setQueryData(historyKey('chat'), saved, { updatedAt: Date.now() - 10 * 60_000 + 1 });
  const firstVisit = renderHook(() => useMessages(session), { wrapper: withClient(client) });
  expect(firstVisit.result.current.data).toEqual(saved);
  expect(request).not.toHaveBeenCalled();
  firstVisit.unmount();

  await vi.advanceTimersByTimeAsync(1);
  const secondVisit = renderHook(() => useMessages({ ...session, sessionId: 'second' }), { wrapper: withClient(client) });
  expect(secondVisit.result.current.data).toEqual(saved);
  expect(request).toHaveBeenCalledTimes(1);
});

it('drops the working tree immediately after exit and expires inactive history after thirty minutes', async () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  client.setQueryData(historyKey('chat'), saved);
  const { result, unmount } = renderHook(() => useMessages(session), { wrapper: withClient(client) });
  act(() => result.current.preserveTree());
  const workingKey = result.current.queryKey;
  expect(client.getQueryData(workingKey)).toBe(client.getQueryData(historyKey('chat')));
  unmount();
  await vi.advanceTimersByTimeAsync(0);
  expect(client.getQueryData(workingKey)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(30 * 60_000 - 1);
  expect(client.getQueryData(historyKey('chat'))).toEqual(saved);
  await vi.advanceTimersByTimeAsync(1);
  expect(client.getQueryData(historyKey('chat'))).toBeUndefined();
});

it('never uses a different account’s history for the same URL', async () => {
  const client = new QueryClient();
  client.setQueryData(historyKey('chat'), saved);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ messages: [] })));
  const { result } = renderHook(() => useMessages({ ...session, userId: 'new-owner' }), { wrapper: withClient(client) });
  expect(result.current.data).toBeUndefined();
  await waitFor(() => expect(result.current.data).toEqual({ messages: [] }));
  expect(client.getQueryData(historyKey('chat'))).toEqual(saved);
});

it.each(['different-user', null])('evicts other accounts’ history when auth changes to %s outside the workspace', userId => {
  const { result, rerender } = renderHook(() => useQueryClient(), { wrapper: QueryProvider });
  const client = result.current;
  client.setQueryData(historyKey('chat'), saved);
  client.setQueryData(['conversationFeedback', 'owner', 'chat'], {});
  auth.userId = userId;
  rerender();
  expect(client.getQueryData(historyKey('chat'))).toBeUndefined();
  expect(client.getQueryData(['conversationFeedback', 'owner', 'chat'])).toBeUndefined();
});

it('removes only the deleted chat, then clears the remaining history on delete all', async () => {
  const client = new QueryClient();
  client.setQueryData(historyKey('first'), saved);
  client.setQueryData(historyKey('second'), saved);
  client.setQueryData(['conversationFeedback', 'owner', 'first'], {});
  client.setQueryData(['conversationFeedback', 'owner', 'second'], {});
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, count: 1 })));
  const { result } = renderHook(() => ({
    remove: useDeleteConversation(),
    removeAll: useDeleteAllConversations(),
  }), { wrapper: withClient(client) });
  await act(() => result.current.remove.mutateAsync('first'));
  expect(client.getQueryData(historyKey('first'))).toBeUndefined();
  expect(client.getQueryData(historyKey('second'))).toEqual(saved);
  expect(client.getQueryData(['conversationFeedback', 'owner', 'first'])).toBeUndefined();
  expect(client.getQueryData(['conversationFeedback', 'owner', 'second'])).toEqual({});
  await act(() => result.current.removeAll.mutateAsync());
  expect(client.getQueriesData({ queryKey: ['conversationMessages'] })).toEqual([]);
  expect(client.getQueriesData({ queryKey: ['conversationFeedback'] })).toEqual([]);
});

it('evicts the deleted folder’s chats even when their rows are not loaded, keeping unrelated history fresh', async () => {
  const client = new QueryClient();
  for (const id of ['first', 'second', 'other']) {
    client.setQueryData(historyKey(id), saved);
    client.setQueryData(['conversationFeedback', 'owner', id], {});
    client.setQueryData(['conversation', id], { title: id });
  }
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, deletedConversationIds: ['first', 'second'] })));
  const { result } = renderHook(useDeleteFolder, { wrapper: withClient(client) });
  await act(async () => { await result.current.mutateAsync('folder'); });
  for (const id of ['first', 'second']) {
    expect(client.getQueryData(historyKey(id))).toBeUndefined();
    expect(client.getQueryData(['conversationFeedback', 'owner', id])).toBeUndefined();
    expect(client.getQueryData(['conversation', id])).toBeUndefined();
  }
  expect(client.getQueryData(historyKey('other'))).toEqual(saved);
  expect(client.getQueryState(historyKey('other'))?.isInvalidated).toBe(false);
  expect(client.getQueryData(['conversationFeedback', 'owner', 'other'])).toEqual({});
});
