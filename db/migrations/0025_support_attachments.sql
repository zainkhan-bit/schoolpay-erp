create table if not exists support_attachments (
  id bigserial primary key,
  ticket_id integer not null references support_tickets(id) on delete cascade,
  reply_id integer references support_replies(id) on delete cascade,
  name text not null,
  data bytea not null check (octet_length(data) between 1 and 2097152)
);
alter table support_attachments enable row level security;
create index if not exists support_attachments_ticket_idx on support_attachments(ticket_id);
