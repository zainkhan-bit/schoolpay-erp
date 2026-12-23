-- What a backup held when it was taken, and what the restored copy held afterwards: row counts, fee balances, payment totals and a
-- checksum of every attachment. Money and counts only, no names, so the drill report can be shared.
alter table tenant_backups add column if not exists totals jsonb;
alter table restore_requests add column if not exists totals jsonb;
