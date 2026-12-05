-- Notifications on every channel: each in-app notification is also queued for email and WhatsApp,
-- following the person's own preferences and the school's channel switches. The app sends the queue.

alter table notifications add column if not exists category text not null default '';

-- Per-person choices. No row means the defaults below: email on, WhatsApp off until the person opts in
-- (WhatsApp requires an explicit opt-in before a business may message someone).
create table if not exists notification_settings (
  user_id int primary key references users(id) on delete cascade,
  email boolean not null default true,
  whatsapp boolean not null default false,
  whatsapp_number text not null default '',
  email_categories text[],
  whatsapp_categories text[],
  updated_at timestamptz not null default now()
);

create table if not exists notification_deliveries (
  id bigserial primary key,
  notification_id int references notifications(id) on delete cascade,
  job_id int references notification_jobs(id) on delete cascade,
  school_id int references schools(id) on delete cascade,
  user_id int references users(id) on delete cascade,
  channel text not null check (channel in ('email','whatsapp')),
  recipient text not null,
  category text not null default 'general',
  title text not null,
  body text not null default '',
  link text not null default '',
  status text not null default 'queued' check (status in ('queued','sending','sent','demo','failed','skipped')),
  attempts int not null default 0,
  error text not null default '',
  provider_id text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists notification_deliveries_queue_idx on notification_deliveries(id) where status in ('queued','sending','failed');
create index if not exists notification_deliveries_school_idx on notification_deliveries(school_id, created_at desc);
create index if not exists notification_deliveries_user_idx on notification_deliveries(user_id, created_at desc);
create index if not exists notification_deliveries_notification_idx on notification_deliveries(notification_id);
create index if not exists notification_deliveries_job_idx on notification_deliveries(job_id);
alter table notification_settings enable row level security;
alter table notification_deliveries enable row level security;

-- What a notification is about, worked out from its title and link so every existing sender is covered.
create or replace function notification_category(p_title text, p_link text) returns text
language sql immutable set search_path from current as $$
  select case
    when p_title like 'Notice:%' then 'announcements'
    when p_title ilike 'leave%' or p_link like '%/leave%' then 'leave'
    when p_title = 'Absence alert' or p_link like '%attendance%' then 'attendance'
    when p_link like '%/results%' or p_link like '%report-card%' or p_title ilike 'results%' then 'results'
    when p_link like '/admin/admissions%' then 'admissions'
    when p_link like '/receipts/%' or p_link like '%/fees%' or p_link like '%invoice%' or p_link like '%refund%'
      or p_title ~* '(fee|payment|voucher|invoice|refund)' then 'fees'
    when p_link like '/calendar%' then 'events'
    when p_link like '%homework%' or p_link like '%/resources%' or p_title ilike '%homework%' then 'homework'
    when p_title ilike 'library%' or p_link like '/library%' then 'library'
    when p_link like '%transport%' then 'transport'
    when p_link like '/inbox%' then 'messages'
    when p_link like '/payslips%' or p_link like '%cover%' or p_link like '/teacher/timetable%' or p_link like '/teacher/gradebook%'
      or p_title ~* '(cover|payslip|salary|payroll)' then 'staff'
    else 'general' end
$$;

create or replace function notifications_set_category() returns trigger
language plpgsql set search_path from current as $$
begin
  if new.category = '' then new.category := notification_category(new.title, new.link); end if;
  return new;
end $$;

drop trigger if exists notifications_category on notifications;
create trigger notifications_category before insert on notifications
  for each row execute function notifications_set_category();

-- One statement-level pass per insert, so a bulk insert of thousands of notifications stays one query.
create or replace function notifications_fan_out() returns trigger
language plpgsql set search_path from current as $$
begin
  insert into notification_deliveries (notification_id, school_id, user_id, channel, recipient, category, title, body, link)
  select n.id, u.school_id, u.id, ch.channel, ch.recipient, n.category, n.title, n.body, n.link
  from new_rows n
  join users u on u.id = n.user_id and u.status = 'active'
  left join notification_settings ns on ns.user_id = u.id
  left join school_settings ss on ss.school_id = u.school_id and ss.key = 'notifications'
  cross join lateral (values
    ('email', case when coalesce(ns.email, true) and coalesce((ss.value->>'email')::boolean, true)
      and n.category = any(coalesce(ns.email_categories, array['fees','attendance','results','events','announcements','leave','homework','transport','staff','messages','admissions','library']))
      then nullif(u.email, '') end),
    ('whatsapp', case when coalesce(ns.whatsapp, false) and coalesce((ss.value->>'whatsapp')::boolean, true)
      and n.category = any(coalesce(ns.whatsapp_categories, array['fees','attendance','results','events','announcements','leave','transport']))
      then coalesce(nullif(ns.whatsapp_number, ''), nullif(u.phone, '')) end)
  ) ch(channel, recipient)
  where n.category <> 'general' and ch.recipient is not null;
  return null;
end $$;

drop trigger if exists notifications_fan_out on notifications;
create trigger notifications_fan_out after insert on notifications
  referencing new table as new_rows for each statement execute function notifications_fan_out();

update notifications set category = notification_category(title, link) where category in ('', 'general') and category <> notification_category(title, link);
