-- Uploaded file metadata and signed URL caching. Migration 009 handles bucket data.

CREATE TABLE public.file_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL, -- Bytes
  metadata JSONB DEFAULT '{}',
  extracted_data JSONB, -- Model-readable file content
  created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
  deleted_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_file_uploads_user_id ON public.file_uploads(user_id);
CREATE INDEX idx_file_uploads_user_created ON public.file_uploads(user_id, created_at DESC);
CREATE INDEX idx_file_uploads_active ON public.file_uploads(user_id, created_at DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE public.file_uploads ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER update_file_uploads_updated_at
    BEFORE UPDATE ON public.file_uploads
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.signed_url_cache (
  file_id UUID PRIMARY KEY REFERENCES public.file_uploads(id) ON DELETE CASCADE,
  signed_url TEXT NOT NULL,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  cached_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX idx_signed_url_cache_expires_at
  ON public.signed_url_cache(expires_at);

ALTER TABLE public.signed_url_cache ENABLE ROW LEVEL SECURITY;

-- Invalidate a cached URL as soon as its file is soft-deleted.
CREATE FUNCTION public.delete_signed_url_for_file()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.signed_url_cache WHERE file_id = NEW.id;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_signed_url_for_file() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_signed_url_for_file() TO service_role;

CREATE TRIGGER delete_signed_url_cache_on_soft_delete
  AFTER UPDATE OF deleted_at ON public.file_uploads
  FOR EACH ROW
  WHEN (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL)
  EXECUTE FUNCTION public.delete_signed_url_for_file();
