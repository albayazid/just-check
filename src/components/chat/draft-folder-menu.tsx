'use client';

import { Check, Folder, FolderInput, FolderPlus, FolderX } from 'lucide-react';
import { useRef, useState } from 'react';
import {
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { useFolders } from '@/hooks/use-folders';

export interface DraftDestination {
  folderId: string | null;
  onChange: (folderId: string | null) => void;
}

interface DraftFolderMenuProps extends DraftDestination {
  onCreate: () => void;
}

const menuGap = 4;
const viewportPadding = 8;

function folderMenuPlacement(trigger: HTMLDivElement) {
  const item = trigger.getBoundingClientRect();
  const menu = trigger.parentElement!.getBoundingClientRect();
  const sideSpace = Math.max(item.left, window.innerWidth - item.right);
  if (sideSpace >= menu.width + menuGap + viewportPadding) return null;

  // Both menus have the same width. Stack them on narrow screens and let
  // Radix constrain the scroll area to the larger space above or below.
  const below = window.innerHeight - menu.bottom;
  return {
    sideOffset: menu.left - item.right,
    collisionPadding: {
      left: viewportPadding, right: viewportPadding,
      top: below >= menu.top ? menu.bottom + menuGap : viewportPadding,
      bottom: below >= menu.top ? viewportPadding : window.innerHeight - menu.top + menuGap,
    },
  };
}

// Radix mounts this content only when the submenu opens, so using Study mode
// alone never subscribes to the folder list or starts a request.
function FolderChoices({ folderId, onChange, onCreate }: DraftFolderMenuProps) {
  const { data, isPending, isError, refetch } = useFolders();
  return (
    <>
      {folderId && (
        <>
          <DropdownMenuItem onSelect={() => onChange(null)}>
            <FolderX /> No folder
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      {isPending && <DropdownMenuItem disabled>Loading folders…</DropdownMenuItem>}
      {isError && <DropdownMenuItem onSelect={event => {
        event.preventDefault();
        void refetch();
      }}>Retry loading folders</DropdownMenuItem>}
      {data?.folders.map(folder => (
        <DropdownMenuItem key={folder.id} onSelect={() => onChange(folder.id)}>
          <Folder style={{ color: folder.color || undefined }} />
          <span className="truncate">{folder.name}</span>
          {folderId === folder.id && <Check className="ml-auto size-4 text-primary" />}
        </DropdownMenuItem>
      ))}
      {!!data?.folders.length && <DropdownMenuSeparator />}
      <DropdownMenuItem onSelect={onCreate}><FolderPlus /> New folder</DropdownMenuItem>
    </>
  );
}

export function DraftFolderMenu(props: DraftFolderMenuProps) {
  const trigger = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<ReturnType<typeof folderMenuPlacement>>(null);
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub onOpenChange={open => {
        if (open && trigger.current) setPlacement(folderMenuPlacement(trigger.current));
      }}>
        <DropdownMenuSubTrigger ref={trigger} className="cursor-pointer">
          <FolderInput /> {props.folderId ? 'Change folder' : 'Add to folder'}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent
          collisionPadding={placement?.collisionPadding ?? viewportPadding}
          sideOffset={placement?.sideOffset ?? menuGap}
          sticky="always"
          className="w-56 max-w-[calc(100vw-1rem)] max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto"
        >
          <FolderChoices {...props} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
