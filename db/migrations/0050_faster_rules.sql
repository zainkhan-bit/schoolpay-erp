-- The same rules, answered faster. Every page asks these questions several times, some once per row. Written in SQL, PostgreSQL planned
-- them again for each statement, which took longer than finding the answer. PL/pgSQL keeps the plan for the life of the connection.

-- The children of the signed-in parent, or the signed-in student. Two short lookups by login instead of a walk through the whole school.
create or replace function app_family_students() returns int[] language plpgsql stable security definer set search_path from current as $$
begin
  return (select coalesce(array_agg(mine.id), '{}') from (
    select s.id from students s where s.school_id = app_school() and s.user_id = app_user()
    union
    select s.id from guardians g join students s on s.guardian_id = g.id where g.user_id = app_user() and s.school_id = app_school()) mine);
end $$;
create or replace function app_family_guardians() returns int[] language plpgsql stable security definer set search_path from current as $$
begin
  return (select coalesce(array_agg(mine.id), '{}') from (
    select g.id from guardians g where g.school_id = app_school() and g.user_id = app_user()
    union
    select g.id from students s join guardians g on g.id = s.guardian_id where s.user_id = app_user() and g.school_id = app_school()) mine);
end $$;

-- Who is responsible for a section on a day. The rules are those of 0035, word for word.
create or replace function standing_teacher_on(p_section int, p_on date) returns int language plpgsql stable as $$
begin
  return (
    select a.employee_id from teacher_assignments a join sections s on s.id = p_section
    where (a.section_id = s.id or a.class_id = s.class_id)
      and ((a.kind = 'section_teacher' and a.section_id = s.id) or (a.kind = 'class_teacher' and a.all_sections))
      and assignment_covers(a, p_on)
    order by (a.kind = 'section_teacher') desc, a.starts_on desc, a.id desc limit 1);
end $$;
create or replace function section_teacher_on(p_section int, p_on date) returns int language plpgsql stable as $$
begin
  return coalesce((
    select a.employee_id from teacher_assignments a join sections s on s.id = p_section join classes c on c.id = s.class_id
    where a.school_id = c.school_id and a.kind in ('full_day','substitute')
      and (a.section_id = s.id or (a.section_id is null and (a.class_id = s.class_id or a.class_id is null)))
      and (a.replaces_id is null or a.replaces_id = standing_teacher_on(p_section, p_on))
      and assignment_covers(a, p_on)
    order by (a.kind = 'substitute') desc, (a.section_id is not null) desc, a.id desc limit 1), standing_teacher_on(p_section, p_on));
end $$;
create or replace function teaches_section(p_employee int, p_section int, p_on date) returns boolean language plpgsql stable as $$
begin
  return coalesce(standing_teacher_on(p_section, p_on) = p_employee, false)
    or exists (select 1 from section_subjects ss where ss.section_id = p_section and ss.teacher_id = p_employee)
    or exists (select 1 from teacher_assignments a join sections s on s.class_id = a.class_id where s.id = p_section and a.kind = 'class_teacher' and a.employee_id = p_employee and assignment_covers(a, p_on));
end $$;
create or replace function acts_for_section(p_employee int, p_section int, p_on date) returns boolean language plpgsql stable as $$
begin
  return teaches_section(p_employee, p_section, p_on)
    or coalesce(section_teacher_on(p_section, p_on) = p_employee, false)
    or exists (select 1 from cover_assignments ca join timetable_slots ts on ts.id = ca.slot_id where ts.section_id = p_section and ca.cover_teacher_id = p_employee and ca.on_date = p_on);
end $$;
