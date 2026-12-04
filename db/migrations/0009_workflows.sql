-- Workflow screens added later in the design: setup, campuses, users, transfers, content,
-- announcements, support, subscriptions, QR staff attendance, geofence, corrections,
-- coordinators, complaints, exam date sheets and online admissions.
alter type user_role add value if not exists 'coordinator';

alter table schools add column if not exists board text not null default '';
alter table schools add column if not exists setup_completed_at timestamptz;

alter table campuses add column if not exists code text not null default '';
alter table campuses add column if not exists phone text not null default '';
alter table campuses add column if not exists head_user_id int references users(id) on delete set null;
alter table campuses add column if not exists status text not null default 'active';
do $$ begin
  alter table campuses add constraint campuses_status_check check (status in ('active','disabled'));
exception when duplicate_object then null; end $$;

alter table users add column if not exists campus_id int references campuses(id) on delete set null;
alter table users add column if not exists access_expires_on date;
alter table users add column if not exists onboarded_at timestamptz;

alter table academic_years add column if not exists terms text not null default 'Three terms';

alter table vehicles add column if not exists tracker_status text not null default 'not_verified';
alter table vehicles add column if not exists tracker_verified_at timestamptz;

-- Student transfers and withdrawals keep the student's history; only status and campus change.
alter table students add column if not exists campus_id int references campuses(id) on delete set null;
create table if not exists student_transfers (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  kind text not null check (kind in ('transfer','withdrawal')),
  from_campus_id int references campuses(id) on delete set null,
  to_campus_id int references campuses(id) on delete set null,
  effective_on date not null,
  reason text not null,
  dues numeric(12,2) not null default 0,
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists course_content (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  section_id int not null references sections(id) on delete cascade,
  subject_id int not null references subjects(id) on delete cascade,
  teacher_id int references employees(id) on delete set null,
  topic text not null,
  kind text not null check (kind in ('notes','video','link','worksheet','slides')),
  body text not null default '',
  url text not null default '',
  status text not null default 'draft' check (status in ('draft','published')),
  created_at timestamptz not null default now()
);

alter table notices add column if not exists status text not null default 'published';
do $$ begin
  alter table notices add constraint notices_status_check check (status in ('draft','scheduled','published'));
exception when duplicate_object then null; end $$;

-- Support tickets: categories, conversation and feedback.
alter table support_tickets add column if not exists category text not null default 'general';
alter table support_tickets add column if not exists rating int check (rating between 1 and 5);
alter table support_tickets add column if not exists feedback text not null default '';
alter table support_tickets add column if not exists updated_at timestamptz not null default now();
alter table support_tickets drop constraint if exists support_tickets_status_check;
alter table support_tickets add constraint support_tickets_status_check check (status in ('open','pending','resolved','closed'));
create table if not exists support_replies (
  id serial primary key,
  ticket_id int not null references support_tickets(id) on delete cascade,
  user_id int references users(id) on delete set null,
  body text not null,
  attachment_name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists restore_requests (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  backup_at timestamptz not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','completed')),
  requested_by int references users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- QR staff attendance.
create table if not exists qr_sessions (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  campus_id int references campuses(id) on delete set null,
  code text not null unique,
  mode text not null default 'check_in' check (mode in ('check_in','check_out','both')),
  scan_out_required boolean not null default true,
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active','expired','invalidated')),
  scans int not null default 0,
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table staff_attendance add column if not exists qr_session_id int references qr_sessions(id) on delete set null;
alter table staff_attendance add column if not exists lat numeric(9,6);
alter table staff_attendance add column if not exists lng numeric(9,6);

create table if not exists attendance_corrections (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  employee_id int not null references employees(id) on delete cascade,
  on_date date not null,
  field text not null check (field in ('status','check_in','check_out')),
  old_value text not null default '',
  new_value text not null default '',
  reason text not null,
  actor_id int references users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Coordinators: scoped grants given by the school administrator.
create table if not exists coordinator_grants (
  user_id int primary key references users(id) on delete cascade,
  school_id int not null references schools(id) on delete cascade,
  campus_id int references campuses(id) on delete set null,
  students boolean not null default true,
  staff boolean not null default false,
  finance boolean not null default false,
  credentials boolean not null default false,
  updated_by int references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists complaints (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  kind text not null check (kind in ('teacher','student','parent')),
  category text not null,
  subject text not null,
  body text not null,
  status text not null default 'open' check (status in ('open','in_review','resolved')),
  resolution text not null default '',
  raised_by int references users(id) on delete set null,
  assigned_to int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists exam_schedule (
  id serial primary key,
  exam_id int not null references exams(id) on delete cascade,
  class_id int not null references classes(id) on delete cascade,
  subject_id int not null references subjects(id) on delete cascade,
  on_date date not null,
  starts_at time not null default '09:00',
  duration_min int not null default 120 check (duration_min between 15 and 360),
  room text not null default '',
  unique (exam_id, class_id, subject_id)
);

create table if not exists application_files (
  id serial primary key,
  application_id int not null references applications(id) on delete cascade,
  name text not null,
  mime text not null,
  size int not null,
  data bytea not null,
  created_at timestamptz not null default now()
);

-- New tables follow the same rule as the rest: RLS on, reached only through the server.
do $$ declare t text; begin
  foreach t in array array['student_transfers','course_content','support_replies','restore_requests','qr_sessions','attendance_corrections','coordinator_grants','complaints','exam_schedule','application_files'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
