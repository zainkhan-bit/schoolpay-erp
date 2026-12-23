-- A record can only point to records of its own school. Until now the app and row security saw to that for about 60 of these links; now the
-- database refuses them whoever writes. Every single-column link between two tables that both carry school_id gets a second one over
-- (column, school_id), with the same rule on delete. The first link stays. Links to users stay as they are, because platform staff belong to no
-- school, except for the logins of students, guardians and employees.
do $$
declare l record; name text; act text;
begin
  for l in
    select c.relname::text as child, a.attname::text as col, p.relname::text as parent, k.confdeltype::text as on_delete
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid
      join pg_attribute a on a.attrelid = c.oid and a.attnum = k.conkey[1]
      join pg_attribute cs on cs.attrelid = c.oid and cs.attname = 'school_id' join pg_attribute ps on ps.attrelid = p.oid and ps.attname = 'school_id'
    where k.contype = 'f' and array_length(k.conkey, 1) = 1 and a.attnum <> cs.attnum and c.relnamespace = current_schema()::regnamespace
      and (p.relname <> 'users' or (a.attname = 'user_id' and c.relname in ('students', 'guardians', 'employees')))
      and not exists (select 1 from pg_constraint o where o.contype = 'f' and o.conrelid = k.conrelid and o.confrelid = k.confrelid and array_length(o.conkey, 1) = 2
        and o.conkey @> array[a.attnum, cs.attnum])
    order by 1, 2
  loop
    if not exists (select 1 from pg_constraint u where u.contype in ('u', 'p') and u.conrelid = l.parent::regclass and pg_get_constraintdef(u.oid) = 'UNIQUE (id, school_id)') then
      execute format('alter table %I add constraint %I unique (id, school_id)', l.parent, l.parent || '_id_school_key');
    end if;
    name := left(l.child || '_' || l.col, 51) || '_same_school';
    act := case l.on_delete when 'c' then 'on delete cascade' when 'n' then format('on delete set null (%I)', l.col) else '' end;
    execute format('alter table %I add constraint %I foreign key (%I, school_id) references %I (id, school_id) %s', l.child, name, l.col, l.parent, act);
  end loop;
end $$;
