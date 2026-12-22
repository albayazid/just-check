import { createStore } from 'zustand';
import type { ChatAttachment } from './message-store';

export interface AttachedFile {
  id: string;
  file: File;
  uploadStatus: 'pending' | 'uploading' | 'success' | 'error';
  uploadResult?: ChatAttachment;
  error?: string;
}

interface DraftState {
  inputValue: string;
  attachedFiles: AttachedFile[];
}

// One instance per mounted composer. Upload callbacks can only update the
// draft they started in, even if the user opens a new chat in the meantime.
export function createChatDraft(initialValue = '') {
  return createStore<DraftState>(() => ({
    inputValue: initialValue,
    attachedFiles: [],
  }));
}

