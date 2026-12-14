alter table applications add column if not exists initial_invoice_id integer references invoices(id) on delete set null;
alter table signup_requests add column if not exists provisioned_school_id integer references schools(id) on delete set null;
