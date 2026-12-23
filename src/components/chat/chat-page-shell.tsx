'use client';

import { useChat } from '@ai-sdk/react';
import { useQueryClient } from '@tanstack/react-query';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ChevronDown, WifiOff } from 'lucide-react';
import dynamic from 'next/dynamic';
import { toast } from 'sonner';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { v4 as uuidv4 } from 'uuid';
import { ChatInput } from '@/components/chat-input';
import { MessageRenderer } from '@/components/messages/renderers/MessageRenderer';
import type { EditMessagePart } from '@/components/messages/renderers/UserMessage';
import { useBranchSync } from '@/hooks/use-branch-sync';
import { getActiveFolderId, TEMPORARY_PATH } from '@/hooks/use-active-chat-id';
import { FolderUnavailableError, useConversationsInFolder } from '@/hooks/use-conversations';
import type { useFolder } from '@/hooks/use-folders';
import { getLastRealMessageId, type SiblingInfo } from '@/hooks/use-branch-state';
import type { useMessages } from '@/hooks/use-messages';
import type { useConversationFeedback } from '@/hooks/use-conversation-feedback';
import { useOptimisticMessages } from '@/hooks/use-optimistic-messages';
import {
  chatErrorMessage,
  classifyChatError,
  computeFailureRecovery,
} from '@/lib/chat-error';
import { executeClientTool } from '@/lib/tools/client-executors';
import type { ClientMessageMetadata } from '@/lib/conversation-history/types';
import type { ChatAttachment, ConversationStarter } from '@/stores/message-store';
import { createChatDraft } from '@/stores/chat-draft';
import type { DraftDestination } from './draft-folder-menu';
import { FolderHeading } from './folder-heading';
import type { TemporaryChatActionsProps } from './temporary-chat-actions';

const FolderConversations = dynamic(() => import('./folder-conversations'));

type Turn = {
  UIModelId: string;
  mode: string | null;
  previousMessageId: string | null;
  isTemporary: boolean;
  folderId?: string | null;
};

interface ChatPageShellProps {
  sessionId: string;
  chatId: string | null;
  ensureConversation: (firstTurn: ConversationStarter, isTemporaryTurn: boolean, folderId?: string | null) => Promise<string>;
  destination?: DraftDestination;
  folder?: ReturnType<typeof useFolder>;
  temporary?: {
    actions: TemporaryChatActionsProps;
    onTurnAccepted: () => void;
    onAwaitingAcceptanceChange: (awaiting: boolean) => void;
    onAlreadySaved: () => void;
    sendingPaused: boolean;
  };
  sessionMessages: ReturnType<typeof useMessages>;
  feedback: ReturnType<typeof useConversationFeedback>;
  historyContent?: ReactNode;
  pendingFirstTurn: ConversationStarter | null;
  onPendingFirstTurnConsumed: () => void;
  planId: string | undefined;
  hasAllowance: boolean | undefined;
  remainingPercentage: number;
  allowanceResetTime: string | null;
  isLoadingAllowance: boolean;
  initialUIModelId?: string;
  onVisibleLeafChange?: (leafMessageId: string | null) => void;
}

function buildMessageParts(text: string, attachments?: ChatAttachment[]) {
  const parts: Array<
    { type: 'text'; text: string } |
    { type: 'file'; url: string; mediaType: string; filename?: string }
  > = [{ type: 'text', text }];

  attachments?.forEach((attachment) => {
    parts.push({
      type: 'file',
      url: attachment.url,
      mediaType: attachment.mimeType,
      filename: attachment.originalName,
    });
  });

  return parts;
}

export function ChatPageShell({
  sessionId,
  chatId,
  ensureConversation,
  destination,
  folder,
  temporary,
  sessionMessages,
  feedback,
  historyContent,
  pendingFirstTurn,
  onPendingFirstTurnConsumed,
  planId,
  hasAllowance,
  remainingPercentage,
  allowanceResetTime,
  isLoadingAllowance,
  initialUIModelId = 'fast',
  onVisibleLeafChange,
}: ChatPageShellProps) {
  const queryClient = useQueryClient();
  const {
    queryKey: messagesQueryKey, data: messagesData, isPending: isLoadingHistory,
    preserveTree, onTurnStarted, onTurnFinished,
  } = sessionMessages;
  const reduceMotion = useReducedMotion();
  const [draft] = useState(() => createChatDraft());
  const submittedDraft = useRef<ReturnType<typeof draft.getState> | null>(null);
  useEffect(() => {
    if (chatId) submittedDraft.current = null;
  }, [chatId]);
  const [unavailableFolder, setUnavailableFolder] = useState<string | null>(null);
  const folderId = destination?.folderId;
  const missingFolder = !!folderId && (unavailableFolder === folderId || folder?.data === null);
  const folderBlocked = !!folderId && (missingFolder || !folder?.data);
  const sendingPaused = isLoadingHistory || !!temporary?.sendingPaused;
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const latestTurnRef = useRef<HTMLDivElement>(null);
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [showScrollButton, setShowScrollButton] = useState(false);

  // Recover selections from a reopened conversation only until the user picks
  // a value. An explicit null mode means Default, not "restore from history".
  const [modelChoice, handleUIModelChange] = useState(pendingFirstTurn?.UIModelId);
  const [modeChoice, handleModeChange] = useState(pendingFirstTurn?.mode);
  const restoredModelAndMode = useMemo(() => {
    const history = messagesData?.messages ?? [];
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role !== 'assistant') continue;
      const meta = history[i].metadata as ClientMessageMetadata | undefined;
      if (meta?.model_data?.UIModelId || meta?.mode !== undefined) return meta;
    }
  }, [messagesData]);
  const currentUIModelId = modelChoice ?? restoredModelAndMode?.model_data?.UIModelId ?? initialUIModelId;
  const currentModeId = modeChoice === undefined ? restoredModelAndMode?.mode ?? null : modeChoice;

  // ---------------------------------------------------------------------------
  // Failure recovery state.
  //
  // useChat optimistically pushes the user message before the request and leaves
  // it in the list when a generation fails, with status stuck at 'error'. We
  // turn that silent failure into a recoverable UX:
  //   - Pre-stream failure (server rejected before streaming): the ghost user
  //     message stays in place — tagged as "failed" so the UI shows a Retry
  //     button below it. If the user sends a new message, ghosts are removed
  //     and bypassed for previousMessageId.
  //   - Stream that cut off mid-reply: keep the partial response and offer
  //     Regenerate (inline notice below the assistant message).
  //   - Always clear the error so the next send isn't blocked.
  // The status→'error' transition also fires the allowance-refresh effect
  // below, so an allowance failure re-fetches usage automatically.
  // ---------------------------------------------------------------------------
  const lastErrorRef = useRef<Error | null>(null);
  const inFlightTriggerRef = useRef<'submit-message' | 'regenerate-message' | null>(null);
  const turnRef = useRef<Turn | null>(null);
  const [failedTurn, setFailedTurn] = useState<{ id: string; turn: Turn; canChangeFolder?: boolean } | null>(null);
  const failedUserIds = useMemo(() => new Set(failedTurn ? [failedTurn.id] : []), [failedTurn]);
  const [failedAssistantId, setFailedAssistantId] = useState<string | null>(null);

  const { messages, sendMessage, regenerate, status, stop, setMessages, addToolOutput, clearError } = useChat({
    id: sessionId,
    throttle: 100,
    generateId: uuidv4,
    transport: new DefaultChatTransport({
      api: '/api/chat',
      async prepareSendMessagesRequest({ messages, trigger, messageId, requestMetadata }) {
        // Tool continuations may arrive after the composer selections or even
        // privacy have changed. They still belong to the original turn.
        const turn = requestMetadata as Turn | undefined;
        if (!turn) throw new Error('Missing turn settings');
        onTurnStarted();
        const { UIModelId, mode, previousMessageId, isTemporary } = turn;
        const message = messages[messages.length - 1];
        const id = chatId ?? await ensureConversation({ message, UIModelId, mode }, isTemporary, turn.folderId);
        const continuation = message.role === 'assistant';
        return {
          body: {
            id, messages, trigger, messageId, UIModelId, mode,
            ...(!continuation && trigger === 'submit-message' && { previousMessageId }),
            ...(isTemporary && (continuation ? { disableMemory: true } : { requireTemporary: true })),
          },
        };
      },
      fetch: async (url, init) => {
        const response = await fetch(url, init);
        // /api/chat persists the user turn before it opens the stream. Don't
        // promote an optimistic message or wait for the entire reply to finish.
        if (response.ok && response.headers.get('content-type')?.startsWith('text/event-stream')) {
          temporary?.onTurnAccepted();
          temporary?.onAwaitingAcceptanceChange(false);
        }
        return response;
      },
    }),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    async onToolCall({ toolCall }) {
      const options = { metadata: turnRef.current };
      const result = await executeClientTool(toolCall);

      if (!result) {
        return;
      }

      if (result.error) {
        addToolOutput({
          options,
          tool: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
          state: result.error.state,
          errorText: result.error.errorText,
        });
        return;
      }

      addToolOutput({
        options,
        tool: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        output: result.output,
      });
    },
    onError(error) {
      lastErrorRef.current = error;
    },
    onFinish({ message: assistantMessage, messages: finalMessages, isError, isAbort, isDisconnect, finishReason }) {
      onTurnFinished(!isError && !isAbort && !isDisconnect && finishReason !== 'interrupted' && finishReason !== 'error');
      // Rejections and aborts do not open a stream. Release the gate together
      // with failure recovery, after the SDK has classified the response.
      temporary?.onAwaitingAcceptanceChange(false);
      // User-initiated stop: the SDK keeps the partial and resets to 'ready'.
      if (isAbort) return;
      if (!isError) {
        setFailedAssistantId(null);
        return;
      }
      handleGenerationFailure({ assistantMessage, messages: finalMessages });
    },
  });
  const isGenerating = status === 'streaming';
  const isLoading = status === 'submitted' || !!pendingFirstTurn || sendingPaused;
  const readyToSend = !!hasAllowance && !isLoading && !isGenerating;
  const canSendMessages = readyToSend && !folderBlocked;
  // A folder can disappear from the list after a lost create response. Let
  // Retry check that original request before offering a different destination.
  const canRetry = readyToSend && (!folderBlocked || (!!failedTurn?.turn.folderId && !failedTurn.canChangeFolder));

  // Recover from a failed generation. Runs from onFinish (one shot per request,
  // authoritative messages) so there's no re-entrancy risk.
  const handleGenerationFailure = useCallback(
    ({
      assistantMessage,
      messages: finalMessages,
    }: {
      assistantMessage: UIMessage | undefined;
      messages: UIMessage[];
    }) => {
      const trigger = inFlightTriggerRef.current;
      const kind = classifyChatError(lastErrorRef.current);
      const recovery = computeFailureRecovery({
        messages: finalMessages,
        assistantMessage,
        trigger,
      });

      if (lastErrorRef.current instanceof FolderUnavailableError && turnRef.current?.folderId &&
          recovery.kind === 'failed-user-message') {
        setUnavailableFolder(turnRef.current.folderId);
        const nextDraft = draft.getState();
        // Preserve a follow-up already being written. In that case keep the
        // submitted turn visible and let Retry use an explicitly changed folder.
        if (submittedDraft.current && !nextDraft.inputValue && !nextDraft.attachedFiles.length) {
          draft.setState(submittedDraft.current);
          submittedDraft.current = null;
          setMessages([]);
          queryClient.setQueryData(messagesQueryKey, { messages: [] });
          setAnchorId(null);
        } else {
          setFailedTurn({ id: recovery.failedUserId, turn: turnRef.current, canChangeFolder: true });
        }
      } else if (kind === 'already-saved' && temporary) {
        // Retrying a private turn in a saved conversation would change its privacy.
        temporary.onAlreadySaved();
      } else if (recovery.kind === 'failed-user-message' && turnRef.current) {
        // Keep the ghost in place — tag it as failed so the UI shows Retry.
        setFailedTurn({ id: recovery.failedUserId, turn: { ...turnRef.current } });
        toast.error(chatErrorMessage(kind), { icon: kind === 'network' ? <WifiOff className="h-4 w-4" /> : undefined });
      } else if (recovery.kind === 'cutoff') {
        setFailedAssistantId(recovery.failedAssistantId);
        toast.error('Response interrupted. Try regenerating.');
      } else {
        toast.error(chatErrorMessage(kind), { icon: kind === 'network' ? <WifiOff className="h-4 w-4" /> : undefined });
      }

      lastErrorRef.current = null;
      inFlightTriggerRef.current = null;
      clearError();
    },
    [clearError, draft, messagesQueryKey, queryClient, setMessages, temporary],
  );

  // Remove all failed ghosts from the cache and clear the tracking set.
  // Callers that also need to prune SDK state should capture failedUserIds
  // before calling this (see handleSendMessage).
  const clearFailedGhosts = useCallback(() => {
    if (failedUserIds.size === 0) return;
    const idsToRemove = new Set(failedUserIds);
    queryClient.setQueryData<{ messages: UIMessage[] } | undefined>(
      messagesQueryKey,
      (old) => {
        if (!old?.messages) return old;
        const filtered = old.messages.filter((m) => !idsToRemove.has(m.id));
        return filtered.length === old.messages.length ? old : { ...old, messages: filtered };
      },
    );
    setFailedTurn(null);
  }, [messagesQueryKey, failedUserIds, queryClient]);

  // Reuse the message ID and the original request settings. The user may have
  // already picked a different model and attached files for their next turn.
  const handleRetryUserMessage = useCallback((messageId: string) => {
    if (!canRetry || failedTurn?.id !== messageId || failedTurn.turn.isTemporary !== !!temporary) return;
    const failedMsg = messages.find((m) => m.id === messageId);
    if (!failedMsg || failedMsg.role !== 'user') return;

    const turn = failedTurn.canChangeFolder ? { ...failedTurn.turn, folderId } : failedTurn.turn;
    turnRef.current = turn;
    temporary?.onAwaitingAcceptanceChange(true);
    setFailedTurn(null);
    inFlightTriggerRef.current = 'submit-message';
    void sendMessage({ messageId, parts: failedMsg.parts }, { metadata: turn });
  }, [canRetry, failedTurn, folderId, messages, sendMessage, temporary]);

  // Refresh allowance when a generation ends, whether successfully or with error.
  const prevStatusRef = useRef(status);
  useEffect(() => {
    const prevStatus = prevStatusRef.current;
    if (prevStatus === status) return;
    prevStatusRef.current = status;

    const wasGenerating = prevStatus === 'submitted' || prevStatus === 'streaming';
    const isGenerating = status === 'submitted' || status === 'streaming';
    if (wasGenerating && !isGenerating) {
      queryClient.invalidateQueries({ queryKey: ['usage'] });
    }
  }, [status, queryClient]);

  const tree = useOptimisticMessages(messages, messagesData, messagesQueryKey, queryClient);
  // A failed private follow-up is not part of the saved thread. Exclude it
  // immediately on promotion, before either the header or composer can use it.
  const visibleTree = useMemo(() => {
    if (!tree || temporary || !failedTurn?.turn.isTemporary) return tree;
    return { messages: tree.messages.filter(message => message.id !== failedTurn.id) };
  }, [tree, temporary, failedTurn]);

  const {
    displayedMessages,
    branchState,
    siblingInfo,
    handleBranchPrevious,
    handleBranchNext,
    toUIMessage,
  } = useBranchSync(visibleTree, sessionId);

  const activePathLastMessageId = useMemo(() => {
    const path = branchState.activePath;
    return path.length > 0 ? path[path.length - 1].id : null;
  }, [branchState.activePath]);

  // Report the visible thread's leaf up to the page so the header's Share action
  // can pass it as `currentLeafMessageId` for "visible thread" mode.
  useEffect(() => {
    onVisibleLeafChange?.(activePathLastMessageId);
  }, [activePathLastMessageId, onVisibleLeafChange]);

  const submitTurn = useCallback((message: UIMessage, turn: Turn) => {
    preserveTree();
    turnRef.current = turn;
    inFlightTriggerRef.current = 'submit-message';
    temporary?.onAwaitingAcceptanceChange(true);
    setFailedAssistantId(null);
    setAnchorId(message.id);
    void sendMessage(message, { metadata: turn });
  }, [preserveTree, sendMessage, temporary]);

  useEffect(() => {
    if (!pendingFirstTurn || isLoadingHistory || !messagesData) {
      return;
    }

    // Exceptional recovery only: the regular create finished after navigation.
    // Don't replay if another tab already populated this conversation.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (messagesData.messages.length === 0) {
        const { message, UIModelId, mode } = pendingFirstTurn;
        submitTurn(message, { UIModelId, mode, previousMessageId: null, isTemporary: false });
      }
      onPendingFirstTurnConsumed();
    });
    return () => { cancelled = true; };
  }, [
    isLoadingHistory,
    messagesData,
    onPendingFirstTurnConsumed,
    pendingFirstTurn,
    submitTurn,
  ]);

  const captureTurn = useCallback((previousMessageId: string | null): Turn => ({
    UIModelId: currentUIModelId,
    mode: currentModeId,
    previousMessageId,
    // A privacy toggle updates the browser synchronously, ahead of Next.
    isTemporary: chatId ? !!temporary : window.location.pathname === TEMPORARY_PATH,
    folderId: chatId ? null : getActiveFolderId(window.location.pathname),
  }), [chatId, currentUIModelId, currentModeId, temporary]);

  const handleSendMessage = useCallback((text: string, attachments?: ChatAttachment[]) => {
    if (!canSendMessages) {
      return;
    }

    // Bypass failed ghosts for previousMessageId — they were never persisted.
    const validDisplayedMessages = failedUserIds.size > 0
      ? displayedMessages.filter((m) => !failedUserIds.has(m.id))
      : displayedMessages;

    // Seed the SDK at send time. An idle SDK copy of an earlier snapshot
    // would be merged back over refreshed history, even for same-ID updates.
    setMessages(validDisplayedMessages);
    clearFailedGhosts();

    submittedDraft.current = folderId ? draft.getState() : null;
    submitTurn(
      { id: uuidv4(), role: 'user', parts: buildMessageParts(text, attachments) },
      captureTurn(getLastRealMessageId(validDisplayedMessages)),
    );
  }, [canSendMessages, captureTurn, clearFailedGhosts, displayedMessages, draft, failedUserIds, folderId, submitTurn, setMessages]);

  const handleEditMessage = useCallback((parts: EditMessagePart[], previousMessageId: string | null) => {
    if (!canSendMessages) {
      return;
    }

    clearFailedGhosts();
    branchState.clearOverride(previousMessageId);

    if (previousMessageId) {
      const parentChain = branchState.getAncestors(previousMessageId);
      setMessages(parentChain.map(toUIMessage));
    } else {
      setMessages([]);
    }

    submittedDraft.current = null;
    submitTurn({ id: uuidv4(), role: 'user', parts }, captureTurn(previousMessageId));
  }, [branchState, canSendMessages, captureTurn, clearFailedGhosts, submitTurn, setMessages, toUIMessage]);

  const handleRegenerateMessage = useCallback((messageId: string, parentId: string | null) => {
    if (!canSendMessages) {
      return;
    }

    inFlightTriggerRef.current = 'regenerate-message';
    turnRef.current = captureTurn(parentId);
    temporary?.onAwaitingAcceptanceChange(true);
    setFailedAssistantId(null);
    preserveTree();
    setMessages(displayedMessages);
    clearFailedGhosts();
    branchState.clearOverride(parentId);
    void regenerate({ messageId, metadata: turnRef.current });
  }, [branchState, canSendMessages, captureTurn, clearFailedGhosts, displayedMessages, preserveTree, regenerate, setMessages, temporary]);

  const scrollToBottom = useCallback(() => {
    if (messagesContainerRef.current) {
      messagesContainerRef.current.scrollTo({
        top: messagesContainerRef.current.scrollHeight,
        behavior: reduceMotion ? 'instant' : 'smooth',
      });
    }
  }, [reduceMotion]);

  const turns = useMemo(() => {
    const groups: UIMessage[][] = [];
    for (const message of displayedMessages) {
      if (!groups.length || message.role === 'user') groups.push([]);
      groups[groups.length - 1].push(message);
    }
    return groups;
  }, [displayedMessages]);
  const latestTurn = turns.at(-1);
  const latestTurnId = latestTurn?.[0].id;
  const anchored = latestTurnId === anchorId;
  const showWelcome = !chatId && !turns.length && !pendingFirstTurn;
  const showFolder = showWelcome && !!folderId;
  const folderList = useConversationsInFolder(showFolder && !missingFolder ? folderId : null);
  const hasFolderChats = showFolder && !!folder?.data && !!folderList.data?.pages[0]?.conversations.length;
  const waitingForReply = status === 'submitted' && displayedMessages.at(-1)?.role === 'user';

  // Give the newest question a viewport's worth of space and position it once.
  // Subsequent tokens consume that space without chasing the reader's scroll.
  useLayoutEffect(() => {
    const container = messagesContainerRef.current;
    const latest = latestTurnRef.current;
    if (!container || !latest || isLoadingHistory) return;
    if (anchored) {
      latest.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'instant' : 'smooth' });
    } else if (!anchorId) {
      container.scrollTop = container.scrollHeight;
    }
  }, [anchorId, anchored, isLoadingHistory, reduceMotion]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) {
      return;
    }

    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = container;
      const distanceFromBottom = scrollHeight - scrollTop - clientHeight;
      setShowScrollButton(distanceFromBottom > 100);
    };

    const observer = new ResizeObserver(handleScroll);
    observer.observe(container);
    if (latestTurnRef.current) observer.observe(latestTurnRef.current);
    container.addEventListener('scroll', handleScroll);
    return () => {
      observer.disconnect();
      container.removeEventListener('scroll', handleScroll);
    };
  }, [latestTurnId]);

  const renderMessage = (message: UIMessage) => {
    const info = siblingInfo.get(message.id);
    const branch = info && info.total > 1 ? info : undefined;
    const parentId = info?.parentId ?? null;
    return (
      <MessageRenderer
        key={message.id}
        message={message}
        feedback={feedback.byMessage[message.id]}
        onFeedback={feedback.submit}
        temporaryActions={temporary?.actions}
        conversationId={chatId ?? ''}
        isStreaming={isGenerating && message === displayedMessages.at(-1)}
        isLoading={isLoading}
        isGenerating={isGenerating}
        onEdit={message.role === 'user' ? parts => handleEditMessage(parts, parentId) : undefined}
        onRegenerate={message.role === 'assistant' ? () => handleRegenerateMessage(message.id, parentId) : undefined}
        branchCurrentIndex={branch?.index}
        branchTotalSiblings={branch?.total}
        onBranchPrevious={branch ? () => { preserveTree(); handleBranchPrevious(branch.parentId); } : undefined}
        onBranchNext={branch ? () => { preserveTree(); handleBranchNext(branch.parentId); } : undefined}
        selectedUIModelId={currentUIModelId}
        onUIModelChange={handleUIModelChange}
        hasAllowance={hasAllowance}
        isLoadingAllowance={isLoadingAllowance}
        failedAssistantId={failedAssistantId}
        failedUserIds={failedUserIds}
        onRetryUserMessage={handleRetryUserMessage}
        canSendMessages={failedTurn?.id === message.id ? canRetry : canSendMessages}
      />
    );
  };

  return (
    <div className={`relative flex h-full w-full flex-col overflow-y-auto bg-background ${hasFolderChats ? 'justify-start pt-4 md:pt-[6vh]' : 'justify-center-safe'}`}>
      <div className={showWelcome ? 'hidden' : 'relative min-h-0 flex-1'}>
        <div
          ref={messagesContainerRef}
          className="absolute inset-0 overflow-y-auto overscroll-contain scroll-pt-4 p-4"
        >
          <div className="mx-auto h-full max-w-3xl space-y-6">
            {isLoadingHistory ? historyContent : turns.map(turn => (
              <motion.div
                key={turn[0].id}
                ref={turn === latestTurn ? latestTurnRef : undefined}
                className={anchored && turn === latestTurn ? 'min-h-full space-y-6' : 'space-y-6'}
                initial={!reduceMotion && turn[0].id === anchorId ? { opacity: 0.5, y: 6 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18 }}
              >
                {turn.map(renderMessage)}
                {turn === latestTurn && waitingForReply && (
                  <div role="status" className="flex h-6 items-center">
                    <span className="size-2.5 rounded-full bg-foreground motion-safe:animate-pulse" />
                    <span className="sr-only">Waiting for response</span>
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        </div>

        <AnimatePresence>
          {showScrollButton && (
            <motion.button
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              transition={{ duration: 0.2 }}
              onClick={scrollToBottom}
              className="absolute bottom-4 left-1/2 flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white shadow-lg transition-colors hover:bg-black/70"
              aria-label="Scroll to bottom"
            >
              <ChevronDown className="h-5 w-5" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence initial={false} mode="popLayout">
        {showFolder && folder && destination ? (
          <motion.div
            key={folderId}
            className="mb-6 w-full shrink-0 px-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, pointerEvents: 'none' }}
            transition={{ duration: reduceMotion ? 0 : 0.18 }}
          >
            <motion.div
              className="mx-auto max-w-3xl"
              layout={reduceMotion ? false : 'position'}
              layoutDependency={hasFolderChats}
              transition={{ layout: { duration: 0.3, ease: [0.32, 0, 0.2, 1] } }}
            >
              <FolderHeading folder={folder} missing={missingFolder} onDeleted={() => destination.onChange(null)} />
            </motion.div>
          </motion.div>
        ) : showWelcome && (
          <motion.h1
            key="welcome"
            className="mb-8 h-10 w-full shrink-0 text-center text-2xl font-bold text-foreground md:h-12 md:text-3xl"
            aria-live="polite"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.15 }}
          >
            {temporary ? 'Temporary chat' : 'Need anything? Just ask me.'}
          </motion.h1>
        )}
      </AnimatePresence>
      <div className="shrink-0 px-4">
        <div className="mx-auto w-full max-w-3xl">
          {missingFolder && failedTurn?.canChangeFolder && (
            <p role="alert" className="mb-3 text-center text-sm text-muted-foreground">
              Folder unavailable. Choose another folder or No folder in Chat options, then retry.
            </p>
          )}
          <motion.div
            layout={reduceMotion ? false : 'position'}
            layoutDependency={hasFolderChats ? 'folder' : showWelcome ? 'welcome' : 'chat'}
            transition={{ layout: { duration: 0.3, ease: [0.32, 0, 0.2, 1] } }}
          >
            <ChatInput
              draftStore={draft}
              destination={showWelcome || failedTurn?.canChangeFolder ? destination : undefined}
              sendDisabled={folderBlocked}
              onSubmit={handleSendMessage}
              isLoading={isLoading}
              isAiGenerating={isGenerating}
              onStopGenerating={stop}
              placeholder={showFolder ? 'Start a chat in this folder…' : 'Type your message...'}
              selectedUIModelId={currentUIModelId}
              onUIModelChange={handleUIModelChange}
              selectedModeId={currentModeId}
              onModeChange={handleModeChange}
              planId={planId}
              hasAllowance={hasAllowance}
              remainingPercentage={remainingPercentage}
              allowanceResetTime={allowanceResetTime}
              isLoadingAllowance={isLoadingAllowance}
              conversationId={chatId ?? undefined}
            />
          </motion.div>
          {!showWelcome && (
            <p className="mt-1 pb-2 text-center text-xs text-muted-foreground">
              AI can make mistakes, consider checking important information.
            </p>
          )}
        </div>
      </div>
      <AnimatePresence initial={false} mode="popLayout">
        {showFolder && folder?.data && !missingFolder && (
          <motion.div
            key={folderId}
            className="mt-6 w-full shrink-0 px-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, pointerEvents: 'none' }}
            transition={{ duration: reduceMotion ? 0 : 0.2 }}
          >
            {hasFolderChats ? (
              <FolderConversations list={folderList} />
            ) : (
              <div className="text-center text-sm text-muted-foreground">
                {folderList.isPending ? (
                  <span role="status">Loading conversations…</span>
                ) : folderList.isError ? (
                  <button className="underline" onClick={() => void folderList.refetch()}>Couldn’t load conversations. Try again</button>
                ) : 'You can also move existing chats here.'}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export type { SiblingInfo };
