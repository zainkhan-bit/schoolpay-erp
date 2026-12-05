-- Security hardening: temporary lockouts instead of permanent ones, and request rate limits.
alter table users add column if not exists locked_until timestamptz;

create table if not exists rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  hits int not null default 0
);
alter table rate_limits enable row level security;
create index if not exists rate_limits_window_idx on rate_limits(window_start);
