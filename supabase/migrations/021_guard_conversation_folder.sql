-- Apply before deploying the single-write conversation create and move routes.
-- The FK only handles hard deletes. Hold a shared lock on the live, owned
-- destination until the assignment commits so a soft delete cannot race it.
CREATE OR REPLACE FUNCTION public.check_conversation_folder()
RETURNS trigger
LANGUAGE plpgsql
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

DROP TRIGGER IF EXISTS guard_conversation_folder ON public.conversations;
CREATE TRIGGER guard_conversation_folder
  BEFORE INSERT OR UPDATE OF folder_id, clerk_user_id
  ON public.conversations
  FOR EACH ROW WHEN (NEW.folder_id IS NOT NULL)
  EXECUTE FUNCTION public.check_conversation_folder();
