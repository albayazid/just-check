-- Scheduled cleanup of expired signed URLs and old temporary conversations.

CREATE EXTENSION IF NOT EXISTS pg_cron;
GRANT USAGE ON SCHEMA cron TO supabase_admin;

SELECT cron.schedule(
  'cleanup-expired-signed-urls',
  '0 0 * * *',  -- Daily at midnight UTC
  $$DELETE FROM public.signed_url_cache WHERE expires_at < NOW()$$
);

SELECT cron.schedule(
  'cleanup_expired_temporary_conversations',
  '0 3 * * *',
  $$
    DELETE FROM public.conversations
    WHERE is_temporary = TRUE
      AND updated_at < (NOW() - INTERVAL '30 days');
  $$
);
