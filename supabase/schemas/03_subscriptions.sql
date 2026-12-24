-- Subscription history, daily allowances and Dodo Payments records.

CREATE TABLE public.user_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clerk_user_id TEXT NOT NULL REFERENCES public.profiles(clerk_user_id) ON DELETE CASCADE,
    dodo_subscription_id TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'inactive',
    plan_id TEXT NOT NULL DEFAULT 'free',
    billing_period TEXT,
    current_period_start TIMESTAMP WITH TIME ZONE,
    current_period_end TIMESTAMP WITH TIME ZONE,
    trial_start TIMESTAMP WITH TIME ZONE,
    trial_end TIMESTAMP WITH TIME ZONE,
    canceled_at TIMESTAMP WITH TIME ZONE,
    amount INTEGER,
    currency TEXT DEFAULT 'USD',
    dodo_customer_id TEXT,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX idx_user_subscriptions_clerk_user_id
    ON public.user_subscriptions(clerk_user_id);
CREATE INDEX idx_user_subscriptions_dodo_subscription_id
    ON public.user_subscriptions(dodo_subscription_id);
CREATE INDEX idx_user_subscriptions_status
    ON public.user_subscriptions(status);
CREATE INDEX idx_user_subscriptions_plan_id
    ON public.user_subscriptions(plan_id);
CREATE INDEX idx_user_subscriptions_current_period_end
    ON public.user_subscriptions(current_period_end);
CREATE INDEX idx_active_subscriptions
    ON public.user_subscriptions(clerk_user_id, status);

CREATE TRIGGER update_user_subscriptions_updated_at
    BEFORE UPDATE ON public.user_subscriptions
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;

ALTER PUBLICATION supabase_realtime ADD TABLE public.user_subscriptions;

-- Prefer an active subscription, then the most recent period.
CREATE FUNCTION public.get_user_subscription(p_clerk_user_id TEXT)
RETURNS SETOF public.user_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  SELECT *
  FROM public.user_subscriptions
  WHERE clerk_user_id = p_clerk_user_id
    AND status IN ('active', 'on_hold')
  ORDER BY 
    CASE 
      WHEN status = 'active' THEN 1
      WHEN status = 'on_hold' THEN 2
    END,
    current_period_start DESC
  LIMIT 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_user_subscription(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_subscription(TEXT) TO service_role;

-- One allowance per user for the current UTC day.
CREATE TABLE public.periodic_allowance (
    clerk_user_id TEXT PRIMARY KEY REFERENCES public.profiles(clerk_user_id) ON DELETE CASCADE,
    alloted_allowance NUMERIC(16,10) NOT NULL DEFAULT 0,
    remaining_allowance NUMERIC(16,10) NOT NULL DEFAULT 0,
    period_start TIMESTAMP WITH TIME ZONE NOT NULL,
    period_end TIMESTAMP WITH TIME ZONE NOT NULL,
    last_reset_at TIMESTAMP WITH TIME ZONE,
    rolledover_amount NUMERIC(16,10) DEFAULT 0,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX idx_periodic_allowance_period_end
    ON public.periodic_allowance(period_end);
CREATE INDEX idx_active_allowances
    ON public.periodic_allowance(clerk_user_id, period_end);

CREATE TRIGGER update_periodic_allowance_updated_at
    BEFORE UPDATE ON public.periodic_allowance
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.periodic_allowance ENABLE ROW LEVEL SECURITY;

-- Deduct atomically, clamping at zero. A missing allowance row returns NULL.
-- The application refreshes expired daily UTC windows before calling this function.
CREATE FUNCTION public.deduct_allowance(
  p_clerk_user_id TEXT,
  p_cost NUMERIC(16,10)
)
RETURNS NUMERIC(16,10)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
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

REVOKE EXECUTE ON FUNCTION public.deduct_allowance(TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deduct_allowance(TEXT, NUMERIC) TO service_role;

CREATE TABLE public.webhook_event_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider TEXT NOT NULL,
    event_type TEXT NOT NULL,
    provider_event_id TEXT,
    payload JSONB NOT NULL DEFAULT '{}',
    processed BOOLEAN DEFAULT FALSE,
    processing_details JSONB DEFAULT '{}',
    http_status INTEGER,
    received_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
    processed_at TIMESTAMP WITH TIME ZONE,
    -- Unique constraint for idempotency - prevents race condition in webhook processing
    CONSTRAINT unique_provider_event_id UNIQUE (provider, provider_event_id)
);

CREATE INDEX idx_webhook_event_provider_event_id
    ON public.webhook_event_log(provider_event_id);
CREATE INDEX idx_webhook_event_provider
    ON public.webhook_event_log(provider);
CREATE INDEX idx_webhook_event_event_type
    ON public.webhook_event_log(event_type);
CREATE INDEX idx_webhook_event_processed
    ON public.webhook_event_log(processed);
CREATE INDEX idx_webhook_event_received_at
    ON public.webhook_event_log(received_at);

ALTER TABLE public.webhook_event_log ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.dodo_customer_mapping (
    clerk_user_id TEXT PRIMARY KEY REFERENCES public.profiles(clerk_user_id) ON DELETE CASCADE,
    dodo_customer_id TEXT UNIQUE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX idx_dodo_customer_mapping_dodo_customer_id
    ON public.dodo_customer_mapping(dodo_customer_id);

CREATE TRIGGER update_dodo_customer_mapping_updated_at
    BEFORE UPDATE ON public.dodo_customer_mapping
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.dodo_customer_mapping ENABLE ROW LEVEL SECURITY;
