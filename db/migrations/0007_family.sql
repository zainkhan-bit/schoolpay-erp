-- Family portal: leave requests for a child, and online checkout sessions.
create table if not exists student_leave (
  id serial primary key,
  school_id int not null references schools(id) on delete cascade,
  student_id int not null references students(id) on delete cascade,
  from_date date not null,
  to_date date not null,
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by int references users(id) on delete set null,
  decided_by int references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists payment_intents (
  id text primary key,
  school_id int not null references schools(id) on delete cascade,
  invoice_id int not null references invoices(id) on delete cascade,
  amount numeric(12,2) not null,
  gateway text not null,
  status text not null default 'created' check (status in ('created','succeeded','failed','cancelled')),
  payment_id int references payments(id),
  created_by int references users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table homework_submissions add column if not exists link text not null default '';
