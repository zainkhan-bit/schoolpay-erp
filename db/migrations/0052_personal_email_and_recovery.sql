-- A personal email that its owner has proved, next to the school sign-in ID, and the ways back into an account that build on it.
--
-- * users.email and user_identities stay what people sign in with. Neither says that a mailbox was proved.
-- * user_emails holds the proved address and, next to it, the one still waiting for its link. The old one counts until the new one is proved.
-- * Only the person can read or write their own addresses. School staff get answers from functions, never the address.

create table if not exists user_emails (
  id bigserial primary key,
  user_id int not null references users(id) on delete cascade,
  kind text not null check (kind in ('personal','mailbox')),
  address text not null check (address = lower(btrim(address)) and address ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and length(address) <= 160),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
-- One proved and one waiting address of each kind.
create unique index if not exists user_emails_verified_key on user_emails (user_id, kind) where verified_at is not null;
create unique index if not exists user_emails_pending_key on user_emails (user_id, kind) where verified_at is null;
-- A proved address belongs to one account, so a sign-in name or a reset request never has two owners.
create unique index if not exists user_emails_address_key on user_emails (address, kind) where verified_at is not null;
alter table user_emails enable row level security;

-- What a one-time link was sent to, and who asked for it on someone else's behalf.
alter table auth_tokens add column if not exists email text;
alter table auth_tokens add column if not exists issued_by int references users(id) on delete cascade;
alter table auth_tokens add column if not exists via text check (via in ('guardian','office'));
create index if not exists auth_tokens_issued_by_idx on auth_tokens (issued_by) where issued_by is not null;
alter table auth_tokens drop constraint if exists auth_tokens_kind_check;
alter table auth_tokens add constraint auth_tokens_kind_check check (kind in ('reset','verify','verify_mailbox','otp','mfa','activate','recover'));

-- The school can take the right to help with a password away for one child, also where brothers and sisters share the guardian.
alter table students add column if not exists guardian_recovery boolean not null default true;

-- ── Questions with a small answer ───────────────────────────────────
-- Sign-in names and proved addresses are unique across the platform.
create or replace function email_in_use(p_email text) returns boolean language sql stable security definer as $$
  select exists (select 1 from users where lower(email) = lower(p_email)) or exists (select 1 from user_identities where value = lower(p_email))
    or exists (select 1 from user_emails where address = lower(p_email) and verified_at is not null) $$;
create or replace function email_used_by_other(p_email text, p_user int) returns boolean language sql stable security definer as $$
  select exists (select 1 from users where lower(email) = lower(p_email) and id <> p_user)
    or exists (select 1 from user_identities where value = lower(p_email) and user_id is distinct from p_user)
    or exists (select 1 from user_emails where address = lower(p_email) and verified_at is not null and user_id <> p_user) $$;
create or replace function is_school_sign_in(p_email text) returns boolean language sql stable security definer as $$
  select exists (select 1 from user_identities where value = lower(p_email)) $$;
-- Where security messages and sign-in codes go: the proved address, else the sign-in email when it can be a mailbox.
-- Answers for the person themselves and for sign-in, not for colleagues.
create or replace function contact_email(p_user int) returns text language sql stable security definer as $$
  select coalesce((select e.address from user_emails e where e.user_id = u.id and e.kind = 'personal' and e.verified_at is not null),
    case when lower(u.email) !~ '\.(invalid|local)$' and not exists (select 1 from user_identities i where i.value = lower(u.email)) then lower(u.email) end)
  from users u where u.id = p_user and (app_scope() = 'auth' or p_user = app_user()) $$;
-- Which of these accounts could recover by themselves. For staff lists: yes or no, never the address.
create or replace function has_recovery_email(p_user int) returns boolean language sql stable security definer as $$
  select exists (select 1 from user_emails e join users u on u.id = e.user_id where e.user_id = p_user and e.kind = 'personal' and e.verified_at is not null
    and (app_scope() in ('auth','platform') or u.school_id = app_school())) $$;

-- May this person help that account to a new password, right now? Asked when the link is made and again when it is used.
create or replace function recovery_allowed(p_via text, p_issuer int, p_target int) returns boolean language sql stable security definer as $$
  select exists (
    select 1 from users t join users i on i.id = p_issuer and i.id <> t.id left join schools sc on sc.id = t.school_id
    where t.id = p_target and t.status in ('active','locked') and (t.access_expires_on is null or t.access_expires_on >= current_date)
      and i.status = 'active' and (i.access_expires_on is null or i.access_expires_on >= current_date) and coalesce(sc.status, 'active') <> 'suspended'
      and case p_via
        when 'guardian' then i.role = 'parent' and t.role = 'student' and i.school_id = t.school_id
          and exists (select 1 from user_emails e where e.user_id = i.id and e.kind = 'personal' and e.verified_at is not null)
          and exists (select 1 from students s join guardians g on g.id = s.guardian_id
            where s.user_id = t.id and s.school_id = t.school_id and g.school_id = t.school_id and g.user_id = i.id and s.status = 'active' and s.guardian_recovery)
        when 'office' then (i.role = 'school_admin' and i.school_id = t.school_id) or (i.role = 'super_admin' and t.role = 'school_admin')
        else false end) $$;

-- Two people can't take one address at the same moment, whichever table it goes to.
create or replace function users_email_free() returns trigger language plpgsql security definer as $$
begin
  if tg_op = 'UPDATE' and lower(new.email) = lower(old.email) then return new; end if;
  perform pg_advisory_xact_lock(hashtext('schoolpay.address'), hashtext(lower(new.email)));
  if exists (select 1 from user_emails where address = lower(new.email) and verified_at is not null and user_id is distinct from new.id) then
    raise exception 'This address belongs to another account' using errcode = 'unique_violation';
  end if;
  return new;
end $$;
create or replace function user_emails_free() returns trigger language plpgsql security definer as $$
begin
  if new.verified_at is null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('schoolpay.address'), hashtext(new.address));
  if email_used_by_other(new.address, new.user_id) then
    raise exception 'This address belongs to another account' using errcode = 'unique_violation';
  end if;
  return new;
end $$;
drop trigger if exists users_email_free on users;
create trigger users_email_free before insert or update of email on users for each row execute function users_email_free();
drop trigger if exists user_emails_free on user_emails;
create trigger user_emails_free before insert or update on user_emails for each row execute function user_emails_free();

-- ── Addresses that are proved already ───────────────────────────────
-- users.email_verified_at is no proof: it was also set when an administrator handed over an invitation link in person. What does prove the
-- mailbox is a reset link that was only ever emailed (delivery "sent") and then used, with no invitation in between. Everyone else is asked.
insert into user_emails (user_id, kind, address, verified_at)
select u.id, 'personal', lower(btrim(u.email)), max(p.created_at)
from users u join audit_log p on p.user_id = u.id and p.action = 'auth.password_reset'
where u.status <> 'disabled' and lower(btrim(u.email)) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' and lower(u.email) !~ '\.(invalid|local)$'
  and not exists (select 1 from user_identities i where i.value = lower(btrim(u.email)))
  and exists (select 1 from audit_log r where r.user_id = u.id and r.action = 'auth.reset_requested' and r.details->>'delivery' = 'sent'
    and r.created_at between p.created_at - interval '31 minutes' and p.created_at
    and not exists (select 1 from audit_log o where o.entity = 'user' and o.entity_id = u.id::text and o.action in ('user.invited','user.invite_resent','user.created')
      and o.created_at between r.created_at and p.created_at))
group by u.id, u.email
on conflict do nothing;

-- ── Rights ──────────────────────────────────────────────────────────
do $$
declare f text; app boolean := exists (select 1 from pg_roles where rolname = 'schoolpay_app');
begin
  foreach f in array array['email_in_use(text)','email_used_by_other(text,int)','is_school_sign_in(text)','contact_email(int)','has_recovery_email(int)','recovery_allowed(text,int,int)','users_email_free()','user_emails_free()'] loop
    execute format('alter function %s set search_path from current', f);
    execute format('revoke all on function %s from public', f);
    if app then execute format('grant execute on function %s to schoolpay_app', f); end if;
  end loop;
  if app then
    drop policy if exists app_own on user_emails;
    create policy app_own on user_emails to schoolpay_app using (user_id = (select app_user())) with check (user_id = (select app_user()));
    drop policy if exists app_auth on user_emails;
    create policy app_auth on user_emails to schoolpay_app using ((select app_scope()) = 'auth') with check ((select app_scope()) = 'auth');
    grant select, insert, update, delete on user_emails to schoolpay_app;
    grant usage, select on sequence user_emails_id_seq to schoolpay_app;
  end if;
end $$;
