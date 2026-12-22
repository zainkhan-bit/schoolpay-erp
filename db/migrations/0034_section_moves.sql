-- One student can move to another section during a year, from a date, with a reason.
--
-- * `student_enrollments` keeps one row per student per year with the latest section.
-- * `enrollment_sections` holds the dated sections inside that year, so a register, invoice or exam from before the
--   move still belongs to the section the student was in then.
-- * `enrollment_events` (the student's history) records who moved the student, from when and why.
-- The app passes date, reason and person through transaction settings; other changes count from today.

create table if not exists enrollment_sections (
  id bigserial primary key,
  school_id int not null references schools(id) on delete cascade,
  enrollment_id int not null references student_enrollments(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  section_id int references sections(id) on delete set null,
  roll_no int,
  starts_on date not null,
  ends_on date,
  constraint enrollment_sections_one_start unique (enrollment_id, starts_on)
);
create unique index if not exists enrollment_sections_one_open on enrollment_sections(enrollment_id) where ends_on is null;
create index if not exists enrollment_sections_student_idx on enrollment_sections(student_id, starts_on);
create index if not exists enrollment_sections_section_idx on enrollment_sections(section_id, starts_on);
create index if not exists enrollment_sections_school_idx on enrollment_sections(school_id);
alter table enrollment_sections enable row level security;

insert into enrollment_sections (school_id, enrollment_id, student_id, section_id, roll_no, starts_on, ends_on)
select e.school_id, e.id, e.student_id, e.section_id, e.roll_no, e.started_on, case when e.ended_on is not null then greatest(e.ended_on, e.started_on) end
from student_enrollments e
where e.status not in ('upcoming','cancelled') and e.started_on is not null
  and not exists (select 1 from enrollment_sections x where x.enrollment_id = e.id);

create or replace function enrollment_sections_sync() returns trigger language plpgsql as $$
declare last record; eff date;
begin
  if new.status in ('upcoming','cancelled') or new.started_on is null then
    -- a place that was never used leaves no dated history
    delete from enrollment_sections where enrollment_id = new.id;
    return null;
  end if;
  select * into last from enrollment_sections where enrollment_id = new.id order by starts_on desc limit 1;
  if last.id is null then
    insert into enrollment_sections (school_id, enrollment_id, student_id, section_id, roll_no, starts_on, ends_on)
    values (new.school_id, new.id, new.student_id, new.section_id, new.roll_no, new.started_on, case when new.ended_on is not null then greatest(new.ended_on, new.started_on) end);
    return null;
  end if;
  eff := coalesce(nullif(current_setting('schoolpay.effective_on', true), '')::date, current_date);
  if new.section_id is distinct from last.section_id and eff > last.starts_on then
    update enrollment_sections set ends_on = least(last.ends_on, eff - 1) where id = last.id;
    insert into enrollment_sections (school_id, enrollment_id, student_id, section_id, roll_no, starts_on, ends_on)
    values (new.school_id, new.id, new.student_id, new.section_id, new.roll_no, eff, case when new.ended_on is not null then greatest(new.ended_on, eff) end);
  else
    update enrollment_sections set section_id = new.section_id, roll_no = new.roll_no, ends_on = case when new.ended_on is not null then greatest(new.ended_on, last.starts_on) end where id = last.id;
  end if;
  if tg_op = 'UPDATE' and new.started_on is distinct from old.started_on then
    -- a corrected admission date moves the first section only, and never past the next one
    update enrollment_sections f set starts_on = new.started_on
    where f.id = (select id from enrollment_sections where enrollment_id = new.id order by starts_on limit 1)
      and (f.ends_on is null or new.started_on <= f.ends_on);
  end if;
  return null;
end $$;
drop trigger if exists enrollment_sections_sync on student_enrollments;
create trigger enrollment_sections_sync after insert or update of section_id, roll_no, status, started_on, ended_on on student_enrollments
  for each row execute function enrollment_sections_sync();

alter table enrollment_events add column if not exists effective_on date;
alter table enrollment_events add column if not exists reason text not null default '';
alter table enrollment_events add column if not exists actor_id int references users(id) on delete set null;
create index if not exists enrollment_events_actor_idx on enrollment_events(actor_id);
create or replace function enrollment_events_context() returns trigger language plpgsql as $$
begin
  new.effective_on := coalesce(new.effective_on, nullif(current_setting('schoolpay.effective_on', true), '')::date, current_date);
  new.actor_id := coalesce(new.actor_id, nullif(current_setting('schoolpay.actor', true), '')::int);
  if new.reason = '' then new.reason := coalesce(current_setting('schoolpay.reason', true), ''); end if;
  return new;
end $$;
drop trigger if exists enrollment_events_context on enrollment_events;
create trigger enrollment_events_context before insert on enrollment_events for each row execute function enrollment_events_context();

-- Exams use the section a student was in when the exam ended, so a later move doesn't carry old results along.
create or replace view exam_roster with (security_invoker = true) as
select e.id as exam_id, s.id as student_id, s.school_id,
  case when en.id is null then s.section_id when sp.id is null then en.section_id else sp.section_id end as section_id,
  case when en.id is null then s.roll_no when sp.id is null then en.roll_no else sp.roll_no end as roll_no,
  case when en.id is null then s.status = 'active' else en.status in ('active','completed','graduated') end as on_roll
from exams e
join students s on s.school_id = e.school_id
left join student_enrollments en on en.student_id = s.id and en.academic_year_id = e.academic_year_id and en.status not in ('cancelled','upcoming')
left join lateral (select x.id, x.section_id, x.roll_no from enrollment_sections x where x.enrollment_id = en.id
  order by (x.starts_on <= e.ends_on) desc, case when x.starts_on <= e.ends_on then x.starts_on end desc nulls last, x.starts_on limit 1) sp on true;
