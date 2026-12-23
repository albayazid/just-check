import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getSupabaseAdminClient } from '@/lib/supabase-client.server';
import { getRemainingAllowance } from '@/lib/allowance';
import { v4 as uuidv4, validate } from 'uuid';
import { conversationsRatelimit } from '@/lib/ratelimit';
import { conversationTitle } from '@/lib/chat-history/title';

function folderUnavailable() {
  return NextResponse.json({ error: 'Folder not found', code: 'FOLDER_UNAVAILABLE' }, { status: 404 });
}

export async function POST(req: NextRequest) {
  try {
    const { userId: clerkUserId } = await auth();
    if (!clerkUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { success } = await conversationsRatelimit.limit(clerkUserId);
    if (!success) {
      return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 });
    }

    // Check allowance before creating conversation
    const remainingAllowance = await getRemainingAllowance(clerkUserId);
    if (remainingAllowance <= 0) {
      return NextResponse.json({ error: 'Insufficient allowance' }, { status: 402 });
    }

    // A retry after a lost response must find the original row. Use the unique
    // primary key for arbitration, never an upsert that could modify another chat.
    const requestId = req.headers.get('Idempotency-Key');
    if (requestId !== null && !validate(requestId)) {
      return NextResponse.json({ error: 'Invalid creation key' }, { status: 400 });
    }
    const conversationId = requestId ?? uuidv4();
    const body = await req.json();
    const { title, isTemporary, folderId = null } = body;
    if (folderId !== null && (typeof folderId !== 'string' || !validate(folderId))) {
      return NextResponse.json({ error: 'Invalid folder destination' }, { status: 400 });
    }
    if (folderId && isTemporary === true) {
      return NextResponse.json({ error: 'Temporary chats cannot belong to a folder' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from('conversations')
      .insert({
        id: conversationId,
        clerk_user_id: clerkUserId,
        title: conversationTitle(title),
        is_temporary: isTemporary === true,
        folder_id: folderId,
      })
      .select('id, title')
      .single();

    // Migration 021 validates ownership and locks the live folder during INSERT.
    if (folderId && error?.code === 'P0002') return folderUnavailable();
    if (requestId && error?.code === '23505') {
      const lookup = supabase
        .from('conversations')
        .select('id, title')
        .eq('id', conversationId)
        .eq('clerk_user_id', clerkUserId)
        .eq('is_temporary', isTemporary === true)
        .is('deleted_at', null);
      const { data: existing, error: lookupError } = await (folderId
        ? lookup.eq('folder_id', folderId)
        : lookup.is('folder_id', null)
      ).maybeSingle();
      if (lookupError) throw lookupError;
      if (!existing) return NextResponse.json({ error: 'Creation key unavailable' }, { status: 409 });
      return NextResponse.json(existing);
    }
    if (error) {
      throw new Error(`Failed to create conversation: ${error.message}`);
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error('Error creating conversation:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
