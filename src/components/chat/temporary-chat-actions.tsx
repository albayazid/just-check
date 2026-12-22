'use client';

import { useState } from 'react';
import { CircleAlert, MessageCircleDashed, Save } from 'lucide-react';
import { MessageCircleDashedCheck } from '@/components/icons/message-circle-dashed-check';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { TEMPORARY_PATH } from '@/hooks/use-active-chat-id';
import { isConfirmedTemporary, type ChatRoute, type SaveStatus } from '@/hooks/use-chat-lifecycle';

export function TemporaryChatToggle({ isTemporary, disabled, replaceRoute }: {
  isTemporary: boolean;
  disabled: boolean;
  replaceRoute: ChatRoute['replaceRoute'];
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Temporary chat"
          aria-pressed={isTemporary}
          disabled={disabled}
          onMouseDown={event => event.preventDefault()}
          onClick={() => replaceRoute(window.location.pathname === TEMPORARY_PATH ? '/' : TEMPORARY_PATH)}
        >
          {isTemporary ? <MessageCircleDashedCheck className="size-5" /> : <MessageCircleDashed className="size-5" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {isTemporary ? 'Turn off temporary chat' : 'Turn on temporary chat'}
      </TooltipContent>
    </Tooltip>
  );
}

export interface TemporaryChatActionsProps {
  onSave?: () => Promise<boolean>;
  awaitingAcceptance: boolean;
  saveStatus: SaveStatus;
}

export function TemporaryChatActions({ onSave, awaitingAcceptance, saveStatus }: TemporaryChatActionsProps) {
  const [open, setOpen] = useState(false);
  const isSaving = saveStatus === 'saving';
  const saveDisabled = isSaving || awaitingAcceptance;
  const isUnknown = saveStatus === 'unknown';
  const showTemporary = isConfirmedTemporary(saveStatus);

  return (
    <>
      {onSave && (
        <Dialog open={open} onOpenChange={(next) => { if (!isSaving) setOpen(next); }}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DialogTrigger asChild>
                <Button
                  variant="ghost"
                  size={isUnknown ? 'sm' : 'icon'}
                  aria-label={isUnknown ? 'Save status unknown · Retry' : 'Save chat'}
                  disabled={saveDisabled}
                >
                  {isUnknown ? (
                    <>
                      <CircleAlert className="size-4 sm:hidden" />
                      <span className="sm:hidden">Retry save</span>
                      <span className="hidden sm:inline">Save status unknown · Retry</span>
                    </>
                  ) : <Save className="size-5" />}
                </Button>
              </DialogTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">Save chat</TooltipContent>
          </Tooltip>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!isSaving && !isUnknown}>
            <DialogHeader>
              <DialogTitle>Save this chat?</DialogTitle>
              <DialogDescription>
                This chat will appear in your history and will no longer be temporary.
                Your usual memory settings will apply to future messages.
              </DialogDescription>
            </DialogHeader>
            {saveStatus === 'failed' && (
              <p role="alert" className="text-sm text-destructive">Couldn’t save this chat. Try again.</p>
            )}
            {isUnknown && (
              <p role="alert" className="text-sm text-destructive">
                We couldn’t verify whether this chat was saved. Sending is paused. Try saving again to continue.
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={isSaving} onClick={() => setOpen(false)}>{isUnknown ? 'Close' : 'Cancel'}</Button>
              <Button disabled={saveDisabled} onClick={onSave}>{isSaving ? 'Saving…' : 'Save chat'}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {showTemporary && (
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="rounded-lg p-2 text-foreground" aria-label="Temporary chat active">
              <MessageCircleDashedCheck size={20} />
            </div>
          </TooltipTrigger>
          <TooltipContent>
            <p>Temporary Chat Enabled</p>
          </TooltipContent>
        </Tooltip>
      )}
    </>
  );
}
