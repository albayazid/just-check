import { create } from 'zustand';
import type { UIMessage } from 'ai';

export interface ChatAttachment {
  url: string;
  originalName: string;
  mimeType: string;
}

export interface ConversationStarter {
  message: UIMessage;
  UIModelId: string;
  mode: string | null;
}

interface ConversationStarterState {
  starters: Record<string, ConversationStarter>;
  setConversationStarter: (chatId: string, starter: ConversationStarter) => void;
  clearConversationStarter: (chatId: string) => void;
}

// Only used for a regular creation that finished after navigation, before
// /api/chat could run. Never hand off a live session or a temporary prompt.
export const useConversationStarterStore = create<ConversationStarterState>((set) => ({
  starters: {},
  setConversationStarter: (chatId, starter) => set(({ starters }) => ({
    starters: { ...starters, [chatId]: starter },
  })),
  clearConversationStarter: (chatId) => set(({ starters }) => {
    const remaining = { ...starters };
    delete remaining[chatId];
    return { starters: remaining };
  }),
}));
