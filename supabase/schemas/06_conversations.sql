-- Conversations and their share links. A fork records its source share or source conversation.

CREATE TABLE public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clerk_user_id TEXT NOT NULL,
  title TEXT,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  deleted_at TIMESTAMP WITH TIME ZONE,
  pinned_at TIMESTAMP WITH TIME ZONE,
  archived_at TIMESTAMP WITH TIME ZONE,
  folder_id UUID,
  is_temporary BOOLEAN NOT NULL DEFAULT FALSE,
  forked_from_share_id UUID, -- References shared_conversations below.
  forked_from_conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,

  CONSTRAINT fk_conversations_folder FOREIGN KEY (folder_id)
    REFERENCES public.conversation_folders(id) ON DELETE SET NULL,
  CONSTRAINT title_not_empty CHECK (title IS NULL OR LENGTH(TRIM(title)) >= 1)
);

CREATE TABLE public.shared_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT UNIQUE NOT NULL,
  source_conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  owner_clerk_user_id TEXT NOT NULL,
  title TEXT,
  share_mode TEXT NOT NULL CHECK (share_mode IN ('entire', 'latest_thread', 'visible_thread')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  revoked_at TIMESTAMP WITH TIME ZONE,
  expires_at TIMESTAMP WITH TIME ZONE,
  -- Last successful freeze (create or resync).
  synced_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

-- Both tables reference each other, so this foreign key needs both definitions.
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_forked_from_share_id_fkey
  FOREIGN KEY (forked_from_share_id) REFERENCES public.shared_conversations(id) ON DELETE SET NULL;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_conversations ENABLE ROW LEVEL SECURITY;
ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;

CREATE INDEX idx_conversations_clerk_user_id ON public.conversations(clerk_user_id);
CREATE INDEX idx_conversations_active ON public.conversations(id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_conversations_pinned
  ON public.conversations(clerk_user_id, pinned_at DESC)
  WHERE pinned_at IS NOT NULL;

CREATE INDEX idx_conversations_archived
  ON public.conversations(clerk_user_id, archived_at DESC)
  WHERE archived_at IS NOT NULL;

CREATE INDEX idx_conversations_folder
  ON public.conversations(folder_id, updated_at DESC)
  WHERE folder_id IS NOT NULL;

CREATE INDEX idx_conversations_active_list
  ON public.conversations(clerk_user_id, updated_at DESC)
  WHERE deleted_at IS NULL AND archived_at IS NULL;

CREATE INDEX idx_conversations_temporary_cleanup
  ON public.conversations(clerk_user_id, is_temporary, updated_at)
  WHERE is_temporary = TRUE;

CREATE INDEX idx_conversations_forked_from_share
  ON public.conversations(forked_from_share_id) WHERE forked_from_share_id IS NOT NULL;
CREATE INDEX idx_conversations_forked_from_conversation
  ON public.conversations(forked_from_conversation_id) WHERE forked_from_conversation_id IS NOT NULL;

CREATE UNIQUE INDEX idx_shared_conversations_token ON public.shared_conversations(token);
CREATE INDEX idx_shared_conversations_source ON public.shared_conversations(source_conversation_id, owner_clerk_user_id);
CREATE INDEX idx_shared_conversations_active ON public.shared_conversations(token) WHERE is_active = true;

-- At most one active share per conversation.
CREATE UNIQUE INDEX idx_shared_conversations_one_active
  ON public.shared_conversations (source_conversation_id)
  WHERE is_active = true;

CREATE TRIGGER update_conversations_updated_at
    BEFORE UPDATE ON public.conversations
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_shared_conversations_updated_at
    BEFORE UPDATE ON public.shared_conversations
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- The FK only handles hard deletes. Hold a shared lock on the live, owned
-- destination until the assignment commits so a soft delete cannot race it.
CREATE FUNCTION public.check_conversation_folder()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- UPDATE OF fires even when SET repeats the current values. If neither the
  -- folder nor the owner changed, skip the lookup and its FOR SHARE lock.
  IF TG_OP = 'UPDATE' AND OLD.folder_id = NEW.folder_id
     AND OLD.clerk_user_id = NEW.clerk_user_id THEN
    RETURN NEW;
  END IF;

  PERFORM 1 FROM public.conversation_folders
   WHERE id = NEW.folder_id
     AND clerk_user_id = NEW.clerk_user_id
     AND deleted_at IS NULL
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Folder unavailable' USING ERRCODE = 'P0002';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_conversation_folder() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_conversation_folder() TO service_role;

CREATE TRIGGER guard_conversation_folder
  BEFORE INSERT OR UPDATE OF folder_id, clerk_user_id
  ON public.conversations
  FOR EACH ROW WHEN (NEW.folder_id IS NOT NULL)
  EXECUTE FUNCTION public.check_conversation_folder();

-- Soft-delete sets deleted_at, which doesn't fire the FK cascade — so revoke
-- the share explicitly to take down view/fork/attachment in one place.
CREATE FUNCTION public.revoke_shares_on_conversation_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    UPDATE public.shared_conversations
      SET is_active = false, revoked_at = TIMEZONE('utc'::text, NOW())
      WHERE source_conversation_id = NEW.id AND is_active = true;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.revoke_shares_on_conversation_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_shares_on_conversation_delete() TO service_role;

CREATE TRIGGER revoke_shares_on_conversation_delete
    AFTER UPDATE OF deleted_at ON public.conversations
    FOR EACH ROW
    EXECUTE FUNCTION public.revoke_shares_on_conversation_delete();
