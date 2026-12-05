-- Indexes for the foreign keys added in 0012 (keeps user deletes and audits fast).
create index if not exists calendar_events_created_by_idx on calendar_events(created_by);
create index if not exists cover_assignments_assigned_by_idx on cover_assignments(assigned_by);
