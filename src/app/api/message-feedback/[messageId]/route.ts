import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getSupabaseAdminClient } from '@/lib/supabase-client.server';
import { messageFeedbackChangeRatelimit, messageFeedbackGetRatelimit } from '@/lib/ratelimit';
import { z } from 'zod';
import { messageFeedbackSchema } from '@/lib/conversation-history/message-feedback';

const paramsSchema = z.object({
  messageId: z.string().uuid(),
});

// The admin client bypasses RLS. Verify the owning chat's persisted privacy
// state even for requests from older clients that allowed private reactions.
async function canRateMessage(messageId: string, userId: string) {
  const { data, error } = await getSupabaseAdminClient()
    .from('messages')
    .select('id,conversations!messages_conversation_id_fkey!inner(id)')
    .eq('id', messageId)
    .eq('sender_type', 'assistant')
    .is('deleted_at', null)
    .eq('conversations.clerk_user_id', userId)
    .eq('conversations.is_temporary', false)
    .is('conversations.deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

/**
 * GET /api/message-feedback/[messageId]
 * Fetches the current user's feedback for a specific message
 * Returns null if no feedback exists
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ messageId: string }> }
) {
  try {
    const { userId: clerkUserId } = await auth();
    if (!clerkUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { success } = await messageFeedbackGetRatelimit.limit(clerkUserId);
    if (!success) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Too many requests.' },
        { status: 429 }
      );
    }

    const { messageId } = paramsSchema.parse(await params);

    if (!await canRateMessage(messageId, clerkUserId)) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }
    const supabase = getSupabaseAdminClient();

    // Fetch feedback for the current user and message
    const { data, error } = await supabase
      .from('message_feedback')
      .select('*')
      .eq('message_id', messageId)
      .eq('clerk_user_id', clerkUserId)
      .single();

    if (error) {
      // Return null if no feedback found (PGRST116 is "not found" error from PostgREST)
      if (error.code === 'PGRST116') {
        return NextResponse.json(null);
      }
      throw new Error(`Failed to fetch feedback: ${error.message}`);
    }

    return NextResponse.json(data);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid message ID format', details: error.issues.map(i => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 }
      );
    }
    console.error('Error fetching message feedback:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/message-feedback/[messageId]
 * Creates or updates feedback for a specific message
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ messageId: string }> }
) {
  try {
    const { userId: clerkUserId } = await auth();
    if (!clerkUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { success } = await messageFeedbackChangeRatelimit.limit(clerkUserId);
    if (!success) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Too many requests.' },
        { status: 429 }
      );
    }

    const { messageId } = paramsSchema.parse(await params);

    const parsed = messageFeedbackSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request body', details: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 }
      );
    }

    if (!await canRateMessage(messageId, clerkUserId)) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }

    const { data: result, error } = await getSupabaseAdminClient()
      .from('message_feedback')
      .upsert({
        message_id: messageId,
        clerk_user_id: clerkUserId,
        feedback: parsed.data,
      }, { onConflict: 'message_id,clerk_user_id' })
      .select('*')
      .single();
    if (error) throw error;
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid message ID format', details: error.issues.map(i => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 }
      );
    }
    console.error('Error saving message feedback:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/message-feedback/[messageId]
 * Removes the current user's feedback for a specific message (undo action)
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ messageId: string }> }
) {
  try {
    const { userId: clerkUserId } = await auth();
    if (!clerkUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { success } = await messageFeedbackChangeRatelimit.limit(clerkUserId);
    if (!success) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Too many requests.' },
        { status: 429 }
      );
    }

    const { messageId } = paramsSchema.parse(await params);

    if (!await canRateMessage(messageId, clerkUserId)) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }
    const supabase = getSupabaseAdminClient();

    // Delete feedback for the current user and message
    const { error } = await supabase
      .from('message_feedback')
      .delete()
      .eq('message_id', messageId)
      .eq('clerk_user_id', clerkUserId);

    if (error) {
      throw new Error(`Failed to delete feedback: ${error.message}`);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid message ID format', details: error.issues.map(i => `${i.path.join('.')}: ${i.message}`) },
        { status: 400 }
      );
    }
    console.error('Error deleting message feedback:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
