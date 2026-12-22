import { getSupabaseAdminClient } from '@/lib/supabase-client.server';
import { titleFromUserMessage } from './title';

export async function ensureConversationNotTemporary(
  conversationId: string,
  clerkUserId: string
): Promise<void> {
  const supabase = getSupabaseAdminClient();

  const { data: conversation, error } = await supabase
    .from('conversations')
    .select('id, is_temporary')
    .eq('id', conversationId)
    .eq('clerk_user_id', clerkUserId)
    .is('deleted_at', null)
    .single();

  if (error || !conversation) {
    throw new Error('Conversation not found');
  }

  if (conversation.is_temporary) {
    throw new Error('Conversation not found');
  }
}

export async function saveTemporaryConversation(conversationId: string, clerkUserId: string) {
  const supabase = getSupabaseAdminClient();
  const fields = 'title, pinned_at, archived_at, is_temporary';

  // A created conversation can still be empty (e.g. the first turn was rate
  // limited). Follow the message ownership FK, not the fork-source FK.
  const { data: conversation, error: readError } = await supabase
    .from('conversations')
    .select('id, messages!messages_conversation_id_fkey(content)')
    .eq('id', conversationId)
    .eq('clerk_user_id', clerkUserId)
    .is('deleted_at', null)
    .eq('messages.sender_type', 'user')
    .is('messages.deleted_at', null)
    .order('created_at', { referencedTable: 'messages', ascending: true })
    .order('id', { referencedTable: 'messages', ascending: true })
    .limit(1, { referencedTable: 'messages' })
    .maybeSingle();

  if (readError) throw new Error(`Failed to check conversation messages: ${readError.message}`);
  if (!conversation) return null;
  const firstTurn = conversation.messages[0];
  if (!firstTurn) return 'empty' as const;

  // The creation title can contain a rejected private prompt. Replace it in
  // the same write that makes the conversation visible in history and shares.
  const title = titleFromUserMessage(firstTurn.content);
  const { data, error } = await supabase
    .from('conversations')
    .update({ is_temporary: false, title })
    .eq('id', conversationId)
    .eq('clerk_user_id', clerkUserId)
    .eq('is_temporary', true)
    .is('deleted_at', null)
    .select(fields)
    .maybeSingle();

  if (error) throw new Error(`Failed to save temporary conversation: ${error.message}`);
  if (data) return data;

  // A retry after a lost response should succeed without bumping updated_at again.
  const { data: saved, error: lookupError } = await supabase
    .from('conversations')
    .select(fields)
    .eq('id', conversationId)
    .eq('clerk_user_id', clerkUserId)
    .eq('is_temporary', false)
    .is('deleted_at', null)
    .maybeSingle();

  if (lookupError) throw new Error(`Failed to check saved conversation: ${lookupError.message}`);
  return saved;
}

export async function endTemporaryConversation(conversationId: string, clerkUserId: string): Promise<void> {
  const supabase = getSupabaseAdminClient();

  const { data: conversation, error: findError } = await supabase
    .from('conversations')
    .select('id, is_temporary')
    .eq('id', conversationId)
    .eq('clerk_user_id', clerkUserId)
    .is('deleted_at', null)
    .maybeSingle();

  if (findError) {
    throw new Error(`Failed to load conversation: ${findError.message}`);
  }

  if (!conversation) {
    return;
  }

  if (!conversation.is_temporary) {
    throw new Error('Conversation is not temporary');
  }

  const { error: deleteError } = await supabase
    .from('conversations')
    .delete()
    .eq('id', conversationId)
    .eq('clerk_user_id', clerkUserId)
    .eq('is_temporary', true);

  if (deleteError) {
    throw new Error(`Failed to end temporary conversation: ${deleteError.message}`);
  }
}
