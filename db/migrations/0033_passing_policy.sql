-- Each school sets its own passing percentage per academic year.
--
-- * `passing_policies` holds the percentage for a year; every change is kept in `passing_policy_changes`.
-- * Publishing an exam copies the percentage onto the exam, so a later change never re-marks a published result.
-- * Promotion cases keep the percentage each outcome was decided with.

create table if not exists passing_policies (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  academic_year_id int not null,
  percent numeric(5,2) not null check (percent > 0 and percent <= 100),
  set_by int references users(id) on delete set null,
  set_at timestamptz not null default now(),
  constraint passing_policies_one_per_year unique (academic_year_id),
  constraint passing_policies_year_same_school foreign key (academic_year_id, school_id) references academic_years(id, school_id) on delete cascade
);
create index if not exists passing_policies_school_idx on passing_policies(school_id);

create table if not exists passing_policy_changes (
  id bigserial primary key,
  school_id int not null,
  academic_year_id int not null,
  old_percent numeric(5,2),
  new_percent numeric(5,2) not null,
  changed_by int,
  changed_at timestamptz not null default now()
);
create index if not exists passing_policy_changes_year_idx on passing_policy_changes(academic_year_id, id);

alter table passing_policies enable row level security;
alter table passing_policy_changes enable row level security;

create or replace function passing_policy_history() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.percent = old.percent then return null; end if;
  insert into passing_policy_changes (school_id, academic_year_id, old_percent, new_percent, changed_by)
  values (new.school_id, new.academic_year_id, case when tg_op = 'UPDATE' then old.percent end, new.percent, new.set_by);
  return null;
end $$;
drop trigger if exists passing_policy_history on passing_policies;
create trigger passing_policy_history after insert or update on passing_policies for each row execute function passing_policy_history();
drop trigger if exists passing_policy_changes_append_only on passing_policy_changes;
create trigger passing_policy_changes_append_only before update or delete on passing_policy_changes for each row execute function promotion_log_append_only();

-- The policy a published result was decided with.
alter table exams add column if not exists pass_percent numeric(5,2);
alter table exams add column if not exists pass_source text check (pass_source in ('year_policy','grading_scale'));
alter table exams add column if not exists pass_subject_rule text check (pass_subject_rule in ('review','fail','ignore'));
alter table promotion_cases add column if not exists pass_percent numeric(5,2);
alter table promotion_cases add column if not exists pass_source text;
