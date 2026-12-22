'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { LoaderCircle, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import type { TemporaryChatActionsProps } from '@/components/chat/temporary-chat-actions';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { FeedbackChange, MessageFeedback } from '@/lib/conversation-history/message-feedback';
import { cn } from '@/lib/utils';
import styles from './MessageFeedbackActions.module.css';

export interface FeedbackActionProps {
  feedback?: MessageFeedback | null;
  onFeedback?: (change: FeedbackChange, options?: { onError: () => void }) => void;
  temporaryActions?: TemporaryChatActionsProps;
}

const reactions = {
  like: {
    label: 'Like',
    icon: ThumbsUp,
    question: 'What did you like?',
    presets: { accurate: 'Accurate', helpful: 'Helpful', 'well-explained': 'Well explained', creative: 'Creative' },
  },
  dislike: {
    label: 'Dislike',
    icon: ThumbsDown,
    question: 'What can we improve?',
    presets: { incorrect: 'Incorrect', unhelpful: 'Unhelpful', confusing: 'Confusing', inappropriate: 'Inappropriate' },
  },
};

type Reaction = MessageFeedback['type'];

const savePromptTitle = 'Save this chat to react';

function rating(messageId: string, type: Reaction): FeedbackChange {
  return { messageId, feedback: { type, presets: [], comment: null } };
}

export function MessageFeedbackActions({
  messageId, feedback, onFeedback, temporaryActions, isStreaming, isTouchDevice,
}: FeedbackActionProps & { messageId: string; isStreaming: boolean; isTouchDevice: boolean }) {
  const [openReaction, setOpenReaction] = useState<Reaction | null>(null);
  const dialogId = useId();
  const triggers = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const saving = temporaryActions?.saveStatus === 'saving';
  const saveConflict = temporaryActions?.saveStatus === 'already-saved';
  const open = !saveConflict && openReaction !== null;

  const chooseReaction = (type: Reaction, button: HTMLButtonElement) => {
    if (feedback?.type === type) {
      onFeedback?.({ messageId, feedback: null });
      setOpenReaction(null);
      return;
    }
    if (openReaction === type) {
      setOpenReaction(null);
      return;
    }
    anchor.current = button;
    if (!temporaryActions) onFeedback?.(rating(messageId, type));
    setOpenReaction(type);
  };

  return (
    <Popover open={open} onOpenChange={next => {
      if (!next && !saving) setOpenReaction(null);
    }}>
      <PopoverAnchor virtualRef={anchor} />
      <div ref={triggers} className="flex items-center gap-1">
        {(['like', 'dislike'] as const).map(type => {
          const { icon: Icon, label } = reactions[type];
          const active = feedback?.type === type;
          const title = active ? `Remove ${type}` : label;
          const expanded = open && openReaction === type;
          return (
            <Tooltip key={type}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={title}
                  aria-pressed={active}
                  aria-haspopup="dialog"
                  aria-expanded={expanded}
                  aria-controls={expanded ? dialogId : undefined}
                  disabled={isStreaming || saving || saveConflict}
                  onClick={event => chooseReaction(type, event.currentTarget)}
                  className={cn(
                    'group/reaction rounded-md p-2 text-foreground transition-opacity duration-200 hover:bg-muted/80',
                    !isTouchDevice && !open && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                    expanded && 'bg-muted/80',
                  )}
                >
                  {/* Composite the stroke and fill before dimming so overlaps stay the same shade. */}
                  <Icon className={cn(
                    'size-4',
                    !expanded && 'opacity-70 group-hover/reaction:opacity-100',
                    active && 'fill-current',
                  )} />
                </button>
              </TooltipTrigger>
              {!open && <TooltipContent side="bottom">{title}</TooltipContent>}
            </Tooltip>
          );
        })}
      </div>
      {open && (
        <PopoverContent
          id={dialogId}
          aria-label={temporaryActions ? savePromptTitle : reactions[openReaction].question}
          className={cn(styles.panel, 'w-80 max-w-[calc(100vw-1rem)] border-0 bg-transparent p-0 shadow-none motion-reduce:animate-none!')}
          align="start"
          side="top"
          collisionPadding={8}
          onInteractOutside={event => {
            // Both thumbs control this dialog. Let their click decide whether to close or switch.
            if (event.target instanceof Node && triggers.current?.contains(event.target)) event.preventDefault();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (document.activeElement === document.body) anchor.current?.focus({ preventScroll: true });
          }}
        >
          <ReactionPanel type={openReaction} isTemporary={!!temporaryActions}>
            <ReactionForm
              key={openReaction}
              type={openReaction}
              messageId={messageId}
              temporaryActions={temporaryActions}
              onFeedback={onFeedback}
              onClose={() => setOpenReaction(null)}
            />
          </ReactionPanel>
        </PopoverContent>
      )}
    </Popover>
  );
}

function ReactionPanel({ type, isTemporary, children }: {
  type: Reaction;
  isTemporary: boolean;
  children: ReactNode;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const previousView = useRef({ type, isTemporary });

  useLayoutEffect(() => {
    const previous = previousView.current;
    previousView.current = { type, isTemporary };
    if (previous.type === type && previous.isTemporary === isTemporary) return;

    const body = content.current;
    const card = surface.current;
    if (!body || !card) return;
    card.scrollTop = 0;
    const changedStep = previous.isTemporary !== isTemporary;
    if (!changedStep) body.querySelector('h3')?.focus({ preventScroll: true });
    if (!body.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // Only the question, presets or save icon change between thumbs. Keep
    // the rest of the card visible as it travels to the other button.
    const parts = changedStep ? [body] : Array.from(body.querySelectorAll('[data-reaction-part]'));
    if (!parts.length) return;
    const enterFrom = changedStep ? 'translateY(6px)' : `translateX(${type === 'like' ? -8 : 8}px)`;
    card.dataset.changing = '';
    const animations = parts.map(part => part.animate([
      { opacity: 0, transform: enterFrom },
      { opacity: 1, transform: 'none' },
    ], { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }));
    animations[0].onfinish = () => { delete card.dataset.changing; };
    return () => {
      animations[0].onfinish = null;
      animations.forEach(animation => animation.cancel());
      delete card.dataset.changing;
    };
  }, [type, isTemporary]);

  useLayoutEffect(() => {
    const body = content.current;
    const panel = surface.current?.parentElement;
    if (!body || !panel) return;
    // After enabling transitions, give Radix the full destination height before
    // paint. Waiting for the observer would start the move a frame after growth.
    const measure = () => panel.style.setProperty('--reaction-height', `${body.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [type, isTemporary]);

  return (
    <div ref={surface} className={cn(styles.surface, 'rounded-md bg-popover shadow-md inset-ring inset-ring-border')}>
      <div ref={content} className="space-y-4 p-4">{children}</div>
    </div>
  );
}

function ReactionForm({
  type, messageId, temporaryActions, onFeedback, onClose,
}: Pick<FeedbackActionProps, 'temporaryActions' | 'onFeedback'> & {
  type: Reaction;
  messageId: string;
  onClose: () => void;
}) {
  const { question, presets, icon: Icon } = reactions[type];
  const [selectedPresets, setSelectedPresets] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const [saveConfirmed, setSaveConfirmed] = useState(false);
  const [reactionFailed, setReactionFailed] = useState(false);
  const sentAfterSave = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const saving = temporaryActions?.saveStatus === 'saving';
  const title = temporaryActions ? savePromptTitle : question;

  // The save promise and the regular chat render may arrive in either order.
  // Only this popover's explicit confirmation authorizes its chosen reaction.
  useEffect(() => {
    if (!saveConfirmed || !onFeedback || sentAfterSave.current) return;
    sentAfterSave.current = true;
    onFeedback(rating(messageId, type), { onError: () => setReactionFailed(true) });
  }, [saveConfirmed, onFeedback, messageId, type]);

  const togglePreset = (id: string) => {
    setSelectedPresets(selected => selected.includes(id)
      ? selected.filter(preset => preset !== id)
      : [...selected, id]);
  };

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div aria-live="polite">
          <h3 ref={heading} tabIndex={-1} data-reaction-part={temporaryActions ? undefined : ''} className="text-sm font-semibold outline-none">
            {title}
          </h3>
          {!temporaryActions && <p className="mt-0.5 text-xs text-muted-foreground">Select any that apply (optional)</p>}
        </div>
        <Button variant="ghost" size="icon-xs" aria-label="Close" disabled={saving} onClick={onClose}>
          <X />
        </Button>
      </div>
      {temporaryActions ? (
        <>
          <p className="text-sm text-muted-foreground">
            This chat will appear in your history and will no longer be temporary.
            Your usual memory settings will apply to future messages.
          </p>
          {temporaryActions.saveStatus === 'failed' && (
            <p role="alert" className="text-sm text-destructive">Couldn’t save this chat. Try again.</p>
          )}
          {temporaryActions.saveStatus === 'unknown' && (
            <p role="alert" className="text-sm text-destructive">
              We couldn’t verify the save. Sending is paused and your reaction hasn’t been sent. Try again.
            </p>
          )}
          <Button
            className="w-full"
            disabled={saving || temporaryActions.awaitingAcceptance || !temporaryActions.onSave}
            onClick={async () => {
              // The action is disabled while saving and replaced on success.
              // Keep keyboard focus on the heading shared by both steps.
              heading.current?.focus({ preventScroll: true });
              if (await temporaryActions.onSave?.()) setSaveConfirmed(true);
            }}
          >
            <span data-reaction-part>
              {saving ? <LoaderCircle className="motion-safe:animate-spin" /> : <Icon />}
            </span>
            {saving ? 'Saving…' : 'Save and react'}
          </Button>
        </>
      ) : (
        <>
          <div data-reaction-part className="flex flex-wrap gap-2">
            {Object.entries(presets).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={selectedPresets.includes(id)}
                onClick={() => togglePreset(id)}
                className={cn(
                  'rounded-full border px-3 py-1.5 text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
                  selectedPresets.includes(id)
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <Textarea
            aria-label="Additional comments"
            placeholder="Add a comment (optional)..."
            value={comment}
            onChange={event => setComment(event.target.value)}
            className="min-h-20 resize-none text-sm"
            rows={3}
          />
          {reactionFailed && (
            <p role="alert" className="text-sm text-destructive">Chat saved. Your reaction didn’t go through.</p>
          )}
          <div className="flex justify-end">
            <Button size="sm" onClick={() => {
              onFeedback?.({ messageId, feedback: { type, presets: selectedPresets, comment } });
              onClose();
            }}>
              {reactionFailed ? 'Retry reaction' : 'Submit'}
            </Button>
          </div>
        </>
      )}
    </>
  );
}
