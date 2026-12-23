-- A bus stop has a place only when somebody entered one. Stops added in the app used to get invented coordinates.
alter table route_stops alter column lat drop not null;
alter table route_stops alter column lng drop not null;
-- Links that are followed when a record is opened or removed.
create index if not exists promotion_cases_exam_fk_idx on promotion_cases (exam_id);
create index if not exists invoice_adjustments_invoice_fk_idx on invoice_adjustments (invoice_id, school_id);
create index if not exists import_batches_approved_by_fk_idx on import_batches (approved_by);
create index if not exists invoices_student_period_idx on invoices (student_id, period);
create index if not exists notices_due_idx on notices (published_at) where status = 'scheduled';
