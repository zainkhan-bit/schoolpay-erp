-- Full sign-in security: authenticator-app codes, one-time backup codes and short-lived sign-in challenges.
alter table users add column if not exists totp_secret text;
alter table users add column if not exists totp_pending_secret text;
alter table users add column if not exists totp_enabled_at timestamptz;
alter table users add column if not exists totp_last_step bigint not null default 0;

create table if not exists backup_codes (
  id serial primary key,
  user_id int not null references users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists backup_codes_user_idx on backup_codes(user_id) where used_at is null;
alter table backup_codes enable row level security;

-- 'mfa' rows are the pending sign-in challenge between the password step and the code step.
alter table auth_tokens drop constraint if exists auth_tokens_kind_check;
alter table auth_tokens add constraint auth_tokens_kind_check check (kind in ('reset','verify','otp','mfa'));
create index if not exists auth_tokens_user_kind_idx on auth_tokens(user_id, kind, created_at desc);
