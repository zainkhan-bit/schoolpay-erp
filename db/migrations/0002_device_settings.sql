-- Device sync settings and the student/staff an exception belongs to.
alter table biometric_devices add column if not exists sync_interval_min int not null default 5;
alter table biometric_devices add column if not exists consent_confirmed boolean not null default true;
alter table attendance_exceptions add column if not exists student_id int references students(id) on delete set null;
alter table attendance_exceptions add column if not exists employee_id int references employees(id) on delete set null;
