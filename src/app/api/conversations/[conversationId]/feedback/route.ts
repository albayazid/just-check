import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { messageFeedbackGetRatelimit } from '@/lib/ratelimit';
import { getSupabaseAdminClient } from '@/lib/supabase-client.server';
import { UUID_REGEX } from '@/lib/uuid-utils';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ conversationId: string }> },
) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { conversationId } = await params;
    if (!UUID_REGEX.test(conversationId)) {
      return NextResponse.json({ error: 'Invalid conversation ID' }, { status: 400 });
    }
    const { success } = await messageFeedbackGetRatelimit.limit(userId);
    if (!success) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });

    // Keep the outer conversation even if it has no ratings. The inner join
    // returns only rated assistant messages, including alternate branches.
    const { data, error } = await getSupabaseAdminClient()
      .from('conversations')
      .select('messages!messages_conversation_id_fkey(message_feedback!inner(message_id,feedback))')
      .eq('id', conversationId)
      .eq('clerk_user_id', userId)
      .eq('is_temporary', false)
      .is('deleted_at', null)
      .eq('messages.sender_type', 'assistant')
      .is('messages.deleted_at', null)
      .eq('messages.message_feedback.clerk_user_id', userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });

    const feedback = Object.fromEntries(data.messages.flatMap(message =>
      message.message_feedback.map(row => [row.message_id, row.feedback]),
    ));
    return NextResponse.json({ feedback }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Error fetching conversation feedback:', error);
    return NextResponse.json({ error: 'Failed to fetch conversation feedback' }, { status: 500 });
  }
}
