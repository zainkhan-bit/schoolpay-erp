import type postgres from "postgres";

export async function applyStudentRetention(db: postgres.Sql, limit = 250, schoolId: number | null = null) {
  return db.begin(async tx => {
    const [{ acquired }] = await tx<{ acquired: boolean }[]>`select pg_try_advisory_xact_lock(2626, 0) as acquired`;
    if (!acquired) return 0;
    const [{ count }] = await tx<{ count: number }[]>`
      with policies as materialized (
        select school_id, (value->>'retentionYears')::int as years from school_settings
        where key = 'security' and (${schoolId}::int is null or school_id = ${schoolId}) and value->'automaticRetention' = 'true'::jsonb
          and value->>'retentionYears' in ('3', '5', '7', '10') for share
      ), candidates as (
        select s.id from students s join policies p on p.school_id = s.school_id
        where s.archived_at <= now() - make_interval(years => p.years) and s.status <> 'active'
          and not s.retention_hold and s.retention_applied_at is null
        order by s.archived_at, s.id limit ${limit} for update of s skip locked
      ), changed as (
        update students s set full_name = 'Archived student', date_of_birth = null, address = '',
          blood_group = '', biometric_id = null, archive_reason = '', user_id = null, guardian_id = null,
          roll_no = null, retention_applied_at = now()
        from candidates c where s.id = c.id
        returning s.id, s.school_id
      ), files as (
        -- the line of the Excel file this student came from; the row stays, so the import's totals still add up
        update import_rows r set raw = '{}', data = jsonb_strip_nulls(jsonb_build_object('opening_balance', r.data->'opening_balance')), notes = '[]', source_key = 'removed:' || r.id
        from changed c where r.student_id = c.id returning r.id
      ), log as (
        insert into audit_log (school_id, action, entity, details, severity)
        select school_id, 'students.retention_applied', 'student', jsonb_build_object('count', count(*)), 'warning'
        from changed group by school_id returning id
      )
      select count(*)::int as count from changed`;
    return count;
  });
}
