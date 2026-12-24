-- Both the original messages and frozen share snapshots store attachment IDs derived from content.

-- Changing the extractor does not recompute existing stored values.
CREATE FUNCTION public.extract_attachment_ids(content JSONB)
RETURNS UUID[]
LANGUAGE plpgsql
IMMUTABLE
STRICT
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    result UUID[] := '{}';
    element JSONB;
    url_val TEXT;
    raw_id TEXT;
    parsed_uuid UUID;
BEGIN
    IF content IS NULL OR jsonb_typeof(content) <> 'array' THEN
        RETURN result;
    END IF;

    FOR element IN SELECT * FROM jsonb_array_elements(content) LOOP
        IF element->>'type' = 'file' AND element ? 'url' THEN
            url_val := element->>'url';
            IF url_val LIKE 'attachment://%' THEN
                raw_id := substring(url_val FROM 14);
                BEGIN
                    parsed_uuid := raw_id::UUID;
                    result := result || parsed_uuid;
                EXCEPTION
                    WHEN invalid_text_representation THEN
                        RAISE NOTICE 'Invalid attachment UUID in content: %', raw_id;
                END;
            END IF;
        END IF;
    END LOOP;

    RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.extract_attachment_ids(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extract_attachment_ids(JSONB) TO service_role;

-- A snapshot keeps the original message ID even if that message is later deleted.
CREATE TABLE public.shared_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shared_conversation_id UUID NOT NULL REFERENCES public.shared_conversations(id) ON DELETE CASCADE,
  original_message_id UUID NOT NULL,
  previous_message_id UUID,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('user', 'assistant', 'system')),
  content JSONB NOT NULL DEFAULT '[]',
  metadata JSONB DEFAULT '{}',
  attachment_ids UUID[] GENERATED ALWAYS AS (public.extract_attachment_ids(content)) STORED,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),

  CONSTRAINT unique_message_per_share UNIQUE (shared_conversation_id, original_message_id)
);

CREATE INDEX idx_shared_messages_conversation ON public.shared_messages(shared_conversation_id, created_at ASC);
CREATE INDEX idx_shared_messages_previous ON public.shared_messages(previous_message_id);
CREATE INDEX idx_shared_messages_attachments ON public.shared_messages USING GIN (attachment_ids)
  WHERE attachment_ids <> '{}';

ALTER TABLE public.shared_messages ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  previous_message_id UUID REFERENCES public.messages(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('user', 'assistant', 'system')),
  content JSONB NOT NULL DEFAULT '{}',
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  deleted_at TIMESTAMP WITH TIME ZONE,
  attachment_ids UUID[] GENERATED ALWAYS AS (public.extract_attachment_ids(content)) STORED,
  forked_from_shared_message_id UUID REFERENCES public.shared_messages(id) ON DELETE SET NULL,
  forked_from_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,

  CONSTRAINT message_has_conversation CHECK (conversation_id IS NOT NULL)
);

CREATE INDEX idx_messages_conversation_created ON public.messages(conversation_id, created_at DESC);
CREATE INDEX idx_messages_previous_message_id ON public.messages(previous_message_id);
CREATE INDEX idx_messages_not_deleted ON public.messages(conversation_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_messages_previous_message_id_lookup ON public.messages(previous_message_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX idx_messages_attachment_ids
  ON public.messages USING GIN (attachment_ids)
  WHERE attachment_ids <> '{}';

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;

CREATE TRIGGER update_messages_updated_at
    BEFORE UPDATE ON public.messages
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- Message changes also update the parent conversation timestamp.
CREATE FUNCTION public.update_conversation_on_message_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.conversations
    SET updated_at = NOW()
    WHERE id = COALESCE(NEW.conversation_id, OLD.conversation_id);
    RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_conversation_on_message_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_conversation_on_message_change() TO service_role;

CREATE TRIGGER update_conversation_timestamp
    AFTER INSERT OR UPDATE OR DELETE ON public.messages
    FOR EACH ROW
    EXECUTE FUNCTION public.update_conversation_on_message_change();
