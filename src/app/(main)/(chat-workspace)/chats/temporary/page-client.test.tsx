import { StrictMode, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from 'ai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useChatLifecycle } from '@/hooks/use-chat-lifecycle';
import ChatWorkspace from '../../page-client';

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ userId: 'user' }) }));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/hooks/use-subscription-and-allowance', () => ({
  useSubscriptionAndAllowanceStatus: () => ({ hasAllowance: true, remainingPercentage: 100 }),
}));
vi.mock('@/components/ui/sidebar', () => ({ useSidebar: () => ({ toggleSidebar: vi.fn() }) }));
vi.mock('@/components/chat/share-button', () => ({
  ShareButton: ({ currentLeafMessageId }: { currentLeafMessageId: string | null }) => (
    <button>Saved thread: {currentLeafMessageId}</button>
  ),
}));
vi.mock('@/components/chat-input', () => ({
  ChatInput: ({ onSubmit, isLoading, conversationId }: {
    onSubmit: (text: string) => void;
    isLoading: boolean;
    conversationId?: string;
  }) => (
    <button disabled={isLoading} onClick={() => onSubmit(conversationId ? 'Private follow-up' : 'Project notes')}>Send</button>
  ),
}));
vi.mock('@/components/response', () => ({ Response: ({ children }: { children: ReactNode }) => <p>{children}</p> }));
vi.mock('@/lib/tools/renderers', () => ({ renderToolPart: () => null }));
vi.mock('@/components/messages/renderers/UserMessage', () => ({
  UserMessage: ({ message, status, onRetry, onBranchPrevious, onEdit }: {
    message: UIMessage;
    status: string;
    onRetry: () => void;
    onBranchPrevious?: () => void;
    onEdit?: (parts: UIMessage['parts']) => void;
  }) => (
    <>
      <p>{message.parts.map((part) => part.type === 'text' ? part.text : '')}</p>
      {status === 'failed' && <button onClick={onRetry}>Retry</button>}
      {onEdit && <button onClick={() => onEdit([{ type: 'text', text: 'Revised question' }])}>Edit</button>}
      {onBranchPrevious && <button onClick={onBranchPrevious}>Previous branch</button>}
    </>
  ),
}));

const id = '6123df2c-aa34-4675-a1ea-526e05b82213';
const otherId = 'ff623dc1-3180-49d8-9d13-566dccf69ed5';
const saveUrl = `/api/conversations/${id}/save-temporary`;
const endUrl = `/api/conversations/${id}/end-temporary`;
const statusUrl = `/api/conversations/${id}`;
const feedbackUrl = '/api/message-feedback/reply';
const saved = { title: 'Project notes', pinned_at: null, archived_at: null, is_temporary: false };
const history = (text: string) => Response.json({
  messages: [{ id: 'persisted', role: 'user', parts: [{ type: 'text', text }] }],
});

afterEach(() => window.history.replaceState(null, '', '/'));

// Keep the real chat shell, AI SDK transport, branch state and query cache.
async function startChat({ toggleImmediately = false, openHeaderSave = true } = {}) {
  window.history.replaceState(null, '', toggleImmediately ? '/' : '/chats/temporary');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryDefaults(['conversation'], { staleTime: Infinity });
  client.setQueryData(['pinnedCount'], { canPin: true });
  client.setQueryData(['conversation', otherId], { ...saved, title: 'Other title' });
  client.setQueryData(['conversations', 'regular'], { pages: [] });
  let reply!: ReadableStreamDefaultController<UIMessageChunk>;
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      reply = controller;
      controller.enqueue({ type: 'start', messageId: 'reply' });
      controller.enqueue({ type: 'text-start', id: 'text' });
      controller.enqueue({ type: 'text-delta', id: 'text', delta: 'First half' });
    },
  });
  const submitReaction = vi.fn(async (init?: RequestInit) => Response.json({ feedback: JSON.parse(String(init?.body)) }));
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (url === '/api/conversations/create') return Response.json({ id, title: saved.title });
    if (url === '/api/chat') return createUIMessageStreamResponse({ stream });
    if (url === saveUrl) return Response.json(saved);
    if (url === feedbackUrl) return submitReaction(init);
    if (url === statusUrl) return Response.json({ ...saved, is_temporary: true });
    if (url === `${statusUrl}/messages`) return history('Restored project notes');
    if (url === endUrl) return Response.json({ success: true });
    if (url === `/api/conversations/${otherId}/messages`) return history('Other thread');
    if (url === `/api/conversations/${otherId}/feedback`) return Response.json({ feedback: {} });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', request);
  const page = () => (
    <StrictMode>
      <QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>
    </StrictMode>
  );
  const { unmount, rerender } = render(page());
  const restore = (chatId: string, state: unknown = null) => {
    window.history.replaceState(state, '', `/chats/${chatId}`);
    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state })); });
    rerender(page());
  };
  const header = screen.getByRole('banner');
  expect(header).toHaveTextContent('Lumy');
  expect(screen.queryByRole('button', { name: 'Save chat' })).not.toBeInTheDocument();
  if (toggleImmediately) {
    // Submit before Next has rendered the new pathname.
    fireEvent.click(screen.getByRole('button', { name: 'Temporary chat' }));
  }
  fireEvent.click(screen.getByText('Send'));
  await screen.findByText('First half', {}, { timeout: 4000 });
  expect(screen.getByRole('banner')).toBe(header);
  expect(within(header).getByText('Project notes')).toBeVisible();
  expect(within(header).queryByRole('button', { name: 'Project notes' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Chat actions' })).not.toBeInTheDocument();
  expect(screen.queryByText(/Saved thread:/)).not.toBeInTheDocument();
  expect(document.title).toBe('Temporary Chat - Lumy');
  expect(client.getQueryData(['conversation', id])).toBeUndefined();
  expect(client.getQueriesData({ queryKey: ['conversationMessages'] })).toEqual([]);
  expect(client.getQueriesData({ queryKey: ['conversationFeedback'] })).toEqual([]);
  const saveButton = screen.getByRole('button', { name: 'Save chat' });
  expect(saveButton).toBeEnabled();
  const finishReply = async () => {
    await act(async () => {
      reply.enqueue({ type: 'text-delta', id: 'text', delta: ' and second half' });
      reply.enqueue({ type: 'text-end', id: 'text' });
      reply.enqueue({ type: 'finish' });
      reply.close();
    });
    await screen.findByText('First half and second half');
  };
  if (openHeaderSave) fireEvent.click(saveButton);
  const confirm = () => fireEvent.click(within(screen.getByRole('dialog')).getByText('Save chat'));
  return { request, submitReaction, client, header, confirm, finishReply, restore, unmount };
}

describe('Temporary chat', () => {
  it.each([
    { action: 'Like', type: 'like', question: 'What did you like?', preset: 'Helpful' },
    { action: 'Dislike', type: 'dislike', question: 'What can we improve?', preset: 'Incorrect' },
  ])('saves and applies $action once, then accepts details in the same popover', async ({ action, type, question, preset }) => {
    const { request, client, submitReaction, finishReply } = await startChat({ openHeaderSave: false });
    await finishReply();
    fireEvent.click(screen.getByRole('button', { name: action }));
    const popover = screen.getByRole('dialog', { name: 'Save this chat to react' });
    expect(popover).toHaveTextContent('will no longer be temporary');
    expect(within(popover).queryByRole('textbox')).not.toBeInTheDocument();
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/conversations/create', '/api/chat']);
    let confirmSave!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise(resolve => { confirmSave = resolve; }));
    const button = within(popover).getByRole('button', { name: 'Save and react' });
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    fireEvent.click(button);
    expect(submitReaction).not.toHaveBeenCalled();
    expect(client.getQueriesData({ queryKey: ['conversationFeedback'] })).toEqual([]);
    confirmSave(Response.json(saved));
    expect(await screen.findByRole('dialog', { name: question })).toBe(popover);
    expect(within(popover).getByRole('heading')).toHaveFocus();
    const rating = { type, presets: [], comment: null };
    const key = ['conversationFeedback', 'user', id];
    await waitFor(() => expect(client.getQueryData(key)).toEqual({ reply: rating }));
    expect(window.location.pathname).toBe(`/chats/${id}`);
    expect(screen.getByRole('button', { name: `Remove ${type}` })).toHaveAttribute('aria-pressed', 'true');
    expect(submitReaction).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      method: 'POST', body: JSON.stringify(rating),
    }));
    fireEvent.click(within(popover).getByText(preset));
    fireEvent.change(within(popover).getByRole('textbox'), { target: { value: 'My comment' } });
    fireEvent.click(within(popover).getByText('Submit'));
    await waitFor(() => expect(client.getQueryData(key)).toEqual({
      reply: { type, presets: [preset.toLowerCase()], comment: 'My comment' },
    }));
    expect(request.mock.calls.filter(([url]) => url === saveUrl)).toHaveLength(1);
    expect(submitReaction).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.some(([url]) => url === `${statusUrl}/feedback`)).toBe(false);
  });

  it('switches thumbs in the same save prompt and sends only the final choice after saving', async () => {
    const user = userEvent.setup();
    const { request, submitReaction, finishReply } = await startChat({ openHeaderSave: false });
    await finishReply();
    const up = screen.getByRole('button', { name: 'Like' });
    const down = screen.getByRole('button', { name: 'Dislike' });
    await user.click(down);
    const panel = screen.getByRole('dialog', { name: 'Save this chat to react' });
    await user.click(up);
    expect(screen.getByRole('dialog')).toBe(panel);
    expect(down).toHaveAttribute('aria-expanded', 'false');
    expect(up).toHaveAttribute('aria-controls', panel.id);
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/conversations/create', '/api/chat']);

    await user.click(within(panel).getByRole('button', { name: 'Save and react' }));
    expect(await screen.findByRole('dialog', { name: 'What did you like?' })).toBe(panel);
    await waitFor(() => expect(submitReaction).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(submitReaction.mock.calls[0][0]?.body)).type).toBe('like');
    expect(request.mock.calls.filter(([url]) => url === saveUrl)).toHaveLength(1);
  });

  it('dismisses a temporary reaction without saving or replaying it on a later header save', async () => {
    const { finishReply, submitReaction, request, confirm } = await startChat({ openHeaderSave: false });
    await finishReply();
    fireEvent.click(screen.getByRole('button', { name: 'Like' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/conversations/create', '/api/chat']);
    fireEvent.click(screen.getByRole('button', { name: 'Save chat' }));
    confirm();
    await screen.findByText('Saved thread: reply');
    expect(submitReaction).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Like' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('holds the chosen reaction through a rejected and an unverified save until a retry succeeds', async () => {
    const { request, finishReply, submitReaction } = await startChat({ openHeaderSave: false });
    await finishReply();
    fireEvent.click(screen.getByRole('button', { name: 'Dislike' }));
    const popover = screen.getByRole('dialog');
    const save = within(popover).getByRole('button', { name: 'Save and react' });
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    fireEvent.click(save);
    expect(await within(popover).findByRole('alert')).toHaveTextContent('Couldn’t save');
    expect(submitReaction).not.toHaveBeenCalled();
    request.mockRejectedValueOnce(new TypeError('Lost save response'));
    fireEvent.click(save);
    await within(popover).findByText(/Sending is paused/);
    expect(submitReaction).not.toHaveBeenCalled();
    expect(screen.getByText('Send')).toBeDisabled();
    fireEvent.click(save);
    await within(popover).findByText('What can we improve?');
    await waitFor(() => expect(submitReaction).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(submitReaction.mock.calls[0][0]?.body)).type).toBe('dislike');
  });

  it('retries just the rating when saving succeeded but the reaction failed', async () => {
    const { request, finishReply, submitReaction } = await startChat({ openHeaderSave: false });
    await finishReply();
    submitReaction.mockResolvedValueOnce(new Response(null, { status: 500 }));
    fireEvent.click(screen.getByRole('button', { name: 'Like' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and react' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Chat saved.');
    expect(screen.getByRole('button', { name: 'Like' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Retry reaction' }));
    await screen.findByRole('button', { name: 'Remove like' });
    expect(request.mock.calls.filter(([url]) => url === saveUrl)).toHaveLength(1);
    expect(submitReaction).toHaveBeenCalledTimes(2);
  });

  it('does not apply a late reaction after navigating to a different conversation', async () => {
    const { request, finishReply, restore, client, submitReaction } = await startChat({ openHeaderSave: false });
    await finishReply();
    let finishSave!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise(resolve => { finishSave = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Like' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and react' }));
    await screen.findByText('Saving…');
    restore(otherId);
    await screen.findByText('Other thread');
    finishSave(Response.json(saved));
    await waitFor(() => expect(client.getQueryData(['conversation', id])).toEqual(saved));
    expect(submitReaction).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe(`/chats/${otherId}`);
  });

  it('saves mid-reply without interrupting the stream or duplicating the conversation', async () => {
    const { client, request, header, confirm, finishReply, unmount } = await startChat({ toggleImmediately: true });
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ title: 'Project notes', isTemporary: true });
    const chat = request.mock.calls.find(([url]) => url === '/api/chat')?.[1];
    expect(JSON.parse(String(chat?.body))).toMatchObject({
      id, trigger: 'submit-message', previousMessageId: null, UIModelId: 'fast', requireTemporary: true,
    });
    expect(request).not.toHaveBeenCalledWith(saveUrl, expect.anything());
    confirm();
    await screen.findByText('Saved thread: reply');
    expect(screen.getByRole('banner')).toBe(header);
    expect(within(header).getByRole('button', { name: 'Project notes' })).toBeVisible();
    expect(within(header).getByRole('button', { name: 'Chat actions' })).toBeVisible();
    expect(screen.queryByLabelText('Temporary chat active')).not.toBeInTheDocument();
    expect(document.title).toBe('Project notes - Lumy');
    expect(window.location.pathname).toBe(`/chats/${id}`);
    expect(client.getQueryState(['conversations', 'regular'])?.isInvalidated).toBe(true);
    expect(client.getQueryData(['conversation', id])).toEqual(saved);
    expect(chat?.signal?.aborted).toBe(false);
    expect(screen.getByText('First half')).toBeVisible();
    expect(request.mock.calls.some(([url]) => url === `${statusUrl}/messages`)).toBe(false);
    await finishReply();
    expect(screen.getAllByText('Project notes', { selector: 'p' })).toHaveLength(1);
    window.dispatchEvent(new Event('pagehide'));
    unmount();
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/conversations/create', '/api/chat', saveUrl, `${statusUrl}/messages`]);
  });

  it('allows inline rename after saving and keeps the header and browser tab in sync', async () => {
    const { request, header, confirm, finishReply } = await startChat();
    await finishReply();
    confirm();
    const title = await within(header).findByRole('button', { name: saved.title });
    fireEvent.click(title);
    const input = within(header).getByRole('textbox', { name: 'Conversation title' });
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue(saved.title);
    fireEvent.change(input, { target: { value: '  Next steps  ' } });
    request.mockResolvedValueOnce(Response.json({ success: true }))
      .mockResolvedValueOnce(Response.json({ ...saved, title: 'Next steps' }));
    fireEvent.keyDown(input, { key: 'Enter' });
    await within(header).findByRole('button', { name: 'Next steps' });
    expect(document.title).toBe('Next steps - Lumy');
    const patches = request.mock.calls.filter(([, init]) => init?.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(patches[0][0]).toBe(statusUrl);
    expect(JSON.parse(String(patches[0][1]?.body))).toEqual({ title: 'Next steps' });
  });

  it('reconciles a committed save after the response is lost, without restarting the stream', async () => {
    const { request, confirm, finishReply, unmount } = await startChat();
    request.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(Response.json(saved));
    confirm();
    await screen.findByText('Saved thread: reply');
    expect(request).toHaveBeenCalledWith(statusUrl, { cache: 'no-store' });
    expect(window.location.pathname).toBe(`/chats/${id}`);
    await finishReply();
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    fireEvent.click(screen.getByText('Send'));
    await waitFor(() => expect(request.mock.calls.filter(([url]) => url === '/api/chat')).toHaveLength(2));
    const followUp = request.mock.calls.at(-1)?.[1];
    expect(JSON.parse(String(followUp?.body))).not.toHaveProperty('requireTemporary');
    unmount();
    expect(request.mock.calls.some(([url]) => url === endUrl)).toBe(false);
  });

  it('pauses sends and removes the temporary badge until an uncertain save is resolved', async () => {
    const { request, confirm, finishReply } = await startChat();
    await finishReply();
    request.mockRejectedValueOnce(new TypeError('Lost save response'))
      .mockRejectedValueOnce(new TypeError('Offline'));
    confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('Sending is paused');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByLabelText('Temporary chat active')).not.toBeInTheDocument();
    expect(screen.getByText('Send')).toBeDisabled();
    fireEvent.click(screen.getByText('Send'));
    expect(request.mock.calls.filter(([url]) => url === '/api/chat')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Save status unknown/ }));
    confirm();
    await screen.findByText('Saved thread: reply');
    expect(screen.getByText('Send')).toBeEnabled();
  });

  it('reopens confirmed saved history on Back after the private working tree is collected', async () => {
    const { request, client, confirm, finishReply, restore } = await startChat();
    await finishReply();
    confirm();
    await screen.findByText('Saved thread: reply');
    restore(otherId);
    await screen.findByText('Other thread');
    await waitFor(() => expect(client.getQueriesData({ queryKey: ['sessionMessages'] })).toHaveLength(1));
    restore(id);
    expect(screen.getByText('Restored project notes')).toBeVisible();
    expect(screen.queryByText('First half and second half')).not.toBeInTheDocument();
    expect(request.mock.calls.filter(([url]) => url === `${statusUrl}/messages`)).toHaveLength(1);
    expect(request.mock.calls.filter(([url]) => url === '/api/chat')).toHaveLength(1);
  });

  it('starts a fresh private chat on Back to an earlier temporary entry after saving', async () => {
    const { request, confirm, finishReply, restore } = await startChat();
    await finishReply();
    confirm();
    await screen.findByText('Saved thread: reply');
    restore('temporary');
    expect(screen.getByRole('heading')).toHaveTextContent('Temporary chat');
    expect(screen.queryByText('Project notes')).not.toBeInTheDocument();
    request.mockResolvedValueOnce(Response.json({ id: otherId }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    fireEvent.click(screen.getByText('Send'));
    await screen.findByText('Retry');
    const chats = request.mock.calls.filter(([url]) => url === '/api/chat');
    expect(chats).toHaveLength(2);
    expect(JSON.parse(String(chats[1][1]?.body))).toMatchObject({ id: otherId, requireTemporary: true });
    expect(request.mock.calls.some(([url]) => url === endUrl)).toBe(false);
  });

  it('ends the temporary session once when restoring a saved entry and never revives its empty tree', async () => {
    const { request, finishReply, restore } = await startChat();
    await finishReply();
    const entry = window.history.state;
    restore(otherId);
    await screen.findByText('Other thread');
    expect(request.mock.calls.filter(([url]) => url === endUrl)).toHaveLength(1);
    restore('temporary', entry);
    expect(screen.getByRole('heading')).toHaveTextContent('Temporary chat');
    expect(screen.getByText('Send')).toBeEnabled();
    expect(request.mock.calls.filter(([url]) => url === endUrl)).toHaveLength(1);
  });

  it('does not let a late save replace a different history entry', async () => {
    const { client, request, confirm, finishReply, restore } = await startChat();
    await finishReply();
    let finishSave!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise(resolve => { finishSave = resolve; }));
    confirm();
    await screen.findByText('Saving…');
    restore(otherId);
    await screen.findByText('Other thread');
    finishSave(Response.json(saved));
    await waitFor(() => expect(client.getQueryData(['conversation', id])).toEqual(saved));
    expect(window.location.pathname).toBe(`/chats/${otherId}`);
    expect(screen.getByText('Other thread')).toBeVisible();
    expect(request.mock.calls.some(([url]) => url === endUrl)).toBe(false);
  });

  it('does not revive a creation that finished on a different temporary entry', async () => {
    window.history.replaceState(null, '', '/chats/temporary');
    let finishCreate!: (response: Response) => void;
    const request = vi.fn<typeof fetch>()
      .mockReturnValueOnce(new Promise(resolve => { finishCreate = resolve; }))
      .mockResolvedValue(Response.json({ success: true }));
    vi.stubGlobal('fetch', request);
    render(<QueryClientProvider client={new QueryClient()}><ChatWorkspace /></QueryClientProvider>);
    fireEvent.click(screen.getByText('Send'));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    window.history.replaceState(null, '', '/chats/temporary');
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
    finishCreate(Response.json({ id }));
    await waitFor(() => expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/conversations/create', endUrl]));
    expect(screen.getByRole('heading')).toHaveTextContent('Temporary chat');
    expect(screen.getByText('Send')).toBeEnabled();
  });

  it('stops private sends and links to the saved chat instead of offering to retry a rejected turn', async () => {
    const { request, client, finishReply, unmount } = await startChat();
    await finishReply();
    fireEvent.click(screen.getByText('Cancel'));
    request.mockResolvedValueOnce(Response.json({ code: 'CHAT_ALREADY_SAVED' }, { status: 409 }));
    fireEvent.click(screen.getByText('Send'));
    const link = await screen.findByRole('link', { name: 'Open saved chat' });
    expect(link).toHaveAttribute('href', `/chats/${id}`);
    expect(screen.queryByLabelText('Temporary chat active')).not.toBeInTheDocument();
    expect(screen.queryByText('Retry')).not.toBeInTheDocument();
    expect(screen.getByText('Send')).toBeDisabled();
    expect(screen.getByText('Private follow-up')).toBeVisible();
    // Next can mount the saved page before the old query's GC timer fires.
    let loadHistory!: (response: Response) => void;
    request.mockImplementation(async url => {
      if (url === statusUrl) return Response.json(saved);
      if (url === `${statusUrl}/feedback`) return Response.json({ feedback: {} });
      if (url === `${statusUrl}/messages`) return new Promise<Response>(resolve => { loadHistory = resolve; });
      throw new Error(`Unexpected request: ${url}`);
    });
    window.history.replaceState(null, '', link.getAttribute('href'));
    unmount();
    render(
      <QueryClientProvider client={client}>
        <ChatWorkspace />
      </QueryClientProvider>
    );
    expect(screen.queryByText('Private follow-up')).not.toBeInTheDocument();
    expect(screen.getByText('Send')).toBeDisabled();
    loadHistory(history('Only the saved turns'));
    await screen.findByText('Only the saved turns');
    expect(screen.getByRole('banner')).toHaveTextContent('Project notes');
    expect(screen.getByText('Send')).toBeEnabled();
    expect(request.mock.calls.filter(([url]) => url === '/api/chat')).toHaveLength(2);
    expect(request.mock.calls.some(([url]) => url === endUrl)).toBe(false);
  });

  it.each(['header', 'reaction'])('blocks the %s save until a private follow-up is accepted, then allows it mid-stream', async source => {
    const { request, finishReply, confirm, submitReaction } = await startChat();
    await finishReply();
    fireEvent.click(screen.getByText('Cancel'));
    let acceptFollowUp!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise(resolve => { acceptFollowUp = resolve; }));
    fireEvent.click(screen.getByText('Send'));
    await screen.findByText('Private follow-up');
    const save = screen.getByRole('button', { name: 'Save chat' });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    if (source === 'reaction') {
      fireEvent.click(screen.getByRole('button', { name: 'Like' }));
      expect(screen.getByRole('button', { name: 'Save and react' })).toBeDisabled();
    }
    expect(request.mock.calls.some(([url]) => url === saveUrl)).toBe(false);
    let reply!: ReadableStreamDefaultController<UIMessageChunk>;
    acceptFollowUp(createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({ start(controller) { reply = controller; } }),
    }));
    await waitFor(() => expect(save).toBeEnabled());
    if (source === 'reaction') {
      fireEvent.click(screen.getByRole('button', { name: 'Save and react' }));
      await screen.findByText('What did you like?');
      await waitFor(() => expect(submitReaction).toHaveBeenCalledTimes(1));
    } else {
      fireEvent.click(save);
      confirm();
    }
    await screen.findByText(/Saved thread:/);
    await act(async () => {
      reply.enqueue({ type: 'start', messageId: 'second-reply' });
      reply.enqueue({ type: 'text-start', id: 'text' });
      reply.enqueue({ type: 'text-delta', id: 'text', delta: 'Continued after saving' });
      reply.enqueue({ type: 'text-end', id: 'text' });
      reply.enqueue({ type: 'finish' });
      reply.close();
    });
    await screen.findByText('Continued after saving');
  });

  it('preserves the rejected-turn lock if a save was already in flight when the conflict arrived', async () => {
    window.history.replaceState(null, '', '/chats/temporary');
    let finishSave!: (response: Response) => void;
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id }))
      .mockReturnValueOnce(new Promise(resolve => { finishSave = resolve; }));
    vi.stubGlobal('fetch', request);
    const client = new QueryClient();
    const { result } = renderHook(() => useChatLifecycle({
      pathname: '/chats/temporary',
      pushRoute: vi.fn(),
      replaceRoute: (path, historyEntryId) => window.history.replaceState({ lumyChatHistoryEntryId: historyEntryId }, '', path),
    }), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await act(async () => {
      await result.current.ensureConversation({
        message: { id: 'user1', role: 'user', parts: [{ type: 'text', text: 'Project notes' }] },
        UIModelId: 'fast', mode: null,
      }, true);
    });
    let saving!: Promise<boolean>;
    act(() => { saving = result.current.saveToHistory(); });
    await waitFor(() => expect(request).toHaveBeenCalledWith(saveUrl, expect.anything()));
    act(() => result.current.onAlreadySaved());
    await act(async () => {
      finishSave(Response.json(saved));
      expect(await saving).toBe(false);
    });
    expect(result.current.saveStatus).toBe('already-saved');
    expect(window.location.pathname).toBe('/chats/temporary');
    expect(client.getQueryData(['conversation', id])).toEqual(saved);
  });

  it('only offers Save after a rejected first turn is accepted on retry', async () => {
    window.history.replaceState(null, '', '/chats/temporary');
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id }))
      .mockResolvedValueOnce(Response.json({ code: 'RATE_LIMITED' }, { status: 429 }))
      .mockResolvedValueOnce(createUIMessageStreamResponse({
        stream: new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: 'start', messageId: 'retry' });
            controller.close();
          },
        }),
      }))
      .mockResolvedValue(Response.json({ success: true }));
    vi.stubGlobal('fetch', request);
    render(<QueryClientProvider client={new QueryClient()}><ChatWorkspace /></QueryClientProvider>);
    fireEvent.click(screen.getByText('Send'));
    const retry = await screen.findByText('Retry');
    expect(screen.getByText('Project notes', { selector: 'p' })).toBeVisible();
    expect(screen.getByRole('banner')).toHaveTextContent('Project notes');
    expect(document.title).toBe('Temporary Chat - Lumy');
    expect(screen.queryByRole('button', { name: 'Save chat' })).not.toBeInTheDocument();
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Save chat' })).toBeEnabled();
  });

  it('ends a late-created temporary chat if New Chat was selected while waiting', async () => {
    window.history.replaceState(null, '', '/chats/temporary');
    let finishCreate!: (response: Response) => void;
    const request = vi.fn<typeof fetch>()
      .mockReturnValueOnce(new Promise((resolve) => { finishCreate = resolve; }))
      .mockResolvedValueOnce(Response.json({ success: true }));
    vi.stubGlobal('fetch', request);
    const client = new QueryClient();
    const page = () => <QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>;
    const { rerender } = render(page());
    fireEvent.click(screen.getByText('Send'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Temporary chat' })).toBeDisabled());
    window.history.replaceState(null, '', '/');
    rerender(page());
    expect(screen.getByRole('button', { name: 'Temporary chat' })).toBeEnabled();
    finishCreate(Response.json({ id }));
    await waitFor(() => expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/conversations/create', endUrl]));
    expect(screen.getByRole('heading')).toHaveTextContent('Need anything?');
  });

  it('keeps sending paused if verification races a delayed commit, including after another failed retry', async () => {
    const { request, confirm, finishReply } = await startChat();
    await finishReply();
    request.mockRejectedValueOnce(new TypeError('Connection lost before commit'));
    confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('Sending is paused');
    expect(request).toHaveBeenCalledWith(statusUrl, { cache: 'no-store' });
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    confirm();
    await waitFor(() => expect(request.mock.calls.filter(([url]) => url === saveUrl)).toHaveLength(2));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByLabelText('Temporary chat active')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Send'));
    expect(request.mock.calls.filter(([url]) => url === '/api/chat')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Save status unknown/ }));
    confirm();
    await screen.findByText('Saved thread: reply');
    expect(screen.getByText('Send')).toBeEnabled();
  });

  it('allows private sends after an initial save was rejected before any write', async () => {
    const { request, confirm, finishReply } = await startChat();
    await finishReply();
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save');
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByLabelText('Temporary chat active')).toBeVisible();
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    fireEvent.click(screen.getByText('Send'));
    await screen.findByText('Retry');
    expect(JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body))).toMatchObject({ id, requireTemporary: true });
  });

  it('removes a rejected private follow-up on promotion and skips it in regular context', async () => {
    const { request, confirm, finishReply } = await startChat();
    await finishReply();
    fireEvent.click(screen.getByText('Cancel'));
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    fireEvent.click(screen.getByText('Send'));
    await screen.findByText('Retry');
    const rejected = JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body)).messages.at(-1);
    fireEvent.click(screen.getByRole('button', { name: 'Save chat' }));
    confirm();
    await screen.findByText('Saved thread: reply');
    expect(screen.queryByText('Retry')).not.toBeInTheDocument();
    expect(screen.queryByText('Private follow-up')).not.toBeInTheDocument();
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    fireEvent.click(screen.getByText('Send'));
    await screen.findByText('Retry');
    const regular = JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body));
    expect(regular.previousMessageId).toBe('reply');
    expect(regular.messages).toHaveLength(3);
    expect(regular.messages).not.toContainEqual(expect.objectContaining({ id: rejected.id }));
    expect(regular).not.toHaveProperty('requireTemporary');
  });

  it('keeps both branches through promotion and sends to the selected parent', async () => {
    const { request, confirm, finishReply } = await startChat();
    await finishReply();
    fireEvent.click(screen.getByText('Cancel'));
    request.mockResolvedValueOnce(createUIMessageStreamResponse({
      stream: new ReadableStream<UIMessageChunk>({
        start(controller) {
          controller.enqueue({ type: 'start', messageId: 'revision' });
          controller.enqueue({ type: 'text-start', id: 'text' });
          controller.enqueue({ type: 'text-delta', id: 'text', delta: 'Revised reply' });
          controller.enqueue({ type: 'text-end', id: 'text' });
          controller.enqueue({ type: 'finish' });
          controller.close();
        },
      }),
    }));
    fireEvent.click(screen.getByText('Edit'));
    await screen.findByText('Revised reply');
    expect(screen.queryByText('Project notes', { selector: 'p' })).not.toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveTextContent('Project notes');
    fireEvent.click(screen.getByRole('button', { name: 'Save chat' }));
    confirm();
    await screen.findByText('Saved thread: revision');
    fireEvent.click(screen.getByText('Previous branch'));
    await screen.findByText('Saved thread: reply');
    expect(screen.getByText('Project notes', { selector: 'p' })).toBeVisible();
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    fireEvent.click(screen.getByText('Send'));
    await screen.findByText('Retry');
    const followUp = JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body));
    expect(followUp.previousMessageId).toBe('reply');
    expect(followUp.messages).toHaveLength(3);
    expect(followUp.messages[1].id).toBe('reply');
    expect(request.mock.calls.filter(([url]) => url === '/api/conversations/create')).toHaveLength(1);
  });

  it('does not assume a 500 ruled out a commit and cleans up once on exit', async () => {
    const { request, confirm, finishReply, unmount } = await startChat();
    await finishReply();
    request.mockResolvedValueOnce(new Response(null, { status: 500 }));
    confirm();
    await screen.findByRole('alert');
    fireEvent.click(screen.getByText('Close'));
    expect(request).toHaveBeenCalledWith(statusUrl, { cache: 'no-store' });
    expect(screen.getByText('Send')).toBeDisabled();
    expect(window.location.pathname).toBe('/chats/temporary');
    expect(screen.getByText('First half and second half')).toBeVisible();
    window.dispatchEvent(new Event('pagehide'));
    unmount();
    expect(request.mock.calls.filter(([url]) => url === endUrl)).toHaveLength(1);
  });

  it.each([200, 500])('defers leave cleanup until the save settles (HTTP %i)', async (status) => {
    const { request, client, confirm, finishReply, unmount } = await startChat();
    await finishReply();
    let finishSave!: (response: Response) => void;
    request.mockReturnValueOnce(new Promise((resolve) => { finishSave = resolve; }));
    confirm();
    await screen.findByText('Saving…');
    window.dispatchEvent(new Event('pagehide'));
    unmount();
    window.history.replaceState(null, '', '/');
    expect(request).not.toHaveBeenCalledWith(endUrl, expect.anything());
    finishSave(Response.json(status === 200 ? saved : {}, { status }));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(request.mock.calls.filter(([url]) => url === endUrl)).toHaveLength(status === 200 ? 0 : 1);
    expect(window.location.pathname).toBe('/');
  });
});
