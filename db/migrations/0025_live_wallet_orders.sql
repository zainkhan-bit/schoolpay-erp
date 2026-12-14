create table live_wallet_orders (
  intent_id text primary key references payment_intents(id) on delete cascade,
  school_id int not null references schools(id) on delete cascade,
  invoice_id int not null references invoices(id) on delete cascade,
  reference text not null unique,
  status text not null default 'pending' check (status in ('pending','paid','review')),
  checked_at timestamptz not null default now(),
  provider_reference text
);
create unique index live_wallet_one_active on live_wallet_orders (invoice_id) where status in ('pending','review');
alter table live_wallet_orders enable row level security;
