'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Archive, FolderInput, FolderMinus, MessageSquare, MoreHorizontal, PencilLine, Pin, PinOff, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DeleteConversationDialog } from '@/components/conversations/delete-conversation-dialog';
import { MoveToFolderDialog } from '@/components/conversations/move-to-folder-dialog';
import { useMoveToFolder } from '@/hooks/use-folders';
import {
  useArchiveConversation, usePinConversation, useRenameConversation, type useConversationsInFolder,
} from '@/hooks/use-conversations';
import type { StoredConversation } from '@/lib/chat-history';

type DialogState = { action: 'rename' | 'move' | 'delete'; chat: StoredConversation };

function reportError(error: Error) {
  toast.error(error.message);
}

export default function FolderConversations({ list }: { list: ReturnType<typeof useConversationsInFolder> }) {
  const [search, setSearch] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const pin = usePinConversation();
  const archive = useArchiveConversation();
  const move = useMoveToFolder();
  const rename = useRenameConversation();
  const closeDialog = () => setDialog(null);
  const rows = useMemo(() => list.data?.pages.flatMap(page => page.conversations) ?? [], [list.data]);
  const query = search?.trim().toLowerCase();
  const results = query ? rows.filter(chat => (chat.title || 'Untitled Conversation').toLowerCase().includes(query)) : rows;

  return (
    <section className="mx-auto max-w-3xl pb-8 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200" aria-label="Folder conversations">
      <div className="mb-2 flex h-9 items-center justify-between gap-2">
        {search === null ? (
          <>
            <h2 className="text-sm font-medium text-muted-foreground">Conversations</h2>
            {rows.length > 1 && (
              <Button variant="ghost" size="icon" aria-label="Search conversations" onClick={() => setSearch('')}>
                <Search className="size-4" />
              </Button>
            )}
          </>
        ) : (
          <>
            <Input
              autoFocus
              type="search"
              aria-label="Search conversations"
              placeholder={list.hasNextPage ? 'Search loaded conversations…' : 'Search conversations…'}
              value={search}
              onChange={event => setSearch(event.target.value)}
              onKeyDown={event => { if (event.key === 'Escape') setSearch(null); }}
            />
            <Button variant="ghost" size="icon" aria-label="Close search" onClick={() => setSearch(null)}>
              <X className="size-4" />
            </Button>
          </>
        )}
      </div>
      {results.map(chat => {
        const title = chat.title || 'Untitled Conversation';
        const conversationId = chat.id;
        return (
          <div key={chat.id} className="group -mx-2 flex items-center rounded-xl px-2 hover:bg-accent/60 focus-within:bg-accent/60">
            <Link
              href={`/chats/${chat.id}`}
              prefetch={false}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-3 pr-3 text-sm"
            >
              {chat.pinned_at
                ? <Pin className="size-4 shrink-0 text-muted-foreground" aria-label="Pinned" />
                : <MessageSquare className="size-4 shrink-0 text-muted-foreground" />}
              <span className="truncate">{title}</span>
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Actions for ${title}`}
                  className="size-8 text-muted-foreground pointer-fine:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100"
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setDialog({ action: 'rename', chat })}>
                  <PencilLine /> Rename
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => pin.mutate({ conversationId, pinned: !chat.pinned_at }, { onError: reportError })}>
                  {chat.pinned_at ? <><PinOff /> Unpin</> : <><Pin /> Pin</>}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => archive.mutate({ conversationId, archived: true }, { onError: reportError })}>
                  <Archive /> Archive
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog({ action: 'move', chat })}>
                  <FolderInput /> Move to folder
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => move.mutate({ conversationId, folderId: null }, { onError: reportError })}>
                  <FolderMinus /> Remove from folder
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ action: 'delete', chat })}>
                  <Trash2 /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      })}
      {!results.length && <p className="py-4 text-center text-sm text-muted-foreground">No matching conversations.</p>}
      {list.hasNextPage && (
        <Button variant="ghost" className="mt-2 w-full" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {list.isFetchingNextPage ? 'Loading…' : list.isFetchNextPageError ? 'Try again' : 'Load more conversations'}
        </Button>
      )}
      {dialog?.action === 'delete' && (
        <DeleteConversationDialog open conversationId={dialog.chat.id} onOpenChange={closeDialog} />
      )}
      {dialog?.action === 'move' && (
        <MoveToFolderDialog open conversationId={dialog.chat.id} currentFolderId={dialog.chat.folder_id} onOpenChange={closeDialog} />
      )}
      {dialog?.action === 'rename' && (
        <Dialog open onOpenChange={closeDialog}>
          <DialogContent aria-describedby={undefined} className="sm:max-w-md">
            <DialogHeader><DialogTitle>Rename conversation</DialogTitle></DialogHeader>
            <form className="space-y-4" onSubmit={event => {
              event.preventDefault();
              const newTitle = String(new FormData(event.currentTarget).get('title')).trim();
              if (newTitle) rename.mutate({ conversationId: dialog.chat.id, newTitle }, { onSuccess: closeDialog, onError: reportError });
            }}>
              <Input name="title" aria-label="Conversation title" required defaultValue={dialog.chat.title ?? ''} />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeDialog}>Cancel</Button>
                <Button type="submit" disabled={rename.isPending}>Save</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
