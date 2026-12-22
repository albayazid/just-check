import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { saveTemporaryConversation } from '@/lib/chat-history';
import { conversationsRatelimit } from '@/lib/ratelimit';
import { UUID_REGEX } from '@/lib/uuid-utils';

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { success } = await conversationsRatelimit.limit(userId);
    if (!success) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
    }

    const { conversationId } = await params;
    if (!UUID_REGEX.test(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID format' }, { status: 400 });
    }

    const conversation = await saveTemporaryConversation(conversationId, userId);
    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    if (conversation === 'empty') {
      return NextResponse.json({ error: 'Send a message before saving this chat.' }, { status: 409 });
    }
    return NextResponse.json(conversation);
  } catch (error) {
    console.error('Error saving temporary conversation:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
