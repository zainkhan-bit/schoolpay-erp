-- Results published before exams kept their own passing percentage (0033) have no percentage on them.
-- Put it back only where the school's own records name the rule in force at publication:
--   1. the audit entry written when the exam was published, or
--   2. the append-only history of the year's percentage, read at the moment of publication, with a subject rule not edited since.
-- Every other exam stays empty. The app shows its original threshold as unavailable and asks staff to review it.
-- Safe to run again: an exam that has a percentage is never touched, and each recovery is audited once.
with legacy as (
  select id, school_id, academic_year_id, published_at from exams where status = 'published' and pass_percent is null and pass_subject_rule is null and published_at is not null
), audited as (
  select distinct on (e.id) e.id, (a.details->>'passPercent')::numeric as percent, a.details->>'passSource' as source, a.details->>'subjectRule' as rule, 'publication audit entry' as evidence
  from legacy e join audit_log a on a.school_id = e.school_id and a.action = 'exam.published' and a.entity = 'exam' and a.entity_id = e.id::text
    and a.created_at between e.published_at - interval '1 minute' and e.published_at + interval '5 minutes'
  where jsonb_typeof(a.details->'passPercent') = 'number' and a.details->>'passSource' in ('year_policy','grading_scale') and a.details->>'subjectRule' in ('review','fail','ignore')
  order by e.id, a.id desc
), history as (
  select e.id, c.new_percent as percent, 'year_policy' as source, coalesce(s.value->>'subjectRule', 'review') as rule, 'history of the year''s percentage' as evidence
  from legacy e
  cross join lateral (select new_percent from passing_policy_changes where academic_year_id = e.academic_year_id and school_id = e.school_id and changed_at <= e.published_at order by id desc limit 1) c
  left join school_settings s on s.school_id = e.school_id and s.key = 'promotion'
  where (s.school_id is null or s.updated_at <= e.published_at) and coalesce(s.value->>'subjectRule', 'review') in ('review','fail','ignore')
), found as (
  select * from audited where percent > 0 and percent <= 100
  union all
  select * from history where id not in (select id from audited)
), saved as (
  update exams e set pass_percent = f.percent, pass_source = f.source, pass_subject_rule = f.rule from found f where e.id = f.id
  returning e.id, e.school_id, e.pass_percent, e.pass_subject_rule, f.evidence
)
insert into audit_log (school_id, action, entity, entity_id, details, severity)
select school_id, 'exam.policy_recovered', 'exam', id::text, jsonb_build_object('passPercent', pass_percent, 'subjectRule', pass_subject_rule, 'evidence', evidence), 'warning' from saved;
