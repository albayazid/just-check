'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, MessageCirclePlus, X } from 'lucide-react';
import BrandHeader from '@/components/common/brand-header';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { isConfirmedTemporary, type ChatRoute } from '@/hooks/use-chat-lifecycle';
import { useConversation } from '@/hooks/use-conversation';
import { useRenameConversation } from '@/hooks/use-conversations';
import { APP_BRAND_NAME } from '@/lib/branding-constants';
import { chatErrorMessage } from '@/lib/chat-error';
import RegularChatActions from './regular-chat-actions';
import { TemporaryChatActions, TemporaryChatToggle, type TemporaryChatActionsProps } from './temporary-chat-actions';

interface ChatHeaderProps {
  chatId: string | null;
  creationTitle: string | null | undefined;
  currentLeafMessageId: string | null;
  replaceRoute: ChatRoute['replaceRoute'];
  temporary?: TemporaryChatActionsProps;
}

const UNTITLED = 'Untitled Conversation';

export default function ChatHeader({
  chatId, creationTitle, currentLeafMessageId, replaceRoute, temporary,
}: ChatHeaderProps) {
  // Only history chats use the shared metadata cache. On save it is already
  // seeded with the server's title, which can differ from the private one.
  const { data, isPending } = useConversation(temporary ? null : chatId);
  const regular = chatId && !temporary && data?.is_temporary === false ? data : null;
  const started = !!chatId || creationTitle !== undefined;
  const title = (temporary || !chatId ? creationTitle : regular?.title) || UNTITLED;
  const saveStatus = temporary?.saveStatus;
  const alreadySaved = saveStatus === 'already-saved';
  const [editing, setEditing] = useState(false);
  const startEditing = () => setEditing(true);

  useEffect(() => {
    let tabTitle = 'Chat';
    if (saveStatus) {
      if (isConfirmedTemporary(saveStatus)) tabTitle = 'Temporary Chat';
    } else if (!chatId) {
      tabTitle = 'New Chat';
    } else if (regular) {
      tabTitle = title;
    }
    document.title = `${tabTitle} - ${APP_BRAND_NAME}`;
  }, [chatId, regular, saveStatus, title]);

  const identity = started ? (
    <div className="flex min-w-0 items-center gap-1">
      {editing && regular && chatId ? (
        <TitleEditor chatId={chatId} title={regular.title} onClose={() => setEditing(false)} />
      ) : (
        <div className="flex h-8 w-[45vw] min-w-0 items-center px-2 text-sm font-medium text-foreground/90 sm:w-104 md:text-base">
          {chatId && !temporary && isPending ? (
            <Skeleton className="h-4 w-40" />
          ) : regular ? (
            <button type="button" onClick={startEditing} title={title} className="truncate text-left hover:text-foreground">
              {title}
            </button>
          ) : (
            <span className="truncate" title={title}>{title}</span>
          )}
        </div>
      )}
    </div>
  ) : null;

  return (
    <>
      <BrandHeader identity={identity}>
        {chatId && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href="/"
                aria-label="New chat"
                className="rounded-lg p-2 text-foreground transition-colors hover:bg-accent hover:text-foreground/80 md:hidden"
              >
                <MessageCirclePlus size={20} />
              </Link>
            </TooltipTrigger>
            <TooltipContent>New chat</TooltipContent>
          </Tooltip>
        )}
        {!chatId ? (
          <TemporaryChatToggle isTemporary={!!temporary} disabled={started} replaceRoute={replaceRoute} />
        ) : temporary ? (
          !alreadySaved && <TemporaryChatActions {...temporary} />
        ) : regular && (
          <RegularChatActions
            chatId={chatId}
            conversation={regular}
            currentLeafMessageId={currentLeafMessageId}
            onRename={startEditing}
          />
        )}
      </BrandHeader>
      {alreadySaved && (
        <div role="alert" className="border-b bg-muted px-4 py-2 text-center text-sm">
          {chatErrorMessage('already-saved')}{' '}
          <Link href={`/chats/${chatId}`} className="font-medium underline">Open saved chat</Link>
        </div>
      )}
    </>
  );
}

function TitleEditor({ chatId, title, onClose }: {
  chatId: string;
  title: string | null;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(title ?? '');
  const input = useRef<HTMLInputElement>(null);
  const rename = useRenameConversation();

  useEffect(() => {
    // Wait for the dropdown's focus trap to close when opened via Rename.
    const id = window.setTimeout(() => {
      input.current?.focus();
      input.current?.select();
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed && trimmed !== title) rename.mutate({ conversationId: chatId, newTitle: trimmed });
    onClose();
  };

  return (
    <>
      <div className="flex h-8 w-[45vw] min-w-0 items-center px-2 sm:w-104">
        <Input
          ref={input}
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
            }
          }}
          className="h-8 w-full min-w-0"
          aria-label="Conversation title"
          placeholder="Enter conversation title"
        />
      </div>
      <button
        type="button"
        onMouseDown={event => event.preventDefault()}
        onClick={commit}
        aria-label="Save title"
        className="rounded-md p-1.5 text-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
      >
        <Check className="h-4 w-4" />
      </button>
      <button
        type="button"
        onMouseDown={event => event.preventDefault()}
        onClick={onClose}
        aria-label="Cancel rename"
        className="rounded-md p-1.5 text-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>
    </>
  );
}
