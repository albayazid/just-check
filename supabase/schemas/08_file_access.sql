-- Access to files through owned conversations and through active share links.

-- Resolve an attachment referenced by a live message in this conversation.
CREATE FUNCTION public.resolve_file_for_conversation(
    p_file_id UUID,
    p_clerk_user_id TEXT,
    p_conversation_id UUID
)
RETURNS SETOF public.file_uploads
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    SELECT f.*
    FROM public.file_uploads f
    WHERE f.id = p_file_id
      AND f.deleted_at IS NULL
      AND EXISTS (
          SELECT 1
          FROM public.messages m
          JOIN public.conversations c ON m.conversation_id = c.id
          WHERE c.id = p_conversation_id
            AND c.clerk_user_id = p_clerk_user_id
            AND c.deleted_at IS NULL
            AND m.deleted_at IS NULL
            AND p_file_id = ANY(m.attachment_ids)
      );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.resolve_file_for_conversation(UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_file_for_conversation(UUID, TEXT, UUID) TO service_role;

-- Returns true if every file is accessible (user owns it OR already in conversation).
-- Uses set-containment (NOT EXISTS) instead of count comparison to correctly handle
-- duplicate file IDs in the input array (e.g. same attachment referenced in multiple parts).
CREATE FUNCTION public.validate_file_access_for_conversation(
    p_file_ids UUID[],
    p_clerk_user_id TEXT,
    p_conversation_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF coalesce(array_length(p_file_ids, 1), 0) = 0 THEN
        RETURN true;
    END IF;

    RETURN NOT EXISTS (
        SELECT 1
        FROM (
            SELECT DISTINCT file_id AS id
            FROM unnest(p_file_ids) AS requested_ids(file_id)
        ) AS requested
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.file_uploads f
            WHERE f.id = requested.id
              AND f.deleted_at IS NULL
              AND (
                  f.user_id = p_clerk_user_id
                  OR EXISTS (
                      SELECT 1
                      FROM public.messages m
                      JOIN public.conversations c ON m.conversation_id = c.id
                      WHERE c.id = p_conversation_id
                        AND c.clerk_user_id = p_clerk_user_id
                        AND c.deleted_at IS NULL
                        AND m.deleted_at IS NULL
                        AND f.id = ANY(m.attachment_ids)
                  )
              )
        )
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validate_file_access_for_conversation(UUID[], TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_file_access_for_conversation(UUID[], TEXT, UUID) TO service_role;

-- A share grants access only to files included in its snapshot.
CREATE FUNCTION public.resolve_file_for_shared_conversation(
  p_file_id UUID,
  p_share_token TEXT
)
RETURNS SETOF public.file_uploads
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  SELECT f.*
  FROM public.file_uploads f
  WHERE f.id = p_file_id
    AND f.deleted_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.shared_messages sm
      JOIN public.shared_conversations sc ON sm.shared_conversation_id = sc.id
      WHERE sc.token = p_share_token
        AND sc.is_active = true
        AND (sc.expires_at IS NULL OR sc.expires_at > NOW())
        AND p_file_id = ANY(sm.attachment_ids)
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.resolve_file_for_shared_conversation(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_file_for_shared_conversation(UUID, TEXT) TO service_role;
