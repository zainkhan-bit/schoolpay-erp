-- Month-end fee close: dated movements of what families owe, corrections with a date and a reason, and approved months that stay as they were.

-- ── The school's own calendar ───────────────────────────────────────
-- Cash book entries were dated with the server's day (UTC), so money taken before 5 in the morning in Pakistan fell on the day before.
create or replace function school_zone(p_school int) returns text language plpgsql stable as $$
declare z text;
begin
  select value->>'timezone' into z from school_settings where school_id = p_school and key = 'localization';
  perform now() at time zone coalesce(z, 'Asia/Karachi');
  return coalesce(z, 'Asia/Karachi');
exception when invalid_parameter_value then return 'Asia/Karachi';
end $$;
create or replace function school_today(p_school int) returns date language sql stable as $$ select (now() at time zone school_zone(p_school))::date $$;

-- ── Corrections to an invoice ───────────────────────────────────────
-- `amount` is the change in what the family owes. The invoice is never rewritten silently: the figure that was billed can always be worked out.
create table if not exists invoice_adjustments (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  invoice_id int not null,
  student_id int not null,
  kind text not null check (kind in ('discount','late_fee','charge','cancel')),
  amount numeric(12,2) not null check (amount <> 0 and (kind = 'charge') = (amount > 0)),
  reason text not null check (length(btrim(reason)) >= 5),
  effective_on date not null,
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (invoice_id, school_id) references invoices (id, school_id) on delete cascade,
  foreign key (student_id, school_id) references students (id, school_id) on delete cascade
);
create index if not exists invoice_adjustments_invoice_idx on invoice_adjustments (invoice_id);
create index if not exists invoice_adjustments_school_idx on invoice_adjustments (school_id, effective_on);
create index if not exists invoice_adjustments_student_idx on invoice_adjustments (student_id);
create index if not exists invoice_adjustments_by_idx on invoice_adjustments (created_by);

-- ── Months ──────────────────────────────────────────────────────────
create table if not exists fee_months (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  status text not null default 'draft' check (status in ('draft','ready','closed')),
  version int not null default 0,
  fingerprint text not null default '',
  carried jsonb not null default '{}',
  note text not null default '',
  prepared_by int references users(id) on delete set null,
  prepared_at timestamptz,
  approved_by int references users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (school_id, month),
  unique (id, school_id)
);
create index if not exists fee_months_prepared_idx on fee_months (prepared_by);
create index if not exists fee_months_approved_idx on fee_months (approved_by);
-- What was approved, kept for good. A month that is reopened and approved again gets another version next to the first.
create table if not exists fee_month_versions (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  fee_month_id int not null,
  version int not null,
  figures jsonb not null,
  issues jsonb not null,
  carried jsonb not null,
  detail jsonb not null,
  note text not null default '',
  timezone text not null,
  prepared_by int, prepared_name text not null, prepared_at timestamptz not null,
  approved_by int, approved_name text not null, approved_at timestamptz not null default now(),
  foreign key (fee_month_id, school_id) references fee_months (id, school_id) on delete cascade,
  unique (fee_month_id, version)
);
create index if not exists fee_month_versions_school_idx on fee_month_versions (school_id);
create table if not exists fee_month_events (
  id bigserial primary key,
  school_id int not null references schools(id) on delete cascade,
  fee_month_id int not null,
  action text not null check (action in ('submitted','returned','withdrawn','approved','reopened')),
  reason text not null default '',
  user_id int, user_name text not null,
  created_at timestamptz not null default now(),
  foreign key (fee_month_id, school_id) references fee_months (id, school_id) on delete cascade,
  check (action not in ('returned','reopened') or length(btrim(reason)) >= 5)
);
create index if not exists fee_month_events_month_idx on fee_month_events (fee_month_id);
create index if not exists fee_month_events_school_idx on fee_month_events (school_id);

create or replace function never_changed() returns trigger language plpgsql as $$
begin raise exception '% rows are never changed', tg_table_name using errcode = 'check_violation'; end $$;
drop trigger if exists fee_month_versions_fixed on fee_month_versions;
create trigger fee_month_versions_fixed before update on fee_month_versions for each row execute function never_changed();
drop trigger if exists fee_month_events_fixed on fee_month_events;
create trigger fee_month_events_fixed before update on fee_month_events for each row execute function never_changed();

-- ── A closed month takes no new entries ─────────────────────────────
create or replace function closed_month_guard() returns trigger language plpgsql as $$
declare d date; last_closed date;
begin
  if tg_table_name = 'payments' then d := (new.received_at at time zone school_zone(new.school_id))::date;
  elsif tg_table_name = 'cash_book' then d := new.entry_date;
  elsif tg_table_name = 'invoices' then d := new.issued_on;
  else d := new.effective_on; end if;
  if d >= date_trunc('month', school_today(new.school_id))::date then return new; end if;
  -- An approval takes the same lock for itself, so an entry can't slip in while the figures are being fixed.
  perform pg_advisory_xact_lock_shared(hashtext('schoolpay.fee_month'), new.school_id);
  select max(month) into last_closed from fee_months where school_id = new.school_id and status = 'closed';
  if last_closed is not null and d < (last_closed + interval '1 month')::date then
    raise exception 'The fee month of % is closed', to_char(d, 'YYYY-MM') using errcode = 'check_violation', constraint = 'closed_month';
  end if;
  return new;
end $$;
drop trigger if exists payments_closed_month on payments;
create trigger payments_closed_month before insert or update of received_at on payments for each row execute function closed_month_guard();
drop trigger if exists cash_book_closed_month on cash_book;
create trigger cash_book_closed_month before insert or update of entry_date, amount, direction on cash_book for each row execute function closed_month_guard();
drop trigger if exists invoices_closed_month on invoices;
create trigger invoices_closed_month before insert or update of issued_on on invoices for each row execute function closed_month_guard();
drop trigger if exists invoice_adjustments_closed_month on invoice_adjustments;
create trigger invoice_adjustments_closed_month before insert or update on invoice_adjustments for each row execute function closed_month_guard();

-- ── Every change of what families owe, with its day ─────────────────
create or replace function fee_movements(p_school int, p_zone text)
returns table (kind text, invoice_id int, student_id int, day date, amount numeric, ref text, ref_id int) language sql stable as $$
  with adj as (
    select a.invoice_id, sum(a.amount) filter (where a.kind = 'charge') as charge, sum(a.amount) filter (where a.kind = 'discount') as discount,
      sum(a.amount) filter (where a.kind = 'late_fee') as late_fee, bool_or(a.kind = 'cancel') as cancelled
    from invoice_adjustments a where a.school_id = p_school group by a.invoice_id),
  inv as (
    select i.id, i.student_id, i.invoice_no, i.kind, i.issued_on, i.amount - coalesce(a.charge, 0) as billed, i.discount + coalesce(a.discount, 0) as discount, i.fine - coalesce(a.late_fee, 0) as fine,
      coalesce((i.fine_applied_at at time zone p_zone)::date, i.issued_on) as fine_on
    from invoices i left join adj a on a.invoice_id = i.id where i.school_id = p_school and (i.status <> 'void' or a.cancelled))
  select case when kind = 'opening' then 'brought' else 'fees' end, id, student_id, issued_on, billed, invoice_no, id from inv where billed <> 0
  union all select 'discounts', id, student_id, issued_on, -discount, invoice_no, id from inv where discount <> 0
  union all select 'late_fees', id, student_id, fine_on, fine, invoice_no, id from inv where fine <> 0
  union all select 'adjustments', a.invoice_id, a.student_id, a.effective_on, a.amount, i.invoice_no, a.id from invoice_adjustments a join inv i on i.id = a.invoice_id where a.school_id = p_school
  union all select 'collections', p.invoice_id, p.student_id, (p.received_at at time zone p_zone)::date, -p.amount, p.receipt_no, p.id from payments p join inv i on i.id = p.invoice_id where p.school_id = p_school and p.status in ('completed','refunded','reversed')
  union all select 'refunds', p.invoice_id, p.student_id, (coalesce(r.confirmed_at, r.created_at) at time zone p_zone)::date, r.amount, p.receipt_no, r.id from refunds r join payments p on p.id = r.payment_id join inv i on i.id = p.invoice_id where r.school_id = p_school and r.status = 'paid'
  union all select 'reversals', p.invoice_id, p.student_id, b.entry_date, b.amount, p.receipt_no, p.id from cash_book b join payments p on p.id = b.ref_id and p.school_id = p_school and p.status = 'reversed' join inv i on i.id = p.invoice_id where b.school_id = p_school and b.ref_type = 'reversal'
$$;

-- ── Isolation ───────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['invoice_adjustments','fee_months','fee_month_versions','fee_month_events'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists app_school_rows on %I', t);
    execute format('drop policy if exists app_family on %I', t);
    if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
      execute format('create policy app_school_rows on %I to schoolpay_app using (school_id = (select app_school())) with check (school_id = (select app_school()))', t);
      if t = 'invoice_adjustments' then
        create policy app_family on invoice_adjustments as restrictive to schoolpay_app using (not (select app_is_family()) or student_id = any ((select app_family_students())::int[]));
      else
        execute format('create policy app_family on %I as restrictive to schoolpay_app using (not (select app_is_family()))', t);
      end if;
      -- Approved figures and history can be added and read by the app, never changed or removed.
      execute format('revoke all on %I from schoolpay_app', t);
      execute format('grant select, insert%s on %I to schoolpay_app', case when t = 'fee_months' then ', update' else '' end, t);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    grant usage, select on sequence invoice_adjustments_id_seq, fee_months_id_seq, fee_month_versions_id_seq, fee_month_events_id_seq to schoolpay_app;
    grant execute on function school_zone(int), school_today(int), fee_movements(int, text) to schoolpay_app;
  end if;
end $$;
