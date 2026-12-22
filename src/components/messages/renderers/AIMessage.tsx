'use client';

import { memo, useState } from 'react';
import { UIMessage } from 'ai';
import type { ClientMessageMetadata } from '@/lib/conversation-history/types';
import { Response } from '@/components/response';
import { UIModels } from '@/lib/models';
import { Brain, Copy, Check, MoreVertical, X, Info, RefreshCw } from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { renderToolPart } from '@/lib/tools/renderers';
import { useIsTouchDevice } from '@/hooks/use-touch-device';
import { cn } from '@/lib/utils';
import { copyToClipboard } from '@/lib/utils/clipboard';
import { BranchIndicator } from './BranchIndicator';
import { AIMessageSkeleton } from './ChatHistorySkeleton';
import { MessageFeedbackActions, type FeedbackActionProps } from './MessageFeedbackActions';

interface AIMessageProps extends FeedbackActionProps {
  message: UIMessage;
  isStreaming?: boolean;
  onRegenerate?: () => void;
  branchCurrentIndex?: number;
  branchTotalSiblings?: number;
  onBranchPrevious?: () => void;
  onBranchNext?: () => void;
  isLoading?: boolean;
  isGenerating?: boolean;
  /** When true, hides feedback (like/dislike), regenerate, and info buttons */
  readOnly?: boolean;
  /** Delivery status — 'failed' shows a recovery notice below the message. */
  status?: 'normal' | 'failed';
}

export const AIMessage = memo(function AIMessage({
  message,
  feedback,
  onFeedback,
  temporaryActions,
  isStreaming = false,
  onRegenerate,
  branchCurrentIndex,
  branchTotalSiblings,
  onBranchPrevious,
  onBranchNext,
  isLoading = false,
  isGenerating = false,
  readOnly = false,
  status = 'normal',
}: AIMessageProps) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const isTouchDevice = useIsTouchDevice();

  const handleCopy = async () => {
    const textContent = message.parts
      .filter(part => part.type === 'text')
      .map(part => part.text)
      .join('\n\n');

    try {
      await copyToClipboard(textContent);
      setCopied(true);
      setCopyFailed(false);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy text: ', err);
      setCopyFailed(true);
      setCopied(false);
      setTimeout(() => setCopyFailed(false), 2000);
    }
  };

  const [showMetadataPopover, setShowMetadataPopover] = useState(false);

  const isEmpty = message.parts.length === 0;

  if (isStreaming && isEmpty) {
    return <AIMessageSkeleton />;
  }

  if (isEmpty) {
    if (status === 'failed') {
      return (
        <div role="alert" className="w-full mb-4 text-sm text-muted-foreground italic">
          No response generated.{' '}
          {onRegenerate && !readOnly && (
            <button
              type="button"
              onClick={onRegenerate}
              disabled={isStreaming || isLoading || isGenerating}
              className="not-italic font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              Regenerate
            </button>
          )}
        </div>
      );
    }
    return (
      <div className="w-full mb-4 group text-muted-foreground prose prose-sm italic">
        <Response className='wrap-anywhere'>No response generated. Please try again.</Response>
      </div>
    );
  }

  return (
    <div className="w-full mb-4 group">
      <div className="space-y-3">
        {message.parts.map((part, index) => {
          switch (part.type) {
            case 'text':
              return (
                <div key={index} className="text-foreground prose prose-sm max-w-none">
                  <Response className='wrap-break-word'>{part.text}</Response>
                </div>
              );

            case 'reasoning': {
              const itemId = `reasoning-${index}`;
              // Determine if this reasoning part is the last part in the message and still streaming
              const isLastPart = index === message.parts.length - 1;
              const label = (isLastPart && isStreaming) ? 'Thinking' : 'Thought';
              return (
                <div key={index}>
                  <Accordion type="single" collapsible>
                    <AccordionItem value={itemId} className="border-none">
                      <AccordionTrigger className="py-0 hover:no-underline hover:bg-transparent transition-colors duration-200 group w-fit flex-none">
                        <div className="flex items-start space-x-2 text-muted-foreground hover:text-foreground transition-colors">
                          <Brain className="h-4 w-4 shrink-0 mt-0.5" />
                          <span className="text-sm">
                            {label}
                          </span>
                        </div>
                      </AccordionTrigger>
                      <AccordionContent className="pb-0 pt-2">
                        <div className="ml-1.5 border-l-2 border-border pl-4">
                          <Response className="text-sm text-muted-foreground leading-relaxed">
                            {part.text}
                          </Response>
                        </div>
                      </AccordionContent>
                    </AccordionItem>
                  </Accordion>
                </div>
              );
            }

            default:
              // Try to render using the tool renderer registry
              const toolRender = renderToolPart(part, isStreaming);
              if (toolRender !== null) {
                return toolRender;
              }
              return null;
          }
        })}
      </div>

      {status === 'failed' && (
        <div role="alert" className="mt-2 flex items-center gap-2 text-sm text-muted-foreground italic">
          <span>Response interrupted.</span>
          {onRegenerate && !readOnly && (
            <button
              type="button"
              onClick={onRegenerate}
              disabled={isStreaming || isLoading || isGenerating}
              className="not-italic font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              Regenerate
            </button>
          )}
        </div>
      )}

      {/* Action buttons below the message */}
      <div className={cn('flex items-center gap-1 mt-2', isTouchDevice && 'opacity-100')}>

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={handleCopy}
              className={cn(
                'transition-opacity duration-200 p-2 rounded-md hover:bg-muted/80 text-foreground/70 hover:text-foreground',
                isTouchDevice ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              )}
            >
              {copied ? (
                <Check className="h-4 w-4 text-green-500" />
              ) : copyFailed ? (
                <X className="h-4 w-4 text-red-500" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <p>Copy</p>
          </TooltipContent>
        </Tooltip>

        {!readOnly && onRegenerate && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={onRegenerate}
                disabled={isStreaming || isLoading || isGenerating}
                className={cn(
                  'transition-opacity duration-200 p-2 rounded-md hover:bg-muted/80 text-foreground/70 hover:text-foreground',
                  'disabled:cursor-not-allowed',
                  isTouchDevice ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-hover:disabled:opacity-50'
                )}
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <p>Regenerate</p>
            </TooltipContent>
          </Tooltip>
        )}

        {!readOnly && (
          <MessageFeedbackActions
            messageId={message.id}
            feedback={feedback}
            onFeedback={onFeedback}
            temporaryActions={temporaryActions}
            isStreaming={isStreaming}
            isTouchDevice={isTouchDevice}
          />
        )}

        <Tooltip>
          <Popover open={showMetadataPopover} onOpenChange={setShowMetadataPopover}>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowMetadataPopover(true);
                  }}
                  className={cn(
                    'transition-opacity duration-200 p-2 rounded-md hover:bg-muted/80 text-foreground/70 hover:text-foreground',
                    isTouchDevice ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  )}
                >
                  <Info className="h-4 w-4" />
                </button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              <p>Message info</p>
            </TooltipContent>
            <PopoverContent className="w-72" align="start" side="top">
              <div className="space-y-3">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-semibold text-sm">Message Details</h3>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setShowMetadataPopover(false)}
                    className="h-6 w-6"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                {(() => {
                  const meta = message.metadata as ClientMessageMetadata | undefined;
                  if (!meta) return null;
                  // Find the friendly model name from UIModelId
                  const model = UIModels.find(m => m.id === meta.model_data?.UIModelId);
                  const displayName = model?.name || meta.model_data?.UIModelId || 'Unknown';
                  return (
                    <div className="space-y-2 text-sm">
                      {meta.model_data?.UIModelId && (
                        <div className="flex justify-between items-center">
                          <span className="text-muted-foreground">Model</span>
                          <span className="font-mono text-xs">{displayName}</span>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </PopoverContent>
          </Popover>
        </Tooltip>

        {!readOnly && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button className={cn(
              'transition-opacity duration-200 p-2 rounded-md hover:bg-muted/80 text-foreground/70 hover:text-foreground',
              isTouchDevice ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            )}>
              <MoreVertical className="h-4 w-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <p>More options</p>
          </TooltipContent>
        </Tooltip>
        )}

        {branchTotalSiblings !== undefined && branchTotalSiblings > 1 && onBranchPrevious && onBranchNext && branchCurrentIndex !== undefined && (
          <div className={cn(
            'transition-opacity duration-200',
            isTouchDevice ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          )}>
            <BranchIndicator
              currentIndex={branchCurrentIndex}
              totalSiblings={branchTotalSiblings}
              onPrevious={onBranchPrevious}
              onNext={onBranchNext}
              isLoading={isLoading || isGenerating}
            />
          </div>
        )}
      </div>
    </div>
  );
});
