'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import ChatHeader from '@/components/chat/chat-header';
import { ChatPageShell } from '@/components/chat/chat-page-shell';
import { ChatHistorySkeleton } from '@/components/messages/renderers/ChatHistorySkeleton';
import { useMessages } from '@/hooks/use-messages';
import { useFolder } from '@/hooks/use-folders';
import { useConversationFeedback } from '@/hooks/use-conversation-feedback';
import { useSubscriptionAndAllowanceStatus } from '@/hooks/use-subscription-and-allowance';
import { isConfirmedTemporary, useChatLifecycle, type ChatRoute } from '@/hooks/use-chat-lifecycle';
import { useConversationStarterStore } from '@/stores/message-store';

export default function ChatSession({ userId, ...route }: ChatRoute & { userId: string }) {
  const router = useRouter();
  const {
    origin, sessionId, chatId, isTemporary, creationTitle, ensureConversation, draftFolderId, changeDraftFolder,
    saveToHistory, saveStatus, onAlreadySaved, toggleTemporary,
  } = useChatLifecycle(route);
  const folder = useFolder(draftFolderId);
  // Only reopened conversations load history or recover a delayed first turn.
  const reopenedChatId = origin === 'existing' ? chatId : null;
  const pendingFirstTurn = useConversationStarterStore(state =>
    reopenedChatId ? state.starters[reopenedChatId] : undefined
  );
  const clearPendingFirstTurn = useConversationStarterStore(state => state.clearConversationStarter);
  const { planId, hasAllowance, remainingPercentage, periodEnd, isLoading: isLoadingAllowance } = useSubscriptionAndAllowanceStatus();
  const regularChatId = isTemporary ? null : chatId;
  const sessionMessages = useMessages({
    userId,
    sessionId,
    regularChatId,
    isReopened: origin === 'existing',
    hasPendingFirstTurn: !!pendingFirstTurn,
  });
  const { isError } = sessionMessages;
  const feedback = useConversationFeedback({
    userId, chatId, isTemporary, isReopened: origin === 'existing',
  });
  const [visibleLeafMessageId, setVisibleLeafMessageId] = useState<string | null>(null);
  const [hasPersistedTurn, setHasPersistedTurn] = useState(false);
  const [awaitingAcceptance, setAwaitingAcceptance] = useState(false);
  const temporaryActions = isTemporary ? {
    saveStatus, awaitingAcceptance,
    onSave: hasPersistedTurn ? saveToHistory : undefined,
  } : undefined;

  useEffect(() => {
    if (isError) {
      router.push('/');
    }
  }, [isError, router]);

  if (isError) {
    return null;
  }

  return (
    <div className="flex h-full w-full flex-col">
      <ChatHeader
        chatId={chatId}
        draftFolderId={draftFolderId}
        draftFolderName={draftFolderId ? folder.data?.name : undefined}
        creationTitle={creationTitle}
        currentLeafMessageId={visibleLeafMessageId}
        onToggleTemporary={toggleTemporary}
        temporary={temporaryActions}
      />
      {/*
        `min-h-0 flex-1` gives the shell a bounded height so its internal message
        scroller works; the header above is shrink-0 and stays pinned.
      */}
      <div className="min-h-0 flex-1">
        <ChatPageShell
          sessionId={sessionId}
          chatId={chatId}
          destination={chatId || isTemporary ? undefined : { folderId: draftFolderId, onChange: changeDraftFolder }}
          folder={draftFolderId ? folder : undefined}
          ensureConversation={ensureConversation}
          temporary={temporaryActions ? {
            actions: temporaryActions,
            onTurnAccepted: () => setHasPersistedTurn(true),
            onAwaitingAcceptanceChange: setAwaitingAcceptance,
            onAlreadySaved,
            sendingPaused: !isConfirmedTemporary(saveStatus),
          } : undefined}
          onVisibleLeafChange={setVisibleLeafMessageId}
          sessionMessages={sessionMessages}
          feedback={feedback}
          historyContent={<ChatHistorySkeleton />}
          pendingFirstTurn={pendingFirstTurn ?? null}
          onPendingFirstTurnConsumed={() => { if (reopenedChatId) clearPendingFirstTurn(reopenedChatId); }}
          planId={planId}
          hasAllowance={hasAllowance}
          remainingPercentage={remainingPercentage}
          allowanceResetTime={periodEnd}
          isLoadingAllowance={isLoadingAllowance}
        />
      </div>
    </div>
  );
}
