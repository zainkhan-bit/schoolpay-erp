-- "Move from Excel": a school's students, guardians, classes, fee structure and opening balances from a spreadsheet, once.

-- ── Fee invoice numbers ─────────────────────────────────────────────
-- They are unique across all schools. The next one used to be read from the highest in the table, which a school can no longer see
-- (0039), so two schools would have picked the same number. A sequence gives each invoice its own.
create sequence if not exists invoice_no_seq;
select setval('invoice_no_seq', greatest((select coalesce(max((regexp_match(invoice_no, '^INV-\d{4}-(\d{1,9})$'))[1]::bigint), 0) from invoices), (select last_value from invoice_no_seq), 1),
  exists (select 1 from invoices where invoice_no ~ '^INV-\d{4}-\d{1,9}$') or (select is_called from invoice_no_seq));
create or replace function next_invoice_no(p_year int) returns text language sql as $$
  select 'INV-' || p_year || '-' || lpad(n::text, greatest(5, length(n::text)), '0') from (select nextval('invoice_no_seq') as n) x $$;

-- What an invoice is for: fees billed in SchoolPay, or a balance the family already owed when the school moved here.
alter table invoices add column if not exists kind text not null default 'fees';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_kind_check' and conrelid = 'invoices'::regclass) then
    alter table invoices add constraint invoices_kind_check check (kind in ('fees','opening'));
  end if;
end $$;

-- ── Admission numbers ───────────────────────────────────────────────
-- A school that brings its own numbers may already use the next few hundred of its format. The old limit of 50 tries gave up too early.
create or replace function next_admission_no(p_school integer) returns text language plpgsql as $$
declare fmt text; candidate text; tries int := 0;
begin
  select coalesce(nullif(value->>'admissionFormat', ''), 'ADM-{SEQ}') into fmt from school_settings where school_id = p_school and key = 'identity';
  fmt := coalesce(fmt, 'ADM-{SEQ}');
  if position('{SEQ' in fmt) = 0 then fmt := fmt || '{SEQ}'; end if;
  loop
    candidate := format_identity(fmt, next_identity_counter(p_school, 'admission'), current_date);
    exit when not exists (select 1 from students where school_id = p_school and admission_no = candidate);
    tries := tries + 1;
    if tries > 100000 then raise exception 'could not allocate an admission number for school %', p_school; end if;
  end loop;
  return candidate;
end $$;

-- ── Batches, rows and opening balances ──────────────────────────────
create table if not exists import_batches (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  file_name text not null,
  file_hash text not null,
  -- mapping: choose columns and classes · review: check rows · approved: figures confirmed · importing · done · cancelled
  status text not null default 'mapping' check (status in ('mapping','review','approved','importing','done','cancelled')),
  -- [{ "name": sheet, "kind": "students" | "fees" | "balances" | "ignore", "headers": [...], "rows": n, "columns": { field: header } }]
  sheets jsonb not null default '[]',
  -- { "6A": { "section_id": 5 } or { "create": { "class": "Grade 7", "grade": 7, "section": "A" } } }
  classes jsonb not null default '{}',
  cutover_on date,
  source_total numeric(14,2) check (source_total >= 0),
  approved_total numeric(14,2),
  approved_students int,
  approval_note text not null default '',
  approved_by int references users(id) on delete set null,
  approved_at timestamptz,
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint import_batches_approval check (status not in ('approved','importing','done') or (approved_at is not null and cutover_on is not null and approved_total is not null and source_total is not null)),
  unique (id, school_id)
);
create index if not exists import_batches_school_idx on import_batches (school_id, created_at desc);

create table if not exists import_rows (
  id bigserial primary key,
  batch_id int not null,
  school_id int not null,
  sheet int not null,
  row_no int not null,
  kind text not null check (kind in ('students','fees','balances')),
  -- The same person, fee or balance has the same key in every file, so sending a file again finds what is already here.
  source_key text not null default '',
  -- What staff see: the school's own reference, or the sheet and row.
  source_ref text not null default '',
  raw jsonb not null,
  data jsonb not null default '{}',
  state text not null default 'fix' check (state in ('ready','fix','decide','skipped','imported','failed')),
  problems jsonb not null default '[]',
  notes jsonb not null default '[]',
  decision jsonb,
  match_id int,
  student_id int references students(id) on delete set null,
  invoice_id int references invoices(id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (batch_id, school_id) references import_batches (id, school_id) on delete cascade,
  unique (batch_id, sheet, row_no)
);
create index if not exists import_rows_state_idx on import_rows (batch_id, state, sheet, row_no);
create index if not exists import_rows_key_idx on import_rows (school_id, source_key) where state = 'imported';
create index if not exists import_rows_student_idx on import_rows (student_id) where student_id is not null;
create index if not exists import_rows_invoice_idx on import_rows (invoice_id) where invoice_id is not null;

-- One opening balance per student, whichever file it comes from: the unique key is what makes a repeated import harmless.
create table if not exists opening_balances (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  student_id int not null,
  invoice_id int not null unique,
  batch_id int not null,
  row_id bigint not null unique references import_rows(id),
  source_ref text not null,
  amount numeric(12,2) not null check (amount > 0),
  cutover_on date not null,
  approved_by int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (student_id, school_id) references students (id, school_id) on delete cascade,
  foreign key (invoice_id, school_id) references invoices (id, school_id) on delete cascade,
  foreign key (batch_id, school_id) references import_batches (id, school_id),
  unique (school_id, student_id)
);
create index if not exists opening_balances_batch_idx on opening_balances (batch_id);

-- ── Isolation ───────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['import_batches','import_rows','opening_balances'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists app_school_rows on %I', t);
    execute format('drop policy if exists app_family on %I', t);
    if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
      execute format('create policy app_school_rows on %I to schoolpay_app using (school_id = (select app_school())) with check (school_id = (select app_school()))', t);
      -- The files hold every family's details, so only staff of the school may read them.
      execute format('create policy app_family on %I as restrictive to schoolpay_app using (not (select app_is_family()))', t);
      execute format('grant select, insert, update, delete on %I to schoolpay_app', t);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'schoolpay_app') then
    grant usage, select on sequence invoice_no_seq, import_batches_id_seq, import_rows_id_seq, opening_balances_id_seq to schoolpay_app;
    grant execute on function next_invoice_no(int) to schoolpay_app;
  end if;
end $$;
