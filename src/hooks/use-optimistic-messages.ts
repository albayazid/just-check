import { useEffect, useMemo } from 'react';
import type { UIMessage } from 'ai';
import type { QueryClient } from '@tanstack/react-query';
import type { MessagesQueryKey } from './use-messages';

type Tree = { messages: UIMessage[] };

// The SDK owns one linear thread. Merge it into the tree by ID so edits and
// regenerations keep their siblings, including while creation is pending.
function mergeThread(tree: Tree | undefined, thread: UIMessage[]): Tree | undefined {
  if (!tree || !thread.length) return tree;
  const indices = new Map(tree.messages.map((message, index) => [message.id, index]));
  let next = tree.messages;
  thread.forEach((message, index) => {
    const position = indices.get(message.id);
    const existing = position === undefined ? undefined : tree.messages[position];
    if (existing && (existing.parts === message.parts ||
        JSON.stringify(existing.parts) === JSON.stringify(message.parts))) return;

    const updated = {
      ...existing,
      ...message,
      metadata: {
        ...message.metadata as Record<string, unknown>,
        previous_message_id: thread[index - 1]?.id ?? null,
      },
      createdAt: (existing as { createdAt?: string | Date } | undefined)?.createdAt ?? new Date(),
    };
    if (next === tree.messages) next = [...next];
    next[position ?? next.length] = updated;
  });
  return next === tree.messages ? tree : { messages: next };
}

export function useOptimisticMessages(
  messages: UIMessage[],
  data: Tree | undefined,
  queryKey: MessagesQueryKey,
  queryClient: QueryClient,
) {
  // Render the SDK snapshot in the same commit as clearing the composer.
  // Waiting for the query observer would briefly render the previous branch.
  const tree = useMemo(() => mergeThread(data, messages), [data, messages]);
  useEffect(() => {
    if (tree === data) return;
    queryClient.setQueryData<Tree>(queryKey, current =>
      current === data ? tree : mergeThread(current, messages));
  }, [data, messages, queryClient, queryKey, tree]);
  return tree;
}
