'use client';

import dynamic from 'next/dynamic';
import { Folder, MoreHorizontal } from 'lucide-react';
import { useRef, useState } from 'react';
import type { useFolder } from '@/hooks/use-folders';
import { DeleteFolderDialog, FolderActionsMenu } from '@/components/folder-actions';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

const FolderEditor = dynamic(() => import('./folder-editor'));

export function FolderHeading({ folder, missing, onDeleted }: {
  folder: ReturnType<typeof useFolder>;
  missing: boolean;
  onDeleted: () => void;
}) {
  const [dialog, setDialog] = useState<{
    action: 'edit' | 'delete';
    trigger: HTMLButtonElement | null;
  } | null>(null);
  const optionsButton = useRef<HTMLButtonElement>(null);
  const closeDialog = () => {
    setDialog(null);
    requestAnimationFrame(() => dialog?.trigger?.focus({ preventScroll: true }));
  };
  if (!folder.data || missing) {
    if (folder.isPending && !missing) return <Skeleton className="h-9 w-48" />;
    return (
      <div role="alert">
        <h1 className="text-xl font-semibold">{missing ? 'Folder unavailable' : 'Couldn’t load this folder'}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {missing ? 'Choose another folder or No folder in Chat options.' : (
            <button className="underline" onClick={() => void folder.refetch()}>Try again</button>
          )}
        </p>
      </div>
    );
  }
  const { name, color } = folder.data;
  return (
    <div className="flex items-center gap-3">
      <h1 className="-mx-2 min-w-0 flex-1" aria-label={name}>
        <button
          type="button"
          aria-label={`Edit folder: ${name}`}
          aria-haspopup="dialog"
          className="flex min-h-9 max-w-full cursor-pointer items-center gap-3 rounded-lg px-2 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 max-md:min-h-10"
          onClick={event => setDialog({ action: 'edit', trigger: event.currentTarget })}
        >
          <Folder className="size-7 shrink-0 fill-current/10 md:size-8" style={{ color: color || undefined }} />
          <span className="truncate text-2xl font-semibold tracking-tight md:text-3xl">{name}</span>
        </button>
      </h1>
      <FolderActionsMenu
        onEdit={() => setDialog({ action: 'edit', trigger: optionsButton.current })}
        onDelete={() => setDialog({ action: 'delete', trigger: optionsButton.current })}
      >
        <Button
          ref={optionsButton}
          className="text-muted-foreground data-[state=open]:bg-accent max-md:size-10"
          size="icon"
          variant="ghost"
          aria-label="Folder options"
        >
          <MoreHorizontal className="size-5" />
        </Button>
      </FolderActionsMenu>
      {dialog?.action === 'edit' && <FolderEditor folder={folder.data} onClose={closeDialog} />}
      {dialog?.action === 'delete' && <DeleteFolderDialog folder={folder.data} onClose={closeDialog} onDeleted={onDeleted} />}
    </div>
  );
}
