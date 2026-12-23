'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Archive, ArchiveRestore, FolderInput, GitFork, MoreHorizontal, PencilLine, Pin, PinOff, Trash2,
} from 'lucide-react';
import type { ConversationData } from '@/hooks/use-conversation';
import {
  useArchiveConversation, useForkConversation, usePinConversation, usePinnedCount,
} from '@/hooks/use-conversations';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DeleteConversationDialog } from '@/components/conversations/delete-conversation-dialog';
import { MoveToFolderDialog } from '@/components/conversations/move-to-folder-dialog';
import { ShareButton } from '@/components/chat/share-button';

interface RegularChatActionsProps {
  chatId: string;
  conversation: ConversationData;
  currentLeafMessageId: string | null;
  onRename: () => void;
}

export default function RegularChatActions({
  chatId, conversation, currentLeafMessageId, onRename,
}: RegularChatActionsProps) {
  const pinConversation = usePinConversation();
  const archiveConversation = useArchiveConversation();
  const forkMutation = useForkConversation();
  const router = useRouter();
  const { data: pinnedCountData } = usePinnedCount();
  const queryClient = useQueryClient();
  const isPinned = !!conversation.pinned_at;
  const isArchived = !!conversation.archived_at;
  const canPin = pinnedCountData?.canPin ?? true;
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const renameJustStarted = useRef(false);

  const handleFork = () => {
    forkMutation.mutate(chatId, {
      onSuccess: (data) => {
        toast.success('Forked to a new chat');
        router.push(`/chats/${data.conversationId}`);
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : 'Failed to fork'),
    });
  };

  return (
    <>
      <ShareButton conversationId={chatId} currentLeafMessageId={currentLeafMessageId} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Chat actions"
            className="rounded-lg p-2 text-foreground transition-colors hover:bg-accent hover:text-foreground/80"
          >
            <MoreHorizontal size={20} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="bottom"
          align="end"
          className="min-w-45"
          onCloseAutoFocus={(event) => {
            // Leave focus with the inline editor when Rename closes the menu.
            if (renameJustStarted.current) {
              renameJustStarted.current = false;
              event.preventDefault();
            }
          }}
        >
          <DropdownMenuItem onSelect={() => {
            renameJustStarted.current = true;
            onRename();
          }}>
            <PencilLine /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => pinConversation.mutate({ conversationId: chatId, pinned: !isPinned })}
            disabled={!isPinned && !canPin}
            title={!isPinned && !canPin ? 'Max 5 pinned chats' : undefined}
          >
            {isPinned ? <PinOff /> : <Pin />}
            {isPinned ? 'Unpin' : 'Pin'}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => archiveConversation.mutate(
              { conversationId: chatId, archived: !isArchived },
              { onSuccess: () => queryClient.invalidateQueries({ queryKey: ['conversation', chatId] }) },
            )}
          >
            {isArchived ? <ArchiveRestore /> : <Archive />}
            {isArchived ? 'Unarchive' : 'Archive'}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setMoveOpen(true)}>
            <FolderInput /> Move to folder
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={handleFork}>
            <GitFork /> Fork
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteConversationDialog conversationId={chatId} open={deleteOpen} onOpenChange={setDeleteOpen} />
      <MoveToFolderDialog conversationId={chatId} currentFolderId={conversation.folder_id} open={moveOpen} onOpenChange={setMoveOpen} />
    </>
  );
}
