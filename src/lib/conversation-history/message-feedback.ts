import { z } from 'zod';

export const messageFeedbackSchema = z.object({
  type: z.enum(['like', 'dislike']),
  presets: z.array(z.string()).default([]),
  comment: z.string().nullable().default(null),
});

export type MessageFeedback = z.output<typeof messageFeedbackSchema>;
export type FeedbackChange = {
  messageId: string;
  feedback: MessageFeedback | null;
};
