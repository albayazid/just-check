-- Message token costs and external tool usage.

CREATE TABLE public.message_token_usage_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
    token_usage JSONB NOT NULL DEFAULT '{}',
    model_info JSONB NOT NULL DEFAULT '{}',
    estimated_cost_detail JSONB NOT NULL DEFAULT '{}',
    estimated_total_cost NUMERIC(16,10) NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX idx_message_token_usage_log_message_id
    ON public.message_token_usage_log(message_id);
CREATE INDEX idx_message_token_usage_log_created_at
    ON public.message_token_usage_log(created_at);

ALTER TABLE public.message_token_usage_log ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.tool_usage_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clerk_user_id TEXT NOT NULL,
    message_id TEXT,
    tool_name TEXT NOT NULL,
    args JSONB NOT NULL DEFAULT '{}',
    result JSONB,
    estimated_cost_cents NUMERIC(16,10) NOT NULL,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX idx_tool_usage_log_clerk_user_id
    ON public.tool_usage_log(clerk_user_id);
CREATE INDEX idx_tool_usage_log_tool_name
    ON public.tool_usage_log(tool_name);
CREATE INDEX idx_tool_usage_log_message_id
    ON public.tool_usage_log(message_id);
CREATE INDEX idx_tool_usage_log_created_at
    ON public.tool_usage_log(created_at);
CREATE INDEX idx_tool_usage_log_cost
    ON public.tool_usage_log(estimated_cost_cents);

ALTER TABLE public.tool_usage_log ENABLE ROW LEVEL SECURITY;
