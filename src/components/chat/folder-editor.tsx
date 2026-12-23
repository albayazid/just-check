'use client';

import { FolderDialog } from '@/components/folder-dialog';
import { useCreateFolder, useUpdateFolder } from '@/hooks/use-folders';
import type { ConversationFolder } from '@/lib/chat-history';

type FolderEditorProps = {
  folder?: ConversationFolder;
  onClose: () => void;
  onCreated?: (folderId: string) => void;
};

export default function FolderEditor({ folder, onClose, onCreated }: FolderEditorProps) {
  const create = useCreateFolder();
  const update = useUpdateFolder();
  const mutation = folder ? update : create;
  return (
    <FolderDialog
      open
      folder={folder}
      isLoading={mutation.isPending}
      error={mutation.error?.message}
      onOpenChange={open => { if (!open && !mutation.isPending) onClose(); }}
      onSubmit={(name, color) => {
        if (mutation.isPending) return;
        if (folder) {
          update.mutate({ folderId: folder.id, name, color: color || null }, { onSuccess: onClose });
        } else {
          create.mutate({ name, color }, {
            onSuccess: result => {
              onCreated?.(result.folder.id);
              onClose();
            },
          });
        }
      }}
    />
  );
}
