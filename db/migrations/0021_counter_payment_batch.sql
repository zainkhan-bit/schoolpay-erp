alter table payments add column if not exists counter_batch_id uuid;
create index if not exists payments_counter_batch_idx on payments (counter_batch_id)
where counter_batch_id is not null;
