-- Copy messages into a new conversation and preserve their source IDs.

-- Fork a valid share into the recipient's account.
CREATE FUNCTION public.fork_shared_to_conversation(
  p_share_token TEXT,
  p_forking_user_id TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_share_id UUID;
  v_title TEXT;
  v_new_conversation_id UUID;
BEGIN
  -- 1. Validate the share is active and not expired
  SELECT id, title
    INTO v_share_id, v_title
    FROM public.shared_conversations
    WHERE token = p_share_token
      AND is_active = true
      AND (expires_at IS NULL OR expires_at > NOW());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shared conversation not found or no longer available';
  END IF;

  -- 2. Create a new conversation for the forking user, tagged with its share origin
  INSERT INTO public.conversations (clerk_user_id, title, forked_from_share_id)
    VALUES (
      p_forking_user_id,
      CASE WHEN v_title IS NOT NULL THEN 'Fork: ' || v_title ELSE 'Forked Conversation' END,
      v_share_id
    )
    RETURNING id INTO v_new_conversation_id;

  -- 3. Copy all shared_messages into messages with new UUIDs + provenance
  WITH with_new_ids AS (
    SELECT
      gen_random_uuid() AS new_id,
      id AS original_id,
      previous_message_id,
      sender_type,
      content,
      metadata,
      created_at
    FROM public.shared_messages
    WHERE shared_conversation_id = v_share_id
  )
  INSERT INTO public.messages (
    id, conversation_id, previous_message_id,
    sender_type, content, metadata, created_at, forked_from_shared_message_id
  )
  SELECT
    w.new_id,
    v_new_conversation_id,
    prev.new_id,
    w.sender_type,
    w.content,
    COALESCE(w.metadata, '{}'::jsonb),
    w.created_at,
    w.original_id
  FROM with_new_ids w
  LEFT JOIN with_new_ids prev ON w.previous_message_id = prev.original_id;

  -- 4. Guard against zero-message shares
  IF NOT FOUND THEN
    DELETE FROM public.conversations WHERE id = v_new_conversation_id;
    RAISE EXCEPTION 'No messages to fork';
  END IF;

  RETURN v_new_conversation_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fork_shared_to_conversation(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fork_shared_to_conversation(TEXT, TEXT) TO service_role;

-- Fork a conversation owned by the caller.
CREATE FUNCTION public.fork_conversation(
  p_source_conversation_id UUID,
  p_owner_id TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_title TEXT;
  v_new_conversation_id UUID;
BEGIN
  -- 1. Verify the source conversation is owned and not deleted
  SELECT title
    INTO v_title
    FROM public.conversations
    WHERE id = p_source_conversation_id
      AND clerk_user_id = p_owner_id
      AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found';
  END IF;

  -- 2. Create the forked conversation, tagged with its source
  INSERT INTO public.conversations (clerk_user_id, title, forked_from_conversation_id)
    VALUES (
      p_owner_id,
      CASE WHEN v_title IS NOT NULL THEN 'Fork: ' || v_title ELSE 'Forked Conversation' END,
      p_source_conversation_id
    )
    RETURNING id INTO v_new_conversation_id;

  -- 3. Copy all non-deleted messages with new UUIDs + provenance
  WITH with_new_ids AS (
    SELECT
      gen_random_uuid() AS new_id,
      id AS original_id,
      previous_message_id,
      sender_type,
      content,
      metadata,
      created_at
    FROM public.messages
    WHERE conversation_id = p_source_conversation_id
      AND deleted_at IS NULL
  )
  INSERT INTO public.messages (
    id, conversation_id, previous_message_id,
    sender_type, content, metadata, created_at, forked_from_message_id
  )
  SELECT
    w.new_id,
    v_new_conversation_id,
    prev.new_id,
    w.sender_type,
    w.content,
    COALESCE(w.metadata, '{}'::jsonb),
    w.created_at,
    w.original_id
  FROM with_new_ids w
  LEFT JOIN with_new_ids prev ON w.previous_message_id = prev.original_id;

  -- 4. Guard against empty source
  IF NOT FOUND THEN
    DELETE FROM public.conversations WHERE id = v_new_conversation_id;
    RAISE EXCEPTION 'No messages to fork';
  END IF;

  RETURN v_new_conversation_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fork_conversation(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fork_conversation(UUID, TEXT) TO service_role;
