-- Promotion after final results.
--
-- * `result_holds` marks a published result as withheld, or as waiting for a supplementary exam.
-- * `promotion_cases` keeps one case per student and academic year: the outcome of the final result, what happened to
--   the student and why. The unique key makes every re-run safe.
-- * `promotion_events` and `exam_mark_history` are append-only: who decided what, and what a published mark was before.

create table if not exists result_holds (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  exam_id int not null references exams(id) on delete cascade,
  student_id int not null,
  kind text not null check (kind in ('withheld','supplementary')),
  reason text not null check (length(trim(reason)) >= 3),
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  released_by int references users(id) on delete set null,
  released_at timestamptz,
  constraint result_holds_student_same_school foreign key (student_id, school_id) references students(id, school_id) on delete cascade
);
create unique index if not exists result_holds_open_key on result_holds(exam_id, student_id) where released_at is null;
create index if not exists result_holds_student_idx on result_holds(student_id);
create index if not exists result_holds_school_idx on result_holds(school_id);

create table if not exists promotion_cases (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  student_id int not null,
  from_year_id int not null,
  from_section_id int references sections(id) on delete set null,
  exam_id int references exams(id) on delete set null,
  -- the result: what the marks say, whatever staff decided afterwards
  outcome text not null check (outcome in ('pass','fail','review','pending','left')),
  percent numeric(5,2),
  grade text,
  failed_subjects text[] not null default '{}',
  fingerprint text not null default '',
  -- where the student stands in the promotion workflow
  state text not null check (state in ('promoted','repeating','graduated','failed','review','pending','blocked','final_class','excluded')),
  reason_code text not null default '',
  reason text not null default '',
  to_year_id int,
  to_section_id int references sections(id) on delete set null,
  to_enrollment_id int references student_enrollments(id) on delete set null,
  forced boolean not null default false,
  overridden_rule text not null default '',
  decision_reason text not null default '',
  decided_by int references users(id) on delete set null,
  decided_at timestamptz,
  flag text check (flag in ('result_changed','withdrawn')),
  flag_reason text not null default '',
  evaluated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint promotion_cases_one_per_year unique (student_id, from_year_id),
  constraint promotion_cases_student_same_school foreign key (student_id, school_id) references students(id, school_id) on delete cascade,
  constraint promotion_cases_from_year_same_school foreign key (from_year_id, school_id) references academic_years(id, school_id) on delete cascade,
  constraint promotion_cases_to_year_same_school foreign key (to_year_id, school_id) references academic_years(id, school_id),
  -- an override always says why and by whom
  constraint promotion_cases_forced_reason check (not forced or (length(trim(decision_reason)) >= 10 and overridden_rule <> ''))
);
create index if not exists promotion_cases_list_idx on promotion_cases(school_id, from_year_id, state);
create index if not exists promotion_cases_from_section_idx on promotion_cases(from_section_id);
create index if not exists promotion_cases_to_section_idx on promotion_cases(to_section_id);

create table if not exists promotion_events (
  id bigserial primary key,
  school_id int not null,
  case_id int not null,
  student_id int not null,
  event text not null,
  from_state text,
  to_state text,
  reason text not null default '',
  details jsonb not null default '{}',
  actor_id int,
  created_at timestamptz not null default now()
);
create index if not exists promotion_events_case_idx on promotion_events(case_id, id);
create index if not exists promotion_events_school_idx on promotion_events(school_id);

create table if not exists exam_mark_history (
  id bigserial primary key,
  school_id int not null,
  exam_id int not null,
  student_id int not null,
  subject_id int not null,
  old_marks numeric(5,1),
  new_marks numeric(5,1),
  old_max numeric(5,1),
  new_max numeric(5,1),
  old_remarks text not null default '',
  new_remarks text not null default '',
  changed_by int,
  changed_at timestamptz not null default now()
);
create index if not exists exam_mark_history_student_idx on exam_mark_history(student_id, exam_id);
create index if not exists exam_mark_history_school_idx on exam_mark_history(school_id);

alter table result_holds enable row level security;
alter table promotion_cases enable row level security;
alter table promotion_events enable row level security;
alter table exam_mark_history enable row level security;

create or replace function promotion_log_append_only() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'insufficient_privilege';
end $$;
drop trigger if exists promotion_events_append_only on promotion_events;
create trigger promotion_events_append_only before update or delete on promotion_events for each row execute function promotion_log_append_only();
drop trigger if exists exam_mark_history_append_only on exam_mark_history;
create trigger exam_mark_history_append_only before update or delete on exam_mark_history for each row execute function promotion_log_append_only();

-- A mark changed after publication keeps its published value on record.
create or replace function exam_marks_history() returns trigger language plpgsql as $$
begin
  insert into exam_mark_history (school_id, exam_id, student_id, subject_id, old_marks, new_marks, old_max, new_max, old_remarks, new_remarks, changed_by)
  select e.school_id, e.id, new.student_id, new.subject_id, old.marks, new.marks, old.max_marks, new.max_marks, old.remarks, new.remarks, new.entered_by
  from exams e where e.id = new.exam_id and e.published_at is not null;
  return null;
end $$;
drop trigger if exists exam_marks_history on exam_marks;
create trigger exam_marks_history after update on exam_marks for each row
  when (old.marks is distinct from new.marks or old.max_marks is distinct from new.max_marks) execute function exam_marks_history();

-- A student who leaves drops out of promotion: 0031 cancels a place that has not started, this closes the open case.
-- Someone already placed in a class that has started keeps that history.
create or replace function students_promotion_left() returns trigger language plpgsql as $$
begin
  if new.status = 'active' or new.status is not distinct from old.status then return null; end if;
  with closed as (
    update promotion_cases p set state = case when new.status = 'graduated' then 'graduated' else 'excluded' end,
      reason_code = new.status, to_enrollment_id = null, to_section_id = null, flag = null, flag_reason = '',
      reason = case new.status when 'graduated' then 'Completed school' when 'transferred' then 'Transferred out or withdrawn' else 'No longer enrolled' end
        || case when coalesce(new.archive_reason, '') <> '' then ': ' || new.archive_reason else '' end
    from promotion_cases o
    where o.id = p.id and p.student_id = new.id and (p.state in ('failed','review','pending','blocked','final_class')
      or (p.state in ('promoted','repeating') and exists (select 1 from student_enrollments e where e.id = p.to_enrollment_id and e.status in ('upcoming','cancelled'))))
    returning p.id, p.school_id, o.state as old_state, p.state, p.reason)
  insert into promotion_events (school_id, case_id, student_id, event, from_state, to_state, reason)
  select school_id, id, new.id, 'left', old_state, state, reason from closed;
  return null;
end $$;
drop trigger if exists students_promotion_left on students;
create trigger students_promotion_left after update of status on students for each row execute function students_promotion_left();

-- Class changes made by promotion are labelled as such in the student's history.
alter table enrollment_events drop constraint if exists enrollment_events_event_check;
alter table enrollment_events add constraint enrollment_events_event_check
  check (event in ('admitted','readmitted','transferred_in','section_changed','status_changed','promoted'));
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
    values (new.school_id, new.id, new.learner_id,
      case when current_setting('schoolpay.promoting', true) = 'on' then 'promoted' else 'section_changed' end,
      old.section_id, new.section_id, old.status, new.status);
  end if;
  -- keep the learner profile in step with the current record
  if new.retention_applied_at is null and (new.full_name is distinct from old.full_name
    or new.date_of_birth is distinct from old.date_of_birth or new.gender is distinct from old.gender) then
    update learners set full_name = new.full_name, date_of_birth = new.date_of_birth, gender = new.gender where id = new.learner_id;
  end if;
  return new;
end $$;
