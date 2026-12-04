-- Tables added after 0001 also get RLS with no policies, so the Supabase anon/publishable key can never read them.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = current_schema() loop
    execute format('alter table %I.%I enable row level security', current_schema(), t.tablename);
  end loop;
end $$;
