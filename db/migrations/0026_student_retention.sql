alter table students add column retention_hold boolean not null default false;
alter table students add column retention_applied_at timestamptz;
create index students_retention_candidates on students (school_id, archived_at, id)
  where archived_at is not null and not retention_hold and retention_applied_at is null;
