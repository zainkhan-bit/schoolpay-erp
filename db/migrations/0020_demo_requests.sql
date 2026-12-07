-- Demo bookings and website messages: the School Pay team works through them in the Super Admin panel.
-- Website visitors pick a city and a preferred day and time; the team tracks each request until it is done.

alter table contact_requests add column if not exists city text not null default '';
alter table contact_requests add column if not exists preferred_date date;
alter table contact_requests add column if not exists preferred_slot text not null default '';
alter table contact_requests add column if not exists status text not null default 'new';
alter table contact_requests add column if not exists notes text not null default '';
alter table contact_requests add column if not exists handled_by int references users(id) on delete set null;
alter table contact_requests add column if not exists handled_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contact_requests_status_check') then
    alter table contact_requests add constraint contact_requests_status_check check (status in ('new','scheduled','done','closed'));
  end if;
end $$;

create index if not exists contact_requests_queue_idx on contact_requests (kind, status, created_at desc);
create index if not exists contact_requests_email_idx on contact_requests (email, created_at desc);
create index if not exists contact_requests_handled_by_idx on contact_requests (handled_by);
