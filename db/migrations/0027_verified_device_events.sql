alter table vehicles add column if not exists verified_ping_at timestamptz;
alter table biometric_devices add column if not exists verified_import_at timestamptz;
create table if not exists device_events (
  id bigserial primary key,
  school_id integer not null references schools(id) on delete cascade,
  device_kind text not null check (device_kind in ('gps', 'biometric')),
  device_identifier text not null,
  external_id text not null,
  observed_at timestamptz not null,
  received_at timestamptz not null default now(),
  outcome text not null default 'received',
  unique (school_id, device_kind, device_identifier, external_id)
);
alter table device_events enable row level security;
create table if not exists biometric_staff_links (
  device_id integer not null references biometric_devices(id) on delete cascade,
  person_code text not null,
  employee_id integer not null references employees(id) on delete cascade,
  primary key (device_id, person_code)
);
alter table biometric_staff_links enable row level security;
