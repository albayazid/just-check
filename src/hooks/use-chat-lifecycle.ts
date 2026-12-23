import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import { useConversationStarterStore, type ConversationStarter } from '@/stores/message-store';
import { titleFromUserMessage } from '@/lib/chat-history/title';
import { getActiveChatId, getActiveFolderId, TEMPORARY_PATH } from './use-active-chat-id';
import { fetchConversation, type ConversationData } from './use-conversation';
import { createConversation, FolderUnavailableError } from './use-conversations';

type SessionOrigin = 'fresh' | 'existing';
export type SaveStatus = 'idle' | 'saving' | 'failed' | 'unknown' | 'already-saved';

export function isConfirmedTemporary(status: SaveStatus) {
  return status === 'idle' || status === 'failed';
}

async function saveTemporaryChatAndVerify({ chatId, previousSaveUnconfirmed }: {
  chatId: string;
  previousSaveUnconfirmed: boolean;
}): Promise<ConversationData | null> {
  try {
    const response = await fetch(`/api/conversations/${chatId}/save-temporary`, {
      method: 'POST',
      keepalive: true,
    });
    // Only explicit rejections before the write can release a private composer.
    // A rejected retry says nothing about a previous request still in flight.
    if (!previousSaveUnconfirmed && [400, 401, 409, 429].includes(response.status)) return null;
    if (!response.ok) throw new Error(`Save failed with status ${response.status}`);
    const conversation: ConversationData = await response.json();
    if (conversation.is_temporary !== false) throw new Error('Save was not confirmed');
    return conversation;
  } catch {
    const conversation = await fetchConversation(chatId);
    // A read can confirm promotion, but a temporary row can still be promoted
    // by the delayed POST after this read. Keep sends paused until confirmed.
    if (conversation.is_temporary) throw new Error('Save outcome still unknown');
    return conversation;
  }
}

// Creation and saving can finish after the user leaves the session.
type ChatSessionLifecycle = {
  historyEntryId: string;
  startPath: string;
  startedAsTemporary: boolean;
  chatId?: string;
  creationRequest?: Promise<string>;
  // Once set, even Back to the same history entry cannot revive this session.
  exitCleanupMethod?: 'beacon' | 'fetch';
  isSaving?: boolean;
  isSavedToHistory?: boolean;
};

function cleanupAbandonedTemporaryChat(session: ChatSessionLifecycle) {
  if (!session.startedAsTemporary || !session.chatId || !session.exitCleanupMethod ||
      session.isSaving || session.isSavedToHistory) return;
  const url = `/api/conversations/${session.chatId}/end-temporary`;
  if (session.exitCleanupMethod === 'beacon' && navigator.sendBeacon?.(url, new Blob([], { type: 'application/json' }))) {
    return;
  }
  void fetch(url, { method: 'POST', keepalive: true }).catch(() => {
    // Best-effort cleanup when leaving the page.
  });
}

function ownsCurrentHistoryEntry(session: ChatSessionLifecycle) {
  return !session.exitCleanupMethod &&
    window.location.pathname === session.startPath &&
    window.history.state?.lumyChatHistoryEntryId === session.historyEntryId;
}

function regularDraftPath(folderId: string | null) {
  return folderId ? `/folders/${folderId}` : '/';
}

export interface ChatRoute {
  pathname: string;
  replaceRoute: (pathname: string, historyEntryId?: string) => void;
  pushRoute: (pathname: string) => void;
}

export function useChatLifecycle({ pathname, replaceRoute, pushRoute }: ChatRoute) {
  const queryClient = useQueryClient();
  const [chatId, setChatId] = useState(() => getActiveChatId(pathname));
  // Creating or saving a conversation changes its URL but keeps the same origin.
  const [origin] = useState<SessionOrigin>(() => chatId ? 'existing' : 'fresh');
  const [sessionId] = useState(() => uuidv4());
  const creationKey = useRef(sessionId);
  // Undefined until submission; a file-only first message has a null title.
  // Keep private titles out of the shared metadata cache until promotion.
  const [creationTitle, setCreationTitle] = useState<string | null>();
  const [hasSaveConflict, setHasSaveConflict] = useState(false);
  const sessionLifecycleRef = useRef<ChatSessionLifecycle | null>(null);
  const isMountedRef = useRef(false);
  const isTemporary = pathname === TEMPORARY_PATH;
  const draftFolderId = getActiveFolderId(pathname);

  const changeDraftPath = (nextPath: string) => {
    if (!isMountedRef.current || sessionLifecycleRef.current || chatId || window.location.pathname !== pathname) return;
    if (nextPath !== pathname) replaceRoute(nextPath);
  };

  const refreshConversationList = (folderId?: string | null) => {
    void queryClient.invalidateQueries({
      queryKey: folderId ? ['conversations', 'folder', folderId] : ['conversations', 'regular'],
    });
  };

  useEffect(() => {
    isMountedRef.current = true;
    const markSessionExited = (cleanupMethod: 'fetch' | 'beacon') => {
      const session = sessionLifecycleRef.current;
      if (!session || session.exitCleanupMethod) return;
      session.exitCleanupMethod = cleanupMethod;
      cleanupAbandonedTemporaryChat(session);
    };
    const onPageHide = () => {
      if (sessionLifecycleRef.current?.startedAsTemporary) markSessionExited('beacon');
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener('pagehide', onPageHide);
      markSessionExited('fetch');
    };
  }, []);

  const createConversationForSession = async (session: ChatSessionLifecycle, firstTurn: ConversationStarter) => {
    const submittedTitle = titleFromUserMessage(firstTurn.message.parts);
    setCreationTitle(submittedTitle);
    const folderId = getActiveFolderId(session.startPath);
    const { id, title } = await createConversation(creationKey.current, submittedTitle, session.startedAsTemporary, folderId);
    session.chatId = id;
    const isSessionStillActive = ownsCurrentHistoryEntry(session);
    if (!session.startedAsTemporary) {
      if (!isSessionStillActive) useConversationStarterStore.getState().setConversationStarter(id, firstTurn);
      queryClient.setQueryData<ConversationData>(['conversation', id], {
        title, is_temporary: false, pinned_at: null, archived_at: null,
        ...(folderId && { folder_id: folderId }),
      });
      refreshConversationList(folderId);
    }
    if (!isSessionStillActive) {
      session.exitCleanupMethod ??= 'fetch';
      cleanupAbandonedTemporaryChat(session);
      throw new DOMException('Chat closed', 'AbortError');
    }
    setCreationTitle(session.startedAsTemporary ? title : undefined);
    setChatId(id);
    if (!session.startedAsTemporary) {
      if (folderId) pushRoute(`/chats/${id}`);
      else replaceRoute(`/chats/${id}`);
    }
    return id;
  };

  // Called by the SDK transport, after the user message is already visible.
  // Keep the creation identity across failed requests, even if the response
  // was lost after the server committed the insert.
  const ensureConversation = async (firstTurn: ConversationStarter, isTemporaryTurn: boolean, folderId: string | null = null) => {
    if (!isMountedRef.current) throw new DOMException('Chat closed', 'AbortError');
    if (chatId) return chatId;
    if (!sessionLifecycleRef.current) {
      const path = window.location.pathname;
      const expectedPath = isTemporaryTurn ? TEMPORARY_PATH : regularDraftPath(folderId);
      if (path.toLowerCase() !== expectedPath) {
        throw new DOMException('Chat closed', 'AbortError');
      }
      const historyEntryId = uuidv4();
      sessionLifecycleRef.current = { historyEntryId, startPath: path, startedAsTemporary: isTemporaryTurn };
      replaceRoute(path, historyEntryId);
    }
    const session = sessionLifecycleRef.current;
    if (session.chatId) return session.chatId;
    if (!ownsCurrentHistoryEntry(session)) throw new DOMException('Chat closed', 'AbortError');
    session.creationRequest ??= createConversationForSession(session, firstTurn).catch(error => {
      // Only a definitive rejection before creation can release the destination.
      if (error instanceof FolderUnavailableError) {
        if (!ownsCurrentHistoryEntry(session)) throw new DOMException('Chat closed', 'AbortError');
        sessionLifecycleRef.current = null;
        // A lost response followed by folder deletion can leave the old key
        // occupied by a soft-deleted row. A new destination starts a new insert.
        creationKey.current = uuidv4();
        setCreationTitle(undefined);
        void queryClient.invalidateQueries({ queryKey: ['folders'] });
      }
      throw error;
    }).finally(() => {
      session.creationRequest = undefined;
    });
    return session.creationRequest;
  };

  const saveMutation = useMutation({
    networkMode: 'always',
    mutationFn: saveTemporaryChatAndVerify,
  });

  let saveStatus: SaveStatus = 'idle';
  if (hasSaveConflict) {
    saveStatus = 'already-saved';
  } else if (isTemporary && chatId && saveMutation.variables?.chatId === chatId) {
    if (saveMutation.isError) saveStatus = 'unknown';
    else if (saveMutation.isSuccess && !saveMutation.data) saveStatus = 'failed';
    else saveStatus = 'saving';
  }

  const onAlreadySaved = () => {
    const session = sessionLifecycleRef.current;
    if (!session || !ownsCurrentHistoryEntry(session)) return;
    session.isSavedToHistory = true;
    setHasSaveConflict(true);
    refreshConversationList();
  };

  // Only a confirmed save in the originating session can authorize a follow-up action.
  const saveToHistory = async (): Promise<boolean> => {
    const session = sessionLifecycleRef.current;
    if (!session?.chatId || session.isSaving || session.isSavedToHistory) return false;
    if (!session.startedAsTemporary || !ownsCurrentHistoryEntry(session)) return false;
    session.isSaving = true;
    const conversation = await saveMutation.mutateAsync({
      chatId: session.chatId,
      previousSaveUnconfirmed: saveStatus === 'unknown',
    }).catch(() => null);
    session.isSaving = false;
    if (!conversation) {
      // The cleanup endpoint only deletes rows still marked temporary.
      cleanupAbandonedTemporaryChat(session);
      return false;
    }
    queryClient.setQueryData(['conversation', session.chatId], conversation);
    refreshConversationList();
    // A concurrent CHAT_ALREADY_SAVED marks this session saved but leaves an
    // unpersisted private turn in its tree. Only a fresh history load is safe.
    if (session.isSavedToHistory) return false;
    session.isSavedToHistory = true;
    if (!ownsCurrentHistoryEntry(session)) return false;
    setCreationTitle(undefined);
    replaceRoute(`/chats/${session.chatId}`);
    toast.success('Chat saved to history.');
    return true;
  };

  return {
    origin,
    sessionId,
    chatId,
    draftFolderId,
    changeDraftFolder: (folderId: string | null) => changeDraftPath(regularDraftPath(folderId)),
    toggleTemporary: () => changeDraftPath(isTemporary ? '/' : TEMPORARY_PATH),
    creationTitle,
    isTemporary,
    ensureConversation,
    saveToHistory,
    onAlreadySaved,
    saveStatus,
  };
}
