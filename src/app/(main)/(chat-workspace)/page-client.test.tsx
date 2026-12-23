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
  MessageRenderer: ({ message, failedUserIds, canSendMessages, onRetryUserMessage, onBranchPrevious, onRegenerate, onEdit }: {
    message: UIMessage;
    failedUserIds: Set<string>;
    canSendMessages: boolean;
    onRetryUserMessage: (id: string) => void;
    onBranchPrevious?: () => void;
    onRegenerate?: () => void;
    onEdit?: (parts: UIMessage['parts']) => void;
  }) => (
    <>
      <p>{message.parts.map(part => part.type === 'text' ? part.text : '')}</p>
      {failedUserIds.has(message.id) && <button disabled={!canSendMessages} onClick={() => onRetryUserMessage(message.id)}>Retry</button>}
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
const folderId = '0adb49e2-08b3-4f3b-8519-d8a9697a6fbb';
const folderPath = `/folders/${folderId}`;
const folderListUrl = `/api/conversations/list?folder_id=${folderId}&limit=20`;
const folder = { id: folderId, name: 'Research', color: '#3b82f6', clerk_user_id: 'user' };
const otherFolder = { ...folder, id: 'f959e627-f086-43c9-99a3-5829d8009ab7', name: 'Writing' };
const folderKey = ['folders', 'user'];
const emptyFolder = { conversations: [], nextCursor: null, hasMore: false };

async function openFolderMenu(user: ReturnType<typeof userEvent.setup>, label = 'Change folder') {
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
  await user.click(screen.getByRole('menuitem', { name: label }));
}

function openFolderWorkspace(client: QueryClient) {
  client.setQueryData(folderKey, { folders: [folder, otherFolder] });
  window.history.replaceState(null, '', folderPath);
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  return screen.getByRole('textbox');
}

it('loads folders only on demand and carries the live draft through populated, empty and no-folder destinations', async () => {
  const user = userEvent.setup();
  const client = workspaceClient();
  let finishUpload!: (response: Response) => void;
  const request = vi.fn<typeof fetch>(async url => {
    if (url === '/api/upload') return new Promise(resolve => { finishUpload = resolve; });
    if (url === '/api/folders') return Response.json({ folders: [folder, otherFolder] });
    if (url === folderListUrl) return Response.json({
      ...emptyFolder, conversations: [{ id: chatId, title: 'Earlier notes', folder_id: folderId }],
    });
    return Response.json(emptyFolder);
  });
  vi.stubGlobal('fetch', request);
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  const input = screen.getByRole('textbox') as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: 'A long draft' } });
  input.setSelectionRange(2, 6);
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
  expect(request).not.toHaveBeenCalled();
  await user.click(screen.getByRole('menuitem', { name: 'Add to folder' }));
  // jsdom has no geometry for Radix's pointer path between the two menus.
  fireEvent.click(await screen.findByRole('menuitem', { name: folder.name }));
  expect(window.location.pathname).toBe(folderPath);
  expect(await screen.findByRole('link', { name: 'Earlier notes' })).toHaveAttribute('href', `/chats/${chatId}`);
  expect(screen.queryByText('All Folders')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Temporary chat' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Folder options' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Fast' }));
  await user.click(screen.getByRole('menuitem', { name: /^Thinker/ }));
  const file = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  fireEvent.paste(input, { clipboardData: { files: [file] } });
  const preview = await screen.findByText(file.name);
  await openFolderMenu(user);
  fireEvent.click(screen.getByRole('menuitem', { name: otherFolder.name }));
  await screen.findByText('You can also move existing chats here.');
  expect(window.location.pathname).toBe(`/folders/${otherFolder.id}`);
  expect(screen.queryByRole('button', { name: 'Temporary chat' })).not.toBeInTheDocument();
  // The previous heading stays mounted during its exit animation.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Folder options' })).toBeVisible());
  expect(screen.getByText(file.name)).toBe(preview);
  expect(screen.getByText('Uploading...')).toBeVisible();
  finishUpload(Response.json({ files: [
    { attachmentUrl: 'attachment://notes', originalName: file.name, mimeType: file.type },
  ] }));
  await waitFor(() => expect(screen.queryByText('Uploading...')).not.toBeInTheDocument());
  await openFolderMenu(user);
  fireEvent.click(screen.getByRole('menuitem', { name: 'No folder' }));
  expect(window.location.pathname).toBe('/');
  expect(screen.getByRole('button', { name: 'Temporary chat' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('textbox')).toBe(input);
  await waitFor(() => expect(input).toHaveFocus());
  expect(input).toHaveValue('A long draft');
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 6]);
  expect(screen.getByRole('button', { name: 'Thinker' })).toBeVisible();
  expect(screen.getByText(file.name)).toBeInTheDocument();
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/api/folders', folderListUrl, '/api/upload', `/api/conversations/list?folder_id=${otherFolder.id}&limit=20`,
  ]);
});

it('creates in the selected folder after an optimistic send and keeps Back, the breadcrumb and the next draft independent', async () => {
  const client = workspaceClient();
  const user = userEvent.setup();
  let finishCreate!: (response: Response) => void;
  const request = vi.fn<typeof fetch>(async url => {
    if (url === folderListUrl) return Response.json(emptyFolder);
    if (url === '/api/conversations/create') return new Promise(resolve => { finishCreate = resolve; });
    if (url === '/api/chat') return reply();
    return Response.json({ messages: [] });
  });
  vi.stubGlobal('fetch', request);
  const input = openFolderWorkspace(client);
  await screen.findByText('You can also move existing chats here.');
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
  await user.click(screen.getByRole('menuitem', { name: 'Study Mode' }));
  await submitText(user, input, 'Explain my notes');
  const bubble = screen.getByText('Explain my notes', { selector: 'p' });
  expect(window.location.pathname).toBe(folderPath);
  expect(screen.getByRole('link', { name: 'Back to Research' })).toHaveAttribute('href', folderPath);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({
    title: 'Explain my notes', isTemporary: false, folderId,
  });
  fireEvent.change(input, { target: { value: 'Next draft' } });
  finishCreate(Response.json({ id: chatId }));
  await screen.findByText('Received');
  expect(screen.getByText('Explain my notes', { selector: 'p' })).toBe(bubble);
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveFocus();
  expect(input).toHaveValue('Next draft');
  expect(window.location.pathname).toBe(`/chats/${chatId}`);
  expect(screen.getByRole('link', { name: 'Back to Research' })).toHaveAttribute('href', folderPath);
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({ mode: 'study', id: chatId });
  expect(client.getQueryData(['conversation', chatId])).toMatchObject({ folder_id: folderId });
  window.history.back();
  await waitFor(() => expect(window.location.pathname).toBe(folderPath));
  expect(await screen.findByRole('heading', { name: 'Research' })).toBeVisible();
  expect(screen.getByRole('textbox')).not.toBe(input);
  expect(screen.getByRole('textbox')).toHaveValue('');
});

it('restores a rejected folder draft and its attachment without reuploading or silently sending elsewhere', async () => {
  const client = workspaceClient();
  const user = userEvent.setup();
  const file = new File(['notes'], 'notes.txt', { type: 'text/plain' });
  const request = vi.fn<typeof fetch>(async url => {
    if (url === folderListUrl) return Response.json(emptyFolder);
    if (url === '/api/folders') return Response.json({ folders: [otherFolder] });
    if (url === '/api/upload') return Response.json({ files: [
      { attachmentUrl: 'attachment://notes', originalName: file.name, mimeType: file.type },
    ] });
    if (url === '/api/chat') return reply();
    if (url === '/api/conversations/create') return window.location.pathname === folderPath
      ? Response.json({ code: 'FOLDER_UNAVAILABLE' }, { status: 404 })
      : Response.json({ id: chatId });
    return Response.json({ messages: [] });
  });
  vi.stubGlobal('fetch', request);
  const input = openFolderWorkspace(client);
  fireEvent.paste(input, { clipboardData: { files: [file] } });
  await screen.findByText(file.name);
  await waitFor(() => expect(screen.queryByText('Uploading...')).not.toBeInTheDocument());
  await submitText(user, input, 'Review notes');
  await screen.findByText('Folder unavailable');
  expect(input).toHaveValue('Review notes');
  expect(screen.getByText(file.name)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
  expect(request.mock.calls.some(([url]) => url === '/api/chat')).toBe(false);
  await openFolderMenu(user);
  fireEvent.click(screen.getByRole('menuitem', { name: 'No folder' }));
  await user.click(screen.getByRole('button', { name: 'Send message' }));
  await screen.findByText('Received');
  expect(request.mock.calls.filter(([url]) => url === '/api/upload')).toHaveLength(1);
  const send = request.mock.calls.find(([url]) => url === '/api/chat');
  expect(JSON.parse(String(send?.[1]?.body)).messages).toMatchObject([
    { parts: [{ text: 'Review notes' }, { url: 'attachment://notes' }] },
  ]);
});

it('keeps late creation in its own folder after ordinary navigation resets the composer', async () => {
  const client = workspaceClient();
  let finishCreate!: (response: Response) => void;
  const request = vi.fn<typeof fetch>(async url => {
    if (url === '/api/conversations/create') return new Promise(resolve => { finishCreate = resolve; });
    return Response.json(emptyFolder);
  });
  vi.stubGlobal('fetch', request);
  const input = openFolderWorkspace(client);
  await submitText(userEvent.setup(), input, 'Delayed draft');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  const nextPath = `/folders/${otherFolder.id}`;
  window.history.pushState(null, '', nextPath);
  act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
  const otherInput = screen.getByRole('textbox');
  expect(otherInput).not.toBe(input);
  fireEvent.change(otherInput, { target: { value: 'Unrelated draft' } });
  finishCreate(Response.json({ id: chatId }));
  await waitFor(() => expect(useConversationStarterStore.getState().starters[chatId]).toBeDefined());
  expect(window.location.pathname).toBe(nextPath);
  expect(otherInput).toHaveValue('Unrelated draft');
  expect(request.mock.calls.some(([url]) => url === '/api/chat')).toBe(false);
});

it('recovers a lost creation after folder deletion without overwriting or sending the next draft', async () => {
  const user = userEvent.setup();
  const client = workspaceClient();
  const attempts: { key: string | null; folderId: string }[] = [];
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (url === folderListUrl) return Response.json(emptyFolder);
    if (url === '/api/folders') return Response.json({ folders: [otherFolder] });
    if (url === '/api/conversations/create') {
      attempts.push({
        key: new Headers(init?.headers).get('Idempotency-Key'),
        folderId: JSON.parse(String(init?.body)).folderId,
      });
      if (attempts.length === 1) throw new TypeError('Failed to fetch');
      if (attempts.length === 2) return Response.json({ code: 'FOLDER_UNAVAILABLE' }, { status: 404 });
      return Response.json({ id: chatId });
    }
    if (url === '/api/chat') return reply();
    return Response.json({ messages: [] });
  });
  vi.stubGlobal('fetch', request);
  const input = openFolderWorkspace(client);
  await submitText(user, input, 'Original message');
  await screen.findByText('Retry');
  fireEvent.change(input, { target: { value: 'Independent draft' } });
  act(() => { client.setQueryData(folderKey, { folders: [otherFolder] }); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled());
  await user.click(screen.getByText('Retry'));
  await screen.findByText(/Folder unavailable.*Chat options/);
  expect(screen.getByText('Retry')).toBeDisabled();
  expect(input).toHaveValue('Independent draft');
  expect(request.mock.calls.some(([url]) => url === '/api/chat')).toBe(false);

  await openFolderMenu(user);
  fireEvent.click(screen.getByRole('menuitem', { name: otherFolder.name }));
  await user.click(screen.getByText('Retry'));
  await screen.findByText('Received');
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('Independent draft');
  expect(attempts.map(attempt => attempt.folderId)).toEqual([folderId, folderId, otherFolder.id]);
  expect(attempts[0].key).toBeTruthy();
  expect(attempts[1].key).toBe(attempts[0].key);
  expect(attempts[2].key).not.toBe(attempts[0].key);
  const sends = request.mock.calls.filter(([url]) => url === '/api/chat');
  expect(sends).toHaveLength(1);
  expect(JSON.parse(String(sends[0][1]?.body)).messages).toMatchObject([{ parts: [{ text: 'Original message' }] }]);
});

it('creates a folder from Chat options without creating a chat, losing the draft or dropping Study mode', async () => {
  const user = userEvent.setup();
  const client = workspaceClient();
  let created = false;
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (url === folderListUrl) return Response.json(emptyFolder);
    if (url === '/api/folders' && init?.method === 'POST') {
      created = true;
      return Response.json({ folder }, { status: 201 });
    }
    return Response.json({ folders: created ? [folder] : [] });
  });
  vi.stubGlobal('fetch', request);
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'New project' } });
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
  await user.click(screen.getByRole('menuitem', { name: 'Study Mode' }));
  await openFolderMenu(user, 'Add to folder');
  fireEvent.click(screen.getByRole('menuitem', { name: 'New folder' }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByRole('textbox'), folder.name);
  await user.click(within(dialog).getByRole('button', { name: 'Select Blue color' }));
  await user.click(within(dialog).getByRole('button', { name: 'Create' }));
  await screen.findByText('You can also move existing chats here.');
  expect(window.location.pathname).toBe(folderPath);
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('New project');
  expect(screen.getByRole('button', { name: 'Turn off Study Mode' })).toBeVisible();
  const writes = request.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(writes).toHaveLength(1);
  expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ name: folder.name, color: folder.color });
});

it.each([
  { state: 'empty', folders: [] },
  { state: 'populated', folders: [otherFolder] },
])('preserves the draft and refreshes the $state cache when creation returns a null folder', async ({ folders }) => {
  const user = userEvent.setup();
  const client = workspaceClient();
  client.setQueryData(folderKey, { folders });
  const limitKey = ['folderLimit', 'user'];
  client.setQueryData(limitKey, { count: folders.length, limit: 2, canCreate: true });
  const refreshedLimit = { count: folders.length + 1, limit: 2, canCreate: folders.length === 0 };
  let finishList!: (response: Response) => void;
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (init?.method === 'POST') return Response.json({ folder: null }, { status: 201 });
    if (url === '/api/folders/folder-limit') return Response.json(refreshedLimit);
    if (url === '/api/folders') return new Promise(resolve => { finishList = resolve; });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', request);
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Keep this draft' } });
  await openFolderMenu(user, 'Add to folder');
  fireEvent.click(screen.getByRole('menuitem', { name: 'New folder' }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByRole('textbox'), folder.name);
  await user.click(within(dialog).getByRole('button', { name: 'Create' }));

  expect(await within(dialog).findByText(/check your folders before trying again/i)).toBeVisible();
  expect(within(dialog).getByRole('textbox')).toHaveValue(folder.name);
  expect(client.getQueryData(folderKey)).toEqual({ folders });
  expect(window.location.pathname).toBe('/');
  finishList(Response.json({ folders: [...folders, folder] }));
  await waitFor(() => expect(client.getQueryData(folderKey)).toEqual({ folders: [...folders, folder] }));
  expect(client.getQueryData(limitKey)).toEqual(refreshedLimit);
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('Keep this draft');
  await openFolderMenu(user, 'Add to folder');
  expect(screen.getByRole('menuitem', { name: folder.name })).toBeVisible();
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

it('locks folder selection during an ambiguous creation and retries with the same key and destination', async () => {
  const client = workspaceClient();
  const user = userEvent.setup();
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(emptyFolder))
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(Response.json({ id: chatId }))
    .mockResolvedValueOnce(reply())
    .mockResolvedValueOnce(Response.json({ messages: [] }));
  vi.stubGlobal('fetch', request);
  const input = openFolderWorkspace(client);
  await submitText(user, input, 'Retry this');
  await screen.findByText('Retry');
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
  expect(screen.queryByRole('menuitem', { name: /folder/i })).not.toBeInTheDocument();
  await user.keyboard('{Escape}');
  await user.click(screen.getByText('Retry'));
  await screen.findByText('Received');
  const creates = request.mock.calls.filter(([url]) => url === '/api/conversations/create');
  expect(creates).toHaveLength(2);
  expect(creates[0][1]?.body).toBe(creates[1][1]?.body);
  expect(JSON.parse(String(creates[0][1]?.body))).toMatchObject({ folderId, isTemporary: false });
  expect(new Set(creates.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))).size).toBe(1);
});

it('offers folder selection only after explicitly leaving temporary mode', async () => {
  const user = userEvent.setup();
  const client = workspaceClient();
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  window.history.replaceState(null, '', '/chats/temporary');
  render(<QueryClientProvider client={client}><ChatWorkspace /></QueryClientProvider>);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Private draft' } });
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
  expect(screen.getByRole('menuitem', { name: 'Study Mode' })).toBeVisible();
  expect(screen.queryByRole('menuitem', { name: /folder/i })).not.toBeInTheDocument();
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Temporary chat' }));
  expect(window.location.pathname).toBe('/');
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('Private draft');
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
  expect(screen.getByRole('menuitem', { name: 'Add to folder' })).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});

it('does not open a chat workspace for a temporary folder URL', () => {
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  window.history.replaceState(null, '', `${folderPath}/temporary`);
  render(<QueryClientProvider client={workspaceClient()}><ChatWorkspace /></QueryClientProvider>);
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
});

it('opens Edit Folder from the icon or name and returns focus to the heading button', async () => {
  const user = userEvent.setup();
  const request = vi.fn<typeof fetch>(async () => Response.json(emptyFolder));
  vi.stubGlobal('fetch', request);
  const input = openFolderWorkspace(workspaceClient());
  fireEvent.change(input, { target: { value: 'Unsent notes' } });
  const heading = screen.getByRole('heading', { name: folder.name });
  const edit = within(heading).getByRole('button', { name: `Edit folder: ${folder.name}` });
  for (const target of [edit.querySelector('svg')!, within(edit).getByText(folder.name)]) {
    await user.click(target);
    const dialog = await screen.findByRole('dialog', { name: 'Edit Folder' });
    expect(within(dialog).getByRole('textbox')).toHaveValue(folder.name);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(edit).toHaveFocus());
  }
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('Unsent notes');
  expect(request.mock.calls.map(([url]) => url)).toEqual([folderListUrl]);
});

it('edits the folder name and color from Folder options while preserving the draft', async () => {
  const user = userEvent.setup();
  const client = workspaceClient();
  const updated = { ...folder, name: 'Physics', color: '#22c55e' };
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (url === folderListUrl) return Response.json(emptyFolder);
    if (init?.method === 'PATCH') return Response.json({ folder: updated });
    return Response.json({ folders: [updated, otherFolder] });
  });
  vi.stubGlobal('fetch', request);
  const input = openFolderWorkspace(client);
  fireEvent.change(input, { target: { value: 'Work in progress' } });
  await user.click(screen.getByRole('button', { name: 'Folder options' }));
  await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
  const dialog = await screen.findByRole('dialog');
  const name = within(dialog).getByRole('textbox');
  expect(name).toHaveValue(folder.name);
  await user.clear(name);
  await user.type(name, updated.name);
  await user.click(within(dialog).getByRole('button', { name: 'Select Green color' }));
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('heading', { name: updated.name })).toBeVisible();
  expect(request).toHaveBeenCalledWith(`/api/folders/${folderId}`, expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ name: updated.name, color: updated.color }),
  }));
  expect(window.location.pathname).toBe(folderPath);
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('Work in progress');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Folder options' })).toHaveFocus());
});

it('confirms folder deletion, allows retry on failure and keeps the unsent draft outside the deleted folder', async () => {
  const user = userEvent.setup();
  const client = workspaceClient();
  const remove = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ deletedConversationIds: [chatId] }));
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (init?.method === 'DELETE') return remove(url, init);
    if (url === folderListUrl) return Response.json({
      ...emptyFolder, conversations: [{ id: chatId, title: 'Earlier notes', folder_id: folderId }],
    });
    return Response.json({ folders: [otherFolder] });
  });
  vi.stubGlobal('fetch', request);
  const input = openFolderWorkspace(client);
  await screen.findByRole('link', { name: 'Earlier notes' });
  fireEvent.change(input, { target: { value: 'Keep this draft' } });
  const confirmDeletion = async () => {
    await user.click(screen.getByRole('button', { name: 'Folder options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    return screen.findByRole('dialog', { name: /Delete.*Research/ });
  };
  const confirmation = await confirmDeletion();
  expect(confirmation).toHaveTextContent('all chats inside it');
  expect(within(confirmation).getByRole('button', { name: 'Cancel' })).toHaveFocus();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Folder options' })).toHaveFocus());
  expect(remove).not.toHaveBeenCalled();
  const dialog = await confirmDeletion();
  const button = within(dialog).getByRole('button', { name: 'Delete' });
  await user.click(button);
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Failed to delete folder');
  expect(window.location.pathname).toBe(folderPath);
  await user.click(button);
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  expect(remove).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledWith(`/api/folders/${folderId}`, { method: 'DELETE' });
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('Keep this draft');
  expect(screen.getByRole('button', { name: 'Temporary chat' })).toHaveAttribute('aria-pressed', 'false');
  expect(request.mock.calls.some(([url]) => url === '/api/conversations/create')).toBe(false);
});

it('does not clear another folder destination when a deletion completes after navigation', async () => {
  const client = workspaceClient();
  const user = userEvent.setup();
  let finishDelete!: (response: Response) => void;
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (init?.method === 'DELETE') return new Promise(resolve => { finishDelete = resolve; });
    if (url === '/api/folders') return Response.json({ folders: [otherFolder] });
    return Response.json(emptyFolder);
  });
  vi.stubGlobal('fetch', request);
  openFolderWorkspace(client);
  await user.click(screen.getByRole('button', { name: 'Folder options' }));
  await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
  const nextPath = `/folders/${otherFolder.id}`;
  window.history.pushState(null, '', nextPath);
  act(() => { window.dispatchEvent(new PopStateEvent('popstate')); });
  const nextInput = screen.getByRole('textbox');
  fireEvent.change(nextInput, { target: { value: 'Other draft' } });
  finishDelete(Response.json({ deletedConversationIds: [] }));
  await waitFor(() => expect(client.getQueryData(folderKey)).toEqual({ folders: [otherFolder] }));
  expect(window.location.pathname).toBe(nextPath);
  expect(screen.getByRole('textbox')).toBe(nextInput);
  expect(nextInput).toHaveValue('Other draft');
});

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
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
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
  await user.click(screen.getByRole('button', { name: 'Chat options' }));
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
