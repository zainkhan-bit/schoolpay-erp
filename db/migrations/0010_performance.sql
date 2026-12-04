-- Performance: index every foreign key that has no index yet (lookups, joins and cascades),
-- plus composite indexes for the hottest dashboard and timetable queries.
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as tbl, a.attname as col, c.conrelid::regclass::text || '_' || a.attname || '_fk_idx' as idx
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_namespace n on n.oid = (select relnamespace from pg_class where oid = c.conrelid)
    where c.contype = 'f' and array_length(c.conkey, 1) = 1 and n.nspname = current_schema()
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and (i.indkey::int2[])[0] = c.conkey[1])
  loop
    execute format('create index if not exists %I on %s (%I)', left(replace(r.idx, current_schema() || '.', ''), 63), r.tbl, r.col);
  end loop;
end $$;

-- clash checks: same teacher or room in the same day/period
create index if not exists timetable_teacher_slot_idx on timetable_slots (teacher_id, day_of_week, period);
create index if not exists timetable_room_slot_idx on timetable_slots (room, day_of_week, period) where room <> '';
-- finance dashboards: completed payments by school over time
create index if not exists payments_school_status_time_idx on payments (school_id, status, received_at desc);
create index if not exists invoices_school_issued_idx on invoices (school_id, issued_on);
-- staff attendance by day, notices feed, open complaints and tickets
create index if not exists staff_attendance_school_date_idx on staff_attendance (school_id, on_date);
create index if not exists notices_school_published_idx on notices (school_id, published_at desc);
create index if not exists sessions_user_expiry_idx on sessions (user_id, expires_at);
create index if not exists exam_marks_exam_subject_idx on exam_marks (exam_id, subject_id);

analyze;
