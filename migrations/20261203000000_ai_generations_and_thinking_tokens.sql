-- Add reasoning token & finish reason visibility to usage_logs
ALTER TABLE public.usage_logs
  ADD COLUMN IF NOT EXISTS thoughts_tokens int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS finish_reason text;

-- Durable idempotency + disconnect recovery table for POST /generate
CREATE TABLE public.ai_generations (
  installation_id text not null,
  idempotency_key text not null,
  activation_group_id text not null,
  task text not null,
  book_id text,
  request_hash text not null,
  status text not null check (status in ('running', 'completed', 'failed')),
  result_json jsonb,
  error_code text,
  error_message text,
  error_status int,
  lease_expires_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (installation_id, idempotency_key)
);

CREATE INDEX ai_generations_expires_at_idx ON public.ai_generations (expires_at);
CREATE INDEX ai_generations_book_id_idx ON public.ai_generations (book_id) WHERE book_id IS NOT NULL;

ALTER TABLE public.ai_generations ENABLE ROW LEVEL SECURITY;
