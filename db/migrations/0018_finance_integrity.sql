-- Financial integrity, enforced by the database so no code path can get it wrong:
-- * tenant-consistent references (a payment can only point at an invoice and student of the same school),
-- * sane amounts (no negative balances, no over-payment),
-- * idempotent counter payments and gateway webhooks,
-- * an append-only finance event log written by triggers,
-- * immutable payment facts (amount, receipt, student, invoice can never be edited afterwards).

-- ── Tenant-consistent references ────────────────────────────────────
do $$ begin
  alter table students add constraint students_id_school_key unique (id, school_id);
exception when duplicate_table or duplicate_object then null; end $$;
do $$ begin
  alter table guardians add constraint guardians_id_school_key unique (id, school_id);
exception when duplicate_table or duplicate_object then null; end $$;
do $$ begin
  alter table invoices add constraint invoices_id_school_key unique (id, school_id);
exception when duplicate_table or duplicate_object then null; end $$;
do $$ begin
  alter table payments add constraint payments_id_school_key unique (id, school_id);
exception when duplicate_table or duplicate_object then null; end $$;

do $$
declare c record;
begin
  for c in select * from (values
    ('invoices', 'invoices_student_same_school', '(student_id, school_id) references students(id, school_id)'),
    ('payments', 'payments_student_same_school', '(student_id, school_id) references students(id, school_id)'),
    ('payments', 'payments_invoice_same_school', '(invoice_id, school_id) references invoices(id, school_id)'),
    ('refunds', 'refunds_payment_same_school', '(payment_id, school_id) references payments(id, school_id)'),
    ('concessions', 'concessions_student_same_school', '(student_id, school_id) references students(id, school_id)'),
    ('attendance', 'attendance_student_same_school', '(student_id, school_id) references students(id, school_id)'),
    ('students', 'students_guardian_same_school', '(guardian_id, school_id) references guardians(id, school_id)'),
    ('payment_intents', 'payment_intents_invoice_same_school', '(invoice_id, school_id) references invoices(id, school_id)'),
    ('student_leave', 'student_leave_student_same_school', '(student_id, school_id) references students(id, school_id)')
  ) as t(tbl, name, def) loop
    if not exists (select 1 from pg_constraint where conname = c.name) then
      execute format('alter table %I add constraint %I foreign key %s not valid', c.tbl, c.name, c.def);
      execute format('alter table %I validate constraint %I', c.tbl, c.name);
    end if;
  end loop;
end $$;

-- ── Amount rules ────────────────────────────────────────────────────
do $$
declare c record;
begin
  for c in select * from (values
    ('invoices', 'invoices_amounts_check', 'check (amount >= 0 and discount >= 0 and discount <= amount and fine >= 0 and paid >= 0 and paid <= amount - discount + fine + 0.01)'),
    ('payments', 'payments_amount_check', 'check (amount > 0)'),
    ('refunds', 'refunds_amount_check', 'check (amount > 0)'),
    ('payment_intents', 'payment_intents_amount_check', 'check (amount > 0)'),
    ('concessions', 'concessions_percent_check', 'check (percent >= 0 and percent <= 100)'),
    ('expenses', 'expenses_amount_check', 'check (amount > 0)'),
    ('cash_book', 'cash_book_amount_check', 'check (amount > 0)')
  ) as t(tbl, name, def) loop
    if not exists (select 1 from pg_constraint where conname = c.name) then
      execute format('alter table %I add constraint %I %s not valid', c.tbl, c.name, c.def);
      execute format('alter table %I validate constraint %I', c.tbl, c.name);
    end if;
  end loop;
end $$;

-- ── Idempotency ─────────────────────────────────────────────────────
-- A counter payment form carries a one-time key; replaying the same submit returns the first receipt.
create table if not exists payment_requests (
  school_id int not null references schools(id) on delete cascade,
  key text not null check (length(key) between 16 and 80),
  receipt_no text,
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (school_id, key)
);

alter table payment_intents drop constraint if exists payment_intents_status_check;
-- 'review' is used from 0037 on; it is listed here because every migration file runs again on each db:migrate.
alter table payment_intents add constraint payment_intents_status_check check (status in ('created','processing','succeeded','failed','cancelled','expired','review'));
alter table payment_intents add column if not exists provider_ref text;
alter table payment_intents add column if not exists settled_via text check (settled_via in ('simulator','webhook','reconciliation'));
create unique index if not exists payment_intents_provider_ref_key on payment_intents(gateway, provider_ref) where provider_ref is not null;
create unique index if not exists payments_one_per_intent on payment_intents(payment_id) where payment_id is not null;

-- Every webhook call is stored once (by provider event id) before it is acted on.
create table if not exists payment_webhook_events (
  id bigserial primary key,
  provider text not null,
  event_id text not null,
  intent_id text,
  signature_ok boolean not null,
  outcome text not null default 'received',
  payload jsonb not null default '{}',
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_id)
);

-- ── Append-only finance event log ───────────────────────────────────
create table if not exists finance_events (
  id bigserial primary key,
  school_id int not null,
  entity text not null check (entity in ('invoice','payment','refund')),
  entity_id int not null,
  event text not null,
  amount numeric(12,2),
  before jsonb,
  after jsonb,
  db_user text not null default current_user,
  created_at timestamptz not null default now()
);
create index if not exists finance_events_entity_idx on finance_events(school_id, entity, entity_id, created_at);

create or replace function finance_log() returns trigger language plpgsql as $$
declare ent text := case tg_table_name when 'invoices' then 'invoice' when 'payments' then 'payment' else 'refund' end;
begin
  if tg_op = 'INSERT' then
    insert into finance_events (school_id, entity, entity_id, event, amount, after)
    values (new.school_id, ent, new.id, 'created', new.amount, to_jsonb(new));
  elsif tg_op = 'UPDATE' then
    if to_jsonb(new) is distinct from to_jsonb(old) then
      insert into finance_events (school_id, entity, entity_id, event, amount, before, after)
      values (new.school_id, ent, new.id,
        case when new.status is distinct from old.status then 'status:' || new.status else 'updated' end,
        new.amount, to_jsonb(old), to_jsonb(new));
    end if;
  else
    insert into finance_events (school_id, entity, entity_id, event, amount, before)
    values (old.school_id, ent, old.id, 'deleted', old.amount, to_jsonb(old));
  end if;
  return null;
end $$;

drop trigger if exists invoices_finance_log on invoices;
create trigger invoices_finance_log after insert or update or delete on invoices for each row execute function finance_log();
drop trigger if exists payments_finance_log on payments;
create trigger payments_finance_log after insert or update or delete on payments for each row execute function finance_log();
drop trigger if exists refunds_finance_log on refunds;
create trigger refunds_finance_log after insert or update or delete on refunds for each row execute function finance_log();

-- The log itself cannot be edited or deleted row by row.
create or replace function finance_events_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'finance_events is append-only' using errcode = 'insufficient_privilege';
end $$;
drop trigger if exists finance_events_append_only on finance_events;
create trigger finance_events_append_only before update or delete on finance_events for each row execute function finance_events_append_only();

-- Payment facts are fixed once written; corrections go through reversal or refund.
create or replace function payments_immutable() returns trigger language plpgsql as $$
begin
  if new.amount is distinct from old.amount or new.receipt_no is distinct from old.receipt_no
     or new.student_id is distinct from old.student_id or new.school_id is distinct from old.school_id
     or new.method is distinct from old.method or new.received_at is distinct from old.received_at
     or (old.invoice_id is not null and new.invoice_id is distinct from old.invoice_id) then
    raise exception 'Recorded payments cannot be edited; reverse or refund instead (receipt %)', old.receipt_no using errcode = 'check_violation';
  end if;
  if old.status in ('reversed','refunded') and new.status is distinct from old.status then
    raise exception 'A % payment cannot change status (receipt %)', old.status, old.receipt_no using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists payments_immutable on payments;
create trigger payments_immutable before update on payments for each row execute function payments_immutable();

-- Late fees: track when a fine was applied so it is never charged twice.
alter table invoices add column if not exists fine_applied_at timestamptz;

alter table payment_requests enable row level security;
alter table payment_webhook_events enable row level security;
alter table finance_events enable row level security;
