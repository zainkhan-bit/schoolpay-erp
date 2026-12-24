-- Where routine alerts go outside the app. In-app notifications stay the default; a proved personal email and a proved school mailbox are
-- switched on separately. One view says which addresses an account wants alerts on, and everything that queues or sends an email uses it.

-- People who already chose keep their choice. For people who never opened the settings, email used to be on without a proved address; it stays
-- on for those whose address is proved by the previous migration, and is off for everyone else.
insert into notification_settings (user_id, email)
select e.user_id, true from user_emails e where e.kind = 'personal' and e.verified_at is not null on conflict (user_id) do nothing;
alter table notification_settings alter column email set default false;
alter table notification_settings add column if not exists mailbox boolean not null default false;

-- A school that has real mailboxes says who runs them and proves its domain with a DNS record. Without this nothing changes for the school.
alter table schools add column if not exists mailbox_provider text check (mailbox_provider in ('google','microsoft','other'));
alter table schools add column if not exists domain_token text not null default replace(gen_random_uuid()::text, '-', '');

alter table notification_deliveries add column if not exists destination text not null default '' check (destination in ('','personal','mailbox'));
-- A person may get one report in two mailboxes, but never twice in one.
drop index if exists notification_deliveries_report_run_user_idx;
create unique index if not exists notification_deliveries_report_run_user_idx on notification_deliveries (report_run_id, user_id, recipient) where report_run_id is not null;
-- A message to one class.
alter table notification_jobs add column if not exists section_id int references sections(id) on delete cascade;
create index if not exists notification_jobs_section_idx on notification_jobs (section_id) where section_id is not null;

-- A mailbox counts only on the school's own proved domain (or a part of it, like students.example.edu.pk).
create or replace function mailbox_allowed(p_school int, p_address text) returns boolean language sql stable security definer as $$
  select exists (select 1 from schools where id = p_school and mailbox_provider is not null and email_domain_verified_at is not null and coalesce(email_domain, '') <> ''
    and (split_part(lower(p_address), '@', 2) = lower(email_domain) or split_part(lower(p_address), '@', 2) like '%.' || replace(replace(lower(email_domain), '\', ''), '_', '\_'))) $$;

-- The one definition. Two switches that lead to the same address count once. Reads addresses of everyone, so the app can't read it directly.
create or replace view alert_addresses as
select u.id as user_id, u.school_id, e.kind as destination, e.address,
  coalesce(ns.email_categories, array['fees','attendance','results','events','announcements','leave','homework','transport','staff','messages','admissions','library']) as topics
from users u join user_emails e on e.user_id = u.id and e.verified_at is not null
join notification_settings ns on ns.user_id = u.id
left join school_settings ss on ss.school_id = u.school_id and ss.key = 'notifications'
where u.status = 'active' and (u.access_expires_on is null or u.access_expires_on >= current_date) and coalesce((ss.value->>'email')::boolean, true)
  and case e.kind when 'personal' then ns.email
    else ns.mailbox and mailbox_allowed(u.school_id, e.address)
      and not (ns.email and exists (select 1 from user_emails p where p.user_id = u.id and p.kind = 'personal' and p.verified_at is not null and p.address = e.address)) end;

-- Which of these people an email about this topic would reach. For counts: never the address.
create or replace function email_reach(p_users int[], p_topic text) returns setof int language sql stable security definer as $$
  select distinct a.user_id from alert_addresses a where a.user_id = any(p_users) and a.school_id = app_school() and (p_topic in ('general','reports') or p_topic = any(a.topics)) $$;

-- Queues an email for each of these people at every address they want it on, and says how many people that were.
create or replace function queue_emails(p_users int[], p_topic text, p_title text, p_link text, p_job int default null, p_run bigint default null, p_notification int default null)
returns int language plpgsql security definer as $$
declare n int;
begin
  with added as (
    insert into notification_deliveries (notification_id, job_id, report_run_id, school_id, user_id, channel, recipient, destination, category, title, link)
    select p_notification, p_job, p_run, a.school_id, a.user_id, 'email', a.address, a.destination, p_topic, p_title, p_link from alert_addresses a
    where a.user_id = any(p_users) and (a.school_id = app_school() or a.user_id = app_user()) and (p_topic in ('general','reports') or p_topic = any(a.topics))
    on conflict do nothing returning user_id)
  select count(distinct user_id) into n from added;
  return n;
end $$;

-- Asked again just before a message leaves: the person or the school may have switched it off, or the address may have changed since.
create or replace function delivery_wanted(p_id bigint) returns boolean language sql stable security definer as $$
  select case when d.user_id is null then true
    when d.channel = 'email' then exists (select 1 from alert_addresses a where a.user_id = d.user_id and a.address = lower(d.recipient) and (d.category in ('general','reports') or d.category = any(a.topics)))
    else exists (select 1 from users u join notification_settings ns on ns.user_id = u.id left join school_settings ss on ss.school_id = u.school_id and ss.key = 'notifications'
      where u.id = d.user_id and u.status = 'active' and ns.whatsapp and coalesce((ss.value->>'whatsapp')::boolean, true)) end
  from notification_deliveries d where d.id = p_id $$;

create or replace function notifications_fan_out() returns trigger language plpgsql security definer as $$
begin
  insert into notification_deliveries (notification_id, school_id, user_id, channel, recipient, destination, category, title, body, link)
  select n.id, a.school_id, a.user_id, 'email', a.address, a.destination, n.category, n.title, '', n.link
  from new_rows n join alert_addresses a on a.user_id = n.user_id and n.category = any(a.topics)
  union all
  select n.id, u.school_id, u.id, 'whatsapp', coalesce(nullif(ns.whatsapp_number, ''), nullif(u.phone, '')), '', n.category, n.title, n.body, n.link
  from new_rows n join users u on u.id = n.user_id and u.status = 'active'
  join notification_settings ns on ns.user_id = u.id and ns.whatsapp
  left join school_settings ss on ss.school_id = u.school_id and ss.key = 'notifications'
  where coalesce((ss.value->>'whatsapp')::boolean, true) and coalesce(nullif(ns.whatsapp_number, ''), nullif(u.phone, '')) is not null
    and n.category = any(coalesce(ns.whatsapp_categories, array['fees','attendance','results','events','announcements','leave','transport']));
  return null;
end $$;

do $$
declare f text; app boolean := exists (select 1 from pg_roles where rolname = 'schoolpay_app');
begin
  foreach f in array array['mailbox_allowed(int,text)','email_reach(int[],text)','queue_emails(int[],text,text,text,int,bigint,int)','delivery_wanted(bigint)','notifications_fan_out()'] loop
    execute format('alter function %s set search_path from current', f);
    execute format('revoke all on function %s from public', f);
    if app then execute format('grant execute on function %s to schoolpay_app', f); end if;
  end loop;
  revoke all on alert_addresses from public;
  if app then revoke all on alert_addresses from schoolpay_app; end if;
end $$;
