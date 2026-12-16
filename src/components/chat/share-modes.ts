import { Eye, GitBranch, MessagesSquare } from 'lucide-react';
import type { ShareMode } from '@/lib/sharing/types';

const modes = {
  entire: {
    label: 'Entire conversation',
    description: 'All messages and branches',
    icon: MessagesSquare,
  },
  latest_thread: {
    label: 'Latest thread',
    description: 'Most recent conversation path',
    icon: GitBranch,
  },
  visible_thread: {
    label: 'Current visible thread',
    description: 'Exactly what you see now',
    icon: Eye,
  },
};

export function getShareMode(mode: ShareMode) {
  return modes[mode];
}

export const SHARE_MODES = (Object.keys(modes) as ShareMode[]).map((value) => ({
  value,
  ...modes[value],
}));
