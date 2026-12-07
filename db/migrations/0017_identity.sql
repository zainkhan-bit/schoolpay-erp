-- Identity: permanent SchoolPay student IDs, enrollment history, configurable admission numbers,
-- institutional email identities and account activation.
--
-- * Every student record points at a `learners` row. The learner's `uid` (e.g. 26000017) is generated once,
--   never reused and survives class changes, re-admission and transfers between SchoolPay schools.
-- * `students` stays the per-school enrollment record (admission number, section, status).
-- * `enrollment_events` is written by triggers, so every code path that admits, moves or re-admits
--   a student leaves history without having to remember to.
-- * `user_identities` reserves institutional addresses (24011989@students.cedar.edu.pk). An address is
--   never handed to anyone else, even after the account is closed.

-- ── Student ID ──────────────────────────────────────────────────────
create sequence if not exists learner_uid_seq;

-- Luhn check digit for a string of digits, so a mistyped ID is caught before any lookup.
create or replace function luhn_digit(digits text) returns int language plpgsql immutable as $$
declare s int := 0; d int; i int; dbl boolean := true;
begin
  for i in reverse length(digits)..1 loop
    d := substr(digits, i, 1)::int;
    if dbl then d := d * 2; if d > 9 then d := d - 9; end if; end if;
    s := s + d;
    dbl := not dbl;
  end loop;
  return (10 - s % 10) % 10;
end $$;

-- YY + 5-digit global serial (widens automatically past 99,999) + check digit, e.g. 26 00017 3.
create or replace function new_learner_uid(on_date date default current_date) returns text language plpgsql as $$
declare body text;
begin
  body := to_char(coalesce(on_date, current_date), 'YY') || lpad(nextval('learner_uid_seq')::text, 5, '0');
  return body || luhn_digit(body)::text;
end $$;

create table if not exists learners (
  id serial primary key,
  uid text not null unique check (uid ~ '^[0-9]{8,12}$'),
  full_name text not null,
  date_of_birth date,
  gender text,
  created_at timestamptz not null default now()
);

alter table students add column if not exists learner_id int references learners(id);
-- One active enrollment per learner across the whole platform, and one record per learner per school
-- (a returning student is re-admitted on the same record, keeping their history).
create unique index if not exists students_learner_active_key on students(learner_id) where status = 'active';
create unique index if not exists students_learner_school_key on students(learner_id, school_id);

-- ── Configurable admission numbers ──────────────────────────────────
create table if not exists identity_counters (
  school_id int not null references schools(id) on delete cascade,
  kind text not null,
  last_value int not null default 0,
  primary key (school_id, kind)
);

create or replace function next_identity_counter(p_school int, p_kind text) returns int language plpgsql as $$
declare v int;
begin
  insert into identity_counters (school_id, kind, last_value) values (p_school, p_kind, 1)
  on conflict (school_id, kind) do update set last_value = identity_counters.last_value + 1
  returning last_value into v;
  return v;
end $$;

-- Renders the school's admission number format. Tokens: {SEQ} or {SEQ:5} (zero padded), {YYYY}, {YY}.
-- Default "ADM-{SEQ}" keeps the existing ADM-1234 style.
create or replace function format_identity(fmt text, n int, on_date date default current_date) returns text language plpgsql immutable as $$
declare pad int; out text;
begin
  pad := coalesce((regexp_match(fmt, '\{SEQ:([0-9]{1,2})\}'))[1]::int, 0);
  out := regexp_replace(fmt, '\{SEQ(:[0-9]{1,2})?\}', lpad(n::text, greatest(pad, length(n::text)), '0'));
  out := replace(out, '{YYYY}', to_char(on_date, 'YYYY'));
  out := replace(out, '{YY}', to_char(on_date, 'YY'));
  return out;
end $$;

create or replace function next_admission_no(p_school int) returns text language plpgsql as $$
declare fmt text; candidate text; tries int := 0;
begin
  select coalesce(nullif(value->>'admissionFormat', ''), 'ADM-{SEQ}') into fmt
    from school_settings where school_id = p_school and key = 'identity';
  fmt := coalesce(fmt, 'ADM-{SEQ}');
  if position('{SEQ' in fmt) = 0 then fmt := fmt || '{SEQ}'; end if;
  loop
    candidate := format_identity(fmt, next_identity_counter(p_school, 'admission'), current_date);
    exit when not exists (select 1 from students where school_id = p_school and admission_no = candidate);
    tries := tries + 1;
    if tries > 50 then raise exception 'could not allocate an admission number for school %', p_school; end if;
  end loop;
  return candidate;
end $$;

-- Start each school's counter after its highest existing number so the default format continues seamlessly.
insert into identity_counters (school_id, kind, last_value)
select school_id, 'admission', coalesce(max(nullif(regexp_replace(admission_no, '\D', '', 'g'), '')::bigint), 1000)::int
from students group by school_id
on conflict (school_id, kind) do update set last_value = greatest(identity_counters.last_value, excluded.last_value);

-- ── Enrollment history ──────────────────────────────────────────────
create table if not exists enrollment_events (
  id bigserial primary key,
  school_id int not null references schools(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  learner_id int references learners(id),
  event text not null check (event in ('admitted','readmitted','transferred_in','section_changed','status_changed')),
  from_section_id int,
  to_section_id int,
  from_status text,
  to_status text,
  created_at timestamptz not null default now()
);
create index if not exists enrollment_events_student_idx on enrollment_events(student_id, created_at);
create index if not exists enrollment_events_learner_idx on enrollment_events(learner_id, created_at);

create or replace function students_identity() returns trigger language plpgsql as $$
begin
  if new.admission_no is null or new.admission_no = '' then
    new.admission_no := next_admission_no(new.school_id);
  end if;
  if new.learner_id is null then
    insert into learners (uid, full_name, date_of_birth, gender)
    values (new_learner_uid(coalesce(new.joined_on, current_date)), new.full_name, new.date_of_birth, new.gender)
    returning id into new.learner_id;
  end if;
  return new;
end $$;

create or replace function students_history() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    insert into enrollment_events (school_id, student_id, learner_id, event, to_section_id, to_status)
    values (new.school_id, new.id, new.learner_id,
      case when exists (select 1 from students o where o.learner_id = new.learner_id and o.id <> new.id) then 'transferred_in' else 'admitted' end,
      new.section_id, new.status);
    return new;
  end if;
  if new.status is distinct from old.status then
    insert into enrollment_events (school_id, student_id, learner_id, event, from_section_id, to_section_id, from_status, to_status)
    values (new.school_id, new.id, new.learner_id,
      case when new.status = 'active' and old.status <> 'active' then 'readmitted' else 'status_changed' end,
      old.section_id, new.section_id, old.status, new.status);
  elsif new.section_id is distinct from old.section_id then
    insert into enrollment_events (school_id, student_id, learner_id, event, from_section_id, to_section_id, from_status, to_status)
    values (new.school_id, new.id, new.learner_id, 'section_changed', old.section_id, new.section_id, old.status, new.status);
  end if;
  -- keep the learner profile in step with the current record
  if new.full_name is distinct from old.full_name or new.date_of_birth is distinct from old.date_of_birth or new.gender is distinct from old.gender then
    update learners set full_name = new.full_name, date_of_birth = new.date_of_birth, gender = new.gender where id = new.learner_id;
  end if;
  return new;
end $$;

-- The student ID can never be swapped onto another record.
create or replace function students_learner_locked() returns trigger language plpgsql as $$
begin
  if old.learner_id is not null and new.learner_id is distinct from old.learner_id then
    raise exception 'A SchoolPay student ID cannot be reassigned (student %)', old.id using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists students_identity on students;
create trigger students_identity before insert on students for each row execute function students_identity();
drop trigger if exists students_learner_locked on students;
create trigger students_learner_locked before update of learner_id on students for each row execute function students_learner_locked();
drop trigger if exists students_history on students;
create trigger students_history after insert or update of section_id, status, full_name, date_of_birth, gender on students
  for each row execute function students_history();

-- Backfill: every existing student gets a permanent ID and an "admitted" history entry.
do $$
declare r record; lid int;
begin
  for r in select id, full_name, date_of_birth, gender, joined_on, school_id, section_id, status from students where learner_id is null order by id loop
    insert into learners (uid, full_name, date_of_birth, gender) values (new_learner_uid(r.joined_on), r.full_name, r.date_of_birth, r.gender) returning id into lid;
    update students set learner_id = lid where id = r.id;
    insert into enrollment_events (school_id, student_id, learner_id, event, to_section_id, to_status, created_at)
    values (r.school_id, r.id, lid, 'admitted', r.section_id, r.status, coalesce(r.joined_on::timestamptz, now()));
  end loop;
end $$;
alter table students alter column learner_id set not null;

-- ── Institutional identities and activation ─────────────────────────
alter table schools add column if not exists email_domain text;
alter table schools add column if not exists email_domain_verified_at timestamptz;
create unique index if not exists schools_email_domain_key on schools (lower(email_domain)) where email_domain is not null;

alter table users add column if not exists email_verified_at timestamptz;
alter table users add column if not exists activated_at timestamptz;
alter table users add column if not exists status_reason text not null default '';
alter table users drop constraint if exists users_status_check;
alter table users add constraint users_status_check check (status in ('active','invited','locked','disabled','suspended'));
-- Emails are compared in lower case everywhere; enforce it so two spellings can't become two accounts.
create unique index if not exists users_email_lower_key on users (lower(email));

create table if not exists user_identities (
  id serial primary key,
  user_id int references users(id) on delete set null,
  school_id int references schools(id) on delete cascade,
  kind text not null default 'institutional_email' check (kind in ('institutional_email')),
  value text not null check (value = lower(value) and value ~ '^[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}$'),
  status text not null default 'active' check (status in ('active','retired')),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
-- Reserved forever: a retired address still blocks reuse.
create unique index if not exists user_identities_value_key on user_identities (value);
create index if not exists user_identities_user_idx on user_identities(user_id) where status = 'active';

-- Institutional address for an account (idempotent). Students: <studentID>@students.<domain>; parents
-- parent00012@parents.<domain>; staff tch00012@staff.<domain> (role prefix + per-school counter).
-- The domain is the school's own (schools.email_domain) or <slug>.schoolpay.pk until one is set.
create or replace function assign_institutional_email(p_user int) returns text language plpgsql as $$
declare u record; dom text; addr text; aud text; pre text; n int; tries int := 0; student_uid text;
begin
  select us.id, us.school_id, us.role::text as role, sc.slug, sc.email_domain into u
    from users us join schools sc on sc.id = us.school_id where us.id = p_user;
  if not found then return null; end if;
  select value into addr from user_identities where user_id = p_user and status = 'active' and kind = 'institutional_email' order by id limit 1;
  if addr is not null then return addr; end if;
  dom := coalesce(nullif(u.email_domain, ''), left(regexp_replace(u.slug, '[^a-z0-9-]', '', 'g'), 40) || '.schoolpay.pk');
  if u.role = 'student' then
    select l.uid into student_uid from students s join learners l on l.id = s.learner_id where s.user_id = p_user order by (s.status = 'active') desc, s.id desc limit 1;
    if student_uid is null then return null; end if;
    addr := student_uid || '@students.' || dom;
    if exists (select 1 from user_identities where value = addr) or exists (select 1 from users where lower(email) = addr and id <> p_user) then return null; end if;
  else
    aud := case when u.role = 'parent' then 'parents' else 'staff' end;
    pre := case u.role when 'parent' then 'parent' when 'school_admin' then 'adm' when 'teacher' then 'tch' when 'accountant' then 'acc'
      when 'hr_officer' then 'hr' when 'librarian' then 'lib' when 'transport_manager' then 'trn' when 'coordinator' then 'crd' else 'stf' end;
    loop
      n := next_identity_counter(u.school_id, aud);
      addr := pre || lpad(n::text, 5, '0') || '@' || aud || '.' || dom;
      exit when not exists (select 1 from user_identities where value = addr) and not exists (select 1 from users where lower(email) = addr and id <> p_user);
      tries := tries + 1;
      if tries > 50 then return null; end if;
    end loop;
  end if;
  insert into user_identities (user_id, school_id, kind, value) values (p_user, u.school_id, 'institutional_email', addr);
  return addr;
end $$;

-- Every existing school account gets its address.
select assign_institutional_email(id) from users where school_id is not null order by id;

alter table auth_tokens drop constraint if exists auth_tokens_kind_check;
alter table auth_tokens add constraint auth_tokens_kind_check check (kind in ('reset','verify','otp','mfa','activate'));

alter table learners enable row level security;
alter table identity_counters enable row level security;
alter table enrollment_events enable row level security;
alter table user_identities enable row level security;
