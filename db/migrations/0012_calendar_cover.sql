-- Academic calendar: multi-day events, audiences and descriptions.
alter table calendar_events add column if not exists ends_at timestamptz;
alter table calendar_events add column if not exists all_day boolean not null default true;
alter table calendar_events add column if not exists audience text not null default 'all';
alter table calendar_events add column if not exists description text not null default '';
alter table calendar_events add column if not exists created_by int references users(id) on delete set null;
alter table calendar_events add column if not exists created_at timestamptz not null default now();
update calendar_events set ends_at = starts_at where ends_at is null;
create index if not exists calendar_events_school_start_idx on calendar_events(school_id, starts_at);

-- Substitute teachers: who arranged the cover, when, and an optional note for the substitute.
alter table cover_assignments add column if not exists assigned_by int references users(id) on delete set null;
alter table cover_assignments add column if not exists note text not null default '';
alter table cover_assignments add column if not exists created_at timestamptz not null default now();
create index if not exists cover_assignments_cover_date_idx on cover_assignments(cover_teacher_id, on_date);
create index if not exists cover_assignments_school_date_idx on cover_assignments(school_id, on_date);

-- Announcements can target teachers only.
alter table notices drop constraint if exists notices_audience_check;
alter table notices add constraint notices_audience_check check (audience in ('all','parents','students','staff','teachers'));
