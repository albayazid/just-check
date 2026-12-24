-- Clerk identities and profile completion.

CREATE TABLE public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clerk_user_id TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  full_name TEXT,
  nickname TEXT,
  date_of_birth DATE,
  avatar_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  deleted_at TIMESTAMP WITH TIME ZONE,

  CONSTRAINT full_name_not_empty CHECK (full_name IS NULL OR LENGTH(TRIM(full_name)) >= 2),
  CONSTRAINT nickname_not_empty CHECK (nickname IS NULL OR LENGTH(TRIM(nickname)) >= 2),
  CONSTRAINT email_valid CHECK (email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
  CONSTRAINT avatar_url_valid CHECK (avatar_url IS NULL OR avatar_url ~* '^https?://')
);

CREATE INDEX idx_profiles_clerk_user_id ON public.profiles(clerk_user_id);
CREATE INDEX idx_profiles_completion ON public.profiles(id)
  WHERE full_name IS NOT NULL AND nickname IS NOT NULL AND date_of_birth IS NOT NULL;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Shared timestamp trigger for tables with an updated_at column.
CREATE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = TIMEZONE('utc'::text, NOW());
    RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_updated_at_column() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_updated_at_column() TO service_role;

CREATE TRIGGER update_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

CREATE FUNCTION public.is_profile_complete(profile_record public.profiles)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RETURN (
    profile_record.full_name IS NOT NULL 
    AND LENGTH(TRIM(profile_record.full_name)) >= 2
    AND profile_record.nickname IS NOT NULL 
    AND LENGTH(TRIM(profile_record.nickname)) >= 2
    AND profile_record.date_of_birth IS NOT NULL
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.is_profile_complete(public.profiles) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_profile_complete(public.profiles) TO service_role;

CREATE FUNCTION public.get_profile_completion_status(clerk_id TEXT)
RETURNS JSON
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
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

REVOKE EXECUTE ON FUNCTION public.get_profile_completion_status(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_profile_completion_status(TEXT) TO service_role;
