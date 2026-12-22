create table if not exists live_wallet_orders (
  intent_id text primary key references payment_intents(id) on delete cascade,
  school_id int not null references schools(id) on delete cascade,
  invoice_id int not null references invoices(id) on delete cascade,
  reference text not null unique,
  status text not null default 'pending' check (status in ('pending','paid','review')),
  checked_at timestamptz not null default now(),
  provider_reference text
);
create unique index if not exists live_wallet_one_active on live_wallet_orders (invoice_id) where status in ('pending','review');
alter table live_wallet_orders enable row level security;

alter table payment_intents drop constraint if exists payment_intents_settled_via_check;
alter table payment_intents add constraint payment_intents_settled_via_check
  check (settled_via in ('simulator','webhook','reconciliation','wallet_inquiry','notification','status_check','review','staff')); -- the last four come from 0037 and 0038; files run again on each db:migrate
