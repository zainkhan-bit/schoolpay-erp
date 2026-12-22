-- Demo data for the newer modules (demo requests, student leave and transfers,
-- cover planner, cash handovers, online payments and webhooks, device events,
-- scheduled reports, tenant backups and restores, support attachments, AI chat,
-- alert settings). Run AFTER db/seed.sql. Safe to run more than once: every
-- insert is guarded, so a second run adds nothing.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "set search_path=schoolpay" -f db/demo-extras.sql
-- or: npm run db:demo-extras
begin;

create temp table demo_ref on commit drop as
select
  (select id from schools where slug = 'cedar') as school,
  (select id from schools where slug = 'beacon') as beacon,
  (select id from users where email = 'super@schoolpay.pk') as super_admin,
  (select id from users where email = 'admin@cedar.edu.pk') as admin,
  (select id from users where email = 'registrar@cedar.edu.pk') as registrar,
  (select id from users where email = 'teacher@cedar.edu.pk') as teacher,
  (select id from users where email = 'accounts@cedar.edu.pk') as accountant,
  (select id from users where email = 'hr@cedar.edu.pk') as hr,
  (select id from users where email = 'parent@cedar.edu.pk') as parent,
  (select id from users where email = 'student@cedar.edu.pk') as student_user,
  (select id from users where email = 'coordinator@cedar.edu.pk') as coordinator;
-- no demo school (e.g. a real launch database): every insert below then adds nothing
delete from demo_ref where school is null;

-- Book-a-demo and contact requests (Super Admin › Demo requests)
insert into contact_requests (kind, name, email, phone, school_name, city, preferred_date, preferred_slot, message, status, notes, handled_by, handled_at, created_at)
select v.kind, v.name, v.email, coalesce(v.phone, ''), coalesce(v.school_name, ''), coalesce(v.city, ''), current_date + v.pd, coalesce(v.slot, ''), v.message, v.status, coalesce(v.notes, ''),
  case when v.status <> 'new' then r.super_admin end, case when v.status <> 'new' then now() - interval '1 day' * v.ago / 2 end,
  now() - interval '1 day' * v.ago
from demo_ref r, (values
  ('demo', 'Asma Farooq', 'asma.farooq@lacasschool.pk', '+92 300 4412876', 'Lahore Grammar Academy', 'Lahore', 2, 'Morning (9 am – 12 pm)', 'We have 900 students on two campuses and want to move fee collection online.', 'new', null, 1),
  ('demo', 'Bilal Chaudhry', 'principal@greenfields.edu.pk', '+92 321 5530112', 'Greenfields Public School', 'Faisalabad', 4, 'Afternoon (12 – 3 pm)', 'Interested in attendance with biometric devices and the parent app.', 'scheduled', 'Zoom link sent. Show biometric sync and parent fee payment.', 3),
  ('demo', 'Saima Rehman', 'saima@thecitycollege.pk', '+92 333 7781204', 'The City College', 'Karachi', -3, 'Evening (3 – 6 pm)', 'Need exams, report cards and transport tracking.', 'done', 'Demo done. Sent Growth plan pricing.', 9),
  ('contact', 'Usman Tariq', 'usman.tariq@gmail.com', '+92 345 2210987', 'Al-Huda Montessori', 'Rawalpindi', null, null, 'Do you support Urdu report cards?', 'new', null, 0),
  ('contact', 'Mehwish Iqbal', 'accounts@sunrise.edu.pk', '+92 61 4512090', 'Sunrise School System', 'Multan', null, null, 'Can we import our old fee records from Excel?', 'closed', 'Replied by email with the import template.', 6)
) as v(kind, name, email, phone, school_name, city, pd, slot, message, status, notes, ago)
where not exists (select 1 from contact_requests c where c.email = v.email);

-- Student leave (Parent › Leave, Teacher/Coordinator approval)
insert into student_leave (school_id, student_id, from_date, to_date, reason, status, requested_by, decided_by, created_at)
select r.school, s.id, current_date + v.f, current_date + v.t, v.reason, v.status, coalesce(s.parent_user, r.parent),
  case when v.status <> 'pending' then r.teacher end, now() - interval '1 day' * v.ago
from demo_ref r
cross join lateral (values
  (0, 1, 2, 'Family wedding in Sialkot', 'pending', 0),
  (1, -6, -5, 'Fever, doctor advised rest', 'approved', 7),
  (2, 3, 3, 'Dental appointment', 'pending', 1),
  (3, -12, -10, 'Travel to Karachi', 'rejected', 14)
) as v(n, f, t, reason, status, ago)
cross join lateral (
  select st.id, (select u.id from users u where u.email = 'parent@cedar.edu.pk' and st.full_name = 'Ayesha Malik') as parent_user
  from students st where st.school_id = r.school and st.status = 'active'
  order by (st.full_name = 'Ayesha Malik') desc, st.id offset v.n limit 1
) s
where not exists (select 1 from student_leave l where l.school_id = r.school and l.reason = v.reason);

-- Campus transfer (Admin › Students › Transfer)
insert into student_transfers (school_id, student_id, kind, from_campus_id, to_campus_id, effective_on, reason, dues, created_by, created_at)
select r.school, st.id, 'transfer',
  (select id from campuses where school_id = r.school and id <> st.campus_id order by id limit 1), st.campus_id,
  current_date - 20, 'Family moved closer to the main campus', 0, r.registrar, now() - interval '20 days'
from demo_ref r
cross join lateral (select id, campus_id from students where school_id = r.school and status = 'active' and campus_id is not null order by id desc limit 1) st
where not exists (select 1 from student_transfers t where t.school_id = r.school);

-- Substitute cover for the next two school days (Admin › Cover planner)
insert into cover_assignments (school_id, slot_id, on_date, absent_teacher_id, cover_teacher_id, assigned_by, note)
select r.school, ts.id, d.day, ts.teacher_id,
  (select e.id from employees e where e.school_id = r.school and e.designation ilike '%teacher%' and e.id <> ts.teacher_id and e.status = 'active'
   and not exists (select 1 from timetable_slots o where o.teacher_id = e.id and o.day_of_week = ts.day_of_week and o.period = ts.period)
   order by e.id limit 1),
  r.admin, 'Farah Javed on approved leave'
from demo_ref r
cross join lateral (
  select g::date as day from generate_series(current_date + 1, current_date + 10, interval '1 day') g
  where extract(isodow from g) between 1 and 5 order by g limit 2
) d
join timetable_slots ts on ts.teacher_id = (select id from employees where user_id = r.teacher)
  and ts.day_of_week = extract(isodow from d.day)
on conflict (slot_id, on_date) do nothing;

-- Daily cash handover for the accountant (Accountant › Cash handover)
insert into cash_handovers (school_id, cashier_id, on_date, expected, counted, note, closed_by, closed_at)
select r.school, r.accountant, d.day, coalesce(c.total, 0),
  coalesce(c.total, 0) - case when d.n = 3 then 500 else 0 end,
  case when d.n = 3 then 'Short by Rs 500, cashier to explain' else 'Matched' end,
  r.admin, d.day + time '17:30'
from demo_ref r
cross join lateral (select g::date as day, row_number() over (order by g desc) as n
  from generate_series(current_date - 9, current_date - 1, interval '1 day') g where extract(isodow from g) between 1 and 5) d
left join lateral (select sum(p.amount) as total from payments p where p.school_id = r.school and p.method = 'cash'
  and p.status <> 'reversed' and (p.received_at at time zone 'Asia/Karachi')::date = d.day) c on true
where d.n <= 5
on conflict (school_id, cashier_id, on_date) do nothing;

-- Online payments: attempts, an exception, webhook events (Parent › Pay online, Accountant › Reconciliation)
insert into payment_intents (id, school_id, invoice_id, amount, gateway, status, created_by, created_at, provider_ref, reference, provider_message)
select 'pi_demo_' || v.n, r.school, i.id, i.amount - i.discount + i.fine - i.paid, v.gateway, v.status, r.parent, now() - interval '1 hour' * v.ago, v.ref, 'SP' || upper(substr(md5('pi_demo_' || v.n), 1, 18)), v.message
from demo_ref r
cross join lateral (values (1, 'JazzCash', 'processing', 2, 'JC-T2612-88410', ''), (2, 'Easypaisa', 'failed', 30, 'EP-99120044', 'Insufficient balance'),
  (3, 'JazzCash', 'expired', 80, null, ''), (4, 'Easypaisa', 'review', 5, 'EP-99120871', '')) as v(n, gateway, status, ago, ref, message)
cross join lateral (select * from invoices where school_id = r.school and status in ('unpaid', 'overdue') and amount - discount + fine - paid > 0
  order by id offset v.n - 1 limit 1) i
on conflict (id) do nothing;

insert into payment_exceptions (school_id, intent_id, kind, amount, provider, reference, detail)
select p.school_id, p.id, 'amount_mismatch', p.amount - 500, p.gateway, p.reference, 'The provider confirmed PKR 500 less than was asked for.'
from payment_intents p where p.id = 'pi_demo_4' and not exists (select 1 from payment_exceptions e where e.intent_id = p.id);

insert into payment_webhook_events (provider, event_id, intent_id, signature_ok, outcome, payload, received_at, processed_at)
select v.provider, v.event_id, v.intent_id, v.ok, v.outcome, v.payload::jsonb, now() - interval '1 minute' * v.ago, now() - interval '1 minute' * v.ago
from (values
  ('jazzcash', 'evt_demo_1001', 'pi_demo_1', true, 'pending', '{"status":"PENDING","pp_ResponseCode":"124"}', 110),
  ('easypaisa', 'evt_demo_1002', 'pi_demo_2', true, 'failed', '{"status":"FAILED","responseDesc":"Insufficient balance"}', 1790),
  ('jazzcash', 'evt_demo_1003', null, false, 'rejected_signature', '{"note":"signature did not match"}', 600)
) as v(provider, event_id, intent_id, ok, outcome, payload, ago)
where exists (select 1 from demo_ref)
on conflict (provider, event_id) do nothing;

insert into payment_requests (school_id, key, receipt_no, created_by, created_at)
select p.school_id, 'idem-demo-' || p.receipt_no, p.receipt_no, p.received_by, p.received_at
from demo_ref r
cross join lateral (select * from payments where school_id = r.school and status <> 'reversed' order by received_at desc limit 8) p
where not exists (select 1 from payment_requests q where q.key = 'idem-demo-' || p.receipt_no);

-- Verified device events: GPS pings and biometric punches (Admin › Devices, Transport live map)
insert into biometric_staff_links (device_id, person_code, employee_id)
select d.id, 'STF-' || lpad(e.id::text, 3, '0'), e.id
from demo_ref r
join biometric_devices d on d.school_id = r.school and d.name ilike '%staff%'
cross join lateral (select id from employees where school_id = r.school and status = 'active' order by id limit 12) e
on conflict do nothing;

insert into device_events (school_id, device_kind, device_identifier, external_id, observed_at, received_at, outcome)
select r.school, 'gps', v.gps_device_id, 'gps-demo-' || v.id || '-' || g, now() - interval '2 minutes' * g, now() - interval '2 minutes' * g + interval '3 seconds',
  case when g = 6 then 'older_reading' else 'applied' end
from demo_ref r join vehicles v on v.school_id = r.school and v.gps_device_id is not null
cross join generate_series(0, 6) g
on conflict do nothing;

insert into device_events (school_id, device_kind, device_identifier, external_id, observed_at, received_at, outcome)
select r.school, 'biometric', d.serial_no, 'bio-demo-' || l.person_code || '-' || to_char(current_date, 'YYYYMMDD'),
  (current_date + time '07:40' + interval '1 minute' * (row_number() over (order by l.person_code))) at time zone 'Asia/Karachi', now(),
  case when row_number() over (order by l.person_code) = 3 then 'manual_review' else 'applied' end
from demo_ref r
join biometric_devices d on d.school_id = r.school and d.name ilike '%staff%'
join biometric_staff_links l on l.device_id = d.id
on conflict do nothing;

insert into device_events (school_id, device_kind, device_identifier, external_id, observed_at, received_at, outcome)
select r.school, 'biometric', d.serial_no, 'bio-demo-unknown-' || to_char(current_date, 'YYYYMMDD'), now() - interval '3 hours', now() - interval '3 hours', 'unmatched_person'
from demo_ref r join biometric_devices d on d.school_id = r.school and d.name ilike '%staff%'
on conflict do nothing;

update vehicles v set verified_ping_at = coalesce(v.last_ping_at, now() - interval '2 minutes'), tracker_verified_at = coalesce(v.tracker_verified_at, now() - interval '30 days')
from demo_ref r where v.school_id = r.school and v.status = 'active' and v.verified_ping_at is null;
update biometric_devices b set verified_import_at = coalesce(b.last_sync_at, now() - interval '5 minutes')
from demo_ref r where b.school_id = r.school and b.verified_import_at is null and b.status = 'online';

-- Weekly scheduled reports (Admin › Reports › Scheduled delivery)
insert into school_settings (school_id, key, value)
select r.school, 'scheduled_report', jsonb_build_object('active', true, 'day', 'Monday', 'time', '08:00',
  'reports', jsonb_build_array('attendance', 'fees', 'admissions'), 'recipientIds', jsonb_build_array(r.admin))
from demo_ref r
on conflict do nothing;

insert into scheduled_report_runs (school_id, scheduled_for, date_from, date_to, report_keys, created_at)
select r.school, ((w.monday + time '08:00') at time zone 'Asia/Karachi'), w.monday - 7, w.monday - 1, array['attendance', 'fees', 'admissions'],
  ((w.monday + time '08:00') at time zone 'Asia/Karachi')
from demo_ref r
cross join lateral (select (date_trunc('week', current_date)::date - 7 * k) as monday from generate_series(0, 2) k) w
where ((w.monday + time '08:00') at time zone 'Asia/Karachi') < now()
on conflict (school_id, scheduled_for) do nothing;

insert into notification_deliveries (school_id, user_id, report_run_id, channel, recipient, category, title, body, link, status, attempts, created_at, sent_at)
select s.school_id, r.admin, s.id, 'email', 'admin@cedar.edu.pk', 'reports', 'Your weekly School Pay reports',
  'Reports for ' || s.date_from || ' to ' || s.date_to || ' are ready. Sign in to view them.', '/reports/scheduled/' || s.id,
  'sent', 1, s.scheduled_for, s.scheduled_for + interval '2 minutes'
from demo_ref r join scheduled_report_runs s on s.school_id = r.school
where not exists (select 1 from notification_deliveries d where d.report_run_id = s.id);

-- Tenant backups and a restore request (Admin › Settings › Backup, Super Admin › Backups)
insert into tenant_backups (school_id, requested_by, requested_at, status, storage_ref, checksum, schema_version, captured_at, verified_at, started_at, worker_note)
select r.school, r.admin, now() - interval '1 day' * v.ago, v.status,
  case when v.status = 'verified' then 'backups/cedar/' || to_char(now() - interval '1 day' * v.ago, 'YYYY-MM-DD') || '.json.gz' end,
  case when v.status = 'verified' then md5('cedar-backup-' || v.ago) end,
  case when v.status = 'verified' then '0030' end,
  case when v.status = 'verified' then now() - interval '1 day' * v.ago + interval '4 minutes' end,
  case when v.status = 'verified' then now() - interval '1 day' * v.ago + interval '6 minutes' end,
  now() - interval '1 day' * v.ago + interval '1 minute', v.note
from demo_ref r, (values (21, 'verified', 'Weekly backup'), (14, 'verified', 'Weekly backup'), (8, 'failed', 'Storage timeout, retried next run'), (7, 'verified', 'Weekly backup'), (1, 'verified', 'Before term-2 fee changes')) as v(ago, status, note)
where not exists (select 1 from tenant_backups b where b.school_id = r.school);

insert into restore_requests (school_id, backup_at, backup_id, reason, status, requested_by, created_at)
select r.school, b.captured_at, b.id, 'Fee structure for Class 5 was changed by mistake, need yesterday''s copy', 'pending', r.admin, now() - interval '2 hours'
from demo_ref r
cross join lateral (select id, captured_at from tenant_backups where school_id = r.school and status = 'verified' order by captured_at desc limit 1) b
where not exists (select 1 from restore_requests q where q.school_id = r.school);

-- Support ticket attachment (Support › ticket)
insert into support_attachments (ticket_id, name, data)
select t.id, 'jazzcash-settlement-' || to_char(current_date - 2, 'YYYY-MM-DD') || '.csv',
  convert_to('date,reference,amount,status' || chr(10) || to_char(current_date - 2, 'YYYY-MM-DD') || ',JC-T2612-77102,8500,settled' || chr(10)
    || to_char(current_date - 2, 'YYYY-MM-DD') || ',JC-T2612-77135,12000,missing' || chr(10), 'UTF8')
from support_tickets t where exists (select 1 from demo_ref) and t.subject ilike 'JazzCash settlement%'
  and not exists (select 1 from support_attachments a where a.ticket_id = t.id);

-- AI assistant conversation (Admin › AI assistant)
insert into ai_messages (school_id, user_id, role, content, created_at)
select r.school, r.admin, v.role, v.content, now() - interval '1 minute' * v.ago
from demo_ref r, (values
  ('user', 'How much fee is overdue this month and which classes have the most?', 12),
  ('assistant', 'Overdue fees are concentrated in Class 7 and Class 9. I suggest sending a reminder to those guardians and offering an instalment plan for families with three or more children.', 11),
  ('user', 'Draft a polite reminder for parents in Urdu and English.', 6),
  ('assistant', 'Dear parent, this is a gentle reminder that the fee for this month is due. Please pay at the school counter or online through JazzCash or Easypaisa. محترم والدین، براہ کرم اس ماہ کی فیس جلد ادا کریں۔ شکریہ', 5)
) as v(role, content, ago)
where not exists (select 1 from ai_messages a where a.school_id = r.school);

-- Alert preferences (Account › Notifications)
insert into notification_settings (user_id, email, whatsapp, whatsapp_number)
select u, true, w, case when w then '+923001234567' else '' end
from demo_ref r, lateral (values (r.parent, true), (r.admin, false), (r.accountant, false)) as v(u, w)
where u is not null
on conflict do nothing;

-- Online admission link for the application that needs changes
insert into application_access_tokens (token_hash, application_id, expires_at)
select md5('demo-application-token-' || a.id), a.id, now() + interval '7 days'
from demo_ref r join applications a on a.school_id = r.school and a.status = 'changes_requested'
on conflict do nothing;

commit;
