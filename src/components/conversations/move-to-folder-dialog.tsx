'use client';

import { FolderInput, FolderX, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useFolders, useMoveToFolder } from '@/hooks/use-folders';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

interface MoveToFolderDialogProps {
  conversationId: string | null;
  currentFolderId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Shared move-to-folder dialog. Folders are fetched lazily (only while open and
 * a target conversation is set) so opening the dialog never costs a request
 * otherwise. Used by both the chat header and the sidebar.
 */
export function MoveToFolderDialog({
  conversationId,
  currentFolderId,
  open,
  onOpenChange,
}: MoveToFolderDialogProps) {
  const enabled = open && !!conversationId;
  const { data: foldersData, isPending: foldersLoading, isError, refetch } = useFolders({ enabled });
  const moveToFolder = useMoveToFolder();
  const folders = foldersData?.folders.filter(folder => folder.id !== currentFolderId) ?? [];
  const move = (folderId: string | null) => {
    if (!conversationId || moveToFolder.isPending) return;
    moveToFolder.mutate({ conversationId, folderId }, {
      onSuccess: () => onOpenChange(false),
      onError: error => toast.error(error.message),
    });
  };

  return (
    <Dialog open={open} onOpenChange={next => { if (!moveToFolder.isPending) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Move to Folder</DialogTitle>
          <DialogDescription>Select a folder to move this conversation to.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={moveToFolder.isPending} className="-mx-1 max-h-75 min-w-0 space-y-2 overflow-y-auto px-1 py-4">
          {currentFolderId && (
            <>
              <Button variant="ghost" className="w-full justify-start" onClick={() => move(null)}>
                <FolderX /> Remove from folder
              </Button>
              {folders.length > 0 && <Separator />}
            </>
          )}
          {foldersLoading ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
              <span className="ml-2 text-sm text-muted-foreground">Loading folders...</span>
            </div>
          ) : isError ? (
            <Button variant="ghost" onClick={() => void refetch()}>Couldn’t load folders. Try again</Button>
          ) : !currentFolderId && folders.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">No folders yet. Create one first.</p>
          ) : (
            folders.map((folder) => (
              <Button
                key={folder.id}
                variant="ghost"
                className="w-full justify-start"
                onClick={() => move(folder.id)}
              >
                <FolderInput style={{ color: folder.color || undefined }} />
                <span className="truncate">{folder.name}</span>
              </Button>
            ))
          )}
        </fieldset>
        <DialogFooter>
          {moveToFolder.isPending && <span role="status" className="self-center text-sm text-muted-foreground">Moving…</span>}
          <Button variant="secondary" disabled={moveToFolder.isPending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
