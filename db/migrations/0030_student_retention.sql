alter table students add column if not exists retention_hold boolean not null default false;
alter table students add column if not exists retention_applied_at timestamptz;
create index if not exists students_retention_candidates on students (school_id, archived_at, id)
  where archived_at is not null and not retention_hold and retention_applied_at is null;

-- Retention changes a tenant enrollment without changing the shared learner profile.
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
  if new.retention_applied_at is null and (new.full_name is distinct from old.full_name
    or new.date_of_birth is distinct from old.date_of_birth or new.gender is distinct from old.gender) then
    update learners set full_name = new.full_name, date_of_birth = new.date_of_birth, gender = new.gender where id = new.learner_id;
  end if;
  return new;
end $$;
