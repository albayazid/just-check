-- Per-message feedback is separate from general submissions and their attachments.

CREATE TABLE public.message_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  clerk_user_id TEXT NOT NULL,
  feedback JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

-- Unique constraint: one feedback per user per message
CREATE UNIQUE INDEX idx_message_feedback_unique
  ON public.message_feedback(message_id, clerk_user_id);

CREATE INDEX idx_message_feedback_message_id
  ON public.message_feedback(message_id);
CREATE INDEX idx_message_feedback_clerk_user_id
  ON public.message_feedback(clerk_user_id);

CREATE TRIGGER update_message_feedback_updated_at
  BEFORE UPDATE ON public.message_feedback
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Feedback changes also update the parent conversation timestamp.
CREATE FUNCTION public.update_conversation_on_feedback_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_conversation_id UUID;
BEGIN
  -- Get conversation_id from the messages table
  SELECT conversation_id INTO v_conversation_id
  FROM public.messages
  WHERE id = COALESCE(NEW.message_id, OLD.message_id);

  IF v_conversation_id IS NOT NULL THEN
    UPDATE public.conversations
    SET updated_at = NOW()
    WHERE id = v_conversation_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_conversation_on_feedback_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_conversation_on_feedback_change() TO service_role;

CREATE TRIGGER update_conversation_timestamp_on_feedback
  AFTER INSERT OR UPDATE OR DELETE ON public.message_feedback
  FOR EACH ROW
  EXECUTE FUNCTION public.update_conversation_on_feedback_change();

ALTER TABLE public.message_feedback ENABLE ROW LEVEL SECURITY;

ALTER PUBLICATION supabase_realtime ADD TABLE public.message_feedback;

CREATE TABLE public.feedback_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clerk_user_id TEXT NOT NULL,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX idx_feedback_submissions_clerk_user_id
  ON public.feedback_submissions(clerk_user_id);

CREATE INDEX idx_feedback_submissions_category
  ON public.feedback_submissions(category);

CREATE INDEX idx_feedback_submissions_created_at
  ON public.feedback_submissions(created_at DESC);

CREATE TRIGGER update_feedback_submissions_updated_at
  BEFORE UPDATE ON public.feedback_submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.feedback_submissions ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.feedback_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feedback_id UUID NOT NULL REFERENCES public.feedback_submissions(id) ON DELETE CASCADE,
  clerk_user_id TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX idx_feedback_attachments_feedback_id
  ON public.feedback_attachments(feedback_id);

CREATE INDEX idx_feedback_attachments_clerk_user_id
  ON public.feedback_attachments(clerk_user_id);

CREATE INDEX idx_feedback_attachments_created_at
  ON public.feedback_attachments(created_at DESC);

ALTER TABLE public.feedback_attachments ENABLE ROW LEVEL SECURITY;
