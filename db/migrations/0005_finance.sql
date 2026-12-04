-- Cashier day-end handovers, gateway secrets kept server-side (only a fingerprint in the DB), and expense notes.
create table if not exists cash_handovers (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  cashier_id int not null references users(id) on delete cascade,
  on_date date not null,
  expected numeric(12,2) not null,
  counted numeric(12,2) not null,
  note text not null default '',
  closed_by int references users(id),
  closed_at timestamptz not null default now(),
  unique (school_id, cashier_id, on_date)
);
alter table payment_gateways add column if not exists secret_hint text not null default '';
alter table payment_gateways add column if not exists webhook_verified boolean not null default false;
alter table payment_gateways add column if not exists last_tested_at timestamptz;
alter table expenses add column if not exists decision_note text not null default '';
alter table payments add column if not exists reversal_reason text not null default '';
