-- Bushi Books Cloud: Initial PostgreSQL Schema (Amplify Gen 3)

create table public.server_configs (
  id          int primary key default 1 check (id = 1),
  version     int not null,
  config_json jsonb not null,
  updated_at  timestamptz not null
);

create table public.activation_groups (
  activation_group_id    text primary key,
  label                  text not null,
  revoked                boolean not null default false,
  redemptions_paused     boolean not null default false,
  daily_book_limit       int not null,
  daily_secondary_limit  int not null,
  developer_mode_enabled boolean not null default false,
  capabilities           jsonb,
  legacy                 boolean not null default false,
  created_at             timestamptz not null,
  updated_at             timestamptz not null
);

create table public.activation_codes (
  code_hash           text primary key,
  code_preview        text not null,
  label               text not null,
  mode                text not null,
  daily_book_limit    int not null,
  activation_group_id text references public.activation_groups(activation_group_id) on delete set null,
  redemptions_paused  boolean not null default false,
  redemption_count    int not null default 0,
  last_redeemed_at    timestamptz,
  rotated_at          timestamptz,
  redeemed_at         timestamptz,
  installation_id     text,
  revoked             boolean not null default false,
  created_at          timestamptz not null
);

create table public.redemption_attempts (
  code_hash     text not null,
  window_key    text not null,
  attempt_count int not null default 1,
  primary key (code_hash, window_key)
);

create table public.installations (
  installation_id        text primary key,
  token_hash             text unique not null,
  label                  text not null,
  display_name           text,
  email                  text,
  mode                   text not null,
  activation_group_id    text,
  daily_book_limit       int not null,
  daily_secondary_limit  int not null,
  revoked                boolean not null default false,
  developer_mode_enabled boolean,
  app_version            text,
  os                     text,
  created_at             timestamptz not null,
  last_active_at         timestamptz
);

create index installations_token_hash_idx on public.installations (token_hash);
create index installations_group_idx on public.installations (activation_group_id);

create table public.daily_quotas (
  owner_id      text not null,
  utc_date      text not null,
  book_ids      text[] not null default '{}',
  secondary_ops int not null default 0,
  updated_at    timestamptz not null,
  primary key (owner_id, utc_date)
);

create table public.usage_logs (
  usage_id            text primary key,
  installation_id     text not null,
  activation_group_id text,
  utc_date            text not null,
  task                text not null,
  book_id             text,
  provider            text,
  model               text not null,
  status              text not null,
  duration_ms         int not null,
  input_tokens        int not null default 0,
  output_tokens       int not null default 0,
  cached_tokens       int not null default 0,
  image_count         int not null default 0,
  audio_seconds       numeric(10, 2) not null default 0,
  char_count          int not null default 0,
  estimated_cost_usd  numeric(12, 6) not null default 0,
  provider_request_id text,
  route_attempts      jsonb,
  error_code          text,
  error_message       text,
  created_at          timestamptz not null
);

create index usage_logs_utc_date_idx on public.usage_logs (utc_date);
create index usage_logs_book_id_idx on public.usage_logs (book_id);
create index usage_logs_installation_idx on public.usage_logs (installation_id);
create index usage_logs_created_at_idx on public.usage_logs (created_at desc);

create table public.telemetry_events (
  installation_id     text not null,
  event_id            text not null,
  activation_group_id text not null,
  type                text not null,
  timestamp           timestamptz not null,
  app_version         text,
  os                  text,
  payload             jsonb,
  received_at         timestamptz not null,
  primary key (installation_id, event_id)
);

create index telemetry_events_received_at_idx on public.telemetry_events (received_at desc);

create table public.feedback_records (
  feedback_id     text primary key,
  installation_id text not null,
  type            text not null,
  message         text not null,
  screen          text not null,
  book_id         text,
  book_title      text,
  language        text not null,
  app_version     text,
  os              text,
  theme           text,
  color_mode      text,
  screenshot      text,
  rating          text,
  tags            text[],
  page_index      int,
  created_at      timestamptz not null
);

create index feedback_records_created_at_idx on public.feedback_records (created_at desc);

create table public.teacher_skill_logs (
  log_id             text primary key,
  installation_id    text not null,
  installation_label text not null,
  mode               text not null,
  action             text not null,
  skill_id           text,
  raw_text           text not null,
  compiled           jsonb,
  created_at         timestamptz not null
);

create index teacher_skill_logs_created_at_idx on public.teacher_skill_logs (created_at desc);

-- Enable Row Level Security on all tables; all access is server-side via amplify_admin.
alter table public.server_configs enable row level security;
alter table public.activation_groups enable row level security;
alter table public.activation_codes enable row level security;
alter table public.redemption_attempts enable row level security;
alter table public.installations enable row level security;
alter table public.daily_quotas enable row level security;
alter table public.usage_logs enable row level security;
alter table public.telemetry_events enable row level security;
alter table public.feedback_records enable row level security;
alter table public.teacher_skill_logs enable row level security;
