-- User-owned folders, creation limits and deletion of their conversations.

CREATE TABLE public.conversation_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clerk_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  deleted_at TIMESTAMP WITH TIME ZONE,

  CONSTRAINT folder_name_not_empty CHECK (LENGTH(TRIM(name)) >= 1),
  CONSTRAINT folder_name_max_length CHECK (LENGTH(name) <= 100),
  CONSTRAINT unique_folder_name_per_user UNIQUE (clerk_user_id, name)
);

CREATE INDEX idx_folders_user
  ON public.conversation_folders(clerk_user_id, created_at)
  WHERE deleted_at IS NULL;

ALTER TABLE public.conversation_folders ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER update_conversation_folders_updated_at
    BEFORE UPDATE ON public.conversation_folders
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- The server supplies the authenticated Clerk ID and subscription limit.
CREATE FUNCTION public.create_folder_with_limit(
  p_clerk_user_id text,
  p_name text,
  p_color text DEFAULT NULL,
  p_max_folders int DEFAULT 1
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_count bigint;
  v_folder_id uuid;
BEGIN
  -- This works even for the first folder, when there is no row to lock.
  -- Under READ COMMITTED the separate count sees the previous caller's commit.
  PERFORM pg_advisory_xact_lock(hashtextextended('lumy:folder-limit:' || p_clerk_user_id, 0));

  SELECT count(*) INTO v_count
    FROM public.conversation_folders
   WHERE clerk_user_id = p_clerk_user_id AND deleted_at IS NULL;

  IF p_max_folders IS NULL OR v_count >= p_max_folders THEN
    RAISE EXCEPTION 'Folder limit reached (max %). Upgrade your plan for more folders.', p_max_folders;
  END IF;

  INSERT INTO public.conversation_folders (clerk_user_id, name, color)
    VALUES (p_clerk_user_id, p_name, p_color)
    RETURNING id INTO v_folder_id;
  RETURN v_folder_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_folder_with_limit(text, text, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_folder_with_limit(text, text, text, int) TO service_role;

CREATE FUNCTION public.delete_folder_with_conversations(
  p_folder_id uuid,
  p_clerk_user_id text
)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_deleted_at timestamptz := now();
  v_history_ids uuid[];
BEGIN
  -- Conflicts with the assignment lock in 021. Keep the second UPDATE in a
  -- separate statement so it sees any assignment we just waited for.
  UPDATE public.conversation_folders
     SET deleted_at = v_deleted_at
   WHERE id = p_folder_id AND clerk_user_id = p_clerk_user_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN '{}'::uuid[];
  END IF;

  -- Only return saved chat IDs for history cache eviction.
  WITH deleted AS (
    UPDATE public.conversations
       SET deleted_at = v_deleted_at
     WHERE folder_id = p_folder_id AND clerk_user_id = p_clerk_user_id AND deleted_at IS NULL
     RETURNING id, is_temporary
  )
  SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_history_ids
    FROM deleted WHERE NOT is_temporary;
  RETURN v_history_ids;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_folder_with_conversations(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_folder_with_conversations(uuid, text) TO service_role;
