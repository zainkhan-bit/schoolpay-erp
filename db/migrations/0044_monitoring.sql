-- Monitoring: failed requests, request counts per minute, and one function that summarises the service for the outside monitor.
-- None of it says which school, person or record was involved: only route patterns, error names, counts and times.
create table if not exists app_errors (
  id bigserial primary key,
  at timestamptz not null default now(),
  digest text not null default '',
  request_id text not null default '',
  route text not null,
  kind text not null default '',
  name text not null,
  code text not null default '',
  source text not null default '',
  release text not null default ''
);
create index if not exists app_errors_at_idx on app_errors (at desc);

create table if not exists request_stats (
  minute timestamptz not null,
  area text not null,
  requests int not null default 0,
  failed int not null default 0,
  total_ms bigint not null default 0,
  -- How many answers took at most 100, 250, 500, 1000, 3000 and 10000 ms, and longer.
  buckets int[] not null default '{0,0,0,0,0,0,0}',
  primary key (minute, area)
);
alter table app_errors enable row level security;
alter table request_stats enable row level security;

create or replace function add_request_stats(p_rows jsonb) returns void language sql as $$
  insert into request_stats as t (minute, area, requests, failed, total_ms, buckets)
  select (r->>'minute')::timestamptz, r->>'area', (r->>'requests')::int, (r->>'failed')::int, (r->>'total_ms')::bigint, array(select jsonb_array_elements_text(r->'buckets')::int)
  from jsonb_array_elements(p_rows) r
  on conflict (minute, area) do update set requests = t.requests + excluded.requests, failed = t.failed + excluded.failed, total_ms = t.total_ms + excluded.total_ms,
    buckets = array(select a + b from unnest(t.buckets, excluded.buckets) with ordinality u(a, b, n) order by n) $$;

create or replace function service_signals() returns jsonb language sql stable security definer as $$
  select jsonb_build_object(
    'errors', (select count(*) from app_errors where at > now() - interval '15 minutes'),
    'last_error', (select jsonb_build_object('route', route, 'reference', coalesce(nullif(digest, ''), request_id), 'at', at) from app_errors where at > now() - interval '15 minutes' order by at desc limit 1),
    'requests', (select coalesce(sum(requests), 0) from request_stats where minute > now() - interval '15 minutes'),
    'failed', (select coalesce(sum(failed), 0) from request_stats where minute > now() - interval '15 minutes'),
    'buckets', (select coalesce(jsonb_agg(n order by i), '[]') from (select i, sum(b) as n from request_stats, unnest(buckets) with ordinality x(b, i) where minute > now() - interval '15 minutes' group by i) s),
    -- Messages normally go out within minutes, so half an hour of waiting is a backlog.
    'messages_waiting', (select count(*) from notification_deliveries where status = 'queued' and created_at < now() - interval '30 minutes'),
    'messages_oldest', (select min(created_at) from notification_deliveries where status = 'queued' and created_at < now() - interval '30 minutes'),
    'payments_waiting', (select count(*) from payment_intents where next_check_at < now() - interval '30 minutes' and mode in ('sandbox','live')),
    'payments_oldest', (select min(next_check_at) from payment_intents where next_check_at < now() - interval '30 minutes' and mode in ('sandbox','live')),
    'backup_failed', (select max(requested_at) from tenant_backups b where status = 'failed' and not exists (select 1 from tenant_backups n where n.school_id = b.school_id and n.status = 'verified' and n.id > b.id)),
    'backup_verified', (select max(verified_at) from tenant_backups where status = 'verified'),
    'restore_failed', (select max(started_at) from restore_requests r where status = 'failed' and not exists (select 1 from restore_requests n where n.status = 'completed' and n.id > r.id)),
    'restore_completed', (select max(completed_at) from restore_requests where status = 'completed'),
    'connections', (select count(*) from pg_stat_activity where backend_type = 'client backend'),
    'connections_max', current_setting('max_connections')::int - current_setting('superuser_reserved_connections')::int,
    'slowest_seconds', (select coalesce(max(extract(epoch from now() - query_start)), 0)::int from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and state in ('active','idle in transaction') and pid <> pg_backend_pid())) $$;

do $$ begin
  execute format('alter function service_signals() set search_path = %I, public', current_schema());
  revoke all on function service_signals() from public;
  revoke all on function add_request_stats(jsonb) from public;
  drop policy if exists app_worker on app_errors;
  drop policy if exists app_platform on app_errors;
  drop policy if exists app_worker on request_stats;
  drop policy if exists app_platform on request_stats;
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    create policy app_worker on app_errors to schoolpay_app using ((select app_scope()) = 'worker') with check ((select app_scope()) = 'worker');
    create policy app_platform on app_errors for select to schoolpay_app using ((select app_scope()) = 'platform');
    create policy app_worker on request_stats to schoolpay_app using ((select app_scope()) = 'worker') with check ((select app_scope()) = 'worker');
    create policy app_platform on request_stats for select to schoolpay_app using ((select app_scope()) = 'platform');
    grant execute on function service_signals(), add_request_stats(jsonb) to schoolpay_app;
    grant select, insert, update, delete on app_errors, request_stats to schoolpay_app;
    grant usage, select on sequence app_errors_id_seq to schoolpay_app;
  end if;
end $$;
