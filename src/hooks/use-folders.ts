import { useQuery, useMutation, useQueryClient, type QueryFunctionContext } from '@tanstack/react-query';
import { useAuth } from '@clerk/nextjs';
import { z } from 'zod';
import type { ConversationFolder } from '@/lib/chat-history';
import { removeCachedConversations } from '@/lib/conversation-history/conversation-cache';
import type { ConversationData } from './use-conversation';

// ============================================================================
// FETCH (List)
// ============================================================================

type FolderList = { folders: ConversationFolder[] };

const folderSchema = z.object({
  id: z.uuid(),
  clerk_user_id: z.string().min(1),
  name: z.string().trim().min(1),
  color: z.string().nullish(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  deleted_at: z.null().optional(),
});
const folderListSchema = z.object({ folders: z.array(folderSchema) });

async function fetchFolders({ signal, queryKey: [, userId] }: QueryFunctionContext): Promise<FolderList> {
  const response = await fetch('/api/folders', { signal });
  if (!response.ok) throw new Error('Failed to fetch folders');
  const list = folderListSchema.parse(await response.json());
  if (list.folders.some(folder => folder.clerk_user_id !== userId)) {
    throw new Error('Folder list belongs to a different account');
  }
  return list;
}

function useFolderListOptions(enabled: boolean) {
  const { userId } = useAuth();
  return {
    queryKey: ['folders', userId],
    queryFn: fetchFolders,
    staleTime: 30_000,
    enabled: enabled && !!userId,
  };
}

export function useFolders(options?: { enabled?: boolean }) {
  return useQuery(useFolderListOptions(options?.enabled ?? true));
}

// The bounded folder list is shared by the sidebar, picker, heading and breadcrumb.
export function useFolder(folderId: string | null) {
  const options = useFolderListOptions(!!folderId);
  return useQuery({
    ...options,
    staleTime: query => folderId && !query.state.data?.folders.some(item => item.id === folderId)
      ? 0 : options.staleTime,
    select: ({ folders }) => folderId ? folders.find(folder => folder.id === folderId) ?? null : null,
  });
}

function useCacheFolder() {
  const client = useQueryClient();
  const { userId } = useAuth();
  return ({ folder }: { folder: ConversationFolder }) => {
    const queryKey = ['folders', userId];
    void client.cancelQueries({ queryKey });
    client.setQueryData<FolderList>(queryKey, previous => {
      if (!previous) return previous;
      const folders = previous.folders;
      return { folders: folders.some(item => item.id === folder.id)
        ? folders.map(item => item.id === folder.id ? folder : item)
        : [...folders, folder] };
    });
    void client.invalidateQueries({ queryKey });
  };
}

// ============================================================================
// CREATE
// ============================================================================

interface CreateFolderParams {
  name: string;
  color?: string;
}

class UnconfirmedFolderCreationError extends Error {
  constructor(cause?: unknown) {
    super('We couldn’t confirm whether the folder was created. Check your folders before trying again.', { cause });
  }
}

const createdFolderSchema = z.object({ folder: folderSchema });

async function createFolder(params: CreateFolderParams, userId: string | null | undefined) {
  if (!userId) throw new Error('Sign in to create a folder.');
  let response: Response;
  let body: unknown;
  try {
    response = await fetch('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    body = await response.json();
  } catch (cause) {
    throw new UnconfirmedFolderCreationError(cause);
  }

  if (response.status >= 400 && response.status < 500) {
    const rejection = z.object({ error: z.string() }).safeParse(body);
    throw new Error(rejection.success ? rejection.data.error : 'Failed to create folder');
  }

  const result = createdFolderSchema.safeParse(body);
  if (!response.ok || !result.success || result.data.folder.clerk_user_id !== userId) {
    throw new UnconfirmedFolderCreationError(result.error);
  }
  return result.data;
}

export function useCreateFolder() {
  const queryClient = useQueryClient();
  const { userId } = useAuth();
  const cacheFolder = useCacheFolder();
  const limitKey = ['folderLimit', userId];

  return useMutation({
    mutationKey: ['createFolder', userId],
    mutationFn: (params: CreateFolderParams) => createFolder(params, userId),
    retry: false,
    onSuccess: result => {
      cacheFolder(result);
      void queryClient.invalidateQueries({ queryKey: limitKey });
    },
    onError: error => {
      if (!(error instanceof UnconfirmedFolderCreationError) || !userId) return;
      // The picker has closed and the sidebar may be collapsed. Invalidation
      // alone skips disabled queries, so replace any reads started before the POST.
      const foldersKey = ['folders', userId];
      void queryClient.cancelQueries({ queryKey: foldersKey });
      void queryClient.cancelQueries({ queryKey: limitKey });
      void Promise.allSettled([
        queryClient.query({ queryKey: foldersKey, queryFn: fetchFolders, staleTime: 0 }),
        queryClient.query({ queryKey: limitKey, queryFn: fetchFolderLimit, staleTime: 0 }),
      ]);
    },
  });
}

// ============================================================================
// UPDATE
// ============================================================================

interface UpdateFolderParams {
  folderId: string;
  name?: string;
  color?: string | null;
}

async function updateFolder({ folderId, ...params }: UpdateFolderParams): Promise<{ folder: ConversationFolder }> {
  const response = await fetch(`/api/folders/${folderId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || 'Failed to update folder');
  }
  return response.json();
}

export function useUpdateFolder() {
  return useMutation({
    mutationFn: updateFolder,
    onSuccess: useCacheFolder(),
  });
}

// ============================================================================
// DELETE
// ============================================================================

async function deleteFolder(folderId: string): Promise<{ deletedConversationIds: string[] }> {
  const response = await fetch(`/api/folders/${folderId}`, {
    method: 'DELETE',
  });
  if (!response.ok) throw new Error('Failed to delete folder');
  return response.json();
}

export function useDeleteFolder() {
  const queryClient = useQueryClient();
  const { userId } = useAuth();

  return useMutation({
    mutationFn: deleteFolder,
    onSuccess: ({ deletedConversationIds = [] }, folderId) => {
      const queryKey = ['folders', userId];
      void queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<FolderList>(queryKey, previous => previous && ({
        folders: previous.folders.filter(folder => folder.id !== folderId),
      }));
      queryClient.invalidateQueries({ queryKey });
      queryClient.invalidateQueries({ queryKey: ['folderLimit'] });
      // Back must not reopen a deleted chat from a still-fresh history entry.
      removeCachedConversations(queryClient, deletedConversationIds);
      queryClient.removeQueries({ queryKey: ['conversations', 'folder', folderId] });
      queryClient.invalidateQueries({ queryKey: ['conversations', 'pinned'] });
      queryClient.invalidateQueries({ queryKey: ['conversations', 'archived'] });
      queryClient.invalidateQueries({ queryKey: ['pinnedCount'] });
    },
  });
}

// ============================================================================
// MOVE CONVERSATION TO FOLDER
// ============================================================================

interface MoveToFolderParams {
  conversationId: string;
  folderId: string | null;
}

async function moveToFolder({ conversationId, folderId }: MoveToFolderParams): Promise<void> {
  const response = await fetch(`/api/conversations/${conversationId}/folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder_id: folderId }),
  });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || 'Failed to move conversation');
  }
}

export function useMoveToFolder() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: moveToFolder,
    onSuccess: (_, { conversationId, folderId }) => {
      const queryKey = ['conversation', conversationId];
      void queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<ConversationData>(queryKey, previous =>
        previous ? { ...previous, folder_id: folderId } : previous);
      queryClient.invalidateQueries({ queryKey: ['conversations', 'folder'] });
      queryClient.invalidateQueries({ queryKey: ['conversations', 'regular'] });
      queryClient.invalidateQueries({ queryKey: ['conversations', 'pinned'] });
      queryClient.invalidateQueries({ queryKey });
    },
  });
}

// ============================================================================
// FOLDER COUNT
// ============================================================================

const folderLimitSchema = z.object({
  count: z.int().nonnegative(),
  limit: z.int().nonnegative(),
  canCreate: z.boolean(),
});

async function fetchFolderLimit({ signal }: QueryFunctionContext) {
  const response = await fetch('/api/folders/folder-limit', { signal });
  if (!response.ok) throw new Error('Failed to fetch folder limit info');
  return folderLimitSchema.parse(await response.json());
}

export function useFolderLimit(options?: { enabled?: boolean }) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['folderLimit', userId],
    queryFn: fetchFolderLimit,
    staleTime: 30000, // 30 seconds, same as pinnedCount
    enabled: options?.enabled ?? true,
  });
}
