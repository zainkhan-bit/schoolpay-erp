-- One enrollment row per student per academic year, so a past year shows the class the student was in then.
--
-- * `students` stays the live record (current section, roll number, status).
-- * `student_enrollments` is kept in step with it by a trigger for the current academic year, so every existing
--   code path (admission, import, edit, transfer, archive, re-admission) records history without changes.
-- * Rows for a year that has not started are 'upcoming'; they become live when the year is made current.
-- * Exams belong to an academic year, and one exam per year can be the final one.

do $$ begin
  alter table academic_years add constraint academic_years_id_school_key unique (id, school_id);
exception when duplicate_table or duplicate_object then null; end $$;

do $$ begin
  if to_regclass('student_enrollments') is not null then return; end if;

  create table student_enrollments (
    id serial primary key,
    school_id int not null references schools(id) on delete cascade,
    student_id int not null,
    academic_year_id int not null,
    section_id int references sections(id) on delete set null,
    roll_no int,
    status text not null default 'active' check (status in ('upcoming','active','completed','inactive','transferred','graduated','cancelled')),
    source text not null default 'placement' check (source in ('tracking','admission','placement','promotion','repeat','correction','carried_over')),
    previous_enrollment_id int references student_enrollments(id) on delete set null,
    started_on date,
    ended_on date,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint student_enrollments_one_per_year unique (student_id, academic_year_id),
    constraint student_enrollments_student_same_school foreign key (student_id, school_id) references students(id, school_id) on delete cascade,
    constraint student_enrollments_year_same_school foreign key (academic_year_id, school_id) references academic_years(id, school_id) on delete cascade
  );
  create index student_enrollments_year_section_idx on student_enrollments(academic_year_id, section_id, status);
  create index student_enrollments_section_idx on student_enrollments(section_id);
  create index student_enrollments_school_idx on student_enrollments(school_id);
  create index student_enrollments_previous_idx on student_enrollments(previous_enrollment_id);

  -- Start tracking with the current year. Classes in earlier years were never stored, so they are not guessed.
  insert into student_enrollments (school_id, student_id, academic_year_id, section_id, roll_no, status, source, started_on, ended_on)
  select s.school_id, s.id, y.id, s.section_id, s.roll_no, s.status, 'tracking', greatest(s.joined_on, y.starts_on),
    case when s.status = 'active' then null else current_date end
  from students s
  join lateral (select id, starts_on from academic_years where school_id = s.school_id and is_current order by starts_on desc limit 1) y on true
  where s.status = 'active'
    or s.archived_at >= y.starts_on
    or exists (select 1 from enrollment_events e where e.student_id = s.id and e.event = 'status_changed' and e.created_at >= y.starts_on);
end $$;
alter table student_enrollments enable row level security;

create or replace function students_enrollment_sync() returns trigger language plpgsql as $$
declare y record;
begin
  if tg_op = 'UPDATE' and new.joined_on is distinct from old.joined_on then
    -- a corrected admission date also corrects the start of the enrollment it created
    update student_enrollments e set started_on = greatest(new.joined_on, ay.starts_on), updated_at = now()
    from academic_years ay where ay.id = e.academic_year_id and e.student_id = new.id and e.source in ('admission','tracking') and e.status = 'active' and new.joined_on <= ay.ends_on;
  end if;
  if tg_op = 'UPDATE' and new.section_id is not distinct from old.section_id
    and new.status is not distinct from old.status and new.roll_no is not distinct from old.roll_no then
    return null;
  end if;
  select id, starts_on into y from academic_years where school_id = new.school_id and is_current order by starts_on desc limit 1;

  if new.status = 'active' then
    if y.id is null then return null; end if;
    if tg_op = 'UPDATE' and old.status = 'active' and new.section_id is not distinct from old.section_id then
      -- only the roll number changed
      update student_enrollments set roll_no = new.roll_no, updated_at = now() where student_id = new.id and academic_year_id = y.id and status = 'active';
      return null;
    end if;
    insert into student_enrollments (school_id, student_id, academic_year_id, section_id, roll_no, status, source, started_on)
    values (new.school_id, new.id, y.id, new.section_id, new.roll_no, 'active',
      case when tg_op = 'INSERT' then 'admission' else 'placement' end,
      case when tg_op = 'INSERT' then greatest(new.joined_on, y.starts_on) else current_date end)
    on conflict (student_id, academic_year_id) do update set section_id = excluded.section_id, roll_no = excluded.roll_no, status = 'active',
      started_on = coalesce(student_enrollments.started_on, excluded.started_on), ended_on = null, updated_at = now();
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    -- The student left: release a place held for a later year and close the open enrollment. A finished year stays finished.
    update student_enrollments set status = 'cancelled', updated_at = now() where student_id = new.id and status = 'upcoming';
    update student_enrollments set status = new.status, ended_on = current_date, updated_at = now()
    where id = (select e.id from student_enrollments e join academic_years ay on ay.id = e.academic_year_id
                where e.student_id = new.id and e.status <> 'cancelled' order by ay.starts_on desc limit 1)
      and status in ('active','inactive','transferred','graduated');
  end if;
  return null;
end $$;
drop trigger if exists students_enrollment_sync on students;
create trigger students_enrollment_sync after insert or update of section_id, status, roll_no, joined_on on students
  for each row execute function students_enrollment_sync();

-- ── Exams belong to an academic year; one per year is the final ─────
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'exams' and column_name = 'is_final') then return; end if;
  alter table exams add column academic_year_id int;
  alter table exams add column is_final boolean not null default false;
  alter table exams add constraint exams_year_same_school foreign key (academic_year_id, school_id) references academic_years(id, school_id);
  update exams e set academic_year_id = (
    select y.id from academic_years y where y.school_id = e.school_id and e.starts_on between y.starts_on and y.ends_on order by y.starts_on desc limit 1);
  -- "Final Examination", "Annual Exam": the last exam of each year with such a name. Schools can change it on the exams page.
  update exams set is_final = true where id in (
    select distinct on (academic_year_id) id from exams
    where academic_year_id is not null and name ~* '\m(final|annual)\M' and name !~* '\m(pre|mid|mock)\M'
    order by academic_year_id, ends_on desc, id desc);
end $$;
create unique index if not exists exams_one_final_per_year on exams(academic_year_id) where is_final;
create index if not exists exams_year_idx on exams(academic_year_id);

create or replace function exams_default_year() returns trigger language plpgsql as $$
begin
  if new.academic_year_id is null then
    select id into new.academic_year_id from academic_years where school_id = new.school_id
      and (is_current or new.starts_on between starts_on and ends_on)
      order by (new.starts_on between starts_on and ends_on) desc, starts_on desc limit 1;
  end if;
  return new;
end $$;
drop trigger if exists exams_default_year on exams;
create trigger exams_default_year before insert on exams for each row execute function exams_default_year();

-- Who sat an exam, in the section they were in during the exam's year. Marks, result sheets and report cards read this
-- instead of the live section, so they do not move to another class when students are promoted.
create or replace view exam_roster with (security_invoker = true) as
select e.id as exam_id, s.id as student_id, s.school_id,
  case when en.id is null then s.section_id else en.section_id end as section_id,
  case when en.id is null then s.roll_no else en.roll_no end as roll_no,
  case when en.id is null then s.status = 'active' else en.status in ('active','completed','graduated') end as on_roll
from exams e
join students s on s.school_id = e.school_id
left join student_enrollments en on en.student_id = s.id and en.academic_year_id = e.academic_year_id and en.status not in ('cancelled','upcoming');
