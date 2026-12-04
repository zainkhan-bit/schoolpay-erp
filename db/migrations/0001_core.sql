-- School Pay ERP · core schema
-- Multi-tenant: every school-owned row carries school_id.
-- The app connects server-side with a privileged role; RLS is enabled with no
-- public policies so the Supabase anon/publishable key cannot read these tables.

create extension if not exists pgcrypto;

do $$ begin
  create type user_role as enum (
    'super_admin','school_admin','teacher','accountant','hr_officer',
    'librarian','transport_manager','parent','student');
exception when duplicate_object then null; end $$;

-- ───────────── Platform ─────────────
create table if not exists subscription_plans (
  id serial primary key,
  name text not null unique,
  price_monthly numeric(12,2) not null default 0,
  max_students int not null,
  max_campuses int not null default 1,
  features text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists schools (
  id serial primary key,
  name text not null,
  slug text not null unique,
  city text not null default '',
  address text not null default '',
  phone text not null default '',
  email text not null default '',
  status text not null default 'active' check (status in ('active','trial','suspended')),
  plan_id int references subscription_plans(id),
  primary_color text not null default '#0d5f59',
  locale text not null default 'en',
  currency text not null default 'PKR',
  timezone text not null default 'Asia/Karachi',
  sync_status text not null default 'healthy' check (sync_status in ('healthy','degraded','failing')),
  created_at timestamptz not null default now()
);

create table if not exists subscriptions (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  plan_id int not null references subscription_plans(id),
  status text not null default 'active' check (status in ('active','trial','past_due','cancelled','expired')),
  started_on date not null default current_date,
  renews_on date not null,
  amount numeric(12,2) not null,
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly','yearly'))
);

create table if not exists platform_invoices (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  invoice_no text not null unique,
  period text not null,
  amount numeric(12,2) not null,
  status text not null default 'open' check (status in ('open','paid','overdue','void')),
  issued_on date not null default current_date,
  due_on date not null,
  paid_on date
);

create table if not exists signup_requests (
  id serial primary key,
  school_name text not null,
  contact_name text not null,
  email text not null,
  phone text not null default '',
  city text not null default '',
  students_estimate int not null default 0,
  plan_id int references subscription_plans(id),
  status text not null default 'new' check (status in ('new','ready','needs_info','approved','rejected')),
  notes text not null default '',
  documents_ok boolean not null default false,
  domain_ok boolean not null default false,
  payment_ok boolean not null default false,
  decided_by int,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

-- ───────────── Tenancy ─────────────
create table if not exists campuses (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  name text not null,
  address text not null default '',
  is_main boolean not null default false
);

create table if not exists academic_years (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  name text not null,
  starts_on date not null,
  ends_on date not null,
  current_term text not null default 'Term 1',
  is_current boolean not null default false
);

create table if not exists users (
  id serial primary key,
  school_id int references schools(id) on delete cascade,
  name text not null,
  email text not null unique,
  phone text not null default '',
  password_hash text not null,
  role user_role not null,
  status text not null default 'active' check (status in ('active','invited','locked','disabled')),
  mfa_enabled boolean not null default false,
  failed_logins int not null default 0,
  locale text not null default 'en',
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists users_school_idx on users(school_id, role);

create table if not exists sessions (
  id text primary key,
  user_id int not null references users(id) on delete cascade,
  user_agent text not null default '',
  ip text not null default '',
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists auth_tokens (
  id serial primary key,
  user_id int not null references users(id) on delete cascade,
  kind text not null check (kind in ('reset','verify','otp')),
  token text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  attempts int not null default 0,
  created_at timestamptz not null default now()
);

-- ───────────── Academics ─────────────
create table if not exists employees (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  user_id int references users(id) on delete set null,
  employee_no text not null,
  name text not null,
  designation text not null,
  department text not null,
  phone text not null default '',
  email text not null default '',
  cnic text not null default '',
  joined_on date not null,
  basic_salary numeric(12,2) not null default 0,
  allowances numeric(12,2) not null default 0,
  status text not null default 'active' check (status in ('active','on_leave','resigned')),
  unique (school_id, employee_no)
);

create table if not exists classes (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  name text not null,
  grade_level int not null,
  unique (school_id, name)
);

create table if not exists sections (
  id serial primary key,
  class_id int not null references classes(id) on delete cascade,
  name text not null,
  room text not null default '',
  capacity int not null default 35,
  class_teacher_id int references employees(id) on delete set null,
  unique (class_id, name)
);

create table if not exists subjects (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  name text not null,
  code text not null,
  difficulty text not null default 'medium' check (difficulty in ('light','medium','heavy')),
  unique (school_id, code)
);

create table if not exists section_subjects (
  id serial primary key,
  section_id int not null references sections(id) on delete cascade,
  subject_id int not null references subjects(id) on delete cascade,
  teacher_id int references employees(id) on delete set null,
  periods_per_week int not null default 5,
  unique (section_id, subject_id)
);

create table if not exists guardians (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  user_id int references users(id) on delete set null,
  name text not null,
  relationship text not null default 'Father',
  phone text not null default '',
  email text not null default '',
  cnic text not null default '',
  address text not null default '',
  occupation text not null default ''
);

create table if not exists students (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  user_id int references users(id) on delete set null,
  admission_no text not null,
  roll_no int,
  full_name text not null,
  gender text not null default 'female' check (gender in ('female','male')),
  date_of_birth date,
  section_id int references sections(id) on delete set null,
  guardian_id int references guardians(id) on delete set null,
  status text not null default 'active' check (status in ('active','inactive','transferred','graduated')),
  blood_group text not null default '',
  address text not null default '',
  joined_on date not null default current_date,
  biometric_id text,
  created_at timestamptz not null default now(),
  unique (school_id, admission_no)
);
create index if not exists students_section_idx on students(section_id);
create index if not exists students_guardian_idx on students(guardian_id);

create table if not exists timetable_slots (
  id serial primary key,
  section_id int not null references sections(id) on delete cascade,
  day_of_week int not null check (day_of_week between 1 and 6),
  period int not null,
  starts_at time not null,
  ends_at time not null,
  subject_id int references subjects(id) on delete set null,
  teacher_id int references employees(id) on delete set null,
  room text not null default '',
  unique (section_id, day_of_week, period)
);

create table if not exists cover_assignments (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  slot_id int not null references timetable_slots(id) on delete cascade,
  on_date date not null,
  absent_teacher_id int references employees(id),
  cover_teacher_id int references employees(id),
  unique (slot_id, on_date)
);

create table if not exists calendar_events (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  title text not null,
  owner text not null default '',
  starts_at timestamptz not null,
  kind text not null default 'event'
);

-- ───────────── Admissions ─────────────
create table if not exists applications (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  ref_no text not null unique,
  student_name text not null,
  gender text not null default 'female',
  date_of_birth date,
  applying_class_id int references classes(id),
  applying_section text not null default 'A',
  previous_school text not null default '',
  guardian_name text not null,
  guardian_relationship text not null default 'Father',
  guardian_phone text not null default '',
  guardian_email text not null default '',
  guardian_cnic text not null default '',
  address text not null default '',
  needs_transport boolean not null default false,
  placement_score int,
  interview_passed boolean,
  notes text not null default '',
  status text not null default 'submitted' check (status in ('submitted','under_review','approved','changes_requested','rejected')),
  decision_note text not null default '',
  reviewed_by int references users(id),
  reviewed_at timestamptz,
  student_id int references students(id),
  source text not null default 'office' check (source in ('office','online')),
  submitted_at timestamptz not null default now()
);

create table if not exists application_checks (
  id serial primary key,
  application_id int not null references applications(id) on delete cascade,
  label text not null,
  result text not null default 'Pending',
  done boolean not null default false,
  sort int not null default 0
);

-- ───────────── Attendance ─────────────
create table if not exists attendance (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  on_date date not null,
  status text not null check (status in ('present','absent','late','leave')),
  source text not null default 'manual' check (source in ('manual','biometric','qr')),
  note text not null default '',
  marked_by int references users(id),
  marked_at timestamptz not null default now(),
  unique (student_id, on_date)
);
create index if not exists attendance_date_idx on attendance(school_id, on_date);

create table if not exists staff_attendance (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  employee_id int not null references employees(id) on delete cascade,
  on_date date not null,
  status text not null check (status in ('present','absent','late','leave')),
  check_in time,
  check_out time,
  source text not null default 'biometric',
  unique (employee_id, on_date)
);

create table if not exists biometric_devices (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  name text not null,
  serial_no text not null,
  location text not null default '',
  status text not null default 'online' check (status in ('online','offline','error')),
  enrolled_count int not null default 0,
  last_sync_at timestamptz
);

create table if not exists attendance_exceptions (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  device_id int references biometric_devices(id) on delete set null,
  person_name text not null,
  person_kind text not null default 'student',
  on_date date not null,
  issue text not null,
  status text not null default 'open' check (status in ('open','resolved','ignored')),
  resolution text not null default '',
  created_at timestamptz not null default now()
);

-- ───────────── Exams & homework ─────────────
create table if not exists exams (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  name text not null,
  term text not null,
  starts_on date not null,
  ends_on date not null,
  status text not null default 'scheduled' check (status in ('scheduled','in_progress','marking','published')),
  published_at timestamptz
);

create table if not exists exam_marks (
  id serial primary key,
  exam_id int not null references exams(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  subject_id int not null references subjects(id) on delete cascade,
  marks numeric(5,1),
  max_marks numeric(5,1) not null default 100,
  remarks text not null default '',
  entered_by int references users(id),
  unique (exam_id, student_id, subject_id)
);

create table if not exists homework (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  section_id int not null references sections(id) on delete cascade,
  subject_id int not null references subjects(id) on delete cascade,
  teacher_id int references employees(id) on delete set null,
  title text not null,
  instructions text not null default '',
  due_on date not null,
  max_points int not null default 10,
  created_at timestamptz not null default now()
);

create table if not exists homework_submissions (
  id serial primary key,
  homework_id int not null references homework(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  content text not null default '',
  status text not null default 'submitted' check (status in ('submitted','late','graded','returned')),
  points int,
  feedback text not null default '',
  submitted_at timestamptz not null default now(),
  unique (homework_id, student_id)
);

-- ───────────── Fees & accounts ─────────────
create table if not exists fee_structures (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  class_id int references classes(id) on delete cascade,
  name text not null,
  amount numeric(12,2) not null,
  frequency text not null default 'monthly' check (frequency in ('monthly','termly','yearly','once'))
);

create table if not exists concessions (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  kind text not null default 'sibling',
  percent numeric(5,2) not null default 0,
  reason text not null default '',
  status text not null default 'approved' check (status in ('pending','approved','rejected')),
  approved_by int references users(id),
  created_at timestamptz not null default now()
);

create table if not exists invoices (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  invoice_no text not null unique,
  period text not null,
  issued_on date not null,
  due_on date not null,
  amount numeric(12,2) not null,
  discount numeric(12,2) not null default 0,
  fine numeric(12,2) not null default 0,
  paid numeric(12,2) not null default 0,
  status text not null default 'unpaid' check (status in ('unpaid','partial','paid','overdue','void')),
  created_at timestamptz not null default now()
);
create index if not exists invoices_student_idx on invoices(student_id);
create index if not exists invoices_school_status_idx on invoices(school_id, status);

create table if not exists invoice_lines (
  id serial primary key,
  invoice_id int not null references invoices(id) on delete cascade,
  description text not null,
  amount numeric(12,2) not null
);

create table if not exists payments (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  invoice_id int references invoices(id) on delete set null,
  student_id int not null references students(id) on delete cascade,
  receipt_no text not null unique,
  amount numeric(12,2) not null,
  method text not null check (method in ('cash','bank','card','online','cheque')),
  reference text not null default '',
  status text not null default 'completed' check (status in ('pending','completed','failed','refunded','reversed')),
  gateway text,
  received_by int references users(id),
  received_at timestamptz not null default now(),
  reconciled boolean not null default false,
  note text not null default ''
);
create index if not exists payments_school_idx on payments(school_id, received_at);

create table if not exists refunds (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  payment_id int not null references payments(id) on delete cascade,
  amount numeric(12,2) not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','paid')),
  requested_by int references users(id),
  decided_by int references users(id),
  created_at timestamptz not null default now()
);

create table if not exists expenses (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  category text not null,
  vendor text not null default '',
  description text not null default '',
  amount numeric(12,2) not null,
  spent_on date not null,
  method text not null default 'bank',
  status text not null default 'pending' check (status in ('pending','approved','rejected','paid')),
  submitted_by int references users(id),
  approved_by int references users(id),
  created_at timestamptz not null default now()
);

create table if not exists cash_book (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  entry_date date not null,
  description text not null,
  direction text not null check (direction in ('in','out')),
  amount numeric(12,2) not null,
  account text not null default 'cash' check (account in ('cash','bank')),
  ref_type text not null default 'manual',
  ref_id int,
  created_by int references users(id),
  created_at timestamptz not null default now()
);
create index if not exists cash_book_idx on cash_book(school_id, entry_date);

create table if not exists payment_gateways (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  provider text not null,
  mode text not null default 'test' check (mode in ('test','live')),
  merchant_id text not null default '',
  public_key text not null default '',
  enabled boolean not null default false,
  status text not null default 'not_connected' check (status in ('connected','not_connected','error')),
  updated_at timestamptz not null default now(),
  unique (school_id, provider)
);

-- ───────────── HR & payroll ─────────────
create table if not exists leave_requests (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  employee_id int not null references employees(id) on delete cascade,
  kind text not null default 'casual',
  from_date date not null,
  to_date date not null,
  reason text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by int references users(id),
  created_at timestamptz not null default now()
);

create table if not exists payroll_runs (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  period text not null,
  status text not null default 'draft' check (status in ('draft','approved','paid')),
  approved_by int references users(id),
  paid_on date,
  created_at timestamptz not null default now(),
  unique (school_id, period)
);

create table if not exists payslips (
  id serial primary key,
  run_id int not null references payroll_runs(id) on delete cascade,
  employee_id int not null references employees(id) on delete cascade,
  basic numeric(12,2) not null,
  allowances numeric(12,2) not null default 0,
  deductions numeric(12,2) not null default 0,
  net numeric(12,2) not null,
  status text not null default 'pending' check (status in ('pending','paid','held')),
  unique (run_id, employee_id)
);

-- ───────────── Library ─────────────
create table if not exists books (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  title text not null,
  author text not null,
  isbn text not null default '',
  category text not null default 'General',
  shelf text not null default '',
  copies int not null default 1,
  available int not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists book_loans (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  book_id int not null references books(id) on delete cascade,
  student_id int references students(id) on delete cascade,
  employee_id int references employees(id) on delete cascade,
  issued_on date not null default current_date,
  due_on date not null,
  returned_on date,
  fine numeric(10,2) not null default 0,
  issued_by int references users(id)
);

-- ───────────── Transport ─────────────
create table if not exists routes (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  code text not null,
  name text not null,
  monthly_fee numeric(10,2) not null default 0,
  unique (school_id, code)
);

create table if not exists route_stops (
  id serial primary key,
  route_id int not null references routes(id) on delete cascade,
  name text not null,
  sort int not null,
  pickup_time time not null,
  lat double precision not null,
  lng double precision not null
);

create table if not exists vehicles (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  reg_no text not null,
  model text not null default '',
  capacity int not null default 30,
  route_id int references routes(id) on delete set null,
  driver_name text not null default '',
  driver_phone text not null default '',
  driver_license text not null default '',
  gps_device_id text not null default '',
  status text not null default 'active' check (status in ('active','maintenance','inactive')),
  fitness_due date,
  last_lat double precision,
  last_lng double precision,
  last_speed int,
  last_ping_at timestamptz
);

create table if not exists transport_assignments (
  id serial primary key,
  student_id int not null references students(id) on delete cascade unique,
  route_id int not null references routes(id) on delete cascade,
  stop_id int references route_stops(id) on delete set null,
  starts_on date not null default current_date
);

create table if not exists trips (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  vehicle_id int not null references vehicles(id) on delete cascade,
  route_id int not null references routes(id) on delete cascade,
  trip_date date not null,
  direction text not null check (direction in ('pickup','drop')),
  status text not null default 'scheduled' check (status in ('scheduled','in_progress','completed','cancelled')),
  started_at timestamptz,
  ended_at timestamptz
);

create table if not exists trip_boardings (
  id serial primary key,
  trip_id int not null references trips(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  status text not null check (status in ('boarded','absent','dropped')),
  at timestamptz not null default now(),
  unique (trip_id, student_id)
);

create table if not exists trip_incidents (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  trip_id int references trips(id) on delete set null,
  vehicle_id int references vehicles(id) on delete set null,
  severity text not null default 'low' check (severity in ('low','medium','high')),
  description text not null,
  status text not null default 'open' check (status in ('open','resolved')),
  reported_at timestamptz not null default now()
);

-- ───────────── Documents ─────────────
create table if not exists documents (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  kind text not null check (kind in ('completion_certificate','character_certificate','id_card','offer_letter','appointment_letter','leaving_certificate','report_card','other')),
  serial_no text not null unique,
  verify_code text not null unique,
  student_id int references students(id) on delete set null,
  employee_id int references employees(id) on delete set null,
  title text not null,
  data jsonb not null default '{}',
  status text not null default 'issued' check (status in ('draft','issued','revoked')),
  issued_by int references users(id),
  issued_at timestamptz not null default now()
);

create table if not exists document_templates (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  kind text not null,
  name text not null,
  body text not null,
  settings jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  unique (school_id, kind)
);

-- ───────────── Communication ─────────────
create table if not exists notices (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  title text not null,
  body text not null,
  audience text not null default 'all' check (audience in ('all','parents','students','staff')),
  author_id int references users(id),
  pinned boolean not null default false,
  published_at timestamptz not null default now()
);

create table if not exists messages (
  id serial primary key,
  school_id int references schools(id) on delete cascade,
  sender_id int not null references users(id) on delete cascade,
  recipient_id int not null references users(id) on delete cascade,
  subject text not null default '',
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists messages_recipient_idx on messages(recipient_id, created_at desc);

create table if not exists notifications (
  id serial primary key,
  user_id int not null references users(id) on delete cascade,
  title text not null,
  body text not null default '',
  link text not null default '',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications(user_id, created_at desc);

create table if not exists notification_templates (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  key text not null,
  name text not null,
  channel text not null default 'sms' check (channel in ('sms','email','push','whatsapp')),
  subject text not null default '',
  body text not null,
  enabled boolean not null default true,
  unique (school_id, key, channel)
);

-- ───────────── Settings, roles, audit ─────────────
create table if not exists school_settings (
  school_id int not null references schools(id) on delete cascade,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (school_id, key)
);

create table if not exists role_permissions (
  school_id int not null references schools(id) on delete cascade,
  role user_role not null,
  permission text not null,
  allowed boolean not null default false,
  primary key (school_id, role, permission)
);

create table if not exists audit_log (
  id bigserial primary key,
  school_id int references schools(id) on delete cascade,
  user_id int references users(id) on delete set null,
  action text not null,
  entity text not null default '',
  entity_id text not null default '',
  details jsonb not null default '{}',
  severity text not null default 'info' check (severity in ('info','warning','critical')),
  ip text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists audit_log_idx on audit_log(school_id, created_at desc);

create table if not exists support_tickets (
  id serial primary key,
  school_id int references schools(id) on delete cascade,
  user_id int references users(id) on delete set null,
  subject text not null,
  body text not null,
  priority text not null default 'normal',
  status text not null default 'open' check (status in ('open','pending','resolved')),
  created_at timestamptz not null default now()
);

create table if not exists ai_messages (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  user_id int not null references users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists contact_requests (
  id serial primary key,
  kind text not null default 'contact' check (kind in ('contact','demo')),
  name text not null,
  email text not null,
  phone text not null default '',
  school_name text not null default '',
  message text not null default '',
  created_at timestamptz not null default now()
);

-- Lock every table from the public Supabase API: no policies = no access for anon/authenticated.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = current_schema() loop
    execute format('alter table %I.%I enable row level security', current_schema(), t.tablename);
  end loop;
end $$;
