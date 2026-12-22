import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UIMessage } from 'ai';
import { afterEach, expect, it, vi } from 'vitest';
import { AIMessage } from '@/components/messages/renderers/AIMessage';
import type { MessageFeedback } from '@/lib/conversation-history/message-feedback';
import { useConversationFeedback } from './use-conversation-feedback';

vi.mock('@/components/response', () => ({ Response: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/lib/tools/renderers', () => ({ renderToolPart: () => null }));

const session = { userId: 'user', chatId: 'chat', isTemporary: false, isReopened: true };
const key = ['conversationFeedback', 'user', 'chat'];
const like: MessageFeedback = { type: 'like', presets: [], comment: null };
const dislike: MessageFeedback = { type: 'dislike', presets: [], comment: null };
const batchUrl = '/api/conversations/chat/feedback';

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const client = new QueryClient();
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  function wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, request, wrapper };
}

function Replies({ ids }: { ids: string[] }) {
  const { byMessage, submit } = useConversationFeedback(session);
  return ids.map(id => (
    <AIMessage
      key={id}
      message={{ id, role: 'assistant', parts: [{ type: 'text', text: id }] }}
      feedback={byMessage[id]}
      onFeedback={submit}
    />
  ));
}

it('shows saved ratings for both branches and skips individual reads for added replies', async () => {
  const { request, wrapper } = setup();
  request.mockResolvedValueOnce(Response.json({ feedback: { first: like, alternate: dislike } }));
  const { rerender } = render(<Replies ids={['first', 'second']} />, { wrapper });
  expect(await screen.findByRole('button', { name: 'Remove like' })).toHaveAttribute('aria-pressed', 'true');
  rerender(<Replies ids={['alternate', 'new']} />);
  expect(screen.getByRole('button', { name: 'Remove dislike' })).toHaveAttribute('aria-pressed', 'true');
  expect(request.mock.calls.map(([url]) => url)).toEqual([batchUrl]);
});

it('disables rating a streaming reply and hides the controls entirely on a public share', () => {
  const { request } = setup();
  const message: UIMessage = { id: 'first', role: 'assistant', parts: [{ type: 'text', text: 'Answer' }] };
  const { rerender } = render(<AIMessage message={message} isStreaming />);
  expect(screen.getByRole('button', { name: 'Like' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Dislike' })).toBeDisabled();
  rerender(<AIMessage message={message} readOnly />);
  expect(screen.queryByRole('button', { name: /like/i })).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
});

it('refreshes on reopening after ten minutes and evicts feedback after thirty inactive minutes', async () => {
  vi.useFakeTimers();
  const { client, request, wrapper } = setup();
  request.mockResolvedValueOnce(Response.json({ feedback: { first: dislike } }));
  client.setQueryData(key, { first: like }, { updatedAt: Date.now() - 10 * 60_000 + 1 });
  const first = renderHook(() => useConversationFeedback(session), { wrapper });
  expect(first.result.current.byMessage.first).toEqual(like);
  expect(request).not.toHaveBeenCalled();
  first.unmount();
  await vi.advanceTimersByTimeAsync(1);
  const next = renderHook(() => useConversationFeedback(session), { wrapper });
  expect(next.result.current.byMessage.first).toEqual(like);
  expect(request).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(client.getQueryData(key)).toEqual({ first: dislike });
  next.unmount();
  await vi.advanceTimersByTimeAsync(30 * 60_000 - 1);
  expect(client.getQueryData(key)).toEqual({ first: dislike });
  await vi.advanceTimersByTimeAsync(1);
  expect(client.getQueryState(key)).toBeUndefined();
});

it('retains cached ratings through a transient failure and clears them when access is denied', async () => {
  const { client, request, wrapper } = setup();
  client.setQueryData(key, { first: like }, { updatedAt: Date.now() - 10 * 60_000 });
  request.mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ feedback: { first: dislike } }));
  const first = renderHook(() => useConversationFeedback(session), { wrapper });
  await waitFor(() => expect(client.getQueryState(key)?.status).toBe('error'));
  expect(first.result.current.byMessage.first).toEqual(like);
  first.unmount();
  const next = renderHook(() => useConversationFeedback(session), { wrapper });
  await waitFor(() => expect(next.result.current.byMessage).toEqual({}));
  next.unmount();
  const restored = renderHook(() => useConversationFeedback(session), { wrapper });
  await waitFor(() => expect(restored.result.current.byMessage.first).toEqual(dislike));
  expect(request).toHaveBeenCalledTimes(3);
});

it('preserves a comment during acknowledgements and confirms like, details and undo without extra reads', async () => {
  const { request, client, wrapper } = setup();
  const details = { ...like, comment: 'Very useful', presets: ['helpful'] };
  let confirmLike!: (response: Response) => void;
  request.mockResolvedValueOnce(Response.json({ feedback: {} }))
    .mockReturnValueOnce(new Promise(resolve => { confirmLike = resolve; }))
    .mockResolvedValueOnce(Response.json({ feedback: details }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  render(<Replies ids={['first']} />, { wrapper });
  fireEvent.click(screen.getByRole('button', { name: 'Like' }));
  expect(await screen.findByRole('button', { name: 'Remove like' })).toBeVisible();
  fireEvent.click(screen.getByText('Helpful'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: details.comment } });
  confirmLike(Response.json({ feedback: like }));
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ first: like }));
  expect(screen.getByRole('textbox')).toHaveValue(details.comment);
  fireEvent.click(screen.getByText('Submit'));
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ first: details }));
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toEqual(details);
  fireEvent.click(screen.getByRole('button', { name: 'Remove like' }));
  expect(await screen.findByRole('button', { name: 'Like' })).toHaveAttribute('aria-pressed', 'false');
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ first: null }));
  expect(request.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
    [batchUrl, 'GET'], ['/api/message-feedback/first', 'POST'],
    ['/api/message-feedback/first', 'POST'], ['/api/message-feedback/first', 'DELETE'],
  ]);
});

it('moves one dialog to the other thumb, resets the draft and restores focus to the latest trigger', async () => {
  const user = userEvent.setup();
  const { request, client, wrapper } = setup();
  client.setQueryData(key, {});
  request.mockResolvedValueOnce(Response.json({ feedback: like }))
    .mockResolvedValueOnce(Response.json({ feedback: dislike }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  render(<Replies ids={['first']} />, { wrapper });
  const up = screen.getByRole('button', { name: 'Like' });
  const down = screen.getByRole('button', { name: 'Dislike' });
  await user.click(up);
  const panel = screen.getByRole('dialog', { name: 'What did you like?' });
  expect(up).toHaveAttribute('aria-controls', panel.id);
  await user.click(screen.getByText('Helpful'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Wrong thumb' } });

  await user.click(down);
  expect(screen.getByRole('dialog', { name: 'What can we improve?' })).toBe(panel);
  expect(up).toHaveAttribute('aria-expanded', 'false');
  expect(down).toHaveAttribute('aria-controls', panel.id);
  expect(screen.getByRole('heading')).toHaveFocus();
  expect(screen.queryByText('Helpful')).not.toBeInTheDocument();
  expect(screen.getByText('Incorrect')).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('textbox')).toHaveValue('');
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ first: dislike }));
  expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([like, dislike]);

  await user.keyboard('{Escape}');
  await waitFor(() => expect(down).toHaveFocus());
  await user.click(down);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ first: null }));
  expect(request.mock.calls[2][1]?.method).toBe('DELETE');
});

it('keeps rapid changes in order and rolls back only the failed change to the server-confirmed value', async () => {
  const { client, request, wrapper } = setup();
  client.setQueryData(key, { sibling: like });
  let confirm!: (response: Response) => void;
  request.mockReturnValueOnce(new Promise(resolve => { confirm = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 500 }));
  const { result } = renderHook(() => useConversationFeedback(session), { wrapper });
  act(() => result.current.submit?.({ messageId: 'first', feedback: like }));
  act(() => result.current.submit?.({ messageId: 'first', feedback: null }));
  await waitFor(() => expect(result.current.byMessage.first).toBeNull());
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const confirmed = { ...like, comment: 'Saved version' };
  confirm(Response.json({ feedback: confirmed }));
  await waitFor(() => expect(result.current.byMessage).toEqual({ first: confirmed, sibling: like }));
  expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'DELETE']);
});

it('merges an older batch with newer acknowledged changes including undo', async () => {
  const { client, request, wrapper } = setup();
  let finishRead!: (response: Response) => void;
  request.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }))
    .mockResolvedValueOnce(Response.json({ feedback: like }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  const { result } = renderHook(() => useConversationFeedback(session), { wrapper });
  act(() => result.current.submit?.({ messageId: 'first', feedback: like }));
  act(() => result.current.submit?.({ messageId: 'second', feedback: null }));
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ first: like, second: null }));
  finishRead(Response.json({ feedback: { first: dislike, second: like, third: dislike } }));
  await waitFor(() => expect(result.current.byMessage).toEqual({ first: like, second: null, third: dislike }));
  expect(request).toHaveBeenCalledTimes(3);
});

it('keeps confirmed changes across a quick revisit while the original read is still running', async () => {
  const { client, request, wrapper } = setup();
  client.setQueryData(key, { first: null }, { updatedAt: Date.now() - 10 * 60_000 });
  let finishRead!: (response: Response) => void;
  request.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }))
    .mockResolvedValueOnce(Response.json({ feedback: like }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  const first = renderHook(() => useConversationFeedback(session), { wrapper });
  first.unmount();
  const { result } = renderHook(() => useConversationFeedback(session), { wrapper });
  act(() => result.current.submit?.({ messageId: 'first', feedback: like }));
  act(() => result.current.submit?.({ messageId: 'first', feedback: null }));
  await waitFor(() => expect(client.isMutating()).toBe(0));
  finishRead(Response.json({ feedback: { first: like, other: dislike } }));
  await waitFor(() => expect(result.current.byMessage).toEqual({ first: null, other: dislike }));
  expect(request).toHaveBeenCalledTimes(3);
});

it('exposes no feedback writer or ratings cache until the temporary chat is saved', async () => {
  const { client, request, wrapper } = setup();
  request.mockResolvedValueOnce(Response.json({ feedback: like }));
  const { result, rerender } = renderHook(
    (isTemporary: boolean) => useConversationFeedback({ ...session, isReopened: false, isTemporary }),
    { wrapper, initialProps: true },
  );
  expect(result.current.submit).toBeUndefined();
  expect(result.current.byMessage).toEqual({});
  expect(client.getQueriesData({ queryKey: ['sessionFeedback'] })).toEqual([]);
  expect(client.getQueryState(key)).toBeUndefined();
  rerender(false);
  expect(request).not.toHaveBeenCalled();
  act(() => result.current.submit?.({ messageId: 'first', feedback: like }));
  await waitFor(() => expect(client.getQueryData(key)).toEqual({ first: like }));
  expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(['POST']);
});

it('does not expose existing ratings in a private session', () => {
  const { client, request, wrapper } = setup();
  client.setQueryData(key, { first: like });
  const { result } = renderHook(() => useConversationFeedback({ ...session, isTemporary: true }), { wrapper });
  expect(result.current.byMessage).toEqual({});
  expect(result.current.submit).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it('does not restore an evicted cache when a write finishes after leaving', async () => {
  const { client, request, wrapper } = setup();
  client.setQueryData(key, {});
  let confirm!: (response: Response) => void;
  request.mockReturnValueOnce(new Promise(resolve => { confirm = resolve; }));
  const { result, unmount } = renderHook(() => useConversationFeedback(session), { wrapper });
  act(() => result.current.submit?.({ messageId: 'first', feedback: like }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  unmount();
  client.removeQueries({ queryKey: key });
  confirm(Response.json({ feedback: like }));
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(client.getQueryState(key)).toBeUndefined();
});
