-- Each school sets up its own payment methods: bank transfer, wallet transfer and automatic checkout.
-- payment_accounts replaces payment_gateways, which is kept as it was but no longer read.

create table if not exists payment_accounts (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  kind text not null check (kind in ('bank','wallet','checkout')),
  provider text not null,
  -- 'manual' for transfers. For automatic checkout it says which of the provider's systems the account belongs to.
  environment text not null check (environment in ('manual','demo','sandbox','live')),
  label text not null default '',
  -- What families and staff may see: bank, title, number, instructions, channels. Never a secret.
  details jsonb not null default '{}',
  merchant_id text not null default '',
  -- Merchant credentials, encrypted by the app (src/lib/secret-box.ts). The key is not in the database.
  secrets text,
  state text not null default 'draft' check (state in ('draft','enabled','disabled','archived')),
  -- Result of the last check of these exact details: the connection test, or a person's review of a transfer account.
  check_state text not null default 'none' check (check_state in ('none','ok','error')),
  check_message text not null default '',
  checked_at timestamptz,
  checked_by int references users(id) on delete set null,
  callbacks_confirmed_at timestamptz,
  -- Checkout order among enabled accounts: the lowest is the default, the rest are backups.
  priority int not null default 0,
  -- Set while the provider isn't answering; the account then moves behind the others.
  trouble_until timestamptz,
  replaces_id int references payment_accounts(id) on delete set null,
  legacy_gateway_id int unique,
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_accounts_id_school_key unique (id, school_id),
  constraint payment_accounts_manual check ((kind = 'checkout') = (environment <> 'manual')),
  constraint payment_accounts_enabled_checked check (state <> 'enabled' or check_state <> 'none')
);
create index if not exists payment_accounts_school_idx on payment_accounts (school_id, state, priority);
create index if not exists payment_accounts_checked_by_idx on payment_accounts (checked_by);
create index if not exists payment_accounts_created_by_idx on payment_accounts (created_by);
-- One unfinished replacement per account.
create unique index if not exists payment_accounts_one_replacement on payment_accounts (replaces_id) where state = 'draft' and replaces_id is not null;
alter table payment_accounts enable row level security;

-- Earlier gateways move over in the same order. Demo ones keep working where the demo checkout is allowed. An account whose
-- credentials were in the server's settings becomes a draft, because they have to be entered again to be stored encrypted.
insert into payment_accounts (school_id, kind, provider, environment, label, merchant_id, state, check_state, check_message, checked_at, priority, legacy_gateway_id)
select g.school_id, 'checkout', g.provider, case when g.secret_hint <> 'On the server' then 'demo' when g.mode = 'live' then 'live' else 'sandbox' end, case when g.provider in ('JazzCash','Easypaisa') then '' else g.provider end, g.merchant_id,
  case when g.secret_hint = 'On the server' then 'draft' when g.enabled and g.status = 'connected' then 'enabled' when g.status = 'connected' then 'disabled' else 'draft' end,
  case when g.secret_hint = 'On the server' then 'none' when g.status = 'connected' then 'ok' when g.status = 'error' then 'error' else 'none' end,
  case when g.secret_hint = 'On the server' then 'Enter the merchant details again.' else '' end, g.last_tested_at, g.id, g.id
from payment_gateways g where not (select is_called from payment_accounts_id_seq); -- only once: a draft the school deleted must not come back when this file runs again

-- ── Attempts keep the account they started with ─────────────────────
alter table payment_intents add column if not exists account_id int;
alter table payment_intents add column if not exists account_label text not null default '';
-- Transfers: what the family says it sent, and who checked it against the bank or wallet record.
alter table payment_intents add column if not exists transfer_ref text;
alter table payment_intents add column if not exists transfer_key text;
alter table payment_intents add column if not exists transferred_on date;
alter table payment_intents add column if not exists verified_by int references users(id) on delete set null;
alter table payment_intents add column if not exists verified_at timestamptz;
-- The family chose another method while this attempt was still open. It is still followed, but no longer blocks the invoice.
alter table payment_intents add column if not exists set_aside_at timestamptz;
do $$ begin
  alter table payment_intents add constraint payment_intents_account_same_school foreign key (account_id, school_id) references payment_accounts (id, school_id);
exception when duplicate_object then null; end $$;
create index if not exists payment_intents_account_idx on payment_intents (account_id, school_id);
create index if not exists payment_intents_verified_by_idx on payment_intents (verified_by);
-- Transfers are left out: a person checks each one against the balance, and a family may have sent money before another payment began.
drop index if exists payment_intents_one_open;
create unique index payment_intents_one_open on payment_intents (invoice_id)
  where mode in ('sandbox','live') and status in ('created','processing','review') and set_aside_at is null;
-- The database refuses to post the same transfer twice at one school, whoever confirms it.
create unique index if not exists payment_intents_transfer_once on payment_intents (school_id, transfer_key) where mode = 'manual' and status = 'succeeded';
create index if not exists payment_intents_transfer_idx on payment_intents (school_id, transfer_key) where transfer_key is not null;

create table if not exists payment_proofs (
  intent_id text primary key,
  school_id int not null references schools(id) on delete cascade,
  name text not null,
  type text not null,
  data bytea not null check (octet_length(data) between 1 and 2097152),
  created_at timestamptz not null default now(),
  constraint payment_proofs_intent_same_school foreign key (intent_id, school_id) references payment_intents (id, school_id) on delete cascade
);
create index if not exists payment_proofs_school_idx on payment_proofs (school_id);
alter table payment_proofs enable row level security;
