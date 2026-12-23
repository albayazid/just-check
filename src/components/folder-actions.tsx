'use client';

import { PencilLine, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useDeleteFolder } from '@/hooks/use-folders';
import type { ConversationFolder } from '@/lib/chat-history';

export function FolderActionsMenu({ children, onEdit, onDelete }: {
  children: ReactElement;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-45">
        <DropdownMenuItem onSelect={onEdit}><PencilLine /> Edit</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 /> Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DeleteFolderDialog({ folder, onClose, onDeleted }: {
  folder: ConversationFolder;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const deletion = useDeleteFolder();
  return (
    <Dialog open onOpenChange={open => { if (!open && !deletion.isPending) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="wrap-anywhere leading-snug">Delete “{folder.name}”?</DialogTitle>
          <DialogDescription>
            This will permanently delete the folder and all chats inside it. Move any chats you want to keep out of this folder first.
          </DialogDescription>
        </DialogHeader>
        {deletion.isError && <p role="alert" className="text-sm text-destructive">{deletion.error.message}</p>}
        <DialogFooter className="gap-3 sm:justify-end">
          <Button variant="secondary" disabled={deletion.isPending} onClick={onClose}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={deletion.isPending}
            onClick={() => deletion.mutate(folder.id, { onSuccess: () => { onClose(); onDeleted(); } })}
          >
            {deletion.isPending ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
