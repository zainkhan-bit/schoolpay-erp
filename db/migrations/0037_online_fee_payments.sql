-- Online fee payments through a hosted gateway.
-- payment_intents holds every attempt (what a family tried to pay, and what the provider said about it);
-- payments stays the posted accounting record. The two meet only when the provider has confirmed the money.

-- ── Attempts ────────────────────────────────────────────────────────
alter table payment_intents add column if not exists mode text not null default 'demo';
alter table payment_intents add column if not exists merchant_id text not null default '';
alter table payment_intents add column if not exists reference text;
alter table payment_intents add column if not exists currency text not null default 'PKR';
alter table payment_intents add column if not exists method text not null default '';
alter table payment_intents add column if not exists expires_at timestamptz;
alter table payment_intents add column if not exists sent_at timestamptz;
alter table payment_intents add column if not exists checked_at timestamptz;
alter table payment_intents add column if not exists next_check_at timestamptz;
alter table payment_intents add column if not exists check_count int not null default 0;
alter table payment_intents add column if not exists provider_code text not null default '';
alter table payment_intents add column if not exists provider_message text not null default '';
alter table payment_intents add column if not exists confirmed_at timestamptz;
alter table payment_intents add column if not exists confirmed_amount numeric(12,2);
alter table payment_intents add column if not exists gateway_fee numeric(12,2);
alter table payment_intents add column if not exists net_amount numeric(12,2);
alter table payment_intents add column if not exists settled_on date;

alter table payment_intents drop constraint if exists payment_intents_mode_check;
alter table payment_intents add constraint payment_intents_mode_check check (mode in ('demo','sandbox','live','manual')); -- 'manual' and 'staff' below come from 0038; files run again on each db:migrate
alter table payment_intents drop constraint if exists payment_intents_currency_check;
alter table payment_intents add constraint payment_intents_currency_check check (currency = 'PKR');
alter table payment_intents drop constraint if exists payment_intents_status_check;
alter table payment_intents add constraint payment_intents_status_check
  check (status in ('created','processing','succeeded','failed','cancelled','expired','review'));
alter table payment_intents drop constraint if exists payment_intents_settled_via_check;
alter table payment_intents add constraint payment_intents_settled_via_check
  check (settled_via in ('simulator','webhook','reconciliation','wallet_inquiry','notification','status_check','review','staff'));
do $$ begin
  alter table payment_intents add constraint payment_intents_id_school_key unique (id, school_id);
exception when duplicate_table or duplicate_object then null; end $$;

-- Orders from the first wallet integration become ordinary attempts. live_wallet_orders is kept as it was, but no longer written.
update payment_intents p set
  reference = w.reference, checked_at = w.checked_at, provider_ref = coalesce(p.provider_ref, w.provider_reference),
  mode = case when (select g.mode from payment_gateways g where g.school_id = p.school_id and g.provider = p.gateway) = 'live' then 'live' else 'sandbox' end,
  status = case when p.status = 'succeeded' then p.status when w.status = 'review' then 'review' else 'processing' end,
  expires_at = p.created_at + interval '30 minutes'
from live_wallet_orders w where w.intent_id = p.id and p.reference is null;

create unique index if not exists payment_intents_reference_key on payment_intents (reference) where reference is not null;
-- One open gateway attempt per invoice, whoever started it, so two people can't both be sent to pay the same bill.
create unique index if not exists payment_intents_one_open on payment_intents (invoice_id)
  where mode <> 'demo' and status in ('created','processing','review');
create index if not exists payment_intents_due_check_idx on payment_intents (next_check_at) where next_check_at is not null;
create index if not exists payment_intents_school_idx on payment_intents (school_id, created_at desc);

-- ── Posted payments ─────────────────────────────────────────────────
-- The database refuses a second posting of the same confirmed money. Money above the invoice balance that staff later
-- put towards other invoices is keyed "<attempt>:extra:<invoice>".
alter table payments add column if not exists online_key text;
create unique index if not exists payments_online_key on payments (online_key) where online_key is not null;

-- ── Provider notifications ──────────────────────────────────────────
alter table payment_webhook_events add column if not exists school_id int references schools(id) on delete cascade;
alter table payment_webhook_events add column if not exists source text not null default 'webhook';
create index if not exists payment_webhook_events_school_idx on payment_webhook_events (school_id, received_at desc);

-- ── Exceptions that need a person ───────────────────────────────────
create table if not exists payment_exceptions (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  intent_id text,
  kind text not null check (kind in ('amount_mismatch','amount_unconfirmed','merchant_mismatch','currency_mismatch','reference_mismatch',
    'duplicate_reference','excess','unmatched','dispute','provider_refund','provider_reversal')),
  amount numeric(12,2) check (amount >= 0),
  provider text not null default '',
  reference text not null default '',
  detail text not null default '',
  status text not null default 'open' check (status in ('open','resolved')),
  resolution text not null default '',
  reason text not null default '',
  resolved_by int references users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint payment_exceptions_intent_same_school foreign key (intent_id, school_id) references payment_intents (id, school_id) on delete cascade,
  constraint payment_exceptions_reasoned check (status = 'open' or length(btrim(reason)) >= 5)
);
create unique index if not exists payment_exceptions_once on payment_exceptions (intent_id, kind) where status = 'open' and intent_id is not null;
create unique index if not exists payment_exceptions_unmatched_once on payment_exceptions (school_id, provider, reference) where kind = 'unmatched';
create index if not exists payment_exceptions_school_idx on payment_exceptions (school_id, status, created_at desc);
create index if not exists payment_exceptions_intent_idx on payment_exceptions (intent_id, school_id);
create index if not exists payment_exceptions_resolver_idx on payment_exceptions (resolved_by);
alter table payment_exceptions enable row level security;

insert into payment_exceptions (school_id, intent_id, kind, amount, provider, reference, detail)
select p.school_id, p.id, 'amount_unconfirmed', p.amount, p.gateway, p.reference, 'Held for review by the earlier wallet checkout.'
from payment_intents p where p.status = 'review' and not exists (select 1 from payment_exceptions e where e.intent_id = p.id);

-- ── Refunds ─────────────────────────────────────────────────────────
-- A refund of money that was never posted to an invoice points at the exception instead of a payment.
-- provider_status is empty for counter payments; "approved" now means approved but not yet confirmed by the provider.
alter table refunds alter column payment_id drop not null;
alter table refunds add column if not exists exception_id int references payment_exceptions(id) on delete cascade;
alter table refunds add column if not exists provider_status text not null default '';
alter table refunds add column if not exists provider_ref text not null default '';
alter table refunds add column if not exists provider_note text not null default '';
alter table refunds add column if not exists sent_at timestamptz;
alter table refunds add column if not exists confirmed_at timestamptz;
alter table refunds add column if not exists confirmed_by int references users(id) on delete set null;
alter table refunds drop constraint if exists refunds_provider_status_check;
alter table refunds add constraint refunds_provider_status_check check (provider_status in ('','sending','unknown','failed','manual','confirmed'));
alter table refunds drop constraint if exists refunds_target_check;
alter table refunds add constraint refunds_target_check check (num_nonnulls(payment_id, exception_id) = 1);
create index if not exists refunds_exception_idx on refunds (exception_id) where exception_id is not null;
create index if not exists refunds_confirmed_by_idx on refunds (confirmed_by);
create unique index if not exists refunds_one_per_exception on refunds (exception_id) where exception_id is not null and status in ('pending','approved');
