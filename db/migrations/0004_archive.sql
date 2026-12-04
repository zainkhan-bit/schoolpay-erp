-- Soft-archive for student records (Figma 79).
alter table students add column if not exists archived_at timestamptz;
alter table students add column if not exists archive_reason text not null default '';
