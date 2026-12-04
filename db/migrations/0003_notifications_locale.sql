-- Scheduled notification campaigns and per-user language preference.
create table if not exists notification_jobs (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  template_id int references notification_templates(id) on delete set null,
  channel text not null check (channel in ('sms','email','push','whatsapp')),
  audience text not null,
  title text not null,
  body text not null,
  scheduled_for timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','sent','cancelled','test')),
  recipients int not null default 0,
  delivered int not null default 0,
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists notification_jobs_idx on notification_jobs(school_id, scheduled_for desc);
alter table users add column if not exists locale text not null default 'en';
