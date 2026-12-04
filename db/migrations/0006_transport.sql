-- Vehicle compliance dates, drop-off point per assignment, incident type and boarding notes.
alter table vehicles add column if not exists insurance_due date;
alter table vehicles add column if not exists license_expiry date;
alter table vehicles add column if not exists emergency_contact text not null default '';
alter table transport_assignments add column if not exists drop_stop_id int references route_stops(id) on delete set null;
alter table transport_assignments add column if not exists consent boolean not null default true;
alter table trip_incidents add column if not exists kind text not null default 'other';
alter table trip_boardings add column if not exists note text not null default '';
alter table trips add column if not exists progress numeric(4,3) not null default 0;
