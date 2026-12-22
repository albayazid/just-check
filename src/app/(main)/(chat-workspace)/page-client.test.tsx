import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createUIMessageStreamResponse, type UIMessage, type UIMessageChunk } from 'ai';
import { afterEach, expect, it, vi } from 'vitest';
import { useConversationStarterStore } from '@/stores/message-store';
import { NEW_CHAT_EVENT } from '@/hooks/use-active-chat-id';
import ChatWorkspace from './page-client';

const chatId = '6123df2c-aa34-4675-a1ea-526e05b82213';
const messagesUrl = `/api/conversations/${chatId}/messages`;

const push = vi.hoisted(() => vi.fn());
vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ userId: 'user' }) }));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push }),
}));
vi.mock('@/hooks/use-subscription-and-allowance', () => ({
  useSubscriptionAndAllowanceStatus: () => ({ hasAllowance: true, remainingPercentage: 100 }),
}));
vi.mock('@/components/ui/sidebar', () => ({ useSidebar: () => ({ toggleSidebar: vi.fn() }) }));
vi.mock('@/components/chat/regular-chat-actions', () => ({ default: () => null }));
vi.mock('@/components/messages/renderers/MessageRenderer', () => ({
  MessageRenderer: ({ message, failedUserIds, onRetryUserMessage, onBranchPrevious, onRegenerate, onEdit }: {
    message: UIMessage;
    failedUserIds: Set<string>;
    onRetryUserMessage: (id: string) => void;
    onBranchPrevious?: () => void;
    onRegenerate?: () => void;
    onEdit?: (parts: UIMessage['parts']) => void;
  }) => (
    <>
      <p>{message.parts.map(part => part.type === 'text' ? part.text : '')}</p>
      {failedUserIds.has(message.id) && <button onClick={() => onRetryUserMessage(message.id)}>Retry</button>}
      {onBranchPrevious && <button onClick={onBranchPrevious}>Previous branch</button>}
      {onRegenerate && <button onClick={onRegenerate}>Regenerate</button>}
      {onEdit && <button onClick={() => onEdit([{ type: 'text', text: 'Edited question' }])}>Edit</button>}
    </>
  ),
}));

function workspaceClient() {
  const client = new QueryClient();
  // Keep the creation response fresh so the fetch sequence only covers turns and uploads.
  client.setQueryDefaults(['conversation'], { staleTime: Infinity });
  return client;
}

async function submitText(user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) {
  // A pointer click puts the composer into desktop keyboard mode in jsdom.
  await user.click(input);
  fireEvent.change(input, { target: { value: text } });
  await user.keyboard('{Enter}');
}

function reply(id = 'reply') {
  return createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        controller.enqueue({ type: 'start', messageId: id });
        controller.enqueue({ type: 'text-start', id: 'text' });
        controller.enqueue({ type: 'text-delta', id: 'text', delta: 'Received' });
        controller.enqueue({ type: 'text-end', id: 'text' });
        controller.enqueue({ type: 'finish' });
        controller.close();
      },
    }),
  });
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
  useConversationStarterStore.setState({ starters: {} });
});

const otherChatId = 'ff623dc1-3180-49d8-9d13-566dccf69ed5';
const historyKey = ['conversationMessages', 'user', chatId];
function history(answer: string) {
  return {
    messages: [
      { id: 'question', role: 'user', parts: [{ type: 'text', text: 'Question' }] },
      { id: 'answer', role: 'assistant', parts: [{ type: 'text', text: answer }], metadata: { previous_message_id: 'question' } },
    ],
  };
}

function openSavedChat(client: QueryClient, { cachedFeedback = true } = {}) {
  for (const id of [chatId, otherChatId]) {
    client.setQueryData(['conversation', id], { title: 'Saved conversation', is_temporary: false });
    if (cachedFeedback) client.setQueryData(['conversationFeedback', 'user', id], {});
  }
  window.history.replaceState(null, '', `/chats/${chatId}`);
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  return (id: string) => {
    window.history.replaceState(null, '', `/chats/${id}`);
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
  };
}

it('loads history and feedback once per chat in parallel on A → B → A → B', async () => {
  const request = vi.fn<typeof fetch>(async url => {
    if (String(url).endsWith('/feedback')) return Response.json({ feedback: {} });
    return Response.json(history(url === messagesUrl ? 'Answer A' : 'Answer B'));
  });
  vi.stubGlobal('fetch', request);
  const visit = openSavedChat(workspaceClient(), { cachedFeedback: false });
  expect(request.mock.calls.map(([url]) => url)).toEqual([messagesUrl, `/api/conversations/${chatId}/feedback`]);
  await screen.findByText('Answer A');
  visit(otherChatId);
  await screen.findByText('Answer B');
  visit(chatId);
  expect(screen.getByText('Answer A')).toBeVisible();
  expect(screen.queryByText('Answer B')).not.toBeInTheDocument();
  visit(otherChatId);
  expect(screen.getByText('Answer B')).toBeVisible();
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    messagesUrl, `/api/conversations/${chatId}/feedback`,
    `/api/conversations/${otherChatId}/messages`, `/api/conversations/${otherChatId}/feedback`,
  ]);
});

it('displays a stale snapshot immediately, then sends the refreshed same-ID answer without disturbing the draft', async () => {
  const client = workspaceClient();
  client.setQueryData(historyKey, history('Earlier answer'), { updatedAt: Date.now() - 10 * 60_000 });
  let finishRefresh!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json(history('Server snapshot')));
  vi.stubGlobal('fetch', request);
  openSavedChat(client);
  expect(screen.getByText('Earlier answer')).toBeVisible();
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Follow up' } });
  finishRefresh(Response.json(history('Revised answer')));
  await screen.findByText('Revised answer');
  expect(screen.queryByText('Earlier answer')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('Follow up');
  const user = userEvent.setup();
  await user.click(input);
  await user.keyboard('{Enter}');
  await screen.findByText('Received');
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toMatchObject({
    previousMessageId: 'answer',
    messages: [{ id: 'question' }, { parts: [{ text: 'Revised answer' }] }, { parts: [{ text: 'Follow up' }] }],
  });
  await waitFor(() => expect(client.getQueryData(historyKey)).toEqual(history('Server snapshot')));
  expect(screen.getByText('Received')).toBeVisible();
});

it('preserves a branch selection across a late refresh and uses it as the reply parent', async () => {
  const client = workspaceClient();
  const initial = history('First version');
  initial.messages.push({ ...history('Second version').messages[1], id: 'second' });
  client.setQueryData(historyKey, initial, { updatedAt: 1 });
  let finishRefresh!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal('fetch', request);
  openSavedChat(client);
  fireEvent.click(screen.getByText('Previous branch'));
  expect(screen.getByText('Second version')).toBeVisible();
  finishRefresh(Response.json(history('Updated default')));
  await waitFor(() => expect(client.getQueryData(historyKey)).toEqual(history('Updated default')));
  expect(screen.getByText('Second version')).toBeVisible();
  await submitText(userEvent.setup(), screen.getByRole('textbox'), 'Continue this branch');
  await screen.findByText('Retry');
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toMatchObject({
    previousMessageId: 'second', messages: [{ id: 'question' }, { id: 'second' }, { parts: [{ text: 'Continue this branch' }] }],
  });
});

it.each(['Edit', 'Regenerate'])('ignores a late refresh after %s and keeps the original branch', async action => {
  const client = workspaceClient();
  client.setQueryData(historyKey, history('Original reply'), { updatedAt: 1 });
  let finishRefresh!: (response: Response) => void;
  let finishGeneration!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { finishGeneration = resolve; }))
    .mockResolvedValueOnce(Response.json(history('Confirmed reply')));
  vi.stubGlobal('fetch', request);
  openSavedChat(client);
  fireEvent.click(screen.getByText(action));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(client.getQueryState(historyKey)?.isInvalidated).toBe(true);
  if (action === 'Edit') expect(screen.getByText('Edited question')).toBeVisible();
  finishGeneration(reply());
  await screen.findByText('Received');
  await waitFor(() => expect(client.getQueryData(historyKey)).toEqual(history('Confirmed reply')));
  await act(async () => { finishRefresh(Response.json(history('Obsolete reply'))); });
  expect(client.getQueryData(historyKey)).toEqual(history('Confirmed reply'));
  expect(screen.getByText('Received')).toBeVisible();
  fireEvent.click(screen.getByText('Previous branch'));
  expect(screen.getByText('Original reply')).toBeVisible();
});

it('does not reuse a rejected prompt on immediate reopening and rechecks even a recent history', async () => {
  const client = workspaceClient();
  client.setQueryData(historyKey, history('Previous reply'));
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json(history('Other chat')))
    .mockResolvedValueOnce(Response.json(history('Checked reply')));
  vi.stubGlobal('fetch', request);
  const visit = openSavedChat(client);
  await submitText(userEvent.setup(), screen.getByRole('textbox'), 'Rejected prompt');
  await screen.findByText('Retry');
  expect(client.getQueryData(historyKey)).toEqual(history('Previous reply'));
  visit(otherChatId);
  await screen.findByText('Other chat');
  visit(chatId);
  expect(screen.queryByText('Rejected prompt')).not.toBeInTheDocument();
  expect(screen.getByText('Previous reply')).toBeVisible();
  await screen.findByText('Checked reply');
  expect(request.mock.calls.filter(([url]) => url === messagesUrl)).toHaveLength(1);
});

it('revalidates after leaving a running reply without caching the partial stream', async () => {
  const client = workspaceClient();
  client.setQueryData(historyKey, history('Earlier reply'));
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.enqueue({ type: 'start', messageId: 'partial' });
      controller.enqueue({ type: 'text-start', id: 'text' });
      controller.enqueue({ type: 'text-delta', id: 'text', delta: 'Still generating' });
    },
  });
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(createUIMessageStreamResponse({ stream }))
    .mockResolvedValueOnce(Response.json(history('Other conversation')))
    .mockResolvedValueOnce(Response.json(history('Persisted after interruption')));
  vi.stubGlobal('fetch', request);
  const visit = openSavedChat(client);
  await submitText(userEvent.setup(), screen.getByRole('textbox'), 'New turn');
  await screen.findByText('Still generating');
  expect(client.getQueryData(historyKey)).toEqual(history('Earlier reply'));
  visit(otherChatId);
  await screen.findByText('Other conversation');
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  visit(chatId);
  expect(screen.queryByText('Still generating')).not.toBeInTheDocument();
  await screen.findByText('Persisted after interruption');
  expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/chat', `/api/conversations/${otherChatId}/messages`, messagesUrl]);
});

it('cancels the previous turn’s history read before a retry and keeps the latest confirmed reply', async () => {
  const client = workspaceClient();
  client.setQueryData(historyKey, history('Earlier reply'));
  let finishOldRead!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(reply())
    .mockReturnValueOnce(new Promise(resolve => { finishOldRead = resolve; }))
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(reply('retried'))
    .mockResolvedValueOnce(Response.json(history('Latest confirmed reply')));
  vi.stubGlobal('fetch', request);
  openSavedChat(client);
  const user = userEvent.setup();
  const input = screen.getByRole('textbox');
  await submitText(user, input, 'First follow-up');
  await screen.findByText('Received');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  await submitText(user, input, 'Second follow-up');
  await user.click(await screen.findByText('Retry'));
  await waitFor(() => expect(client.getQueryData(historyKey)).toEqual(history('Latest confirmed reply')));
  await act(async () => { finishOldRead(Response.json(history('Obsolete reply'))); });
  expect(request.mock.calls[1][1]?.signal?.aborted).toBe(true);
  expect(client.getQueryData(historyKey)).toEqual(history('Latest confirmed reply'));
  expect(screen.getAllByText('Received')).toHaveLength(2);
});

it('does not replay a delayed first turn based on cached empty history', async () => {
  const client = workspaceClient();
  client.setQueryData(historyKey, { messages: [] });
  useConversationStarterStore.getState().setConversationStarter(chatId, {
    message: { id: 'first', role: 'user', parts: [{ type: 'text', text: 'Delayed first prompt' }] },
    UIModelId: 'fast', mode: null,
  });
  let finishRefresh!: (response: Response) => void;
  const request = vi.fn<typeof fetch>().mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }));
  vi.stubGlobal('fetch', request);
  openSavedChat(client);
  expect(request.mock.calls.map(([url]) => url)).toEqual([messagesUrl]);
  expect(screen.queryByText('Delayed first prompt')).not.toBeInTheDocument();
  finishRefresh(Response.json(history('Another tab already sent it')));
  await screen.findByText('Another tab already sent it');
  await waitFor(() => expect(useConversationStarterStore.getState().starters[chatId]).toBeUndefined());
  expect(request).toHaveBeenCalledTimes(1);
});

it('rechecks a warm conversation already open when its creation response arrives', async () => {
  const client = workspaceClient();
  let finishCreate!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(new Promise(resolve => { finishCreate = resolve; }))
    .mockResolvedValueOnce(Response.json(history('Already saved in another tab')));
  vi.stubGlobal('fetch', request);
  const { unmount } = render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  await submitText(userEvent.setup(), screen.getByRole('textbox'), 'Delayed question');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  unmount();
  client.setQueryData(historyKey, { messages: [] });
  openSavedChat(client);
  finishCreate(Response.json({ id: chatId }));
  await screen.findByText('Already saved in another tab');
  await waitFor(() => expect(useConversationStarterStore.getState().starters[chatId]).toBeUndefined());
  expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/conversations/create', messagesUrl]);
});

it('retains readable stale history on a transient refresh failure and retries on the next visit', async () => {
  const client = workspaceClient();
  client.setQueryData(historyKey, history('Readable reply'), { updatedAt: 1 });
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json(history('Other chat')))
    .mockResolvedValueOnce(Response.json(history('Recovered reply')));
  vi.stubGlobal('fetch', request);
  const visit = openSavedChat(client);
  await waitFor(() => expect(client.getQueryState(historyKey)?.status).toBe('error'));
  expect(screen.getByText('Readable reply')).toBeVisible();
  expect(push).not.toHaveBeenCalled();
  visit(otherChatId);
  await screen.findByText('Other chat');
  visit(chatId);
  await screen.findByText('Recovered reply');
});

it.each([401, 403, 404])('evicts inaccessible history and exits on HTTP %i', async status => {
  const client = workspaceClient();
  client.setQueryData(historyKey, history('No longer accessible'), { updatedAt: 1 });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status })));
  openSavedChat(client);
  await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
  expect(client.getQueryData(historyKey)).toBeUndefined();
  expect(screen.queryByText('No longer accessible')).not.toBeInTheDocument();
});

it('preserves the draft, upload and selections when switching modes, then sends in the selected mode', async () => {
  const client = workspaceClient();
  const user = userEvent.setup();
  const file = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  const upload = { attachmentUrl: 'attachment://notes', originalName: file.name, mimeType: file.type };
  let finishUpload!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(new Promise((resolve) => { finishUpload = resolve; }))
    .mockResolvedValueOnce(Response.json({ id: chatId }))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal('fetch', request);
  const page = () => <QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>;
  const { rerender } = render(page());
  const input = screen.getByRole('textbox');
  const toggle = screen.getByRole('button', { name: 'Temporary chat' });
  fireEvent.change(input, { target: { value: 'Explain my notes' } });
  await user.click(screen.getByRole('button', { name: 'Fast' }));
  await user.click(screen.getByRole('menuitem', { name: /^Thinker/ }));
  await user.click(screen.getByRole('button', { name: 'Chat mode' }));
  await user.click(screen.getByRole('menuitem', { name: 'Study Mode' }));
  await user.click(input);
  fireEvent.paste(input, { clipboardData: { files: [file] } });
  const preview = await screen.findByText(file.name);

  for (const path of ['/chats/temporary', '/']) {
    await user.click(toggle);
    expect(window.location.pathname).toBe(path);
    // Next updates usePathname after the native history change.
    rerender(page());
    expect(toggle).toHaveAttribute('aria-pressed', String(path === '/chats/temporary'));
    expect(screen.getByRole('heading')).toHaveTextContent(path === '/' ? 'Need anything?' : 'Temporary chat');
    expect(screen.getByRole('textbox')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('Explain my notes');
    expect(screen.getByText(file.name)).toBe(preview);
    expect(screen.getByText('Uploading...')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thinker' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Turn off Study Mode' })).toBeVisible();
  }

  expect(request).toHaveBeenCalledTimes(1);
  finishUpload(Response.json({ files: [upload] }));
  await waitFor(() => expect(screen.queryByText('Uploading...')).not.toBeInTheDocument());
  await user.keyboard('{Enter}');
  await screen.findByText('Received');
  expect(window.location.pathname).toBe(`/chats/${chatId}`);
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveFocus();
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({ title: 'Explain my notes', isTemporary: false });
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({
    id: chatId, mode: 'study', UIModelId: 'thinker',
    messages: [{ parts: [{ text: 'Explain my notes' }, { url: upload.attachmentUrl, filename: file.name }] }],
  });
  expect(useConversationStarterStore.getState().starters).toEqual({});
});

it('retains a late regular starter with its attachment until that specific chat is opened', async () => {
  const client = workspaceClient();
  const user = userEvent.setup();
  const file = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  const upload = { attachmentUrl: 'attachment://notes', originalName: file.name, mimeType: file.type };
  let finishCreate!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ files: [upload] }))
    .mockReturnValueOnce(new Promise(resolve => { finishCreate = resolve; }))
    .mockResolvedValueOnce(Response.json({ messages: [] }))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal('fetch', request);
  const { unmount } = render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Read this file' } });
  fireEvent.paste(input, { clipboardData: { files: [file] } });
  await waitFor(() => expect(screen.queryByText('Uploading...')).not.toBeInTheDocument());
  await user.click(input);
  await user.keyboard('{Enter}');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  unmount();
  finishCreate(Response.json({ id: chatId }));
  await waitFor(() => expect(useConversationStarterStore.getState().starters[chatId]).toBeDefined());
  expect(push).not.toHaveBeenCalled();
  useConversationStarterStore.getState().setConversationStarter('other', {
    message: { role: 'user', id: 'other', parts: [{ type: 'text', text: 'Other draft' }] }, UIModelId: 'fast', mode: null,
  });
  window.history.replaceState(null, '', `/chats/${chatId}`);
  client.setQueryData(['conversationFeedback', 'user', chatId], {});
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  await screen.findByText('Received');
  const chats = request.mock.calls.filter(([url]) => url === '/api/chat');
  expect(chats).toHaveLength(1);
  expect(JSON.parse(String(chats[0][1]?.body))).toMatchObject({
    id: chatId,
    messages: [{ parts: [
      { type: 'text', text: 'Read this file' },
      { type: 'file', url: upload.attachmentUrl, filename: file.name },
    ] }],
  });
  expect(Object.keys(useConversationStarterStore.getState().starters)).toEqual(['other']);
});

it('starts a fresh session when New Chat is selected while the URL is still home', async () => {
  const user = userEvent.setup();
  let finishFirst!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(new Promise(resolve => { finishFirst = resolve; }))
    .mockResolvedValueOnce(Response.json({ id: chatId }))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal('fetch', request);
  render(<QueryClientProvider client={workspaceClient()}><ChatWorkspace /></QueryClientProvider>);
  const original = screen.getByRole('textbox');
  await submitText(user, original, 'Older question');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await user.type(original, 'Older draft');
  act(() => { window.dispatchEvent(new Event(NEW_CHAT_EVENT)); });
  const next = screen.getByRole('textbox');
  expect(next).not.toBe(original);
  expect(next).toHaveValue('');
  await submitText(user, next, 'Current question');
  await screen.findByText('Received');
  finishFirst(Response.json({ id: 'old-chat' }));
  await waitFor(() => expect(useConversationStarterStore.getState().starters['old-chat']).toBeDefined());
  expect(window.location.pathname).toBe(`/chats/${chatId}`);
  expect(screen.getByRole('textbox')).toBe(next);
  expect(screen.queryByText('Older question')).not.toBeInTheDocument();
  expect(screen.getByText('Current question', { selector: 'p' })).toBeVisible();
  expect(screen.getByRole('banner')).toHaveTextContent('Current question');
  expect(request.mock.calls.filter(([url]) => url === '/api/chat')).toHaveLength(1);
});

it.each(['/', '/chats/temporary'])('shows the turn immediately and preserves the live composer, selections and upload on %s', async path => {
  window.history.replaceState(null, '', path);
  const client = workspaceClient();
  const user = userEvent.setup();
  let finishCreate!: (response: Response) => void;
  let finishUpload!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(new Promise(resolve => { finishCreate = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { finishUpload = resolve; }))
    .mockResolvedValueOnce(reply())
    .mockImplementation(async url => {
      if (url === messagesUrl) return Response.json({ messages: [] });
      if (url === '/api/chat') return reply('follow-up');
      throw new Error(`Unexpected request: ${url}`);
    });
  vi.stubGlobal('fetch', request);
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  const header = screen.getByRole('banner');
  expect(header).toHaveTextContent('Lumy');
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'First question' } });
  await user.click(input);
  await user.keyboard('{Enter}');
  const bubble = screen.getByText('First question', { selector: 'p' });
  expect(screen.getByRole('banner')).toBe(header);
  expect(within(header).getByText('First question')).toBeVisible();
  expect(within(header).queryByRole('button', { name: 'First question' })).not.toBeInTheDocument();
  expect(window.location.pathname).toBe(path);
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('');
  expect(input).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Sending message' })).toBeDisabled();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
    title: 'First question', isTemporary: path === '/chats/temporary',
  });
  await user.click(screen.getByRole('button', { name: 'Fast' }));
  await user.click(screen.getByRole('menuitem', { name: /^Thinker/ }));
  await user.click(screen.getByRole('button', { name: 'Chat mode' }));
  await user.click(screen.getByRole('menuitem', { name: 'Study Mode' }));
  const file = new File(['notes'], 'followup.txt', { type: 'text/plain' });
  fireEvent.change(input, { target: { value: 'Second question' } });
  fireEvent.paste(input, { clipboardData: { files: [file] } });
  expect(await screen.findByText('Uploading...')).toBeInTheDocument();
  finishCreate(Response.json({ id: chatId }));
  await screen.findByText('Received', {}, { timeout: 4000 });
  expect(window.location.pathname).toBe(path === '/' ? `/chats/${chatId}` : path);
  expect(screen.getByText('First question', { selector: 'p' })).toBe(bubble);
  expect(screen.getByRole('banner')).toBe(header);
  expect(header).toHaveTextContent('First question');
  expect(document.title).toBe(path === '/' ? 'First question - Lumy' : 'Temporary Chat - Lumy');
  const next = screen.getByRole('textbox');
  expect(next).toBe(input);
  expect(next).toHaveValue('Second question');
  expect(screen.getByRole('button', { name: 'Thinker' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Turn off Study Mode' })).toBeVisible();
  expect(screen.getByText(file.name)).toBeInTheDocument();
  finishUpload(Response.json({ files: [
    { attachmentUrl: 'attachment://followup', originalName: file.name, mimeType: file.type },
  ] }));
  await waitFor(() => expect(screen.queryByText('Uploading...')).not.toBeInTheDocument());
  await user.click(next);
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.getAllByText('Received')).toHaveLength(2));
  expect(header).toHaveTextContent('First question');
  const chats = request.mock.calls.filter(([url]) => url === '/api/chat');
  expect(chats).toHaveLength(2);
  expect(JSON.parse(String(chats[0][1]?.body))).toMatchObject({ UIModelId: 'fast', mode: null });
  expect(JSON.parse(String(chats[1][1]?.body))).toMatchObject({ id: chatId, previousMessageId: 'reply', UIModelId: 'thinker', mode: 'study' });
  expect(JSON.parse(String(chats[1][1]?.body)).messages.at(-1).parts).toMatchObject([
    { type: 'text', text: 'Second question' },
    { type: 'file', url: 'attachment://followup', filename: file.name },
  ]);
  expect(request.mock.calls.filter(([url]) => url === '/api/upload')).toHaveLength(1);
  expect(request.mock.calls.filter(([url]) => url === messagesUrl)).toHaveLength(path === '/' ? 2 : 0);
});

it('discards private follow-up text, selections and uploads when New Chat abandons creation', async () => {
  window.history.replaceState(null, '', '/chats/temporary');
  const client = workspaceClient();
  const user = userEvent.setup();
  let finishCreate!: (response: Response) => void;
  let finishUpload!: (response: Response) => void;
  const request = vi.fn<typeof fetch>()
    .mockReturnValueOnce(new Promise(resolve => { finishCreate = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { finishUpload = resolve; }))
    .mockResolvedValueOnce(Response.json({ success: true }))
    .mockResolvedValueOnce(Response.json({ id: chatId }))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal('fetch', request);
  const page = () => <QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>;
  const { rerender } = render(page());
  const input = screen.getByRole('textbox');
  await submitText(user, input, 'Temporary question');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await user.click(screen.getByRole('button', { name: 'Fast' }));
  await user.click(screen.getByRole('menuitem', { name: /^Thinker/ }));
  const file = new File(['private'], 'private.txt', { type: 'text/plain' });
  fireEvent.change(input, { target: { value: 'Private follow-up' } });
  fireEvent.paste(input, { clipboardData: { files: [file] } });
  await screen.findByText('Uploading...');

  window.history.replaceState(null, '', '/');
  rerender(page());
  const regular = screen.getByRole('textbox');
  expect(regular).toHaveValue('');
  expect(screen.getByRole('banner')).toHaveTextContent('Lumy');
  expect(screen.queryByText('Temporary question')).not.toBeInTheDocument();
  expect(screen.queryByText(file.name)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Fast' })).toBeVisible();
  finishUpload(Response.json({ files: [
    { attachmentUrl: 'attachment://private', originalName: file.name, mimeType: file.type },
  ] }));
  finishCreate(Response.json({ id: 'abandoned' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/conversations/abandoned/end-temporary', expect.anything()));
  await submitText(user, regular, 'New regular question');
  await screen.findByText('Received');
  expect(window.location.pathname).toBe(`/chats/${chatId}`);
  expect(JSON.parse(String(request.mock.calls.find(([url]) => url === '/api/chat')?.[1]?.body))).toMatchObject({
    messages: [{ parts: [{ text: 'New regular question' }] }], UIModelId: 'fast', mode: null,
  });
});

it('keeps a rejected first title private when a different turn is saved to history', async () => {
  window.history.replaceState(null, '', '/chats/temporary');
  const client = workspaceClient();
  const user = userEvent.setup();
  const saved = { title: 'Accepted question', pinned_at: null, archived_at: null, is_temporary: false };
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ id: chatId, title: 'Rejected question' }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json(saved))
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal('fetch', request);
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  const input = screen.getByRole('textbox');
  const header = screen.getByRole('banner');
  await submitText(user, input, 'Rejected question');
  await screen.findByText('Retry');
  expect(header).toHaveTextContent('Rejected question');
  await submitText(user, input, 'Accepted question');
  await screen.findByText('Received');
  expect(header).toHaveTextContent('Rejected question');
  expect(document.title).toBe('Temporary Chat - Lumy');
  expect(client.getQueryData(['conversation', chatId])).toBeUndefined();
  fireEvent.click(within(header).getByRole('button', { name: 'Save chat' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByText('Save chat'));
  await within(header).findByRole('button', { name: 'Accepted question' });
  expect(screen.queryByText('Rejected question')).not.toBeInTheDocument();
  expect(document.title).toBe('Accepted question - Lumy');
  expect(client.getQueryData(['conversation', chatId])).toEqual(saved);
});

it('retries the original turn across lost create and send responses without overwriting the next draft', async () => {
  const request = vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(Response.json({ id: chatId }))
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal('fetch', request);
  const user = userEvent.setup();
  render(<QueryClientProvider client={workspaceClient()}><ChatWorkspace /></QueryClientProvider>);
  const input = screen.getByRole('textbox');
  await submitText(user, input, 'Original question');
  const retry = await screen.findByText('Retry');
  expect(window.location.pathname).toBe('/');
  const bubble = screen.getByText('Original question', { selector: 'p' });
  await user.type(input, 'Next draft');
  await user.click(screen.getByRole('button', { name: 'Fast' }));
  await user.click(screen.getByRole('menuitem', { name: /^Thinker/ }));
  await user.click(retry);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  await user.click(await screen.findByText('Retry'));
  await screen.findByText('Received');
  expect(screen.getByText('Original question', { selector: 'p' })).toBe(bubble);
  expect(input).toHaveValue('Next draft');
  expect(screen.getByRole('button', { name: 'Thinker' })).toBeVisible();
  const calls = request.mock.calls;
  expect(calls.map(([url]) => url)).toEqual(['/api/conversations/create', '/api/conversations/create', '/api/chat', '/api/chat', messagesUrl]);
  const keys = calls.slice(0, 2).map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  const sent = calls.filter(([url]) => url === '/api/chat').map(([, init]) => JSON.parse(String(init?.body)));
  expect(sent[0]).toMatchObject({ id: chatId, UIModelId: 'fast', previousMessageId: null });
  expect(sent[1].messages).toEqual(sent[0].messages);
  expect(sent[1].UIModelId).toBe('fast');
});
