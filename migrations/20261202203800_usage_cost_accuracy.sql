-- Add granular usage metrics and provider-reported cost source tracking
alter table public.usage_logs
  add column if not exists cache_write_tokens int not null default 0,
  add column if not exists ref_image_count int not null default 0,
  add column if not exists audio_tokens int not null default 0,
  add column if not exists cost_source text not null default 'estimated';
