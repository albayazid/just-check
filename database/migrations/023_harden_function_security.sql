-- 021 and 022 already secure the folder functions. Apply the same policy to
-- the remaining application functions without changing schema-wide defaults.
BEGIN;
SET LOCAL search_path = '';

-- These two functions previously relied on public being in the caller's path.
CREATE OR REPLACE FUNCTION public.get_profile_completion_status(clerk_id text)
RETURNS json
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  profile_record public.profiles;
  is_complete boolean;
BEGIN
  SELECT * INTO profile_record
    FROM public.profiles
   WHERE clerk_user_id = clerk_id;

  IF profile_record IS NULL THEN
    RETURN json_build_object(
      'exists', false,
      'complete', false,
      'error', 'Profile not found'
    );
  END IF;

  is_complete := public.is_profile_complete(profile_record);

  RETURN json_build_object(
    'exists', true,
    'complete', is_complete,
    'profile', json_build_object(
      'full_name', profile_record.full_name,
      'nickname', profile_record.nickname,
      'date_of_birth', profile_record.date_of_birth,
      'avatar_url', profile_record.avatar_url
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.deduct_allowance(
  p_clerk_user_id text,
  p_cost numeric(16,10)
)
RETURNS numeric(16,10)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_new_allowance numeric(16,10);
BEGIN
  UPDATE public.periodic_allowance
     SET remaining_allowance = greatest(remaining_allowance - p_cost, 0)
   WHERE clerk_user_id = p_clerk_user_id
   RETURNING remaining_allowance INTO v_new_allowance;

  RETURN v_new_allowance;
END;
$$;

-- Resolve exact signatures up front so a missing dependency aborts the
-- migration and unrelated functions or overloads keep their own permissions.
DO $$
DECLARE
  app_functions constant regprocedure[] := ARRAY[
    'public.update_updated_at_column()',
    'public.is_profile_complete(public.profiles)',
    'public.get_profile_completion_status(text)',
    'public.update_conversation_on_message_change()',
    'public.update_conversation_on_feedback_change()',
    'public.update_user_settings_updated_at()',
    'public.get_user_subscription(text)',
    'public.deduct_allowance(text,numeric)',
    'public.delete_signed_url_for_file()',
    'public.update_user_memory_updated_at()',
    'public.extract_attachment_ids(jsonb)',
    'public.resolve_file_for_conversation(uuid,text,uuid)',
    'public.validate_file_access_for_conversation(uuid[],text,uuid)',
    'public.resolve_file_for_shared_conversation(uuid,text)',
    'public.revoke_shares_on_conversation_delete()',
    'public.strip_private_share_parts(jsonb)',
    'public.copy_messages_to_share(uuid,uuid,text,uuid)',
    'public.fork_shared_to_conversation(text,text)',
    'public.fork_conversation(uuid,text)'
  ]::regprocedure[];
  target regprocedure;
BEGIN
  FOREACH target IN ARRAY app_functions LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = %L', target, '');
    -- Supabase can grant the client roles EXECUTE independently of PUBLIC.
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', target);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', target);
  END LOOP;
END;
$$;

COMMIT;
