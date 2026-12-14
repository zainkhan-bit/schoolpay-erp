create table if not exists application_access_tokens (
  token_hash text primary key,
  application_id integer not null references applications(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);
alter table application_access_tokens enable row level security;
create index if not exists application_access_tokens_application_idx on application_access_tokens(application_id);
