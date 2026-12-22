-- Who is responsible for a class or section, and who covers its lessons, with dates.
--
-- * class_teacher / section_teacher are standing roles. A class teacher can cover every section of the class; a
--   section's own teacher comes first.
-- * full_day / substitute are temporary: they take over while their dates last and the standing teacher resumes after.
-- * Lessons an assignment takes are ordinary `cover_assignments` rows, so every schedule already understands them.
-- * Rows are ended or cancelled, never deleted, so any past day can be answered.
-- `sections.class_teacher_id` is no longer read by the app; writing it still records a section teacher (see trigger).

create table if not exists teacher_assignments (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  kind text not null check (kind in ('class_teacher','section_teacher','full_day','substitute')),
  class_id int references classes(id) on delete cascade,
  section_id int references sections(id) on delete cascade,
  all_sections boolean not null default false,
  employee_id int not null references employees(id) on delete cascade,
  replaces_id int references employees(id) on delete set null,
  starts_on date not null,
  ends_on date,
  weekdays int[] check (weekdays is null or (cardinality(weekdays) > 0 and weekdays <@ array[1,2,3,4,5,6])),
  teaches boolean not null default false,
  note text not null default '',
  skips jsonb not null default '[]',
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  ended_by int references users(id) on delete set null,
  ended_at timestamptz,
  end_reason text not null default '',
  cancelled_at timestamptz,
  constraint teacher_assignments_dates check (ends_on is null or ends_on >= starts_on),
  constraint teacher_assignments_scope check (case kind
    when 'class_teacher' then class_id is not null and section_id is null
    when 'section_teacher' then section_id is not null
    when 'full_day' then (class_id is not null or section_id is not null) and ends_on is not null
    else (class_id is not null or section_id is not null or replaces_id is not null) and ends_on is not null end)
);
create index if not exists teacher_assignments_school_idx on teacher_assignments(school_id, starts_on);
create index if not exists teacher_assignments_section_idx on teacher_assignments(section_id);
create index if not exists teacher_assignments_class_idx on teacher_assignments(class_id);
create index if not exists teacher_assignments_employee_idx on teacher_assignments(employee_id);
create index if not exists teacher_assignments_replaces_idx on teacher_assignments(replaces_id);
create index if not exists teacher_assignments_created_by_idx on teacher_assignments(created_by);
create index if not exists teacher_assignments_ended_by_idx on teacher_assignments(ended_by);
alter table teacher_assignments enable row level security;

alter table cover_assignments add column if not exists assignment_id int references teacher_assignments(id) on delete set null;
create index if not exists cover_assignments_assignment_idx on cover_assignments(assignment_id);

create or replace function assignment_covers(a teacher_assignments, d date) returns boolean language sql immutable as $$
  select a.cancelled_at is null and a.starts_on <= d and (a.ends_on is null or a.ends_on >= d)
    and (a.weekdays is null or extract(isodow from d)::int = any(a.weekdays))
$$;

-- The standing teacher of a section on a day: its own, else a class teacher who covers all sections.
create or replace function standing_teacher_on(p_section int, p_on date) returns int language sql stable as $$
  select a.employee_id from teacher_assignments a join sections s on s.id = p_section
  where (a.section_id = s.id or a.class_id = s.class_id)
    and ((a.kind = 'section_teacher' and a.section_id = s.id) or (a.kind = 'class_teacher' and a.all_sections))
    and assignment_covers(a, p_on)
  order by (a.kind = 'section_teacher') desc, a.starts_on desc, a.id desc limit 1
$$;

-- Who is responsible for a section on a day: the temporary teacher if there is one, else the standing teacher.
create or replace function section_teacher_on(p_section int, p_on date) returns int language sql stable as $$
  select coalesce((
    select a.employee_id from teacher_assignments a join sections s on s.id = p_section join classes c on c.id = s.class_id
    where a.school_id = c.school_id and a.kind in ('full_day','substitute')
      and (a.section_id = s.id or (a.section_id is null and (a.class_id = s.class_id or a.class_id is null)))
      and (a.replaces_id is null or a.replaces_id = standing_teacher_on(p_section, p_on))
      and assignment_covers(a, p_on)
    order by (a.kind = 'substitute') desc, (a.section_id is not null) desc, a.id desc limit 1), standing_teacher_on(p_section, p_on))
$$;

-- A regular teacher of the section: its standing teacher, the class teacher, or a subject teacher.
create or replace function teaches_section(p_employee int, p_section int, p_on date) returns boolean language sql stable as $$
  select coalesce(standing_teacher_on(p_section, p_on) = p_employee, false)
    or exists (select 1 from section_subjects ss where ss.section_id = p_section and ss.teacher_id = p_employee)
    or exists (select 1 from teacher_assignments a join sections s on s.class_id = a.class_id where s.id = p_section and a.kind = 'class_teacher' and a.employee_id = p_employee and assignment_covers(a, p_on))
$$;

-- Everyone who works with the section on a day: its regular teachers and whoever covers it that day.
create or replace function acts_for_section(p_employee int, p_section int, p_on date) returns boolean language sql stable as $$
  select teaches_section(p_employee, p_section, p_on)
    or coalesce(section_teacher_on(p_section, p_on) = p_employee, false)
    or exists (select 1 from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id where ts.section_id = p_section and ca.cover_teacher_id = p_employee and ca.on_date = p_on)
$$;

-- Existing class teachers become section teachers from the start of the current year.
insert into teacher_assignments (school_id, kind, section_id, employee_id, starts_on, note)
select c.school_id, 'section_teacher', se.id, se.class_teacher_id, coalesce((select y.starts_on from academic_years y where y.school_id = c.school_id and y.is_current order by y.starts_on desc limit 1), current_date), 'Class teacher before assignments were dated'
from sections se join classes c on c.id = se.class_id
where se.class_teacher_id is not null and not exists (select 1 from teacher_assignments a where a.section_id = se.id and a.kind = 'section_teacher');

create or replace function sections_class_teacher() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.class_teacher_id is not distinct from old.class_teacher_id then return null; end if;
  if tg_op = 'UPDATE' then
    update teacher_assignments set cancelled_at = now(), ended_at = now() where section_id = new.id and kind = 'section_teacher' and cancelled_at is null and starts_on >= current_date;
    update teacher_assignments set ends_on = current_date - 1, ended_at = now() where section_id = new.id and kind = 'section_teacher' and cancelled_at is null and starts_on < current_date and (ends_on is null or ends_on >= current_date);
  end if;
  if new.class_teacher_id is not null then
    insert into teacher_assignments (school_id, kind, section_id, employee_id, starts_on)
    select school_id, 'section_teacher', new.id, new.class_teacher_id, current_date from classes where id = new.class_id;
  end if;
  return null;
end $$;
drop trigger if exists sections_class_teacher on sections;
create trigger sections_class_teacher after insert or update of class_teacher_id on sections for each row execute function sections_class_teacher();

-- A teacher can't take two lessons in the same period of the same day, whichever screen the cover comes from.
create or replace function cover_assignments_single() returns trigger language plpgsql as $$
begin
  if new.cover_teacher_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('schoolpay.cover:' || new.cover_teacher_id), new.on_date - date '2000-01-01');
  if exists (select 1 from cover_assignments ca join timetable_slots o on o.id = ca.slot_id join timetable_slots n on n.id = new.slot_id
    where ca.cover_teacher_id = new.cover_teacher_id and ca.on_date = new.on_date and ca.slot_id <> new.slot_id and o.period = n.period) then
    raise exception 'This teacher already covers another lesson in that period' using errcode = 'unique_violation', constraint = 'cover_assignments_single';
  end if;
  return new;
end $$;
drop trigger if exists cover_assignments_single on cover_assignments;
create trigger cover_assignments_single before insert or update of cover_teacher_id, slot_id, on_date on cover_assignments for each row execute function cover_assignments_single();
